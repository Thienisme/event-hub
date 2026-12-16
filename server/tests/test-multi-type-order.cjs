/**
 * Chạy với server dùng cùng MySQL tạm, Redis, thanh toán giả lập và hạn mức
 * mặc định 100 vé/tài khoản/sự kiện. Dùng: npm run test:multi-type-order.
 */
const database = new URL(process.env.DATABASE_URL || 'mysql://invalid/');
const API = process.env.BASE_URL || 'http://localhost:5000/api';
const localHosts = ['localhost', '127.0.0.1', '[::1]'];
if (!localHosts.includes(database.hostname) || !/(test|tmp|temp)/i.test(database.pathname)
    || !localHosts.includes(new URL(API).hostname)) {
  throw new Error('Cần server cục bộ và DATABASE_URL cục bộ với tên database chứa test/tmp/temp.');
}

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const prisma = new PrismaClient();
const groups = require('./organization-fixtures.cjs').organizationFixtures(prisma);
const userIds = [];
const eventIds = [];
const password = 'MatKhau123!';
const day = 86_400_000;

async function request(method, path, token, data) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: res.status, body: await res.json() };
}

function expectStatus(result, status) {
  assert.equal(result.status, status, JSON.stringify(result.body));
  return result.body;
}

async function createUser(role) {
  const email = `multi-type-${randomUUID()}@test.local`;
  const { id } = await prisma.user.create({
    data: { email, password: await bcrypt.hash(password, 4), fullName: 'Thử đặt nhiều loại vé', role },
  });
  userIds.push(id);
  const login = expectStatus(await request('POST', '/auth/login', null, { email, password }), 200);
  assert.ok(login.token);
  return { id, token: login.token };
}

async function createEvent(organizerId, stock) {
  const event = await prisma.event.create({
    data: {
      slug: `multi-type-${randomUUID()}`, title: 'Thử đặt nhiều loại vé', location: 'HN', organizerId,
      organizationId: await groups.idFor(organizerId),
      startTime: new Date(Date.now() + day), endTime: new Date(Date.now() + 2 * day),
      ticketTypes: {
        create: [['Phổ thông', 100000], ['VIP', 250000]].map(([name, price]) => ({
          name, price, totalQuantity: stock, availableQuantity: stock,
        })),
      },
    },
    include: { ticketTypes: true },
  });
  eventIds.push(event.id);
  const regular = event.ticketTypes.find(type => type.name === 'Phổ thông');
  const vip = event.ticketTypes.find(type => type.name === 'VIP');
  return { id: event.id, regular, vip };
}

const item = (type, quantity) => ({ ticketTypeId: type.id, quantity });
const book = (buyer, data) => request('POST', '/orders', buyer.token, data);
const orderAction = (buyer, id, action) => request('POST', `/orders/${id}/${action}`, buyer.token);
const stock = async type => (await prisma.ticketType.findUniqueOrThrow({ where: { id: type.id } })).availableQuantity;
const stocks = event => Promise.all([stock(event.regular), stock(event.vip)]);

function checkAmounts(order, subtotal, discount, total) {
  assert.deepEqual(
    [order.subtotalAmount, order.discountAmount, order.totalAmount].map(Number),
    [subtotal, discount, total],
  );
}

async function main() {
  const owner = await createUser('ORGANIZER');
  const buyer = await createUser('CUSTOMER');
  const event = await createEvent(owner.id, 10);
  const other = await createEvent(owner.id, 100);
  const { regular, vip } = event;
  const items = [item(regular, 2), item(vip, 1)];

  const { order } = expectStatus(await book(buyer, { items }), 201);
  assert.deepEqual(order.tickets.map(ticket => ticket.ticketTypeId).sort(), [regular.id, regular.id, vip.id].sort());
  checkAmounts(order, 450000, 0, 450000);
  assert.deepEqual(await stocks(event), [8, 9]);

  // Loại hết vé đứng sau theo thứ tự khoá để chắc chắn kiểm tra rollback.
  const [first, last] = [regular, vip].sort((a, b) => a.id.localeCompare(b.id));
  const shortage = expectStatus(await book(buyer, { items: [item(last, 10), item(first, 1)] }), 400);
  assert.equal(shortage.message, `Rất tiếc, loại vé "${last.name}" chỉ còn lại ${await stock(last)} vé!`);
  assert.deepEqual(await stocks(event), [8, 9]);

  const duplicate = expectStatus(await book(buyer, { items: [item(regular, 1), item(regular, 1)] }), 400);
  assert.equal(duplicate.message, 'Mỗi loại vé chỉ được chọn một lần trong đơn!');
  const mixed = expectStatus(await book(buyer, { items: [item(regular, 1), item(other.vip, 1)] }), 400);
  assert.equal(mixed.message, 'Các loại vé trong một đơn phải cùng một sự kiện!');
  expectStatus(await book(buyer, { items, ...item(regular, 1) }), 400);
  const aboveOrderLimit = expectStatus(await book(buyer, { items: [item(regular, 50), item(vip, 51)] }), 400);
  assert.match(aboveOrderLimit.message, /không được vượt quá 100/);

  const legacy = expectStatus(await book(buyer, item(other.regular, 99)), 201).order;
  assert.equal(legacy.tickets.length, 99);
  const aboveUserLimit = expectStatus(
    await book(buyer, { items: [item(other.regular, 1), item(other.vip, 1)] }), 400,
  );
  assert.match(aboveUserLimit.message, /tài khoản.*100.*99/);
  assert.deepEqual(await stocks(other), [1, 100]);

  assert.equal(expectStatus(await orderAction(buyer, order.id, 'cancel'), 200).order.status, 'CANCELLED');
  assert.deepEqual(await stocks(event), [10, 10]);

  const code = 'MULTI10';
  const promo = expectStatus(await request('POST', `/events/${event.id}/promo-codes`, owner.token, {
    code, discountType: 'PERCENT', discountValue: 10, maxUses: 1,
  }), 201).data;
  const preview = expectStatus(await request('POST', '/promo-codes/preview', buyer.token, { items, code }), 200).data;
  checkAmounts(preview, 450000, 45000, 405000);
  const legacyPreview = expectStatus(await request('POST', '/promo-codes/preview', buyer.token, {
    ...item(regular, 1), code,
  }), 200).data;
  checkAmounts(legacyPreview, 100000, 10000, 90000);
  const discounted = expectStatus(await book(buyer, { items, promoCode: code }), 201).order;
  checkAmounts(discounted, 450000, 45000, 405000);
  assert.equal(discounted.promoCodeId, promo.id);
  assert.equal((await prisma.promoCode.findUniqueOrThrow({ where: { id: promo.id } })).usedCount, 1);

  const race = await createEvent(owner.id, 3);
  const racer = await createUser('CUSTOMER');
  const pair = [item(race.regular, 1), item(race.vip, 1)];
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    book(racer, { items: i % 2 === 0 ? pair : [...pair].reverse() })
  ));
  assert.equal(results.filter(result => result.status === 201).length, 3, JSON.stringify(results));
  assert.ok(results.every(result => [201, 400].includes(result.status)), JSON.stringify(results));
  assert.deepEqual(await stocks(race), [0, 0]);

  const confirmed = expectStatus(await book(buyer, { items }), 201).order;
  assert.equal(expectStatus(await orderAction(buyer, confirmed.id, 'confirm'), 200).order.status, 'CONFIRMED');
  const dashboard = expectStatus(await request('GET', `/organizer/dashboard?eventId=${event.id}`, owner.token), 200).data;
  const revenueByType = new Map(dashboard.ticketTypes.map(row => [row.id, row.revenue]));
  assert.equal(revenueByType.get(regular.id), 200000);
  assert.equal(revenueByType.get(vip.id), 250000);

  console.log('✅ Đặt vé nhiều loại, rollback, hạn mức, huỷ đơn, mã giảm giá, tranh chấp và dashboard');
}

async function cleanup() {
  try {
    await prisma.$transaction([
      prisma.order.deleteMany({ where: { userId: { in: userIds } } }),
      prisma.event.deleteMany({ where: { id: { in: eventIds } } }),
      prisma.user.deleteMany({ where: { id: { in: userIds } } }),
    ]);
    await groups.cleanup();
  } finally {
    await prisma.$disconnect();
  }
}

main().finally(cleanup).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
