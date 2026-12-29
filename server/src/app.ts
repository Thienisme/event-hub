// PHẢI là import ĐẦU TIÊN: nạp .env trước khi bất kỳ module nào đọc process.env.
//
// Trước đây file này gọi `dotenv.config()` ở thân module, nhưng mọi `import` đều
// chạy TRƯỚC thân module (CommonJS biến chúng thành require() tại chỗ). Nên .env
// được nạp QUÁ MUỘN: các module đọc process.env ở cấp module — config/redis.ts,
// config/order.ts, controllers/auth.controller.ts — đều thấy `undefined` và âm
// thầm rơi vào giá trị mặc định.
import 'dotenv/config';
import './instrument';
import * as Sentry from '@sentry/node';
import express, { Request, Response } from 'express';
import cors from 'cors';
import path from 'path';
import { readFileSync } from 'fs';
import { loadEventDetail, loadSitemapEvents } from './controllers/event.controller';
import { escapeHtml } from './utils/mailer';
import helmet from 'helmet';
import prisma from './utils/prisma';
import authRoutes from './routes/auth.routes';
import waitlistRoutes from './routes/waitlist.routes';
import eventRoutes from './routes/event.routes';
import orderRoutes from './routes/order.routes';
import ticketRoutes from './routes/ticket.routes';
import checkInRoutes from './routes/checkin.routes';
import paymentRoutes from './routes/payment.routes';
import promoRoutes from './routes/promo.routes';
import adminRoutes from './routes/admin.routes';
import organizationRoutes from './routes/organization.routes';
import organizerRoutes from './routes/organizer.routes';
import chatRoutes from './routes/chat.routes';
import uploadRoutes from './routes/upload.routes';
import { UPLOAD_DIR, STORAGE_DRIVER, ensureUploadDir, readResizedImage, readStoredImage } from './utils/storage';
import { startEventReminderJob } from './jobs/eventReminder.job';
import { startRefreshTokenCleanupJob } from './jobs/refreshTokenCleanup.job';
import { startDemoEventsJob } from './jobs/demoEvents.job';
import { startExpireOrdersJob } from './jobs/expireOrders.job';
import { errorMiddleware, isClientAbort, logUnexpectedError, mapPrismaError } from './utils/errors';
import { parseAllowedOrigins } from './utils/cors';
import { createClientIp } from './utils/clientIp';
import { createHostRedirect } from './utils/hostRedirect';
import { getPrismaErrorCode, getSentryOrigin, isSentryEnabled } from './config/sentry';
import { assertAuthConfig } from './config/auth';
import { apiRateLimiter } from './middlewares/rateLimit.middleware';
import { cacheClient, redisClient } from './config/redis';

const app = express();
const PORT = process.env.PORT || 5000;

// Chỉ bật khi server chạy sau reverse proxy/load balancer (nginx, ALB...).
// `trust proxy` quyết định `req.ip` lấy từ X-Forwarded-For hay từ socket, nên
// đặt SAI sẽ cho client tự khai IP của mình và vô hiệu hoá rate limit theo IP.
// Mặc định tắt: chạy trực tiếp thì không có proxy nào để tin.
if (process.env.TRUST_PROXY) {
  app.set('trust proxy', Number(process.env.TRUST_PROXY));
}
const clientIp = createClientIp(process.env.CLIENT_IP_HEADER);
if (clientIp) app.use(clientIp);

// Tên miền cũ chuyển 301 sang APP_PUBLIC_URL (trừ /api), xem utils/hostRedirect.ts.
const hostRedirect = createHostRedirect(process.env.REDIRECT_HOSTS, process.env.APP_PUBLIC_URL);
if (hostRedirect) app.use(hostRedirect);

// Thêm các header bảo mật cơ bản (X-Content-Type-Options, X-Frame-Options,
// Strict-Transport-Security...). CSP giao diện được bật theo thư mục phục vụ.
const clientDir = process.env.SERVE_CLIENT_DIR ? path.resolve(process.env.SERVE_CLIENT_DIR) : null;
const sentryOrigin = clientDir ? getSentryOrigin() : undefined;
// Cloudflare Web Analytics: tải script beacon và gửi số liệu về cloudflareinsights.com.
// Cùng biến CF_BEACON_TOKEN dùng lúc build giao diện (Dockerfile), trống thì không mở CSP.
const cfAnalytics = Boolean(clientDir && process.env.CF_BEACON_TOKEN?.trim());
// Cho phép banner HTTPS và Google Fonts khi Node phục vụ giao diện.
app.use(helmet(clientDir ? {
  contentSecurityPolicy: { directives: {
    imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
    fontSrc: ["'self'", 'https:', 'data:'],
    styleSrc: ["'self'", "'unsafe-inline'", 'https:'],
    // 'wasm-unsafe-eval': trang soát vé biên dịch bộ giải mã QR dạng WebAssembly.
    // Chỉ mở biên dịch WASM, không mở eval() cho JavaScript.
    scriptSrc: ["'self'", "'wasm-unsafe-eval'", ...(cfAnalytics ? ['https://static.cloudflareinsights.com'] : [])],
    connectSrc: ["'self'", ...(sentryOrigin ? [sentryOrigin] : []), ...(cfAnalytics ? ['https://cloudflareinsights.com'] : [])],
  } },
} : {}));

// CORS: chỉ cho phép origin của frontend (khai báo qua CORS_ORIGINS, phân tách bằng dấu phẩy).
// - Không có Origin (curl, k6, server-to-server) -> cho qua.
// - Có Origin nhưng không nằm trong whitelist -> không gắn header CORS;
//   trình duyệt sẽ tự chặn. Không ném lỗi để tránh biến thành 500 gây nhiễu log.
//
// Logic whitelist nằm ở `utils/cors.ts` để test được trực tiếp — xem cảnh báo
// về toán tử comma trong file đó (bug đã xảy ra: mọi origin ngoài 5175 đều bị
// chặn, kể cả origin hợp lệ khai trong CORS_ORIGINS).
const allowedOrigins = parseAllowedOrigins(process.env.CORS_ORIGINS);

app.use(
  cors({
    credentials: true,
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
  })
);
app.use(express.json());

// Ảnh đã tải lên. Tên file là UUID do server sinh nên không đổi nội dung,
// cho cache dài hạn.
// - CORP cross-origin: helmet mặc định đặt same-origin, khiến client dev
//   (khác cổng với API) không hiển thị được ảnh.
// - CSP chặn mọi script: lỡ có file lạ lọt vào thư mục thì trình duyệt cũng
//   không chạy được gì trên domain của mình.
app.get('/uploads/:name', async (req, res, next) => {
  if (req.query.w === undefined) { next(); return; }
  try {
    const image = await readResizedImage(req.params.name, req.query.w);
    if (!image) { next(); return; }
    res.set({
      'Content-Type': 'image/webp',
      'Cache-Control': 'public, max-age=2592000, immutable',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    res.send(image);
  } catch (error) {
    // Không thu nhỏ được thì vẫn trả ảnh gốc.
    logUnexpectedError('resizeImage', error);
    next();
  }
});
if (STORAGE_DRIVER === 'db') {
  app.get('/uploads/:name', async (req, res, next) => {
    try {
      const image = await readStoredImage(req.params.name);
      if (!image) { res.sendStatus(404); return; }
      res.set({
        'Content-Type': image.mime,
        'Cache-Control': 'public, max-age=2592000, immutable',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
      });
      res.send(image.data);
    } catch (error) {
      // Express 4 cần chuyển lỗi async vào middleware bằng tay.
      next(error);
    }
  });
} else {
  ensureUploadDir();
  app.use(
    '/uploads',
    express.static(UPLOAD_DIR, {
      index: false,
      dotfiles: 'deny',
      maxAge: '30d',
      immutable: true,
      setHeaders(res) {
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      },
    })
  );

}

// Áp dụng rate limiter chung cho toàn bộ API
// Callback cổng thanh toán không phụ thuộc hạn mức request của người mua.
app.use('/api/payments', paymentRoutes);
app.use('/api/', apiRateLimiter);

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/events', eventRoutes);
app.use('/api/ticket-types', waitlistRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/tickets', ticketRoutes);
app.use('/api/check-in', checkInRoutes);
app.use('/api/promo-codes', promoRoutes);
// Quản trị (chỉ ADMIN) và quản lý sự kiện của bản thân (ORGANIZER/ADMIN).
app.use('/api/admin', adminRoutes);
app.use('/api/organizations', organizationRoutes);
app.use('/api/organizer', organizerRoutes);
app.use('/api/uploads', uploadRoutes);
app.use('/api/chat', chatRoutes);

// Health Check
// Lớn hơn số kết nối trong pool Prisma (mặc định số CPU x 2 + 1; container có
// thể thấy cả CPU của máy chủ, máy dev là 21). Kết nối chết hỏng ngay nên thử
// nhiều lần vẫn nhanh.
const HEALTH_MAX_ATTEMPTS = 50;

app.get('/api/health', async (req: Request, res: Response) => {
  try {
    // Render free ngủ rồi thức dậy, các kết nối cũ trong pool đã bị TiDB đóng.
    // Mỗi câu lấy phải một kết nối chết hỏng với P1017 và Prisma bỏ kết nối đó,
    // nên thử lại tới khi gặp kết nối sống hoặc mở kết nối mới. Chỉ thử lại với
    // P1017: database sập thật (P1001...) vẫn trả 500 ngay và vẫn báo Sentry.
    for (let attempt = 1; ; attempt += 1) {
      try {
        await prisma.$queryRaw`SELECT 1`;
        break;
      } catch (error) {
        if (attempt >= HEALTH_MAX_ATTEMPTS || getPrismaErrorCode(error) !== 'P1017') throw error;
      }
    }
    res.json({
      status: 'ok',
      message: 'EventHub Server & Database are running smoothly!',
    });
  } catch (error) {
    // Endpoint này là public: bất kỳ ai cũng gọi được, nên chi tiết lỗi chỉ
    // được ghi vào log của server (có thể chứa host, cổng, tên database...).
    logUnexpectedError('health', error);
    res.status(500).json({
      status: 'error',
      message: 'Database connection failed',
    });
  }
});

app.use('/api', (_req, res) => { res.status(404).json({ message: 'Không tìm thấy API!' }); });

if (clientDir) {
  const publicOrigin = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
  // Không chặn /api và /assets: Google cần chúng để dựng trang.
  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain').send(['User-agent: *', 'Disallow: /admin', 'Disallow: /my-', 'Disallow: /checkout/',
      'Disallow: /profile', 'Disallow: /organizations', '', `Sitemap: ${new URL('/sitemap.xml', publicOrigin)}`, ''].join('\n'));
  });
  app.get('/sitemap.xml', async (_req, res, next) => {
    try {
      const events = await loadSitemapEvents();
      const urls = [
        ...['/', '/faq', '/terms', '/privacy'].map(page => ({ page, lastmod: '' })),
        ...events.map(event => ({ page: `/events/${event.slug}`, lastmod: new Date(event.updatedAt).toISOString() })),
      ].map(({ page, lastmod }) => `<url><loc>${escapeHtml(new URL(page, publicOrigin).toString())}</loc>${lastmod && `<lastmod>${lastmod}</lastmod>`}</url>`);
      res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
    } catch (error) {
      next(error);
    }
  });
  const indexHtml = readFileSync(path.join(clientDir, 'index.html'), 'utf8');
  app.get('/events/:idOrSlug', async (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    try {
      const { value: event } = await loadEventDetail(req.params.idOrSlug);
      // Sự kiện thử của khách demo: không tạo bản xem trước và không cho lập chỉ mục.
      if (event?.isSandbox) res.setHeader('X-Robots-Tag', 'noindex');
      if (!event || event.isSandbox) { res.type('html').send(indexHtml); return; }
      const origin = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
      const metadata: Record<string, string> = {
        'og:title': event.title,
        'og:description': (event.description || '').replace(/[\r\n]+/g, ' ').slice(0, 200),
        'og:url': new URL(`/events/${event.slug ?? event.id}`, origin).toString(),
        'og:type': 'website',
        'og:site_name': 'EventHub',
      };
      const description = metadata['og:description'] || `${event.title} – ${event.location}`;
      if (event.bannerUrl) metadata['og:image'] = new URL(event.bannerUrl, origin).toString();
      const tags = Object.entries(metadata).map(([key, value]) => `<meta property="${key}" content="${escapeHtml(value)}">`).join('\n')
        + `\n<meta name="description" content="${escapeHtml(description)}">`
        + '\n<meta name="twitter:card" content="summary_large_image">';
      // Bỏ thẻ mô tả chung của trang chủ để không bị trùng với thẻ của sự kiện.
      const html = indexHtml.replace(/\s*<meta (?:name="(?:description|twitter:card)"|property="og:[^"]*")[^>]*>/gi, '')
        .replace(/<title[^>]*>[\s\S]*?<\/title>/i, () => `<title>${escapeHtml(event.title)}</title>`)
        .replace(/<\/head>/i, () => `${tags}\n</head>`);
      res.type('html').send(html);
    } catch (error) {
      // Chia sẻ vẫn tải được SPA khi cache hoặc database lỗi.
      logUnexpectedError('eventOg', error);
      res.type('html').send(indexHtml);
    }
  });
  app.use(express.static(clientDir, {
    setHeaders(res, filePath) {
      if (path.basename(filePath) === 'index.html') res.setHeader('Cache-Control', 'no-cache');
      else if (path.relative(clientDir, filePath).split(path.sep)[0] === 'assets') {
        // Vite đổi hash khi nội dung đổi nên có thể cache lâu.
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  }));
  app.get('*', (req, res, next) => {
    if (/^\/(api|uploads)(\/|$)/i.test(req.path)) { next(); return; }
    // File JS/CSS cũ đã bị xoá sau deploy: trả 404 thật thay vì index.html. Nếu trả HTML với
    // mã 200, trình duyệt báo lỗi MIME khó hiểu và client không biết là file đã đổi tên.
    if (/^\/assets\//i.test(req.path)) { res.status(404).end(); return; }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(clientDir, 'index.html'), (error) => {
      // Khách huỷ tải trang giữa chừng: kết nối đã đóng, không có gì để báo.
      if (error && !isClientAbort(error)) next(error);
    });
  });
}

// Phải đứng sau mọi route: Express chỉ chuyển lỗi tới middleware khai báo sau đó.
if (isSentryEnabled) {
  Sentry.setupExpressErrorHandler(app, {
    shouldHandleError(error) {
      const status = Number(error.status ?? error.statusCode ?? 500);
      return status >= 500 && !mapPrismaError(error) && !isClientAbort(error);
    },
  });
}
app.use(errorMiddleware);

// Fail fast: thiếu hoặc secret quá yếu thì chết ngay lúc khởi động, thay vì
// chạy với secret mặc định mà cả thế giới biết.
assertAuthConfig();

const server = app.listen(PORT, () => {
  console.log(`🚀 Server is running on http://localhost:${PORT}`);
  // In ra danh sách origin được phép: khi client báo lỗi CORS, đây là thứ đầu
  // tiên cần đối chiếu (client chạy cổng nào, cổng đó có trong danh sách không).
  console.log(`🌐 CORS allowed origins: ${allowedOrigins.join(', ')}`);
  // Node không có date_default_timezone_set như PHP -> múi giờ server do biến
  // môi trường TZ quyết định (xem server/.env.example).
  console.log(`🕒 Server timezone: ${process.env.TZ || '(theo múi giờ của OS)'}`);

  // Job dọn các đơn giữ chỗ quá hạn, trả vé về kho
  startExpireOrdersJob();
  startEventReminderJob();
  startRefreshTokenCleanupJob();
  startDemoEventsJob();
});

/**
 * Tắt êm khi orchestrator (Docker, systemd, Kubernetes) gửi SIGTERM.
 *
 * Thứ tự quan trọng: ngừng nhận request mới trước, chờ request đang chạy xong,
 * rồi mới đóng Prisma/Redis. Đóng kết nối khi request còn đang chạy sẽ biến
 * một lần deploy bình thường thành lỗi 500 cho người dùng.
 */
let shuttingDown = false;

const shutdown = async (signal: NodeJS.Signals) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`🛑 Nhận ${signal}, dừng nhận request mới...`);

  // Keep-alive connection có thể giữ server.close() mãi; chặn bằng hạn cứng.
  const forceExit = setTimeout(() => {
    console.error('❌ Quá 10s chưa đóng xong, thoát cưỡng bức.');
    process.exit(1);
  }, 10_000);
  forceExit.unref();

  try {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    console.log('✅ Đã đóng HTTP server.');

    await prisma.$disconnect();
    console.log('✅ Đã đóng kết nối Prisma.');

    await Promise.allSettled([redisClient.quit(), cacheClient.quit()]);
    console.log('✅ Đã đóng kết nối Redis.');
  } catch (error) {
    console.error('❌ Lỗi khi tắt server:', error);
    process.exitCode = 1;
  } finally {
    clearTimeout(forceExit);
    process.exit(process.exitCode ?? 0);
  }
};

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
