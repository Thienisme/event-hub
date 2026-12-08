const SERVER_DIR = require('path').resolve(__dirname, '..'); // file test nằm trong server/tests/
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const Redis = require('ioredis');

const runId = randomUUID();
const prefix = `rltest:${runId}:`;
const children = new Map();
const ports = [5071, 5072, 5073];

function api(port, path, options = {}) {
  return fetch(`http://127.0.0.1:${port}/api${path}`, {
    ...options,
    headers: { connection: 'close', ...options.headers },
    signal: AbortSignal.timeout(1900),
  });
}

async function startServer(port, redisDown = false) {
  const env = {
    ...process.env,
    PORT: String(port),
    DOTENV_CONFIG_PATH: '/dev/null',
    RATE_LIMIT_STORE: 'redis',
    RATE_LIMIT_PREFIX: prefix,
    API_RATE_LIMIT_MAX: '100',
  };
  if (redisDown) {
    delete env.REDIS_URL;
    env.REDIS_HOST = '127.0.0.1';
    env.REDIS_PORT = '6399';
  }

  const built = existsSync(join(SERVER_DIR, 'dist/app.js'));
  const command = built ? process.execPath : 'npx';
  const args = built ? ['dist/app.js'] : ['--no-install', 'ts-node', '--transpile-only', 'src/app.ts'];
  const child = spawn(command, args, { cwd: SERVER_DIR, env, stdio: 'inherit', detached: true });
  const state = { child, error: null, closed: false };
  state.done = new Promise((resolve) => {
    child.once('error', (error) => { state.error = error; });
    child.once('close', () => {
      state.closed = true;
      resolve();
    });
  });
  children.set(port, state);

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (state.error) throw state.error;
    assert.equal(state.closed, false, `Server cổng ${port} đã thoát khi khởi động`);
    const res = await api(port, '/health').catch(() => null);
    if (res) {
      await res.body.cancel();
      if (res.ok) return;
    }
    await sleep(200);
  }
  throw new Error(`Server cổng ${port} chưa sẵn sàng sau 30 giây`);
}

async function stopServer(port) {
  const state = children.get(port);
  if (!state) return;
  // Dừng cả nhóm vì npx có thể sinh thêm tiến trình Node.
  if (!state.closed && state.child.pid) {
    try {
      process.kill(-state.child.pid, 'SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
  await state.done;
  children.delete(port);
}

async function assertLogin(port, status) {
  const started = performance.now();
  const res = await api(port, '/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `rl-${runId}@example.com`, password: 'incorrect123' }),
  });
  const body = await res.json();
  assert.ok(performance.now() - started < 2000, `Đăng nhập ở cổng ${port} mất từ 2 giây`);
  assert.equal(res.status, status, `Đăng nhập ở cổng ${port}: ${JSON.stringify(body)}`);
  assert.equal(typeof body.message, 'string');
}

async function test() {
  const databaseUrl = process.env.DATABASE_URL;
  assert.ok(databaseUrl && /test|tmp|temp/i.test(new URL(databaseUrl).pathname),
    'Cần DATABASE_URL trỏ tới database tạm có tên chứa test/tmp/temp');
  assert.ok(process.env.JWT_SECRET, 'Cần đặt JWT_SECRET trong môi trường test');

  // Kiểm tra cổng trước để tránh gửi request vào server đã chạy sẵn.
  for (const port of ports) {
    const res = await api(port, '/health').catch(() => null);
    if (res) await res.body.cancel();
    assert.equal(res, null, `Cổng ${port} đang được sử dụng`);
  }

  const redisOptions = { lazyConnect: true, connectTimeout: 1000, commandTimeout: 1000, retryStrategy: () => null };
  const redis = process.env.REDIS_URL
    ? new Redis(process.env.REDIS_URL, redisOptions)
    : new Redis({
      ...redisOptions,
      host: process.env.REDIS_HOST || '127.0.0.1',
      port: Number(process.env.REDIS_PORT) || 6379,
    });

  try {
    await redis.connect();
    await startServer(5071);
    await startServer(5072);
    for (let attempt = 0; attempt < 5; attempt++) {
      await assertLogin(ports[attempt % 2], 401);
    }
    await assertLogin(5072, 429);
    console.log('✅ Hai instance dùng chung hạn mức đăng nhập');

    let cursor = '0';
    const authKeys = [];
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}auth:*`);
      cursor = next;
      authKeys.push(...keys);
    } while (cursor !== '0');
    assert.ok(authKeys.length > 0, 'Thiếu khoá auth trong Redis');
    for (const key of authKeys) {
      const ttl = await redis.pttl(key);
      assert.ok(ttl > 0 && ttl <= 60_000, `PTTL ngoài cửa sổ 1 phút: ${ttl}`);
    }
    console.log('✅ Khoá đăng nhập có TTL');

    await stopServer(5071);
    await startServer(5071);
    await assertLogin(5071, 429);
    console.log('✅ Bộ đếm vẫn còn sau khi khởi động lại');

    await startServer(5073, true);
    for (let attempt = 0; attempt < 5; attempt++) {
      await assertLogin(5073, 401);
    }
    await assertLogin(5073, 429);
    console.log('✅ Redis mất kết nối, RAM vẫn giới hạn và trả lời dưới 2 giây');

    const res = await api(5071, '/events');
    await res.body.cancel();
    assert.equal(res.status, 200);
    for (const header of ['ratelimit-limit', 'ratelimit-remaining', 'ratelimit-reset']) {
      assert.ok(res.headers.has(header), `Thiếu header ${header}`);
    }
    console.log('✅ API sự kiện vẫn trả về header RateLimit-*');
  } finally {
    redis.disconnect();
    await Promise.all(ports.map(stopServer));
  }
}

test().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
