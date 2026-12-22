const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID, createHash } = require('node:crypto');
const { once } = require('node:events');
const { resolve } = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const SERVER_DIR = resolve(__dirname, '..');
process.env.TS_NODE_PROJECT = resolve(SERVER_DIR, 'tsconfig.json');
require('ts-node/register/transpile-only');
const { ensureDemoAccounts } = require(resolve(SERVER_DIR, 'prisma/demo-accounts'));
const { DEMO_ACCOUNTS } = require(resolve(SERVER_DIR, 'src/config/demo'));
const { maskEmails } = require(resolve(SERVER_DIR, 'src/middlewares/demoGuard'));

const port = 5083;
const base = `http://127.0.0.1:${port}/api`;
const refreshHashes = [];
const secret = randomUUID();
async function api(method, path, token, body, status = 200) {
  const headers = { connection: 'close' };
  if (token) headers.authorization = 'Bearer ' + token;
  if (body) headers['content-type'] = 'application/json';
  const response = await fetch(base + path, {
    method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
  const cookie = response.headers.get('set-cookie')?.match(/eh_rt=([^;]+)/);
  if (cookie) refreshHashes.push(createHash('sha256').update(cookie[1]).digest('hex'));
  const result = path.endsWith('/export') ? await response.text() : await response.json();
  assert.equal(response.status, status, `${method} ${path}: ${result.message ?? response.status}`);
  return result;
}

async function blocked(token, method, path, body = {}) {
  assert.equal((await api(method, path, token, body, 403)).code, 'DEMO_RESTRICTED');
}

async function withServer(enabled, run) {
  const health = () => fetch(base + '/health', { signal: AbortSignal.timeout(2000) }).catch(() => null);
  assert.equal(await health(), null, `Cổng ${port} đang được sử dụng`);
  const child = spawn(process.execPath, ['-r', 'ts-node/register/transpile-only', 'src/app.ts'], {
    cwd: SERVER_DIR, stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, DOTENV_CONFIG_PATH: '/dev/null', PORT: String(port), JWT_SECRET: secret,
      DEMO_LOGIN_ENABLED: String(enabled), RATE_LIMIT_STORE: 'memory', API_RATE_LIMIT_MAX: '100000',
      MAIL_DRIVER: 'log', MAIL_OUTBOX_DIR: '', NODE_ENV: 'development' },
  });
  const closed = once(child, 'close');
  try {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      assert.equal(child.exitCode, null, 'Server test đã thoát');
      const response = await health();
      if (response) await response.body.cancel();
      if (response?.ok) return await run();
      await sleep(200);
    }
    throw new Error('Server test chưa sẵn sàng');
  } finally {
    child.kill('SIGKILL');
    await closed;
  }
}

async function main() {
  const url = new URL(process.env.DATABASE_URL || 'file:///');
  assert.ok(url.protocol === 'mysql:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    && /^\/[^/]*(test|tmp|temp)[^/]*$/i.test(url.pathname) && !url.searchParams.has('socket'),
    'Chỉ chạy trên MySQL cục bộ có tên database chứa test/tmp/temp');
  const masked = maskEmails('a@test.net ab@test.net abc@test.net khach@EVENTHUB.DEMO');
  assert.equal(masked, 'a***@test.net a***@test.net ab***@test.net khach@EVENTHUB.DEMO');
  assert.equal(maskEmails(masked), masked);

  const db = new PrismaClient();
  const password = randomUUID();
  const hash = await bcrypt.hash(password, 4);
  const email = `thu-${randomUUID()}@example.com`;
  const realAdmin = `admin-${randomUUID()}@example.com`;
  const original = await db.user.findMany({ where: { email: { in: DEMO_ACCOUNTS.map(a => a.email) } } });
  const newEmails = DEMO_ACCOUNTS.filter(a => !original.some(u => u.email.toLowerCase() === a.email)).map(a => a.email);
  let group;
  try {
    const owner = await db.user.upsert({
      where: { email: 'organizer@eventhub.demo' }, update: {},
      create: { email: 'organizer@eventhub.demo', fullName: 'Chủ nhóm', role: 'ORGANIZER', password: hash },
    });
    // Nhóm tạm đứng đầu để seed không thay đổi thành viên hay sự kiện của nhóm có sẵn.
    group = await db.organization.create({ data: { name: 'Nhóm thử đăng nhập',
      members: { create: { userId: owner.id, role: 'OWNER', createdAt: new Date('1971-01-01') } } } });
    const organizationId = group.id;
    const first = await db.organizationMember.findFirst({ where: { userId: owner.id, role: 'OWNER' },
      orderBy: [{ createdAt: 'asc' }, { organizationId: 'asc' }] });
    assert.equal(first.organizationId, organizationId);
    await ensureDemoAccounts(db, hash);
    const customer = await db.user.findUniqueOrThrow({ where: { email: 'khach@eventhub.demo' } });
    await db.organizationMember.create({ data: { organizationId, userId: customer.id, role: 'MANAGER' } });
    const buyer = await db.user.create({ data: { email, password: hash, fullName: 'Người mua' } });
    await db.user.create({ data: { email: realAdmin, password: hash, fullName: 'Quản trị thật', role: 'ADMIN' } });

    const tokens = {};
    await withServer(true, async () => {
      const list = await api('GET', '/auth/demo-accounts');
      assert.deepEqual(list.data.map(a => a.key), ['customer', 'owner', 'manager', 'finance', 'checkin', 'admin']);
      for (const item of list.data) {
        assert.deepEqual(Object.keys(item).sort(), ['fullName', 'key']);
        assert.ok(!item.fullName.includes('@'));
      }
      await api('POST', '/auth/demo-login', null, { account: 'unknown' }, 400);
      const login = async account => (await api('POST', '/auth/demo-login', null, { account })).token;
      tokens.owner = await login('owner');
      const { event } = await api('POST', '/events', tokens.owner, {
        organizationId, title: 'Sự kiện thử đăng nhập', location: 'TP.HCM',
        startTime: new Date(Date.now() + 172800000), endTime: new Date(Date.now() + 180000000),
        ticketTypes: [{ name: 'Vé thường', price: 100000, totalQuantity: 10 }],
      }, 201);
      const path = '/events/' + event.id;
      // Sự kiện khách demo tạo phải vắng mặt ở mọi danh sách công khai.
      assert.equal(event.isSandbox, true);
      const seeded = await db.event.create({ data: { slug: 'mau-' + randomUUID(), title: 'Sự kiện thử đăng nhập mẫu', location: 'TP.HCM',
        category: 'MUSIC', startTime: new Date(Date.now() + 172800000), endTime: new Date(Date.now() + 180000000),
        organizerId: owner.id, organizationId } });
      const edit = { title: 'Đã đổi', location: 'TP.HCM', startTime: seeded.startTime, endTime: seeded.endTime };
      const refused = await api('PUT', '/events/' + seeded.id, tokens.owner, edit, 403);
      assert.match(refused.message, /Tài khoản demo chỉ sửa được/);
      await api('PUT', path, tokens.owner, { ...edit, title: 'Sự kiện thử đăng nhập' });
      const found = await api('GET', '/events?search=' + encodeURIComponent('Sự kiện thử đăng nhập'));
      assert.ok(found.data.some(e => e.id === seeded.id));
      assert.ok(!found.data.some(e => e.id === event.id));
      const highlights = (await api('GET', '/events/highlights')).data;
      assert.ok(!Object.values(highlights).flat().some(e => e.id === event.id));
      const mine = await api('GET', '/organizer/events?organizationId=' + organizationId, tokens.owner);
      assert.equal(mine.data.find(e => e.id === event.id).isSandbox, true);
      await db.event.delete({ where: { id: seeded.id } });
      const snapshot = () => db.organization.findUnique({ where: { id: organizationId }, include: {
        members: { orderBy: { userId: 'asc' } }, events: { include: { staff: true } },
      } });
      assert.equal((await ensureDemoAccounts(db, hash)).assigned, 1);
      const before = await snapshot();
      const repeat = await ensureDemoAccounts(db, hash);
      assert.equal(repeat.created, 0);
      assert.equal(repeat.assigned, 0);
      assert.deepEqual(await snapshot(), before);
      const roles = { owner: 'OWNER', manager: 'MANAGER', finance: 'FINANCE' };
      for (const { key, role, email } of DEMO_ACCOUNTS) {
        tokens[key] ??= await login(key);
        const { user } = await api('GET', '/auth/me', tokens[key]);
        assert.equal(user.role, role);
        assert.equal(user.email.toLowerCase(), email);
        assert.equal(user.isDemo, true);
        assert.equal(user.organizations.find(o => o.id === organizationId)?.role, roles[key]);
        if (key === 'checkin') assert.equal(user.isCheckInStaff, true);
      }

      for (const [method, route] of [
        ['POST', '/auth/change-password'], ['POST', '/auth/logout-all'], ['PATCH', '/auth/me'],
        ['DELETE', '/auth/me/avatar'], ['POST', path + '/broadcasts'], ['POST', path + '/cancel'],
        ['DELETE', path], ['POST', '/organizations/' + organizationId + '/members'], ['POST', path + '/staff'],
        ['PATCH', '/AuTh/Me/?x=1'], ['POST', path + '/CANCEL/'],
      ]) await blocked(tokens.owner, method, route);

      await api('POST', path + '/promo-codes', tokens.manager, { code: 'DEMO10', discountType: 'PERCENT', discountValue: 10 }, 201);
      const ticketTypeId = event.ticketTypes[0].id;
      const { order } = await api('POST', '/orders', tokens.customer, { ticketTypeId, quantity: 1 }, 201);
      const transfer = '/tickets/' + order.tickets[0].id + '/transfer';
      await blocked(tokens.customer, 'POST', transfer, { email });
      await blocked(tokens.customer, 'POST', transfer, { email: [] });
      const conflict = await api('POST', transfer, tokens.customer, { email: 'soatve@eventhub.demo' }, 409);
      assert.equal(conflict.code, 'NOT_CONFIRMED');

      await db.order.create({ data: { userId: buyer.id, status: 'CONFIRMED', totalAmount: 100000, subtotalAmount: 100000,
        tickets: { create: { ticketTypeId, qrCode: randomUUID() } } } });
      const guests = await api('GET', path + '/attendees', tokens.owner);
      assert.equal(guests.attendees[0].holderEmail, 'th***@example.com');
      assert.equal((await api('GET', path + '/broadcasts', tokens.owner)).canSend, true);
      assert.equal((await api('GET', path + '/broadcasts', tokens.finance)).canSend, false);
      const csv = await api('GET', path + '/attendees/export', tokens.owner);
      assert.ok(csv.includes('th***@example.com') && !csv.includes(email));

      const normal = async email => (await api('POST', '/auth/login', null, { email, password })).token;
      const token = await normal(email);
      await api('PATCH', '/auth/me', token, { fullName: 'Khách thử nghiệm' });
      const query = '/admin/users?search=' + encodeURIComponent(email);
      const users = await api('GET', '/admin/users', tokens.admin);
      for (const user of users.data) assert.match(user.email, /(?:\*\*\*@|@eventhub\.demo$)/i);
      assert.equal((await api('GET', query, tokens.admin)).pagination.total, 0);
      assert.equal((await api('GET', query, await normal(realAdmin))).data[0].email, email);
      for (const field of ['role', 'status']) await blocked(tokens.admin, 'PATCH', '/admin/users/' + buyer.id + '/' + field);
      await blocked(tokens.admin, 'POST', '/orders');
      const rejected = await api('POST', '/auth/register', null, {
        email: randomUUID() + '@EVENTHUB.demo', password, fullName: 'Khách mới',
      }, 400);
      assert.equal(rejected.message, 'Email này đã được sử dụng!');
    });
    await withServer(false, async () => {
      assert.deepEqual(await api('GET', '/auth/demo-accounts'), { data: [] });
      await api('POST', '/auth/demo-login', null, { account: 'owner' }, 404);
      await blocked(tokens.admin, 'POST', '/orders');
      assert.equal((await api('GET', '/auth/me', tokens.admin)).user.isDemo, true);
    });
    console.log('Đã kiểm tra đăng nhập demo, phân quyền và che email.');
  } finally {
    try {
      await db.refreshToken.deleteMany({ where: { tokenHash: { in: refreshHashes } } });
      if (group) {
        const orders = await db.order.findMany({ where: { tickets: { some: { ticketType: { event: { organizationId: group.id } } } } }, select: { id: true } });
        await db.order.deleteMany({ where: { id: { in: orders.map(o => o.id) } } });
        await db.event.deleteMany({ where: { organizationId: group.id } });
        await db.organization.delete({ where: { id: group.id } });
      }
      await db.user.deleteMany({ where: { email: { in: [...newEmails, email, realAdmin] } } });
    } finally {
      await db.$disconnect();
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
