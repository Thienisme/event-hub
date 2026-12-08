interface CookieOptions {
  path: string;
  secure: boolean;
  maxAge: number;
}

export function serializeCookie(name: string, value: string, options: CookieOptions): string {
  // HttpOnly ngăn JavaScript đọc token khi có XSS. Strict chặn gửi liên site,
  // còn Path giới hạn cookie trong các route xác thực.
  return [
    `${name}=${encodeURIComponent(value)}`,
    `Max-Age=${options.maxAge}`,
    `Path=${options.path}`,
    'HttpOnly',
    'SameSite=Strict',
    ...(options.secure ? ['Secure'] : []),
  ].join('; ');
}

export function parseCookies(header?: string): Record<string, string | undefined> {
  const cookies: Record<string, string | undefined> = Object.create(null);
  for (const part of header?.split(';') ?? []) {
    const separator = part.indexOf('=');
    if (separator < 1) continue;
    const name = part.slice(0, separator).trim();
    if (cookies[name] !== undefined) continue;
    try {
      cookies[name] = decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      // Cookie sai encoding không làm hỏng các cookie còn lại.
    }
  }
  return cookies;
}

export function clearCookie(name: string, options: Omit<CookieOptions, 'maxAge'>): string {
  return serializeCookie(name, '', { ...options, maxAge: 0 });
}
