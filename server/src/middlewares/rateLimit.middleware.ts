import { isRestrictedDemo } from '../config/demo';
import { aiDailyLimit, aiProvider } from '../config/ai';
import rateLimit, { type Options } from 'express-rate-limit';
import { RedisRateLimitStore } from '../utils/rateLimitStore';

const createLimiter = (name: string, options: Partial<Options>) =>
  rateLimit({
    ...options,
    store: process.env.RATE_LIMIT_STORE === 'memory'
      ? undefined
      : new RedisRateLimitStore(name),
  });

/**
 * Trần request/phút của `apiRateLimiter`, đọc từ `API_RATE_LIMIT_MAX`.
 *
 * Không đặt hoặc giá trị sai thì dùng 100 (giá trị production). CI đặt rất cao
 * vì mọi bộ test gọi từ cùng một IP: với trần 100, `run-all-tests.cjs` phải
 * đứng chờ cửa sổ 1 phút reset giữa các bộ test, CI mất ~8 phút chỉ để chờ.
 * Các limiter còn lại (đăng nhập sai, admin, đặt vé...) giữ nguyên ở mọi môi trường.
 */
const parseApiRateLimitMax = (): number => {
  const value = Number(process.env.API_RATE_LIMIT_MAX);
  return Number.isSafeInteger(value) && value > 0 ? value : 100;
};

/**
 * Rate limiter chung cho toàn bộ API.
 * Ngăn chặn abuse và DDoS nhẹ.
 */
export const apiRateLimiter = createLimiter('api', {
  windowMs: 60 * 1000, // 1 phút
  max: parseApiRateLimitMax(), // mặc định 100 request/phút
  message: { message: 'Quá nhiều yêu cầu. Vui lòng giảm tốc độ gửi request.' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter cho nhóm API quản trị.
 *
 * Giới hạn chặt hơn API thường (30/phút thay vì 100/phút) vì đây là nhóm thao tác
 * nhạy cảm: đổi vai trò, khoá tài khoản. Nếu bị lạm dụng thì hậu quả nặng hơn
 * nhiều so với việc đọc danh sách sự kiện.
 */
export const adminRateLimiter = createLimiter('admin', {
  windowMs: 60 * 1000, // 1 phút
  max: 30, // tối đa 30 request/phút
  message: { message: 'Quá nhiều thao tác quản trị. Vui lòng giảm tốc độ.' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter cho tải ảnh lên, khoá theo tài khoản (chạy sau `authenticate`).
 *
 * Ảnh nằm trên đĩa server và chưa có job dọn ảnh không dùng tới, nên đây là
 * chốt chặn chính để một tài khoản không lấp đầy ổ đĩa: tối đa 20 ảnh / 10 phút,
 * tức khoảng 100MB trong trường hợp xấu nhất.
 */
export const uploadRateLimiter = createLimiter('upload', {
  windowMs: 10 * 60 * 1000, // 10 phút
  max: 20,
  keyGenerator: (req) => req.user?.userId ?? req.ip ?? 'unknown',
  message: { message: 'Bạn tải ảnh lên quá nhiều. Vui lòng thử lại sau vài phút.' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter cho đặt vé.
 *
 * Thiết kế linh hoạt theo thực tế nền tảng vé thực tế:
 * - Cho phép đặt vé liên tiếp trong một khoảng thời gian ngắn (burst)
 * - Nhưng giới hạn tổng số vé đặt trong một khung thời gian dài
 * - Tránh trải nghiệm xấu cho người dùng thực khi mua nhiều vé cho cùng sự kiện
 *
 * KHOÁ THEO TÀI KHOẢN, KHÔNG THEO IP:
 *
 * Limiter này chạy SAU `authenticate` nên `req.user` luôn có sẵn. Nếu khoá theo
 * IP thì nhiều người dùng thật dùng chung một IP (văn phòng, trường đại học,
 * WiFi nhà, mạng di động) sẽ bị chặn oan chỉ vì người khác đã đặt nhiều vé.
 * Ngược lại, bot đổi IP vẫn bị chặn vì hạn mức gắn với tài khoản.
 *
 * Riêng tài khoản demo dùng chung cần tách hạn mức theo IP của khách.
 */
export const orderRateLimiter = createLimiter('order', {
  windowMs: 5 * 60 * 1000, // 5 phút
  max: 15, // tối đa 15 lần đặt vé trong 5 phút
  keyGenerator: (req) => isRestrictedDemo(req.user?.email ?? '')
    ? `${req.user!.userId}:${req.ip ?? 'unknown'}`
    : req.user?.userId ?? req.ip ?? 'unknown',
  message: { message: 'Tần suất đặt vé quá nhanh. Vui lòng thử lại sau vài phút.' },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter cho đăng nhập.
 *
 * Chống brute-force mật khẩu: 5 lần THẤT BẠI thì chặn 1 phút.
 * `skipSuccessfulRequests: true` khiến chỉ request trả về lỗi (4xx/5xx)
 * mới được đếm — người dùng đăng nhập thành công không bị trừ hạn,
 * nên một người gõ sai 4 lần rồi nhập đúng vẫn dùng bình thường.
 */
export const authRateLimiter = createLimiter('auth', {
  windowMs: 60 * 1000, // 1 phút
  max: 5, // tối đa 5 lần thất bại trong 1 phút
  skipSuccessfulRequests: true, // chỉ đếm request THẤT BẠI ("sai 5 lần")
  message: {
    message: 'Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau 1 phút!',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter cho đăng ký tài khoản.
 *
 * Không dùng `skipSuccessfulRequests` vì mục đích là **chống spam account**,
* không phải brute-force mật khẩu. Mỗi lần đăng ký thành công đều tốn chi phí
 * (bcrypt + ghi DB + có thể gửi email xác thực), nên phải giới hạn **tổng số lần**
 * regardless of success/failure.
 */
export const registerRateLimiter = createLimiter('register', {
  windowMs: 60 * 1000, // 1 phút
  max: 10, // tối đa 10 lần đăng ký (thành công hay thất bại) trong 1 phút
  message: {
    message: 'Quá nhiều yêu cầu đăng ký. Vui lòng thử lại sau 1 phút!',
  },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter cho đổi mật khẩu. Chạy SAU `authenticate` nên khoá theo tài khoản:
 * người cầm token bị lộ không dò được mật khẩu cũ. Chỉ đếm lần thất bại.
 */
export const passwordChangeRateLimiter = createLimiter('pwchange', {
  windowMs: 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => req.user?.userId ?? req.ip ?? 'unknown',
  message: { message: 'Nhập sai mật khẩu quá nhiều lần. Vui lòng thử lại sau 1 phút!' },
  standardHeaders: true,
  legacyHeaders: false,
});

const emailLimitOptions = {
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Quá nhiều yêu cầu. Vui lòng thử lại sau 15 phút!' },
};
export const forgotIpLimiter = createLimiter('forgot-ip', emailLimitOptions);
export const forgotEmailLimiter = createLimiter('forgot-email', {
  ...emailLimitOptions,
  keyGenerator: (req) => String(req.body.email).trim().toLowerCase(),
});
export const resendVerificationLimiter = createLimiter('resend-verify', {
  ...emailLimitOptions,
  max: 3,
  keyGenerator: (req) => req.user!.userId,
});

/**
 * Chuyển nhượng vé: 10 lần / 15 phút theo user. Chặn dò email tài khoản qua
 * thông báo "không tìm thấy tài khoản" và chặn chuyền vé qua lại liên tục.
 */
/**
 * Thêm nhân viên soát vé: tra tài khoản theo email nên giới hạn theo user để
 * không thành công cụ dò email nào đã đăng ký.
 */
export const eventStaffRateLimiter = createLimiter('staff', {
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyGenerator: (req) => req.user?.userId ?? req.ip ?? 'unknown',
  message: { message: 'Bạn thêm nhân viên quá nhiều lần. Vui lòng thử lại sau 15 phút!' },
  standardHeaders: true,
  legacyHeaders: false,
});

export const ticketTransferRateLimiter = createLimiter('transfer', {
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => req.user?.userId ?? req.ip ?? 'unknown',
  message: { message: 'Bạn chuyển vé quá nhiều lần. Vui lòng thử lại sau 15 phút!' },
  standardHeaders: true,
  legacyHeaders: false,
});

export const refreshRateLimiter = createLimiter('refresh', {
  windowMs: 60_000,
  max: 30,
  keyGenerator: (req) => req.ip ?? 'unknown',
  message: { message: 'Quá nhiều yêu cầu phiên đăng nhập. Vui lòng thử lại sau 1 phút!' },
  standardHeaders: true,
  legacyHeaders: false,
});

export const demoLoginRateLimiter = createLimiter('demo-login', {
  windowMs: 60_000,
  max: 20,
  message: { message: 'Đăng nhập demo quá nhiều lần. Vui lòng thử lại sau 1 phút!' },
  standardHeaders: true,
  legacyHeaders: false,
});

const chatLimitOptions = { standardHeaders: true, legacyHeaders: false };
/** Trợ lý tìm sự kiện: lượt gọi AI có hạn và API công khai, nên chặn theo IP lẫn toàn web. */
export const chatIpLimiter = createLimiter('chat-ip', {
  ...chatLimitOptions,
  windowMs: 60_000,
  max: 10,
  message: { message: 'Bạn hỏi hơi nhanh. Vui lòng thử lại sau 1 phút!' },
});
/** Hạn mức lượt gọi AI. Hết lượt không chặn khách mà chuyển sang tìm theo từ khoá (chat.controller.ts). */
const aiQuotaOptions: Partial<Options> = {
  ...chatLimitOptions,
  windowMs: 24 * 60 * 60_000,
  // Câu trùng đã có sẵn kết quả, hoặc hạn mức trước đã hết: không gọi AI nên không tính lượt.
  skip: (_req, res) => aiProvider() !== 'gemini' || Boolean(res.locals.recalled || res.locals.aiExhausted),
  handler: (_req, res, next) => { res.locals.aiExhausted = true; next(); },
};
export const chatIpDailyLimiter = createLimiter('chat-ip-day', { ...aiQuotaOptions, max: 60 });
export const chatDailyLimiter = createLimiter('chat-day', {
  ...aiQuotaOptions,
  max: aiDailyLimit(),
  keyGenerator: () => 'all',
});
