const SERVER_DIR = require('path').resolve(__dirname, '..'); // file test nằm trong server/tests/
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { PrismaClient } = require('@prisma/client');

const PORT = 5081;
const ALLOWED_ORIGIN = 'http://localhost:5173';
const email = `refresh-${randomUUID()}@example.com`;
const password = 'refresh-test12345';

function api(path, { body, cookie, token, origin, method = 'POST' } = {}) {
  const headers = { connection: 'close' };
  if (body) headers['content-type'] = 'application/json';
  if (cookie) headers.cookie = cookie;
  if (token) headers.authorization = `Bearer ${token}`;
  if (origin) headers.origin = origin;
  return fetch(`http://127.0.0.1:${PORT}/api${path}`, {
    method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(5000),
  });
}

async function expectStatus(response, status) {
  const body = status === 204 && response.status === 204 ? undefined : await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
}

function refreshCookie(response) {
  const header = response.headers.get('set-cookie');
  assert.match(header ?? '', /^eh_rt=[A-Za-z0-9_-]{43};/);
  return header.split(';', 1)[0];
}

function assertCleared(response) {
  assert.match(response.headers.get('set-cookie') ?? '', /^eh_rt=;\s*Max-Age=0;/i);
}

function rotate(cookie, origin) {
  return api('/auth/refresh', { cookie, origin });
}

async function login(currentPassword) {
  const response = await api('/auth/login', { body: { email, password: currentPassword } });
  const { token } = await expectStatus(response, 200);
  assert.ok(token);
  const cookie = refreshCookie(response);
  const header = response.headers.get('set-cookie');
  assert.match(header, /;\s*HttpOnly(?:;|$)/i);
  assert.match(header, /;\s*SameSite=Strict(?:;|$)/i);
  assert.match(header, /;\s*Path=\/api\/auth(?:;|$)/i);
  return { token, cookie };
}

async function test(prisma) {
  const registered = await api('/auth/register', { body: { email, password, fullName: 'Refresh Test' } });
  const { user } = await expectStatus(registered, 201);
  const me = (token) => api('/auth/me', { method: 'GET', token });
  const assertRejectedToken = async (token) => {
    const body = await expectStatus(await me(token), 403);
    assert.match(body.message, /token/i);
  };
  const assertExpiredSession = async (cookie) => {
    const res = await rotate(cookie);
    await expectStatus(res, 401);
    assertCleared(res);
  };

  const missing = await expectStatus(await rotate(), 401);
  assert.equal(missing.message, 'Phiên đăng nhập đã hết, vui lòng đăng nhập lại!');

  const initial = await login(password);
  await expectStatus(await me(initial.token), 200);
  await sleep(3100);
  await assertRejectedToken(initial.token);
  const renewed = await rotate(initial.cookie);
  const { token } = await expectStatus(renewed, 200);
  await expectStatus(await me(token), 200);
  const renewedCookie = refreshCookie(renewed);
  assert.notEqual(renewedCookie, initial.cookie);

  const responses = await Promise.all(Array.from({ length: 10 }, () => rotate(renewedCookie)));
  const winners = responses.filter((res) => res.status === 200);
  assert.equal(winners.length, 1);
  const [winner] = winners;
  await expectStatus(winner, 200);
  for (const res of responses.filter((res) => res !== winner)) {
    assert.equal((await expectStatus(res, 409)).code, 'REFRESH_RACE');
    assert.equal(res.headers.has('set-cookie'), false);
  }
  const afterRace = await rotate(refreshCookie(winner));
  await expectStatus(afterRace, 200);
  const latest = refreshCookie(afterRace);

  await sleep(2100);
  await assertExpiredSession(renewedCookie);
  await assertExpiredSession(latest);

  const beforeChange = await login(password);
  const newPassword = 'refresh-test67890';
  const changed = await api('/auth/change-password', {
    token: beforeChange.token, body: { currentPassword: password, newPassword },
  });
  assert.ok((await expectStatus(changed, 200)).token);
  const changedCookie = refreshCookie(changed);
  await assertExpiredSession(beforeChange.cookie);
  const afterChange = await rotate(changedCookie);
  await expectStatus(afterChange, 200);
  const currentCookie = refreshCookie(afterChange);

  await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
  try {
    const locked = await expectStatus(await rotate(currentCookie), 403);
    assert.equal(locked.message, 'Tài khoản đã bị khoá!');
  } finally {
    await prisma.user.update({ where: { id: user.id }, data: { isActive: true } });
  }

  const loggedOut = await api('/auth/logout', { cookie: currentCookie });
  await expectStatus(loggedOut, 204);
  assertCleared(loggedOut);
  await assertExpiredSession(currentCookie);
  await expectStatus(await api('/auth/logout'), 204);

  const secondDevice = await login(newPassword);
  const fresh = await login(newPassword);
  const all = await api('/auth/logout-all', { token: fresh.token, cookie: fresh.cookie });
  await expectStatus(all, 200);
  assertCleared(all);
  await assertRejectedToken(fresh.token);
  await assertExpiredSession(fresh.cookie);
  await assertExpiredSession(secondDevice.cookie);

  const forCors = await login(newPassword);
  await expectStatus(await rotate(forCors.cookie, 'https://evil.example'), 403);
  const cors = await rotate(forCors.cookie, ALLOWED_ORIGIN);
  await expectStatus(cors, 200);
  assert.equal(cors.headers.get('access-control-allow-origin'), ALLOWED_ORIGIN);
  assert.equal(cors.headers.get('access-control-allow-credentials'), 'true');
  console.log('✅ Refresh token, xoay vòng, thu hồi phiên và CORS');
}

async function main() {
  const url = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL);
  assert.ok(url && /test|tmp|temp/i.test(url.pathname),
    'Cần DATABASE_URL trỏ tới database tạm có tên chứa test/tmp/temp');
  assert.ok(process.env.JWT_SECRET, 'Cần đặt JWT_SECRET trong môi trường test');

  const health = () => api('/health', { method: 'GET' }).catch(() => null);
  const existing = await health();
  if (existing) await existing.body.cancel();
  assert.equal(existing, null, `Cổng ${PORT} đang được sử dụng`);

  const built = existsSync(join(SERVER_DIR, 'dist/app.js'));
  const args = built ? ['dist/app.js'] : ['-r', 'ts-node/register/transpile-only', 'src/app.ts'];
  const prisma = new PrismaClient();
  const child = spawn(process.execPath, args, {
    cwd: SERVER_DIR,
    // Bỏ stdout của server con (log query Prisma ở development rất dài), giữ stderr để thấy lỗi.
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      PORT: String(PORT),
      DOTENV_CONFIG_PATH: '/dev/null',
      RATE_LIMIT_PREFIX: `rttest:${randomUUID()}:`,
      ACCESS_TOKEN_TTL: '3s',
      REFRESH_REUSE_GRACE_SECONDS: '2',
      API_RATE_LIMIT_MAX: '100000',
      CORS_ORIGINS: ALLOWED_ORIGIN,
      MAIL_DRIVER: 'log',
      MAIL_OUTBOX_DIR: '',
    },
  });
  const closed = once(child, 'close').catch((error) => {
    console.error(error);
    return [1];
  });
  try {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      assert.ok(child.pid && child.exitCode === null && child.signalCode === null,
        'Server test đã thoát khi khởi động');
      const response = await health();
      if (response) {
        await response.body.cancel();
        if (response.ok) {
          await test(prisma);
          return;
        }
      }
      await sleep(200);
    }
    throw new Error('Server test chưa sẵn sàng sau 30 giây');
  } finally {
    child.kill('SIGKILL');
    await closed;
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
