import { test, expect } from '@playwright/test';
import { listEvents } from './helpers';

// Server E2E không có GEMINI_API_KEY nên trợ lý chạy bản giả lập, không gọi mạng.
test('hỏi trợ lý, xem kết quả đúng dữ liệu và mở sự kiện', async ({ page, request }) => {
  const festivals = await listEvents(request, 'category=FESTIVAL');
  test.skip(festivals.length === 0, 'Dữ liệu demo không có lễ hội sắp diễn ra');
  await page.goto('/');
  await page.getByRole('button', { name: 'Hỏi tìm sự kiện' }).click();
  const panel = page.getByRole('dialog', { name: 'Tìm sự kiện' });
  const input = panel.getByLabel('Câu hỏi tìm sự kiện');
  await expect(input).toBeFocused();
  await input.fill('Có lễ hội nào không?');
  await input.press('Enter');
  await expect(panel.getByText('Đang tìm: Lễ hội')).toBeVisible();
  const first = panel.getByRole('link', { name: new RegExp(festivals[0].title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });
  await first.click();
  await expect(page).toHaveURL(url => url.pathname === `/events/${festivals[0].slug}`);
  await expect(page.getByRole('heading', { level: 1, name: festivals[0].title })).toBeVisible();
  // Khung chat vẫn mở trên màn hình lớn; Escape đóng và trả focus về nút.
  await input.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page.getByRole('button', { name: 'Hỏi tìm sự kiện' })).toBeFocused();
});
