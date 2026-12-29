/**
 * Test IP khách dùng cho rate limit (`CLIENT_IP_HEADER`, `ipKey`). Dựng `src/app.ts` ở cổng riêng,
 * giả làm Cloudflare bằng cách tự gửi header.
 */
const SERVER_DIR = require('path').resolve(__dirname, '..');
require('dotenv').config({ path: `${SERVER_DIR}/.env` });
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
require('ts-node').register({ transpileOnly: true });
const { ipKey } = require('../src/utils/clientIp');

let passed = 0;
let failed = 0;
async function check(name, run) {
  try { await run(); passed += 1; console.log(`  ✅ ${name}`); }
  catch (error) { failed += 1; console.log(`  ❌ ${name}: ${error.message}`); }
}

async function withServer(port, env, run) {
  const child = spawn(process.execPath, ['-r', 'ts-node/register/transpile-only', 'src/app.ts'], {
    cwd: SERVER_DIR, stdio: 'ignore',
    env: { ...process.env, PORT: String(port), TRUST_PROXY: '1', RATE_LIMIT_STORE: 'memory', API_RATE_LIMIT_MAX: '1000', ...env },
  });
  const get = (headers = {}) => fetch(`http://127.0.0.1:${port}/api/health`, { headers });
  const remaining = async headers => Number((await get(headers)).headers.get('ratelimit-remaining'));
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i += 1) {
      up = await get().then(res => res.ok, () => false);
      if (!up) await new Promise(resolve => setTimeout(resolve, 500));
    }
    assert.ok(up, 'server không lên sau 30s');
    await run(remaining, port);
  } finally {
    child.kill('SIGTERM');
  }
}

async function main() {
  await check('IPv4 giữ nguyên, IPv6 gộp theo /64', () => {
    for (const [ip, key] of [
      ['203.0.113.9', '203.0.113.9'], ['::ffff:203.0.113.9', '203.0.113.9'], [undefined, 'unknown'],
      ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'], ['2001:0DB8:1:2::9', '2001:db8:1:2::/64'],
      ['2001:db8::1', '2001:db8:0:0::/64'], ['::1', '0:0:0:0::/64'], ['2001:db8:1:3::1', '2001:db8:1:3::/64'],
      ['64:ff9b::1.2.3.4', '64:ff9b:0:0::/64'],
    ]) assert.equal(ipKey({ ip }), key, String(ip));
  });

  await withServer(5098, { CLIENT_IP_HEADER: 'cf-connecting-ip' }, async (remaining, port) => {
    await check('một khách đi qua nhiều máy trung gian vẫn chung một bộ đếm', async () => {
      const counts = [];
      for (const hop of ['10.0.0.1', '10.0.0.2', '10.0.0.3']) counts.push(await remaining({ 'CF-Connecting-IP': '203.0.113.1', 'X-Forwarded-For': `203.0.113.1, ${hop}` }));
      assert.deepEqual(counts, [999, 998, 997]);
    });
    await check('hai khách qua cùng máy trung gian có bộ đếm riêng', async () => {
      assert.equal(await remaining({ 'CF-Connecting-IP': '203.0.113.2', 'X-Forwarded-For': '203.0.113.2, 10.0.0.1' }), 999);
    });
    await check('tự khai X-Forwarded-For không có thêm lượt', async () => {
      assert.equal(await remaining({ 'CF-Connecting-IP': '203.0.113.2', 'X-Forwarded-For': '1.1.1.1, 203.0.113.2, 10.0.0.9' }), 998);
    });
    await check('header sai định dạng thì dùng IP theo TRUST_PROXY', async () => {
      assert.equal(await remaining({ 'CF-Connecting-IP': 'abc', 'X-Forwarded-For': '198.51.100.7' }), 999);
      assert.equal(await remaining({ 'X-Forwarded-For': '198.51.100.7' }), 998);
    });
    await check('đăng nhập sai 5 lần chỉ chặn đúng khách đó', async () => {
      const login = async (ip, hop) => (await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, 'X-Forwarded-For': `${ip}, ${hop}` },
        body: JSON.stringify({ email: 'khong-co@example.test', password: 'sai-mat-khau' }),
      })).status;
      for (let i = 0; i < 5; i += 1) assert.equal(await login('203.0.113.5', `10.0.0.${i}`), 401);
      assert.equal(await login('203.0.113.5', '10.0.0.9'), 429);
      assert.equal(await login('203.0.113.6', '10.0.0.9'), 401);
    });
  });

  await withServer(5099, { CLIENT_IP_HEADER: '' }, async remaining => {
    await check('không đặt CLIENT_IP_HEADER thì bỏ qua header khách tự gửi', async () => {
      assert.equal(await remaining({ 'CF-Connecting-IP': '203.0.113.8', 'X-Forwarded-For': '198.51.100.8' }), 999);
      assert.equal(await remaining({ 'CF-Connecting-IP': '203.0.113.9', 'X-Forwarded-For': '198.51.100.8' }), 998);
    });
  });

  console.log(`\nKết quả: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch(error => { console.error(error); process.exit(1); });
