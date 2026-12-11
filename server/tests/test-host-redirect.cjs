/**
 * Test chuyển hướng tên miền cũ (`REDIRECT_HOSTS`) sang `APP_PUBLIC_URL`.
 *
 *   1. Unit: middleware gắn vào một app Express nhỏ, không cần database.
 *   2. Integration: dựng `src/app.ts` ở cổng riêng với host giả, kiểm tra trang
 *      giao diện được 301, còn `/api` (IPN thanh toán, health check) thì không.
 *
 * Gửi header `Host` bằng `http.request` vì `fetch` của Node không cho tự đặt Host.
 */
const SERVER_DIR = require('path').resolve(__dirname, '..'); // file test nằm trong server/tests/
require('dotenv').config();
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const G = '\u001b[32m';
const R = '\u001b[31m';
const D = '\u001b[2m';
const X = '\u001b[0m';

let passed = 0;
let failed = 0;
function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log(`  ${G}✅${X} ${name}${detail ? ` ${D}— ${detail}${X}` : ''}`);
  } else {
    failed += 1;
    console.log(`  ${R}❌${X} ${name}${detail ? ` ${D}— ${detail}${X}` : ''}`);
  }
}

function request(port, { host, method = 'GET', pathname = '/' }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, method, path: pathname, headers: { Host: host } },
      (res) => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location || null }));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

const OLD = 'old-host.test';
const NEW = 'https://new-host.test';

async function unit() {
  console.log(`\n${D}[1] Unit — createHostRedirect${X}`);
  require('ts-node').register({ transpileOnly: true });
  const express = require('express');
  const { createHostRedirect, parseRedirectHosts } = require('../src/utils/hostRedirect');

  check('REDIRECT_HOSTS trống -> tắt', createHostRedirect('', NEW) === null && createHostRedirect(undefined, NEW) === null);
  check('thiếu APP_PUBLIC_URL -> tắt', createHostRedirect(OLD, '') === null);
  check('host đích trùng host nguồn -> tắt (không chuyển vòng)', createHostRedirect('new-host.test', NEW) === null);
  check(
    'tách danh sách host, trim, chữ thường',
    JSON.stringify(parseRedirectHosts(' A.test , b.TEST ,')) === JSON.stringify(['a.test', 'b.test'])
  );

  const app = express();
  app.use(createHostRedirect(`${OLD}, other.test`, NEW));
  app.all('*', (req, res) => res.status(200).send('ok'));
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const page = await request(port, { host: OLD, pathname: '/events/abc?ref=mail' });
    check('trang giao diện ở host cũ -> 301 giữ đường dẫn và query', page.status === 301 && page.location === `${NEW}/events/abc?ref=mail`, `${page.status} ${page.location}`);

    const upper = await request(port, { host: 'OLD-HOST.test:443', pathname: '/' });
    check('host viết hoa, kèm cổng vẫn khớp', upper.status === 301 && upper.location === `${NEW}/`, `${upper.status} ${upper.location}`);

    const api = await request(port, { host: OLD, pathname: '/api/health' });
    check('/api/* ở host cũ -> KHÔNG chuyển hướng', api.status === 200, `${api.status}`);

    const ipn = await request(port, { host: OLD, method: 'POST', pathname: '/api/payments/momo/ipn' });
    check('IPN POST ở host cũ -> KHÔNG chuyển hướng', ipn.status === 200, `${ipn.status}`);

    const post = await request(port, { host: OLD, method: 'POST', pathname: '/something' });
    check('POST ngoài /api -> KHÔNG chuyển hướng (301 làm mất body)', post.status === 200, `${post.status}`);

    const head = await request(port, { host: OLD, method: 'HEAD', pathname: '/' });
    check('HEAD ở host cũ -> 301', head.status === 301, `${head.status}`);

    const fresh = await request(port, { host: 'new-host.test', pathname: '/events/abc' });
    check('host mới -> KHÔNG chuyển hướng', fresh.status === 200, `${fresh.status}`);

    const other = await request(port, { host: 'localhost', pathname: '/' });
    check('host không có trong danh sách -> KHÔNG chuyển hướng', other.status === 200, `${other.status}`);

    const sneaky = await request(port, { host: OLD, pathname: '//evil.example/x' });
    check(
      'đường dẫn "//evil.example" vẫn ở trên host mới (không open redirect)',
      sneaky.status === 301 && new URL(sneaky.location).host === 'new-host.test',
      `${sneaky.location}`
    );
  } finally {
    server.close();
  }
}

async function integration() {
  console.log(`\n${D}[2] Integration — src/app.ts với REDIRECT_HOSTS${X}`);
  const port = 5097;
  const child = spawn(process.execPath, ['-r', 'ts-node/register/transpile-only', path.join(SERVER_DIR, 'src/app.ts')], {
    cwd: SERVER_DIR,
    env: { ...process.env, PORT: String(port), REDIRECT_HOSTS: OLD, APP_PUBLIC_URL: NEW },
    stdio: 'ignore',
  });
  try {
    let up = false;
    for (let i = 0; i < 60; i += 1) {
      const res = await request(port, { host: 'localhost', pathname: '/api/health' }).catch(() => null);
      if (res && res.status === 200) {
        up = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    check('dựng được server với REDIRECT_HOSTS', up, up ? '' : 'timeout 30s');
    if (!up) return;

    const page = await request(port, { host: OLD, pathname: '/forgot-password' });
    check('app.ts: /forgot-password ở host cũ -> 301 sang APP_PUBLIC_URL', page.status === 301 && page.location === `${NEW}/forgot-password`, `${page.status} ${page.location}`);

    const health = await request(port, { host: OLD, pathname: '/api/health' });
    check('app.ts: /api/health ở host cũ vẫn 200 (UptimeRobot, keepalive)', health.status === 200, `${health.status}`);
  } finally {
    child.kill('SIGTERM');
  }
}

async function main() {
  console.log(`\n${D}Test chuyển hướng tên miền cũ${X}`);
  await unit();
  await integration();
  console.log(`\nKết quả: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
