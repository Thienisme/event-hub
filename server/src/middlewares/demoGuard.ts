import type { Request, Response } from 'express';
import { DEMO_ADMIN_EMAIL, isDemoEmail, isRestrictedDemo } from '../config/demo';

const allowed: Record<string, RegExp[]> = {
  POST: [
    /^\/api\/orders$/,
    /^\/api\/orders\/[^/]+\/(pay|promo|confirm|cancel)$/,
    /^\/api\/events$/,
    /^\/api\/events\/[^/]+\/(queue|promo-codes|check-in|refunds\/[^/]+)$/,
    /^\/api\/ticket-types\/[^/]+\/waitlist$/,
    /^\/api\/promo-codes\/preview$/,
    /^\/api\/uploads$/,
  ],
  DELETE: [
    /^\/api\/orders\/[^/]+\/promo$/,
    /^\/api\/events\/[^/]+\/queue$/,
    /^\/api\/ticket-types\/[^/]+\/waitlist$/,
  ],
  PUT: [/^\/api\/events\/[^/]+$/],
  PATCH: [/^\/api\/promo-codes\/[^/]+$/],
};

export function maskEmails(text: string): string {
  if (!text.includes('@')) return text;
  return text.replace(/([\w.!#$%&'*+/=?^_{|}~-]{1,191})@([\w-]+(?:\.[\w-]+)+)/g, (email, name, domain) => {
    if (isDemoEmail(email) || /^.{1,2}\*{3}$/.test(name)) return email;
    return name.slice(0, name.length > 2 ? 2 : 1) + '***@' + domain;
  });
}

export function applyDemoGuard(req: Request, res: Response): boolean {
  const email = req.user!.email ?? '';
  if (!isRestrictedDemo(email)) return true;

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const path = req.originalUrl.split('?', 1)[0].replace(/\/+$/, '').toLowerCase();
    const transfer = req.method === 'POST' && /^\/api\/tickets\/[^/]+\/transfer$/.test(path)
      && typeof req.body?.email === 'string' && isDemoEmail(req.body.email);
    if (email.toLowerCase() === DEMO_ADMIN_EMAIL || !(transfer || allowed[req.method]?.some(re => re.test(path)))) {
      res.status(403).json({ message: 'Tài khoản demo không dùng được chức năng này!', code: 'DEMO_RESTRICTED' });
      return false;
    }
  }

  const json = res.json.bind(res);
  const send = res.send.bind(res);
  res.json = (body) => {
    const serialized = JSON.stringify(body, (_, value) => typeof value === 'string' ? maskEmails(value) : value);
    // Express chuyển JSON đã mã hoá qua send, tránh đụng vào các ký tự escape.
    const maskedSend = res.send;
    res.send = send;
    try {
      return json(serialized === undefined ? undefined : JSON.parse(serialized));
    } finally {
      res.send = maskedSend;
    }
  };
  res.send = (body) => send(typeof body === 'string' ? maskEmails(body) : body);
  return true;
}
