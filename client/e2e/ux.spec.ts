import { test, expect } from '@playwright/test';
import { apiURL, authorization, availableTicket, customer, loginAs, organizer } from './helpers';

test('khách chưa đăng nhập chọn vé, đăng ký xong quay lại đúng số vé và được nhắc đơn đang giữ', async ({ page, request }) => {
  const { event, ticket } = await availableTicket(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/events/${event.slug}`);
  const plus = page.getByRole('button', { name: `Tăng số lượng vé ${ticket.name}`, exact: true });
  await plus.click();
  await plus.click();
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === '/login');
  await page.getByRole('main').getByRole('link', { name: 'Đăng ký', exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === '/register' && url.searchParams.get('redirect') === `/events/${event.slug}`);
  await page.getByLabel('Họ và tên').fill('Khách Mới');
  await page.getByLabel('Email', { exact: true }).fill(`ux-${Date.now()}@example.com`);
  await page.getByLabel('Mật khẩu', { exact: true }).fill('MatKhau12345');
  await page.getByRole('button', { name: /^(Đăng ký|Tạo tài khoản)$/ }).click();

  await expect(page).toHaveURL(new RegExp(`/events/${event.slug}$`));
  await expect(page.getByLabel(`Số lượng vé ${ticket.name}`, { exact: true })).toHaveValue('2');
  await expect(plus).toBeInViewport();
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await expect(page).toHaveURL(/\/checkout\/[^/?]+$/);
  const orderId = new URL(page.url()).pathname.split('/').pop()!;

  try {
    // Nút thanh toán thấy ngay trên điện thoại, không phải cuộn.
    await expect(page.getByRole('button', { name: 'Thanh toán', exact: true })).toBeInViewport({ ratio: 1 });
    await page.getByRole('link', { name: 'EventHub', exact: true }).first().click();
    const reminder = page.getByRole('complementary', { name: 'Đơn chờ thanh toán' });
    await expect(reminder).toContainText(event.title);
    await page.reload();
    await reminder.getByRole('link', { name: 'Thanh toán ngay' }).click();
    await expect(page).toHaveURL(new RegExp(`/checkout/${orderId}$`));
    await page.getByRole('button', { name: 'Huỷ đơn', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Huỷ đơn', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/events/${event.slug}$`));
    await expect(reminder).toBeHidden();
  } finally {
    const token = await page.evaluate(() => localStorage.getItem('token'));
    await request.post(`${apiURL}/orders/${orderId}/cancel`, { headers: authorization(token!) });
  }
});

test('rời form sự kiện khi chưa lưu thì được hỏi lại', async ({ page, request }) => {
  await loginAs(page, request, organizer);
  const dialog = page.getByRole('dialog');
  // Chưa nhập gì thì rời đi bình thường.
  await page.goto('/events/create');
  await expect(page.locator('#event-title')).toBeVisible();
  await page.getByRole('link', { name: 'Vé của tôi', exact: true }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/\/my-orders$/);

  await page.goto('/events/create');
  await page.locator('#event-title').fill('Bản nháp');
  await page.getByRole('link', { name: 'Vé của tôi', exact: true }).filter({ visible: true }).click();
  await dialog.getByRole('button', { name: 'Ở lại', exact: true }).click();
  await expect(page).toHaveURL(/\/events\/create$/);
  await expect(page.locator('#event-title')).toHaveValue('Bản nháp');
  await page.getByRole('link', { name: 'Vé của tôi', exact: true }).filter({ visible: true }).click();
  await dialog.getByRole('button', { name: 'Bỏ thay đổi', exact: true }).click();
  await expect(page).toHaveURL(/\/my-orders$/);
});

test('mở form sửa rồi rời đi ngay thì không bị hỏi', async ({ page, request }) => {
  const token = await loginAs(page, request, organizer);
  const mine = await request.get(`${apiURL}/organizer/events?limit=20`, { headers: authorization(token) });
  const event = (await mine.json()).data.find((item: { cancelledAt: string | null; permissions: string[] }) => !item.cancelledAt && item.permissions.includes('event.edit'));
  await page.goto(`/events/${event.id}/edit`);
  await expect(page.locator('#event-title')).toHaveValue(event.title);
  await page.getByRole('link', { name: 'Vé của tôi', exact: true }).filter({ visible: true }).click();
  await expect(page).toHaveURL(/\/my-orders$/);
});

test('chọn VNPay bản thử thì hiện thẻ test và chép sẵn số thẻ khi thanh toán', async ({ page, request, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { ticket } = await availableTicket(request);
  const token = await loginAs(page, request, customer);
  const headers = authorization(token);
  const created = await request.post(`${apiURL}/orders`, { headers, data: { ticketTypeId: ticket.id, quantity: 1 } });
  await expect(created).toBeOK();
  const { order } = await created.json();
  // Không gọi ra VNPay thật.
  await page.route('https://sandbox.vnpayment.vn/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<h1>Trang VNPay giả</h1>' }));
  try {
    await page.goto(`/checkout/${order.id}`);
    const card = page.getByRole('region', { name: /Thẻ thử nghiệm/ });
    await page.getByRole('radio', { name: /Thanh toán thử/ }).check();
    await expect(card).toBeHidden();
    await page.getByRole('radio', { name: /VNPay/ }).check();
    await card.getByRole('button', { name: 'Sao chép tên chủ thẻ' }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('NGUYEN VAN A');
    await page.evaluate(() => { const write = navigator.clipboard.writeText.bind(navigator.clipboard); navigator.clipboard.writeText = text => { sessionStorage.setItem('copied', text); return write(text); }; });
    await page.getByRole('button', { name: /^Thanh toán / }).click();
    await expect(page.getByRole('heading', { name: 'Trang VNPay giả' })).toBeVisible();
    await page.goto('/');
    expect(await page.evaluate(() => sessionStorage.getItem('copied'))).toBe('9704198526191432198');
  } finally {
    await request.post(`${apiURL}/orders/${order.id}/cancel`, { headers });
  }
});
