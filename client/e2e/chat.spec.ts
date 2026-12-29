import { test, expect } from '@playwright/test';
import { customer, listEvents, loginAs } from './helpers';

// Server E2E không có GEMINI_API_KEY nên trợ lý chạy bản giả lập, không gọi mạng.
test('hỏi trợ lý, xem kết quả đúng dữ liệu và mở sự kiện', async ({ page, request }) => {
  const festivals = await listEvents(request, 'category=FESTIVAL');
  test.skip(festivals.length === 0, 'Dữ liệu demo không có lễ hội sắp diễn ra');
  await page.goto('/');
  await page.getByRole('button', { name: 'Hỏi trợ lý' }).click();
  const panel = page.getByRole('dialog', { name: 'Trợ lý EventHub' });
  const input = panel.getByLabel('Câu hỏi cho trợ lý');
  await expect(input).toBeFocused();
  await input.fill('Có lễ hội nào không?');
  await input.press('Enter');
  await expect(panel.getByRole('button', { name: 'Bỏ điều kiện Lễ hội' })).toBeVisible();
  const first = panel.getByRole('link', { name: new RegExp(festivals[0].title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });
  await first.click();
  await expect(page).toHaveURL(url => url.pathname === `/events/${festivals[0].slug}`);
  await expect(page.getByRole('heading', { level: 1, name: festivals[0].title })).toBeVisible();
  // Khung chat vẫn mở trên màn hình lớn; Escape đóng và trả focus về nút.
  await input.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page.getByRole('button', { name: 'Hỏi trợ lý' })).toBeFocused();
});

test('hỏi quy định, đọc câu trả lời và mở đúng mục hỏi đáp', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Hỏi trợ lý' }).click();
  const panel = page.getByRole('dialog', { name: 'Trợ lý EventHub' });
  await panel.getByRole('button', { name: 'Có được hoàn tiền không?' }).click();
  await expect(panel.getByText('Khi ban tổ chức huỷ sự kiện')).toBeVisible();
  await panel.getByRole('link', { name: 'Xem trong Câu hỏi thường gặp' }).click();
  await expect(page).toHaveURL(/\/faq#hoan-tien$/);
  await expect(page.locator('#hoan-tien')).toHaveAttribute('open', '');
});

test('tải lại trang vẫn còn đoạn chat, hỏi lại từ đầu hoặc đăng xuất thì xoá', async ({ page, request, context }) => {
  await loginAs(page, request, customer);
  const panel = page.getByRole('dialog', { name: 'Trợ lý EventHub' });
  const answer = panel.getByText('Khi ban tổ chức huỷ sự kiện');
  const note = panel.getByText('Đoạn chat lưu lúc');
  const openPanel = () => page.getByRole('button', { name: 'Hỏi trợ lý' }).click();
  const ask = () => panel.getByRole('button', { name: 'Có được hoàn tiền không?' }).click();

  await openPanel();
  await ask();
  await expect(answer).toBeVisible();
  await expect(note).toBeHidden();
  await page.reload();
  await openPanel();
  await expect(answer).toBeVisible();
  await expect(note).toBeVisible();

  await panel.getByRole('button', { name: 'Hỏi lại từ đầu' }).click();
  await expect(answer).toBeHidden();
  await page.reload();
  await openPanel();
  await expect(panel.getByText('Bạn muốn')).toBeVisible();

  await ask();
  await expect(answer).toBeVisible();
  const otherTab = await context.newPage();
  await otherTab.goto('/');
  await otherTab.getByRole('button', { name: 'Hỏi trợ lý' }).click();
  await expect(otherTab.getByText('Khi ban tổ chức huỷ sự kiện')).toBeVisible();

  await panel.getByRole('button', { name: 'Thu nhỏ trợ lý' }).click();
  await page.getByRole('button', { name: 'Mở menu tài khoản', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Đăng xuất' }).click();
  await expect(page.getByRole('button', { name: 'Mở menu tài khoản', exact: true })).toBeHidden();
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('chatHistory')))).toEqual([]);
  await expect(otherTab.getByText('Khi ban tổ chức huỷ sự kiện')).toBeHidden();
});

test('đoạn chat quá 24 giờ hoặc hỏng thì không hiện lại', async ({ page }) => {
  const message = { id: 1, from: 'user', text: 'Câu hỏi hôm trước' };
  const saved = (hours: number) => JSON.stringify({ messages: [message], criteria: null, savedAt: Date.now() - hours * 3_600_000 });
  const panel = page.getByRole('dialog', { name: 'Trợ lý EventHub' });
  await page.goto('/');
  for (const [value, kept] of [[saved(23), true], [saved(25), false], ['{hỏng', false]] as const) {
    await page.evaluate(value => localStorage.setItem('chatHistory:v1', value), value);
    await page.reload();
    await page.getByRole('button', { name: 'Hỏi trợ lý' }).click();
    await expect(panel.getByText(kept ? message.text : 'Bạn muốn')).toBeVisible();
  }
});

test('bấm × bỏ từng điều kiện đang lọc và tìm lại ngay', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Hỏi trợ lý' }).click();
  const panel = page.getByRole('dialog', { name: 'Trợ lý EventHub' });
  const input = panel.getByLabel('Câu hỏi cho trợ lý');
  const filters = panel.getByRole('list', { name: 'Điều kiện đang lọc' });
  await input.fill('Sự kiện ở Cần Thơ dưới 1k');
  await input.press('Enter');
  await expect(filters.getByRole('button')).toHaveText(['Cần Thơ', 'tối đa 1.000 đ']);
  await filters.getByRole('button', { name: 'Bỏ điều kiện tối đa 1.000 đ' }).click();
  await expect(panel.getByText('Bỏ điều kiện: tối đa 1.000 đ')).toBeVisible();
  // Chỉ câu mới nhất còn dấu ×, câu trước chuyển về dạng chữ.
  await expect(filters).toHaveCount(1);
  await expect(filters.getByRole('button')).toHaveText(['Cần Thơ']);
  await expect(panel.getByText('Đang tìm: Cần Thơ · tối đa 1.000 đ')).toBeVisible();
});

test('chào trợ lý thì được chào lại kèm câu gợi ý', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Hỏi trợ lý' }).click();
  const panel = page.getByRole('dialog', { name: 'Trợ lý EventHub' });
  await panel.getByLabel('Câu hỏi cho trợ lý').fill('Chào bạn');
  await panel.getByLabel('Câu hỏi cho trợ lý').press('Enter');
  await expect(panel.getByText('Chào bạn! Mình giúp bạn')).toBeVisible();
  await panel.getByRole('list', { name: 'Hỏi tiếp' }).getByRole('button', { name: 'Có được hoàn tiền không?' }).click();
  await expect(panel.getByText('Khi ban tổ chức huỷ sự kiện')).toBeVisible();
});

test('điện thoại: khung phủ kín, không tự bật bàn phím, thu nhỏ vẫn giữ đoạn chat', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Hỏi trợ lý' }).click();
  const panel = page.getByRole('dialog', { name: 'Trợ lý EventHub' });
  const input = panel.getByLabel('Câu hỏi cho trợ lý');
  await expect.poll(() => panel.boundingBox()).toEqual({ x: 0, y: 0, width: 360, height: 640 });
  await expect(input).not.toBeFocused();
  await expect(page.locator('html')).toHaveCSS('overflow', 'hidden');
  await panel.getByRole('button', { name: 'Có được hoàn tiền không?' }).click();
  await expect(panel.getByText('Khi ban tổ chức huỷ sự kiện')).toBeVisible();
  await expect(input).not.toBeFocused();
  // Tab từ phần tử cuối quay về đầu khung, không chạy ra trang phía sau.
  await panel.getByRole('button', { name: 'Hỏi lại từ đầu' }).focus();
  await page.keyboard.press('Shift+Tab');
  expect(await panel.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await panel.getByRole('button', { name: 'Thu nhỏ trợ lý' }).click();
  await expect(panel).toBeHidden();
  await expect(page.locator('html')).not.toHaveCSS('overflow', 'hidden');
  await page.getByRole('button', { name: 'Hỏi trợ lý' }).click();
  await expect(panel.getByText('Khi ban tổ chức huỷ sự kiện')).toBeVisible();
});

test('đang chờ thì báo tiến độ, có kết quả thì các vé hiện đủ', async ({ page }) => {
  await page.route('**/api/chat', async route => {
    await new Promise(resolve => setTimeout(resolve, 4_000));
    await route.continue();
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Hỏi trợ lý' }).click();
  const panel = page.getByRole('dialog', { name: 'Trợ lý EventHub' });
  await panel.getByRole('button', { name: 'Âm nhạc' }).click();
  await expect(panel.getByText('Đang tìm…', { exact: true })).toBeVisible();
  await expect(panel.getByText('Vẫn đang tìm, chờ chút nhé…')).toBeVisible();
  await expect(panel.getByText(/sự kiện phù hợp/)).toBeVisible();
  await expect(panel.getByText(/ang tìm.*…/)).toBeHidden();
  await expect.poll(() => panel.locator('li:has(a[href^="/events/"])').evaluateAll(items =>
    items.length > 0 && items.every(item => getComputedStyle(item).opacity === '1'))).toBe(true);
});

test('gửi kèm sự kiện vừa xem khi hỏi tiếp, tải lại vẫn nhớ, có danh sách mới thì quên', async ({ page }) => {
  // Giả câu trả lời để không tốn hạn mức 10 câu/phút; phần server trả lời có trong test-chat.cjs.
  const event = (id: string) => ({ id, slug: null, title: `Sự kiện ${id}`, location: 'x', bannerUrl: null, category: 'OTHER',
    startTime: new Date(), endTime: new Date(), minPrice: 0, soldOut: false });
  const answers: Record<string, object> = {
    'đêm jazz thế nào': { events: [event('a')], total: 1 },
    'có hoàn tiền không': { events: [], total: 0 },
    'có gì ở Huế': { criteria: { location: 'Huế' }, events: [event('b'), event('c')], total: 2 },
  };
  const sent: Array<string | null> = [];
  await page.route('**/api/chat', route => {
    const { message, eventId } = route.request().postDataJSON();
    sent.push(eventId);
    return route.fulfill({ json: { reply: `Đáp: ${message}`, criteria: null, summary: '', filters: [], ...(answers[message] ?? answers['đêm jazz thế nào']) } });
  });
  const panel = page.getByRole('dialog', { name: 'Trợ lý EventHub' });
  const ask = async (text: string) => {
    await panel.getByLabel('Câu hỏi cho trợ lý').fill(text);
    await panel.getByLabel('Câu hỏi cho trợ lý').press('Enter');
    await expect(panel.getByText(`Đáp: ${text}`)).toBeVisible();
  };
  await page.goto('/');
  await page.getByRole('button', { name: 'Hỏi trợ lý' }).click();
  await ask('đêm jazz thế nào');
  await ask('có hoàn tiền không');
  await ask('còn vé không');
  await page.reload();
  await page.getByRole('button', { name: 'Hỏi trợ lý' }).click();
  await ask('có gì ở Huế');
  await ask('ở đâu thế');
  expect(sent).toEqual([null, 'a', 'a', 'a', null]);
});
