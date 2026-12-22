import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/events?*', route => route.fulfill({ json: { data: [] } }));
});

test('hiện các vai trò demo có sẵn trên màn hình nhỏ', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const keys = ['customer', 'owner', 'manager', 'finance', 'checkin', 'admin'];
  await page.route('**/auth/demo-accounts', route => route.fulfill({
    json: { data: keys.map(key => ({ key, fullName: 'Tài khoản demo' })) },
  }));
  await page.goto('/login');
  const panel = page.getByRole('region', { name: 'Dùng thử nhanh' });
  await expect(panel.getByRole('button')).toHaveCount(6);
  await expect(panel.getByRole('button', { name: /Quản trị.*Chỉ xem/ })).toBeVisible();
  await expect(page.getByText('hoặc đăng nhập bằng tài khoản của bạn')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('ẩn cả khối demo và đường phân cách khi danh sách rỗng', async ({ page }) => {
  await page.route('**/auth/demo-accounts', route => route.fulfill({ json: { data: [] } }));
  const loaded = page.waitForResponse('**/auth/demo-accounts');
  await page.goto('/login');
  await (await loaded).finished();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await expect(page.getByText('Dùng thử nhanh')).toHaveCount(0);
  await expect(page.getByText('hoặc đăng nhập bằng tài khoản của bạn')).toHaveCount(0);
});
