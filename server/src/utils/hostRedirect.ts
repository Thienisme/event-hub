import type { RequestHandler } from 'express';

/**
 * Chuyển hướng 301 từ tên miền cũ (vd `eventhub-v3xy.onrender.com`) sang
 * `APP_PUBLIC_URL`, để người dùng chỉ dùng một origin: token trong
 * localStorage và cookie `eh_rt` gắn theo từng origin, hai domain song song
 * khiến người dùng tưởng bị đăng xuất khi bấm link email.
 *
 * Không chuyển hướng `/api`: IPN VNPay/MoMo gọi server-to-server và không đi
 * theo 301 (đơn đã trả tiền sẽ không được xác nhận); UptimeRobot và keepalive
 * cũng gọi `/api/health` qua URL gốc của Render.
 *
 * Danh sách host lấy từ `REDIRECT_HOSTS` (phân tách bằng dấu phẩy), để trống
 * là tắt: bỏ tên miền riêng thì chỉ cần xoá biến này.
 */
export function parseRedirectHosts(raw?: string | null): string[] {
  return (raw ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
}

export function createHostRedirect(rawHosts?: string | null, publicUrl?: string | null): RequestHandler | null {
  const hosts = parseRedirectHosts(rawHosts);
  if (hosts.length === 0 || !publicUrl) return null;

  let target: URL;
  try {
    target = new URL(publicUrl);
  } catch {
    return null;
  }
  // Host đích nằm trong danh sách sẽ tự chuyển vòng về chính nó.
  const sources = hosts.filter((host) => host !== target.hostname.toLowerCase());
  if (sources.length === 0) return null;

  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path === '/api' || req.path.startsWith('/api/')) return next();
    if (!sources.includes((req.hostname || '').toLowerCase())) return next();
    // originalUrl luôn bắt đầu bằng "/", ghép sau origin cố định nên không
    // thành open redirect sang host khác.
    res.redirect(301, target.origin + req.originalUrl);
  };
}
