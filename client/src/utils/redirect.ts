/**
 * Đường dẫn quay lại sau khi đăng nhập/đăng ký, lấy từ `?redirect=`.
 *
 * Chỉ nhận đường dẫn nội bộ: chặn open-redirect kiểu "//evil.com" hoặc "https://...".
 * Phải chặn cả backslash: trình duyệt chuẩn hoá "\" thành "/" ở một số ngữ cảnh,
 * nên "/\evil.com" có thể bị hiểu như "//evil.com" (protocol-relative) và redirect ra ngoài.
 */
export const safeRedirect = (target: unknown): string =>
  typeof target === 'string' && target.startsWith('/') && !target.startsWith('//') && !target.includes('\\')
    ? target
    : '/';
