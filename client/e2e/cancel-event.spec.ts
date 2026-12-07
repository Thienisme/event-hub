import { expect, test } from '@playwright/test';
import { apiLogin, apiURL, authorization, createPaidEvent, customer, loginAs, organizer } from './helpers';

test('nhà tổ chức huỷ sự kiện và ghi nhận hoàn tiền cho khách', async ({ page, request }) => {
  const organizerHeaders = authorization(await apiLogin(request, organizer));
  const event = await createPaidEvent(request, organizerHeaders);
  const buyerHeaders = authorization(await apiLogin(request, customer));

  const created = await request.post(`${apiURL}/orders`, {
    headers: buyerHeaders,
    data: { ticketTypeId: event.ticketTypes[0].id, quantity: 1 },
  });
  await expect(created).toBeOK();
  const { order } = await created.json();
  const confirmed = await request.post(`${apiURL}/orders/${order.id}/confirm`, { headers: buyerHeaders });
  await expect(confirmed).toBeOK();

  await loginAs(page, request, organizer);
  await page.goto('/my-events');
  await page.getByLabel('Tìm kiếm', { exact: true }).fill(event.title);

  const eventCard = page.getByRole('article').filter({
    has: page.getByRole('heading', { name: event.title, exact: true }),
  });
  await eventCard.getByRole('button', { name: 'Thêm thao tác' }).click();
  await page.getByRole('menuitem', { name: 'Huỷ sự kiện', exact: true }).click();

  const reason = 'Ban tổ chức huỷ sự kiện vì địa điểm không còn khả dụng.';
  const cancelDialog = page.getByRole('dialog', { name: `Huỷ sự kiện ${event.title}` });
  const cancelButton = cancelDialog.getByRole('button', { name: 'Huỷ sự kiện', exact: true });
  await expect(cancelButton).toBeDisabled();
  await cancelDialog.getByLabel('Lý do huỷ', { exact: true }).fill(reason);
  await cancelButton.click();
  await expect(eventCard.getByText('Đã huỷ', { exact: true })).toBeVisible();

  await eventCard.getByRole('link', { name: /Hoàn tiền · 1/ }).click();
  await expect(page).toHaveURL(new RegExp(`/my-events/${event.id}/refunds$`));
  const table = page.getByRole('table', { name: 'Đơn hoàn tiền' });
  await expect(table.getByRole('row').filter({ hasText: 'Cần hoàn' })).toHaveCount(1);
  const row = table.getByRole('row').filter({ hasText: `#${order.id.slice(0, 8).toUpperCase()}` });
  await expect(row.getByText('Cần hoàn', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: 'Đã hoàn tiền', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(row.getByText('Đã hoàn', { exact: true })).toBeVisible();

  await page.goto(`/events/${event.slug ?? event.id}`);
  await expect(page.getByRole('heading', { name: 'Sự kiện đã bị huỷ' })).toBeVisible();
  await expect(page.getByText(reason, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tiếp tục', exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(page.getByRole('button', { name: 'Chọn vé', exact: true })).toHaveCount(0);
});
