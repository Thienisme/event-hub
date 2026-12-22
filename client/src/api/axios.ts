import axios, { type InternalAxiosRequestConfig } from 'axios';
import {
  notifySessionExpired,
  notifyAccountBlocked,
  notifyPermissionChanged,
  notifyTokenRefreshed,
} from './session';

const clientOptions = {
  baseURL: import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api',
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 10000,
  withCredentials: true,
};
const apiClient = axios.create(clientOptions);
const refreshClient = axios.create(clientOptions);
const refreshExcludedPaths = new Set(['/auth/login', '/auth/demo-login', '/auth/refresh', '/auth/logout', '/auth/register']);

type RetryConfig = InternalAxiosRequestConfig & { _retried?: boolean };
let refreshRequest: Promise<string> | null = null;
let lastRefresh: { previousToken: string; token: string } | undefined;

async function requestNewToken(previousToken: string): Promise<string> {
  let response;
  try {
    response = await refreshClient.post<{ token: string }>('/auth/refresh');
  } catch (error) {
    if (!axios.isAxiosError(error) || error.response?.status !== 409 ||
        error.response.data?.code !== 'REFRESH_RACE') throw error;

    await new Promise(resolve => setTimeout(resolve, 300));
    if (localStorage.getItem('token') !== previousToken) throw error;
    response = await refreshClient.post<{ token: string }>('/auth/refresh');
  }

  const { token } = response.data;
  if (localStorage.getItem('token') !== previousToken || typeof token !== 'string' || !token) {
    throw new Error('Không thể cập nhật phiên đăng nhập.');
  }
  lastRefresh = { previousToken, token };
  localStorage.setItem('token', token);
  notifyTokenRefreshed(token);
  return token;
}

function refreshAccessToken(previousToken: string): Promise<string> {
  refreshRequest ??= requestNewToken(previousToken).finally(() => {
    refreshRequest = null;
  });
  return refreshRequest;
}

// Request Interceptor: Tự động đính kèm Token vào Header
apiClient.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token && config.headers) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

/**
 * Phân biệt "phiên đăng nhập hết hạn" với "không đủ quyền".
 *
 * BE trả 403 cho NHIỀU nguyên nhân khác nhau:
 * - middleware `authenticate`: token hỏng/hết hạn -> message "Token không hợp lệ..."
 * - middleware `authenticate`: tài khoản bị khoá -> message "Tài khoản đã bị khoá!"
 * - middleware `authorize`: user không có quyền -> message "Bạn không có quyền..."
 *
 * Chỉ trường hợp đầu mới được coi là hết phiên. Nếu coi cả 403 là hết phiên thì
 * user bị từ chối quyền (vd CUSTOMER cố tạo sự kiện) sẽ bị đăng xuất oan.
 *
 * Tài khoản bị khoá thì phiên cũng coi như kết thúc (token còn hạn nhưng không
 * dùng được nữa), nhưng cần thông báo riêng để user biết lý do.
 */
const isSessionExpired = (error: any): boolean => {
  const status = error?.response?.status;

  if (status === 401) return true;

  if (status === 403) {
    const message = error?.response?.data?.message ?? '';
    return /token/i.test(message);
  }

  return false;
};

/** Tài khoản bị khoá -> phiên không còn dùng được, cần đưa user về trang đăng nhập. */
const isAccountBlocked = (error: any): boolean => {
  if (error?.response?.status !== 403) return false;
  const message = error?.response?.data?.message ?? '';
  return /bị khoá|đã bị khoá|khoá tài khoản/i.test(message);
};

/**
 * Không đủ quyền -> nhiều khả năng admin vừa đổi role của user. Ta báo để app
 * lấy lại profile, tránh UI còn hiển thị quyền cũ (vd vẫn thấy mục "Quản lý
 * sự kiện" dù đã bị hạ quyền).
 */
const isPermissionDenied = (error: any): boolean => {
  if (error?.response?.status !== 403) return false;
  const message = error?.response?.data?.message ?? '';
  return /không có quyền/i.test(message);
};

// Response Interceptor: 401/403 token -> thử gia hạn một lần trước khi đăng xuất.
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config: RetryConfig | undefined = error.config;
    const path = config?.url?.split('?')[0] ?? '';
    const previousToken = localStorage.getItem('token');
    let sessionError = error;

    // Lỗi đăng xuất nền không được kích hoạt lại callback thông báo hết phiên.
    if (path === '/auth/logout') throw error;

    if (isSessionExpired(error) && config && !config._retried && previousToken &&
        !refreshExcludedPaths.has(path)) {
      config._retried = true;
      let token: string | undefined;
      try {
        // Request gửi trước khi gia hạn có thể trả lỗi sau khi token mới đã về.
        if (lastRefresh?.token === previousToken &&
            config.headers.Authorization === `Bearer ${lastRefresh.previousToken}`) {
          token = previousToken;
        } else {
          token = await refreshAccessToken(previousToken);
        }
      } catch (refreshError) {
        if (isAccountBlocked(refreshError)) sessionError = refreshError;
      }
      if (token && localStorage.getItem('token') === token) {
        config.headers.Authorization = `Bearer ${token}`;
        return apiClient.request(config);
      }
      if (localStorage.getItem('token') !== previousToken) throw error;
    }

    // Token hết hạn/hỏng -> xoá token và báo cho app điều hướng sang /login.
    // KHÔNG dùng `window.location.href` ở đây: nó reload toàn trang, mất state
    // Pinia, mất trang user định quay lại và đè lên logic redirect của từng view.
    // Xem client/src/api/session.ts để hiểu luồng đầy đủ.
    if (isSessionExpired(sessionError)) {
      localStorage.removeItem('token');
      notifySessionExpired();
      return Promise.reject(error);
    }

    // Tài khoản bị khoá -> token còn hạn cũng không dùng được nữa, coi như hết phiên
    // nhưng báo lý do riêng để user biết vì sao bị đưa về trang đăng nhập.
    if (isAccountBlocked(sessionError)) {
      localStorage.removeItem('token');
      notifyAccountBlocked(sessionError?.response?.data?.message ?? 'Tài khoản đã bị khoá!');
      return Promise.reject(error);
    }

    // Không đủ quyền -> có thể admin vừa đổi role; báo để app lấy lại profile.
    if (isPermissionDenied(error)) {
      notifyPermissionChanged();
    }

    return Promise.reject(error);
  }
);

export default apiClient;