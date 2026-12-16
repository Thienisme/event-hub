/** Kiểm thử với database tạm, thanh toán MOCK, MAIL_DRIVER=log và outbox dùng chung. */
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const API = process.env.BASE_URL || 'http://localhost:5000/api';
const outbox = process.env.MAIL_OUTBOX_DIR;
const database = new URL(process.env.DATABASE_URL || 'mysql://invalid/');
const local = ['localhost', '127.0.0.1', '[::1]'];
assert.ok(local.includes(database.hostname) && /test|tmp|temp/i.test(database.pathname),
  'Cần DATABASE_URL cục bộ có tên database chứa test/tmp/temp.');
assert.ok(local.includes(new URL(API).hostname), 'Chỉ gọi API kiểm thử cục bộ.');
assert.ok(outbox, 'Cần MAIL_OUTBOX_DIR dùng chung với server.');

const prisma = new PrismaClient();
const groups = require('./organization-fixtures.cjs').organizationFixtures(prisma);
const stamp = randomUUID();
const password = 'MatKhauDaiHon8KyTu';
const day = 86_400_000;
const users = [];
const events = [];
const reason = 'Sự kiện dời lịch <script>alert(1)</script>\nMong quý khách thông cảm.';

async function request(method, endpoint, user, body) {
  const res = await fetch(`${API}${endpoint}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(user && { Authorization: `Bearer ${user.token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

async function expect(status, ...args) {
  const result = await request(...args);
  assert.equal(result.status, status, `${args[0]} ${args[1]} → ${JSON.stringify(result.data)}`);
  return result.data;
}

async function createUser(tag, role) {
  const user = await prisma.user.create({
    data: {
      email: `cancel-${tag}-${stamp}@test.local`, password: await bcrypt.hash(password, 4), role, fullName: tag,
    },
  });
  users.push(user.id);
  const { token } = await expect(200, 'POST', '/auth/login', null, { email: user.email, password });
  return { ...user, token };
}

async function createEvent(owner, tag, ended = false) {
  const event = await prisma.event.create({
    data: {
      slug: `cancel-${tag}-${stamp}`, title: `Huỷ sự kiện <thử> ${tag} ${stamp}`, location: 'Hà Nội',
      startTime: new Date(Date.now() + (ended ? -2 : 1) * day),
      endTime: new Date(Date.now() + (ended ? -1 : 2) * day), organizerId: owner.id,
      organizationId: await groups.idFor(owner.id),
      ticketTypes: { create: [{ name: 'Vé thường', price: 1000, totalQuantity: 30, availableQuantity: 30 },
        { name: 'Vé miễn phí', price: 0, totalQuantity: 5, availableQuantity: 5 }] },
    },
    include: { ticketTypes: true },
  });
  events.push(event.id);
  return event;
}

function orderBody(ticket, quantity = 1, promoCode) {
  return { ticketTypeId: ticket.id, quantity, promoCode };
}

async function placeOrder(buyer, body) {
  const result = await expect(201, 'POST', '/orders', buyer, body);
  return result.order;
}

async function waitForMail(subject, count) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const files = await fs.readdir(outbox).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const mails = await Promise.all(files.filter(file => file.endsWith('.json')).map(async file => {
      const raw = await fs.readFile(path.join(outbox, file), 'utf8');
      try { return JSON.parse(raw); } catch { return null; }
    }));
    const matching = mails.filter(mail => mail?.subject === subject);
    if (matching.length >= count) return matching;
    await delay(100);
  }
  assert.fail(`Không thấy đủ ${count} email huỷ sự kiện`);
}

async function main() {
  const owner = await createUser('owner', 'ORGANIZER');
  const stranger = await createUser('organizer', 'ORGANIZER');
  const buyer = await createUser('buyer', 'CUSTOMER');
  const staff = await createUser('staff', 'CUSTOMER');
  const holder = await createUser('holder', 'CUSTOMER');
  const event = await createEvent(owner, 'main');
  const ended = await createEvent(owner, 'ended', true);
  const endpoint = `/events/${event.id}`;
  const [paidType, freeType] = [event.ticketTypes.find(ticket => Number(ticket.price) > 0),
    event.ticketTypes.find(ticket => Number(ticket.price) === 0)];
  await prisma.eventStaff.create({ data: { eventId: event.id, userId: staff.id } });
  const promo = await prisma.promoCode.create({
    data: { eventId: event.id, code: 'HUYVE', discountType: 'FIXED', discountValue: 100, maxUses: 1 },
  });

  const pending = await placeOrder(buyer, orderBody(paidType, 1, promo.code));
  const paid = await placeOrder(buyer, orderBody(paidType, 2));
  const free = await placeOrder(buyer, orderBody(freeType));
  const { order: confirmed } = await expect(200, 'POST', `/orders/${paid.id}/confirm`, buyer);
  await expect(200, 'POST', `/orders/${free.id}/confirm`, buyer);
  const [transferred, kept] = confirmed.tickets;
  await expect(200, 'POST', `/tickets/${transferred.id}/transfer`, buyer, { email: holder.email });
  await prisma.payment.create({
    data: {
      orderId: paid.id, provider: 'VNPAY', txnRef: stamp.slice(0, 20), amount: paid.totalAmount,
      status: 'SUCCEEDED', paidAt: new Date(), providerTransactionId: 'GIAO-DICH-THU',
    },
  });

  for (const denied of [stranger, buyer, staff]) {
    await expect(denied === staff ? 403 : 404, 'POST', `${endpoint}/cancel`, denied, { reason });
    await expect(denied === staff ? 403 : 404, 'GET', `${endpoint}/refunds`, denied);
    await expect(denied === staff ? 403 : 404, 'POST', `${endpoint}/refunds/${paid.id}`, denied);
  }
  for (const invalid of ['     ', ' ngắn ', 'x'.repeat(501)]) {
    await expect(400, 'POST', `${endpoint}/cancel`, owner, { reason: invalid });
  }
  const expired = await expect(409, 'POST', `/events/${ended.id}/cancel`, owner, { reason });
  assert.equal(expired.message, 'Sự kiện đã kết thúc, không thể huỷ!');
  const list = `/events?search=${encodeURIComponent(event.title)}`;
  assert.ok((await expect(200, 'GET', list)).data.some(row => row.id === event.id));
  await expect(200, 'GET', endpoint);

  const { data } = await expect(200, 'POST', `${endpoint}/cancel`, owner, { reason: `  ${reason}  ` });
  assert.deepEqual(data, { cancelledAt: new Date(data.cancelledAt).toISOString(), cancelledOrders: 3,
    refundOrders: 1, refundAmount: 2000, notifiedEmails: 2 });
  const repeated = await expect(409, 'POST', `${endpoint}/cancel`, owner, { reason });
  assert.equal(repeated.message, 'Sự kiện đã bị huỷ trước đó!');
  const orderRows = await prisma.order.findMany({ where: { id: { in: [pending.id, paid.id, free.id] } } });
  assert.deepEqual(Object.fromEntries(orderRows.map(order => [order.id, [order.status, order.refundStatus]])), {
    [pending.id]: ['CANCELLED', 'NONE'], [paid.id]: ['CANCELLED', 'PENDING'], [free.id]: ['CANCELLED', 'NONE'],
  });
  assert.equal((await prisma.ticketType.findUniqueOrThrow({ where: { id: paidType.id } })).availableQuantity, 28);
  assert.equal((await prisma.ticketType.findUniqueOrThrow({ where: { id: freeType.id } })).availableQuantity, 4);
  assert.equal((await prisma.promoCode.findUniqueOrThrow({ where: { id: promo.id } })).usedCount, 0);

  const blocked = await expect(409, 'POST', '/orders', buyer, orderBody(paidType));
  assert.equal(blocked.message, 'Sự kiện đã bị huỷ!');
  await expect(409, 'POST', `/orders/${pending.id}/confirm`, buyer);
  const checkIn = await expect(409, 'POST', `${endpoint}/check-in`, staff, { qrCode: kept.qrCode });
  assert.equal(checkIn.result, 'NOT_CONFIRMED');
  await expect(409, 'POST', `/tickets/${kept.id}/transfer`, buyer, { email: holder.email });
  await expect(409, 'POST', `${endpoint}/queue`, buyer);
  await expect(409, 'GET', `${endpoint}/queue/me`, buyer);
  await expect(409, 'PUT', endpoint, owner, {
    title: event.title, location: event.location,
    startTime: event.startTime.toISOString(), endTime: event.endTime.toISOString(),
  });
  await expect(409, 'POST', `${endpoint}/promo-codes`, owner, {
    code: 'TAOMA', discountType: 'FIXED', discountValue: 100,
  });
  await expect(409, 'POST', `/ticket-types/${paidType.id}/waitlist`, buyer);
  await expect(409, 'PATCH', `/promo-codes/${promo.id}`, owner, { active: false });
  assert.ok(!(await expect(200, 'GET', list)).data.some(row => row.id === event.id));
  const { data: detail } = await expect(200, 'GET', endpoint);
  assert.equal(detail.cancelledAt, data.cancelledAt);
  assert.equal(detail.cancelReason, reason);
  assert.equal(detail.cancelledById, owner.id);
  const { event: attendeeEvent } = await expect(200, 'GET', `${endpoint}/attendees`, owner);
  assert.equal(attendeeEvent.cancelReason, reason);
  const { data: myEvents } = await expect(200, 'GET', '/organizer/events', owner);
  assert.equal(myEvents.find(row => row.id === event.id).pendingRefunds, 1);
  const { data: myOrders } = await expect(200, 'GET', '/orders/my-orders', buyer);
  const myPaid = myOrders.find(row => row.id === paid.id);
  assert.equal(myPaid.refundStatus, 'PENDING');
  assert.equal(myPaid.refundedAt, null);
  assert.equal(myPaid.tickets[0].ticketType.event.cancelledAt, data.cancelledAt);

  const refunds = await expect(200, 'GET', `${endpoint}/refunds`, owner);
  assert.deepEqual(refunds.summary, { pending: 1, refunded: 0, pendingAmount: 2000, refundedAmount: 0 });
  assert.deepEqual(refunds.orders, [{
    orderId: paid.id, buyerName: buyer.fullName, buyerEmail: buyer.email, ticketCount: 2, amount: 2000,
    paymentMethod: 'VNPAY', txnRef: stamp.slice(0, 20), providerTransactionId: 'GIAO-DICH-THU',
    refundStatus: 'PENDING', refundedAt: null, createdAt: paid.createdAt,
  }]);
  const cannotDelete = await expect(409, 'DELETE', endpoint, owner);
  assert.equal(cannotDelete.message, 'Còn đơn chưa hoàn tiền, chưa thể xoá sự kiện!');
  await expect(404, 'POST', `/events/${ended.id}/refunds/${paid.id}`, owner);
  const refund = await expect(200, 'POST', `${endpoint}/refunds/${paid.id}`, owner);
  assert.deepEqual(refund, { orderId: paid.id, refundStatus: 'REFUNDED', refundedAt: new Date(refund.refundedAt).toISOString() });
  assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: paid.id } })).refundedById, owner.id);
  const duplicateRefund = await expect(409, 'POST', `${endpoint}/refunds/${paid.id}`, owner);
  assert.equal(duplicateRefund.message, 'Đơn này đã được đánh dấu hoàn tiền!');
  await expect(200, 'DELETE', endpoint, owner);

  const mails = await waitForMail(`[Huỷ sự kiện] ${event.title}`, 2);
  assert.deepEqual(mails.map(mail => mail.to).sort(), [buyer.email, holder.email].sort());
  for (const mail of mails) {
    assert.match(mail.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;<br>/);
    assert.ok(!mail.html.includes('<script>'));
    assert.match(mail.text, /\/my-orders/);
  }
  assert.match(mails.find(mail => mail.to === buyer.email).text, /Ban tổ chức sẽ liên hệ hoàn tiền/);
  assert.match(mails.find(mail => mail.to === holder.email).text, /liên hệ người đã chuyển vé cho bạn/);

  const race = await createEvent(owner, 'race');
  const raceType = race.ticketTypes.find(ticket => Number(ticket.price) > 0);
  const sold = await placeOrder(buyer, orderBody(raceType, 2));
  await expect(200, 'POST', `/orders/${sold.id}/confirm`, buyer);
  const placements = Array.from({ length: 10 }, () => request('POST', '/orders', buyer, orderBody(raceType)));
  const results = await Promise.all([
    ...placements, expect(200, 'POST', `/events/${race.id}/cancel`, owner, { reason }),
  ]);
  for (const result of results.slice(0, -1)) {
    assert.ok([201, 409, 429].includes(result.status), JSON.stringify(result));
  }
  const remaining = await prisma.order.count({
    where: { status: { in: ['PENDING', 'CONFIRMED'] }, tickets: { some: { ticketType: { eventId: race.id } } } },
  });
  assert.equal(remaining, 0);
  const stock = await prisma.ticketType.findUniqueOrThrow({ where: { id: raceType.id } });
  assert.equal(stock.availableQuantity, stock.totalQuantity - 2);
  console.log('Kiểm thử huỷ sự kiện và hoàn tiền thành công.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  try {
    await prisma.order.deleteMany({ where: { userId: { in: users } } });
    await prisma.event.deleteMany({ where: { id: { in: events } } });
    await groups.cleanup();
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  } finally {
    await prisma.$disconnect();
  }
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
