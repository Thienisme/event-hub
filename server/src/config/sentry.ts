import * as Sentry from '@sentry/node';
import type { Breadcrumb, Event } from '@sentry/node';

export let isSentryEnabled = false;

export function getSentryOrigin(): string | undefined {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;

  try {
    const url = new URL(dsn);
    if (!['http:', 'https:'].includes(url.protocol) || !url.username ||
        !/\/\d+\/?$/.test(url.pathname) || url.search || url.hash) return;
    return url.origin;
  } catch {
    return undefined;
  }
}

function stripUrl(value: string): string {
  return value.split(/[?#]/, 1)[0];
}

export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  if (breadcrumb.category === 'console') return null;

  if (breadcrumb.data) {
    for (const key of ['url', 'to', 'from']) {
      const value = breadcrumb.data[key];
      if (typeof value === 'string') breadcrumb.data[key] = stripUrl(value);
    }
  }

  return breadcrumb;
}

export function scrubEvent<T extends Event>(event: T): T {
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.query_string;
    if (event.request.url) event.request.url = stripUrl(event.request.url);

    const headers = event.request.headers;
    if (headers) {
      for (const key of Object.keys(headers)) {
        const name = key.toLowerCase();
        if (['authorization', 'cookie', 'proxy-authorization', 'set-cookie'].includes(name)) {
          delete headers[key];
        } else if (['referer', 'referrer', 'location'].includes(name)) {
          headers[key] = stripUrl(headers[key]);
        }
      }
    }
  }

  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs
      .map(scrubBreadcrumb)
      .filter((breadcrumb): breadcrumb is Breadcrumb => breadcrumb !== null);
  }

  // Dữ liệu lỗi được tuần tự hoá có thể chứa payload gốc.
  delete event.extra;
  for (const exception of event.exception?.values ?? []) {
    if (exception.type?.startsWith('PrismaClient')) {
      exception.value = 'Lỗi Prisma';
    }
    for (const frame of exception.stacktrace?.frames ?? []) {
      if (frame.filename) frame.filename = stripUrl(frame.filename);
      if (frame.abs_path) frame.abs_path = stripUrl(frame.abs_path);
    }
  }
  return event;
}

export function initSentry(): void {
  if (isSentryEnabled || !getSentryOrigin()) return;

  const client = Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV,
    release: process.env.RENDER_GIT_COMMIT,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  });
  isSentryEnabled = Boolean(client);
}

export function captureError(error: unknown, context?: { context: string }): void {
  if (isSentryEnabled) Sentry.captureException(error, { tags: context });
}
