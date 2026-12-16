/**
 * Cloudflare Web Analytics: đếm lượt xem, số người, trang và nguồn truy cập.
 * Không dùng cookie nên không cần banner xin đồng ý. Script tự theo dõi đổi trang
 * của SPA (history API), không cần gọi lại khi router chuyển trang.
 *
 * Chỉ bật khi bản build có `VITE_CF_BEACON_TOKEN` (production trên Render), nên
 * máy dev và CI không gửi số liệu. CSP ở server phải mở hai origin bên dưới.
 */
export const CF_BEACON_SCRIPT = 'https://static.cloudflareinsights.com/beacon.min.js';

export function loadCloudflareAnalytics(token: string | undefined): void {
  // Token là chuỗi hex 32 ký tự do Cloudflare cấp; giá trị lạ thì bỏ qua thay vì chèn vào trang.
  if (!token || !/^[a-f0-9]{32}$/i.test(token)) return;
  const script = document.createElement('script');
  script.defer = true;
  script.src = CF_BEACON_SCRIPT;
  script.setAttribute('data-cf-beacon', JSON.stringify({ token }));
  document.head.appendChild(script);
}
