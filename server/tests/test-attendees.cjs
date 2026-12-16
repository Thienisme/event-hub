/** Kiểm thử với database tạm, MAIL_DRIVER=log và MAIL_OUTBOX_DIR dùng chung với server. */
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
assert.ok(['localhost', '127.0.0.1', '::1', '[::1]'].includes(database.hostname) &&
  /test|tmp|temp/i.test(database.pathname),
  'Bộ test khách tham dự yêu cầu DATABASE_URL cục bộ có tên database chứa test/tmp/temp.');
assert.ok(['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(API).hostname),
  'Chỉ gọi API kiểm thử cục bộ.');
assert.ok(outbox, 'Cần MAIL_OUTBOX_DIR dùng chung với server.');

require('ts-node/register');
const { createCsv } = require('../src/utils/csv');

const prisma = new PrismaClient();
const groups = require('./organization-fixtures.cjs').organizationFixtures(prisma);
const stamp = randomUUID();
const password = 'MatKhauDaiHon8KyTu';
const users = [];
const events = [];
const day = 86_400_000;
const payload = { subject: 'Thông báo thay đổi', message: '<script>alert(1)</script>\nHẹn gặp lại!' };

async function request(token, endpoint, body) {
  const res = await fetch(`${API}${endpoint}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = Buffer.from(await res.arrayBuffer());
  const data = res.headers.get('content-type')?.startsWith('application/json')
    ? JSON.parse(raw.toString('utf8')) : null;
  return { status: res.status, headers: res.headers, raw, data };
}

async function createUser(tag, role, { fullName = tag, login = false, isActive = true } = {}) {
  const user = await prisma.user.create({
    data: {
      email: `attendees-${tag}-${stamp}@test.local`, password: await bcrypt.hash(password, 4),
      role, fullName, isActive,
    },
    select: { id: true, email: true, fullName: true },
  });
  users.push(user.id);
  if (!login) return user;
  const res = await request(null, '/auth/login', { email: user.email, password });
  assert.equal(res.status, 200);
  assert.ok(res.data.token);
  return { ...user, token: res.data.token };
}

async function createEvent(organizerId, tag) {
  const event = await prisma.event.create({
    data: {
      slug: `khach-${tag}-${stamp}`, title: `Sự kiện <thử> ${tag} ${stamp}`, location: 'Hà Nội',
      startTime: new Date(Date.now() + day), endTime: new Date(Date.now() + 2 * day), organizerId,
      organizationId: await groups.idFor(organizerId),
      ticketTypes: { create: { name: 'VIP, "khách"', price: 1000, totalQuantity: 50, availableQuantity: 50 } },
    },
    include: { ticketTypes: true },
  });
  events.push(event.id);
  return event;
}

async function createOrder(event, buyer, status, createdAt, tickets) {
  return prisma.order.create({
    data: {
      userId: buyer.id, status, createdAt, totalAmount: 1000, subtotalAmount: 1000,
      tickets: { create: tickets.map((ticket) => ({
        ticketTypeId: event.ticketTypes[0].id, qrCode: randomUUID(), ...ticket,
      })) },
    },
  });
}

async function waitForMail(subject, count) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const files = await fs.readdir(outbox).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const mails = await Promise.all(files.filter((file) => file.endsWith('.json')).map(async (file) => {
      const raw = await fs.readFile(path.join(outbox, file), 'utf8');
      try { return JSON.parse(raw); } catch { return null; }
    }));
    const matching = mails.filter((mail) => mail?.subject === subject);
    if (matching.length >= count) return matching;
    await delay(100);
  }
  assert.fail(`Không thấy đủ ${count} email trong outbox`);
}

async function main() {
  assert.equal(createCsv([['=1+1', '+1', '-1', '@a', '\ta', '\ra', 'a\nb', 'a"b', null]]),
    '\uFEFF\'=1+1,\'+1,\'-1,\'@a,\'\ta,"\'\ra","a\nb","a""b",');

  const organizer = await createUser('chu-su-kien', 'ORGANIZER', { login: true });
  const other = await createUser('nha-to-chuc-khac', 'ORGANIZER', { login: true });
  const admin = await createUser('quan-tri', 'ADMIN', { login: true });
  const buyer = await createUser('nguoi-mua', 'CUSTOMER', { fullName: '=1+1', login: true });
  const staff = await createUser('soat-ve', 'CUSTOMER', { login: true });
  const holder = await createUser('nguoi-nhan', 'CUSTOMER');
  const locked = await createUser('bi-khoa', 'CUSTOMER', { isActive: false });
  const previousHolder = await createUser('da-chuyen-het-ve', 'CUSTOMER');
  const event = await createEvent(organizer.id, 'chinh');
  const empty = await createEvent(organizer.id, 'rong');
  await prisma.eventStaff.create({ data: { eventId: event.id, userId: staff.id } });

  const purchasedAt = new Date('2026-01-01T18:05:00Z');
  const checkedInAt = new Date('2026-01-02T01:02:00Z');
  const confirmed = await createOrder(event, buyer, 'CONFIRMED', purchasedAt, [
    { id: `${stamp}-b`, checkedInAt },
    { id: `${stamp}-a` },
  ]);
  await createOrder(event, previousHolder, 'CONFIRMED', new Date('2026-01-03T00:00:00Z'), [
    { id: `${stamp}-0`, holderId: holder.id },
    { id: `${stamp}-1`, holderId: locked.id },
  ]);
  await createOrder(event, staff, 'PENDING', purchasedAt, [{}]);
  await createOrder(event, staff, 'CANCELLED', purchasedAt, [{}]);
  await createOrder(empty, staff, 'PENDING', purchasedAt, [{}]);

  const endpoint = `/events/${event.id}`;
  const call = (route, body) => request(organizer.token, endpoint + route, body);
  const broadcast = (subject) => call('/broadcasts', { ...payload, subject });

  for (const user of [other, buyer, staff]) {
    for (const [route, body] of [
      ['/attendees'], ['/attendees/export'], ['/broadcasts'], ['/broadcasts', payload],
    ]) {
      const res = await request(user.token, endpoint + route, body);
      assert.equal(res.status, user === staff ? 403 : 404, `${user.fullName} ${body ? 'POST' : 'GET'} ${route}`);
    }
  }

  const list = await call('/attendees');
  const adminList = await request(admin.token, endpoint + '/attendees');
  assert.equal(adminList.status, 200);
  assert.deepEqual(adminList.data, list.data);
  assert.equal(list.status, 200);
  assert.deepEqual(list.data.event, {
    id: event.id, slug: event.slug, title: event.title, startTime: event.startTime.toISOString(),
    cancelledAt: null, cancelReason: null,
  });
  assert.equal(list.data.total, 4);
  assert.equal(list.data.checkedIn, 1);
  assert.doesNotMatch(list.raw.toString(), /qrCode/);
  assert.deepEqual(list.data.attendees.map((row) => row.ticketId),
    ['a', 'b', '0', '1'].map((suffix) => `${stamp}-${suffix}`));
  const [first, , transferred] = list.data.attendees;
  assert.deepEqual(first, {
    ticketId: `${stamp}-a`, ticketType: event.ticketTypes[0].name,
    holderName: buyer.fullName, holderEmail: buyer.email, buyerName: buyer.fullName, buyerEmail: buyer.email,
    orderId: confirmed.id, purchasedAt: purchasedAt.toISOString(), checkedInAt: null, transferred: false,
  });
  assert.equal(transferred.holderEmail, holder.email);
  assert.equal(transferred.holderName, holder.fullName);
  assert.equal(transferred.buyerEmail, previousHolder.email);
  assert.equal(transferred.transferred, true);

  const csv = await call('/attendees/export');
  assert.equal(csv.status, 200);
  assert.equal(csv.headers.get('content-type'), 'text/csv; charset=utf-8');
  const vnDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
  const dates = [Date.now() - 5000, Date.now()].map((time) => vnDate.format(time).replace(/-/g, ''));
  assert.ok(dates.some((date) => csv.headers.get('content-disposition') ===
    `attachment; filename="khach-${event.slug}-${date}.csv"`));
  const rows = csv.raw.toString('utf8').split('\r\n');
  assert.equal(rows.length, 5);
  assert.equal(rows[0], '\uFEFFMã vé,Loại vé,Người giữ vé,Email người giữ,Người mua,Email người mua,Mã đơn,Ngày mua,Đã vào cổng,Giờ vào cổng');
  assert.ok(rows[1].includes(`,"VIP, ""khách""",'=1+1,${buyer.email},'=1+1,`));
  assert.ok(rows[1].endsWith(',02/01/2026 01:05,Chưa,'));
  assert.ok(rows[2].endsWith(',02/01/2026 01:05,Có,02/01/2026 08:02'));

  for (const invalid of [
    { ...payload, subject: '  ab ' }, { ...payload, message: '   ngắn  ' },
    { ...payload, subject: 'a'.repeat(151) }, { ...payload, message: 'a'.repeat(5001) },
  ]) {
    assert.equal((await call('/broadcasts', invalid)).status, 400);
  }
  const noRecipients = await request(organizer.token, `/events/${empty.id}/broadcasts`, payload);
  assert.equal(noRecipients.status, 400);
  assert.equal(noRecipients.data.message, 'Sự kiện chưa có khách nào để gửi email!');

  await prisma.eventBroadcast.create({
    data: {
      eventId: event.id, sentById: organizer.id, subject: 'Lượt cũ', message: payload.message,
      recipientCount: 2, createdAt: new Date(Date.now() - day - 60_000),
    },
  });
  const firstMail = await broadcast('  Thông báo đầu tiên  ');
  assert.equal(firstMail.status, 201);
  assert.equal(firstMail.data.recipientCount, 2);
  const history = await call('/broadcasts');
  assert.equal(history.status, 200);
  assert.equal(history.data.limit, 3);
  assert.equal(history.data.remainingToday, 2);
  const [entry, old] = history.data.broadcasts;
  assert.deepEqual(entry, {
    id: firstMail.data.id, subject: 'Thông báo đầu tiên', recipientCount: 2,
    sentByName: organizer.fullName, createdAt: new Date(entry.createdAt).toISOString(),
  });
  assert.equal(old.subject, 'Lượt cũ');

  assert.equal((await broadcast('Thông báo thứ hai')).status, 201);
  const race = await Promise.all(Array.from({ length: 5 }, (_, i) => broadcast(`Gửi đồng thời ${i}`)));
  assert.deepEqual(race.map((res) => res.status).sort(), [201, 409, 409, 409, 409]);
  const fourth = await broadcast('Vượt giới hạn');
  assert.equal(fourth.status, 409);
  assert.equal(fourth.data.message, 'Mỗi sự kiện chỉ gửi tối đa 3 email trong 24 giờ!');
  const after = await call('/broadcasts');
  assert.equal(after.data.remainingToday, 0);
  assert.equal(after.data.broadcasts.length, 4);

  const mails = [
    ...await waitForMail(`[${event.title}] Thông báo đầu tiên`, 2),
    ...await waitForMail(`[${event.title}] Thông báo thứ hai`, 2),
    ...await waitForMail(`[${event.title}] Gửi đồng thời ${race.findIndex((res) => res.status === 201)}`, 2),
  ];
  assert.deepEqual(mails.map((mail) => mail.to).sort(),
    [buyer.email, holder.email, buyer.email, holder.email, buyer.email, holder.email].sort());
  for (const mail of mails) {
    assert.doesNotMatch(mail.html, /<script>/);
    assert.ok(mail.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;<br>Hẹn gặp lại!'));
    assert.ok(mail.html.includes('Sự kiện &lt;thử&gt;'));
    assert.ok(mail.text.includes(payload.message));
    assert.ok(mail.html.includes(`/events/${event.slug}`));
    assert.ok(mail.html.includes('/my-orders'));
  }
}

async function run() {
  try {
    await main();
  } finally {
    try {
      await prisma.order.deleteMany({ where: { userId: { in: users } } });
      await prisma.event.deleteMany({ where: { id: { in: events } } });
      await groups.cleanup();
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    } finally {
      await prisma.$disconnect();
    }
  }
  console.log('✅ Danh sách khách, xuất CSV và gửi email đều đạt.');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
