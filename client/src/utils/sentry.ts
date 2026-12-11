import { isAxiosError } from 'axios';
import type { Breadcrumb, Event, EventHint } from '@sentry/vue';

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

// Extension trình duyệt chạy script ngay trên trang; lỗi của chúng không phải lỗi của app.
const EXTENSION_URL = /^(chrome|moz|safari(-web)?|ms-browser)-extension:\/\//;

function isFromBrowserExtension(event: Event): boolean {
  const frames = (event.exception?.values ?? []).flatMap((exception) => exception.stacktrace?.frames ?? []);
  const files = frames.map((frame) => frame.filename || frame.abs_path || '').filter(Boolean);
  return files.length > 0 && files.every((file) => EXTENSION_URL.test(file));
}

export function scrubEvent<T extends Event>(event: T, hint: EventHint): T | null {
  const error = hint.originalException;
  if (isAxiosError(error) &&
      (error.code === 'ERR_CANCELED' || (error.response && error.response.status < 500))) {
    return null;
  }
  if (isFromBrowserExtension(event)) return null;

  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.query_string;
    if (event.request.url) event.request.url = stripUrl(event.request.url);
  }

  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs
      .map(scrubBreadcrumb)
      .filter((breadcrumb): breadcrumb is Breadcrumb => breadcrumb !== null);
  }

  // Axios có thể mang header xác thực trong dữ liệu lỗi được tuần tự hoá.
  delete event.extra;
  for (const exception of event.exception?.values ?? []) {
    for (const frame of exception.stacktrace?.frames ?? []) {
      if (frame.filename) frame.filename = stripUrl(frame.filename);
      if (frame.abs_path) frame.abs_path = stripUrl(frame.abs_path);
    }
  }
  return event;
}
