import { expect, test, type Page } from '@playwright/test';
import { customer, password } from './helpers';

async function loginWithForm(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(customer);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Mở menu tài khoản', exact: true })).toBeVisible();
}

test('tự gia hạn khi access token hết hạn', async ({ page }) => {
  await loginWithForm(page);
  await page.evaluate(() => localStorage.setItem('token', 'het-han'));

  const response = page.waitForResponse(response =>
    response.url().endsWith('/auth/refresh') && response.status() === 200);
  await page.goto('/my-orders');
  const { token } = await (await response).json();
  await expect(page).toHaveURL(/\/my-orders$/);
  await expect(page.getByRole('heading', { name: 'Vé của tôi', exact: true })).toBeVisible();
  expect(token).toEqual(expect.any(String));
  expect(token).not.toBe('het-han');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('token'))).toBe(token);
});

test('đăng xuất thu hồi phiên hiện tại', async ({ page }) => {
  await loginWithForm(page);
  await page.getByRole('button', { name: 'Mở menu tài khoản', exact: true }).click();
  const response = page.waitForResponse(response =>
    response.url().endsWith('/auth/logout') && response.request().method() === 'POST');
  await page.getByRole('menuitem', { name: 'Đăng xuất', exact: true }).click();
  expect((await response).status()).toBe(204);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('token'))).toBeNull();

  await page.evaluate(() => localStorage.setItem('token', 'het-han'));
  await page.goto('/my-orders');
  await expect(page).toHaveURL(url => url.pathname === '/login');
});

test('đăng xuất khỏi mọi thiết bị thu hồi cả hai phiên', async ({ browser, baseURL }) => {
  const first = await browser.newContext({ baseURL });
  const second = await browser.newContext({ baseURL });
  try {
    const pageA = await first.newPage();
    const pageB = await second.newPage();
    await loginWithForm(pageA);
    await loginWithForm(pageB);
    await pageB.goto('/my-orders');
    await expect(pageB.getByRole('heading', { name: 'Vé của tôi', exact: true })).toBeVisible();

    await pageA.goto('/profile');
    await pageA.getByRole('button', { name: 'Đăng xuất khỏi mọi thiết bị', exact: true }).click();
    await pageA.getByRole('dialog').getByRole('button', { name: 'Đăng xuất khỏi mọi thiết bị', exact: true }).click();
    await expect(pageA).toHaveURL(url => url.pathname === '/login');

    await pageB.reload();
    await expect(pageB).toHaveURL(url => url.pathname === '/login');
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});
