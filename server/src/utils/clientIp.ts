import type { Request, RequestHandler } from 'express';
import { isIP } from 'net';

/**
 * Lấy IP khách từ header do proxy đặt (`CLIENT_IP_HEADER`, trên Render là `cf-connecting-ip`).
 *
 * Trước Render còn Cloudflare, nên phần tử cuối của X-Forwarded-For là máy trung gian: nhiều
 * khách chung một hạn mức. Không lấy phần tử đầu vì khách tự khai được. Chỉ bật khi mọi request
 * đều đi qua Cloudflare, nếu không khách tự gửi header này để đổi IP.
 */
export function createClientIp(headerName?: string | null): RequestHandler | null {
  const name = (headerName ?? '').trim().toLowerCase();
  if (!name) return null;
  return (req, _res, next) => {
    const value = req.headers[name];
    // Thiếu hoặc sai thì giữ `req.ip` tính theo TRUST_PROXY.
    if (typeof value === 'string' && isIP(value.trim())) {
      Object.defineProperty(req, 'ip', { value: value.trim(), configurable: true, enumerable: true });
    }
    next();
  };
}

/**
 * Khoá rate limit theo IP. IPv6 gộp theo /64: mỗi thuê bao thường được cấp cả dải này,
 * tính từng địa chỉ thì đổi IP là có hạn mức mới.
 */
export function ipKey({ ip }: Pick<Request, 'ip'>): string {
  if (!ip) return 'unknown';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1];
  if (isIP(ip) !== 6) return ip;
  const [head, tail] = ip.split('%')[0].toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  // Đuôi dạng IPv4 (::1.2.3.4) chiếm hai nhóm.
  const used = left.length + right.length + (ip.includes('.') ? 1 : 0);
  const groups = tail === undefined ? left : [...left, ...Array<string>(8 - used).fill('0'), ...right];
  return `${groups.slice(0, 4).map(group => parseInt(group, 16).toString(16)).join(':')}::/64`;
}
