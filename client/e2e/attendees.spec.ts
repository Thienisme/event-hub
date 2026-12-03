import { test, expect } from '@playwright/test';
import { apiLogin, apiURL, authorization, availableTicket, customer, loginAs, organizer } from './helpers';

const secondBuyer = 'organizer2@eventhub.demo';

test('nhà tổ chức xem khách tham dự, tìm kiếm, tải CSV và gửi email thông báo', async ({ page, request }) => {
  const organizerHeaders = authorization(await apiLogin(request, organizer));
  const me = await request.get(`${apiURL}/auth/me`, { headers: organizerHeaders });
  await expect(me).toBeOK();
  const { event, ticket } = await availableTicket(request, (await me.json()).user.id);

  // Đảm bảo có ít nhất hai khách khác nhau để kiểm tra tìm kiếm thu hẹp kết quả.
  for (const email of [customer, secondBuyer]) {
    const buyerHeaders = authorization(await apiLogin(request, email));
    const created = await request.post(`${apiURL}/orders`, {
      headers: buyerHeaders,
      data: { ticketTypeId: ticket.id, quantity: 1 },
    });
    await expect(created).toBeOK();
    const { order } = await created.json();
    const confirmed = await request.post(`${apiURL}/orders/${order.id}/confirm`, {
      headers: buyerHeaders,
    });
    await expect(confirmed).toBeOK();
  }

  // Nhà tổ chức đi từ "Sự kiện của tôi" vào trang "Khách tham dự".
  await loginAs(page, request, organizer);
  await page.goto('/my-events');
  await page.getByRole('link', { name: `Khách tham dự ${event.title}`, exact: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`/my-events/${event.id}/attendees$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Khách tham dự' })).toBeVisible();
  await expect(page.getByText(event.title)).toBeVisible();

  const table = page.getByRole('table');
  await expect(table).toBeVisible();

  // Sự kiện mẫu có thể hơn 20 khách (phân trang), nên tìm theo email để thấy đúng người.
  const searchInput = page.getByLabel('Tìm kiếm khách tham dự', { exact: true });
  await searchInput.fill(secondBuyer);
  await expect(table.getByText(secondBuyer, { exact: true }).first()).toBeVisible();
  await searchInput.fill(customer);
  await expect(table.getByText(customer, { exact: true }).first()).toBeVisible();
  await expect(table.getByText(secondBuyer, { exact: true })).toHaveCount(0);
  await searchInput.fill('');

  // Tải CSV và kiểm tra tên file tải về kết thúc bằng .csv.
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Tải CSV', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.csv$/i);

  // Gửi email thông báo qua hộp thoại xác nhận và kiểm tra toast thành công.
  const subject = `Thông báo check-in ${Date.now()}`;
  await page.getByLabel('Tiêu đề', { exact: true }).fill(subject);
  await page.getByLabel('Nội dung', { exact: true }).fill('Vui lòng mang theo mã QR khi đến cổng soát vé trước 30 phút.');
  await page.getByRole('button', { name: 'Gửi email', exact: true }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: /Gửi tới khoảng \d+ người\?/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Xác nhận gửi', exact: true }).click();

  await expect(page.getByRole('status').filter({ hasText: /Đã gửi tới \d+ người/ })).toBeVisible();
  await expect(page.getByText(subject, { exact: true })).toBeVisible();
});

test('khách thường không vào được trang khách tham dự', async ({ page, request }) => {
  const organizerHeaders = authorization(await apiLogin(request, organizer));
  const me = await request.get(`${apiURL}/auth/me`, { headers: organizerHeaders });
  await expect(me).toBeOK();
  const { event } = await availableTicket(request, (await me.json()).user.id);

  await loginAs(page, request, customer);
  await page.goto(`/my-events/${event.id}/attendees`);
  await expect(page).not.toHaveURL(/\/attendees$/);
});
