import { test, expect } from '@playwright/test';
import { apiURL, authorization, availableTicket, customer, listEvents, loginAs } from './helpers';

test('đặt một vé, thanh toán MOCK và xem mã QR', async ({ page, request }) => {
  const { event, ticket } = await availableTicket(request);
  await loginAs(page, request, customer);
  await page.goto(`/events/${event.slug ?? event.id}`);
  await page.getByRole('button', { name: `Tăng số lượng vé ${ticket.name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await expect(page).toHaveURL(/\/checkout\/[^/?]+$/);
  const orderId = new URL(page.url()).pathname.split('/').pop()!;
  await page.getByRole('radio', { name: /Thanh toán thử/ }).check();
  await page.getByRole('button', { name: /^Thanh toán / }).click();
  await expect(page.getByText('Thanh toán thành công', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/my-orders$/);
  await page.getByRole('link', { name: 'Vé của tôi', exact: true }).filter({ visible: true }).click();
  const order = page.locator(`article[id="order-${orderId}"]`);
  await expect(order.getByText('Đã xác nhận', { exact: true })).toBeVisible();
  const toggle = order.getByRole('button', { name: 'Xem 1 vé', exact: true });
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
  await expect(order.getByRole('img', { name: 'Mã QR của vé', exact: true })).toBeVisible();
});

test('đặt hai loại vé trong một đơn và xem đúng tổng tiền', async ({ page, request }) => {
  const events = await listEvents(request, `search=${encodeURIComponent('Chạy Sáng Thành Phố')}`);
  const event = events.find(event => event.title === 'Chạy Sáng Thành Phố');
  if (!event) throw new Error('Không tìm thấy sự kiện demo Chạy Sáng Thành Phố.');
  const now = Date.now();
  const tickets = event.ticketTypes.filter(ticket =>
    ticket.availableQuantity > 0 &&
    (!ticket.saleStart || Date.parse(ticket.saleStart) <= now) &&
    (!ticket.saleEnd || Date.parse(ticket.saleEnd) > now)
  ).slice(0, 2);
  expect(tickets).toHaveLength(2);
  const total = tickets.reduce((sum, ticket) => sum + Number(ticket.price), 0);
  const formattedTotal = `${total.toLocaleString('vi-VN')} đ`;

  const token = await loginAs(page, request, customer);
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`/events/${event.slug ?? event.id}`);
  const selection = page.getByRole('complementary', { name: 'Đặt vé sự kiện', exact: true });
  const continueButton = selection.getByRole('button', { name: 'Tiếp tục', exact: true });
  await expect(continueButton).toBeDisabled();

  for (const ticket of tickets) {
    await selection.getByRole('button', { name: `Tăng số lượng vé ${ticket.name}`, exact: true }).click();
  }
  await expect(selection.getByText(`2 vé · ${formattedTotal}`, { exact: true })).toBeVisible();
  await continueButton.click();
  await expect(page).toHaveURL(/\/checkout\/[^/?]+$/);
  const orderId = new URL(page.url()).pathname.split('/').pop();

  try {
    const summary = page.getByRole('complementary', { name: 'Tóm tắt đơn', exact: true });
    for (const ticket of tickets) {
      await expect(summary.getByText(`${ticket.name} × 1`, { exact: true })).toBeVisible();
    }
    const totalRow = summary.getByText('Tổng cộng', { exact: true }).locator('..');
    await expect(totalRow.getByText(formattedTotal, { exact: true })).toBeVisible();
  } finally {
    const cancelled = await request.post(`${apiURL}/orders/${orderId}/cancel`, { headers: authorization(token) });
    await expect(cancelled).toBeOK();
  }
});
