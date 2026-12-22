/** Chỉ chạy với MySQL tạm, Redis và server cục bộ dùng MAIL_DRIVER=log. */
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');

const SERVER_DIR = path.resolve(__dirname, '..');
const API = process.env.BASE_URL || 'http://localhost:5000/api';
const database = new URL(process.env.DATABASE_URL || 'mysql://invalid/');
const localHosts = ['localhost', '127.0.0.1', '[::1]'];
assert.ok(localHosts.includes(database.hostname) && /test|tmp|temp/i.test(database.pathname),
  `Đặt DATABASE_URL tới MySQL cục bộ có tên database chứa test/tmp/temp trước khi chạy từ ${SERVER_DIR}.`);
assert.ok(localHosts.includes(new URL(API).hostname), 'Chỉ gọi API kiểm thử cục bộ.');

const prisma = new PrismaClient();
const stamp = randomUUID();
const prefix = `Nhóm kiểm thử ${stamp}`;
const password = 'MatKhauKiemThuNhom123';
const userIds = [];
const day = 86_400_000;

async function request(user, method, endpoint, body) {
  const response = await fetch(`${API}${endpoint}`, {
    method,
    headers: {
      ...(user && { Authorization: `Bearer ${user.token}` }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await response.json() : await response.text();
  return { status: response.status, data };
}

async function expect(status, user, method, endpoint, body) {
  const result = await request(user, method, endpoint, body);
  assert.equal(result.status, status, `${method} ${endpoint} (${user?.fullName}): ${JSON.stringify(result.data)}`);
  if (status === 403) {
    assert.match(result.data.message, /không có quyền/i);
    assert.doesNotMatch(result.data.message, /token/i);
  }
  return result.data;
}

async function createUser(tag, role = 'CUSTOMER') {
  const user = await prisma.user.create({
    data: { email: `${tag}-${stamp}@test.local`, password: await bcrypt.hash(password, 4), fullName: `${prefix} ${tag}`, role },
  });
  userIds.push(user.id);
  const { token } = await expect(200, null, 'POST', '/auth/login', { email: user.email, password });
  assert.ok(token);
  return { ...user, token };
}

function eventInput(title) {
  return {
    title, location: 'Hà Nội', startTime: new Date(Date.now() + day).toISOString(),
    endTime: new Date(Date.now() + 2 * day).toISOString(),
    ticketTypes: [{ name: 'Vé thường', price: 125000, totalQuantity: 10 }],
  };
}

function members(groupId) {
  return `/organizations/${groupId}/members`;
}

async function addMember(owner, groupId, user, role) {
  return (await expect(201, owner, 'POST', members(groupId), { email: user.email, role })).data;
}

async function main() {
  const owner = await createUser('chu-nhom', 'ORGANIZER');
  const manager = await createUser('quan-ly');
  const finance = await createUser('ke-toan');
  const marketing = await createUser('tiep-thi');
  const outsider = await createUser('nguoi-ngoai');
  const admin = await createUser('quan-tri', 'ADMIN');
  const buyer = await createUser('khach');

  await expect(403, manager, 'POST', '/organizations', { name: `${prefix} bị chặn` });
  const automatic = await Promise.all([
    expect(201, owner, 'POST', '/events', eventInput('Sự kiện tự tạo nhóm lần một')),
    expect(201, owner, 'POST', '/events', eventInput('Sự kiện tự tạo nhóm lần hai')),
  ]);
  const [event, otherEvent] = automatic.map(body => body.event);
  const groupId = event.organizationId;
  assert.equal(otherEvent.organizationId, groupId);
  const { data: [initialGroup] } = await expect(200, owner, 'GET', '/organizations');
  assert.equal(initialGroup.id, groupId);
  assert.equal(initialGroup.name, owner.fullName);
  assert.equal(initialGroup.myRole, 'OWNER');
  assert.equal(initialGroup.memberCount, 1);
  assert.equal(initialGroup.eventCount, 2);

  const groupPath = `/organizations/${groupId}`;
  const club = members(groupId);
  const eventPath = `/events/${event.id}`;
  const groupName = `${prefix} <ban tổ chức>`;
  await expect(200, owner, 'PATCH', groupPath, { name: groupName });
  assert.equal((await addMember(owner, groupId, manager, 'MANAGER')).userId, manager.id);
  await addMember(owner, groupId, finance, 'FINANCE');
  await addMember(owner, groupId, marketing, 'MARKETING');
  await expect(409, owner, 'POST', club, { email: manager.email, role: 'MANAGER' });
  await expect(404, owner, 'POST', club, { email: 'khong-co-tai-khoan@test.local', role: 'FINANCE' });
  assert.deepEqual((await expect(200, manager, 'GET', '/auth/me')).user.organizations,
    [{ id: groupId, name: groupName, role: 'MANAGER' }]);
  await expect(404, outsider, 'GET', club);
  assert.deepEqual((await expect(200, admin, 'GET', '/organizations')).data, []);
  assert.equal((await expect(200, admin, 'GET', club)).data.length, 4);
  await expect(403, manager, 'PATCH', groupPath, { name: `${prefix} bị chặn` });

  // CUSTOMER có quyền tạo ở đúng một nhóm, và có thể chỉ định nhóm đó.
  const managerEvent = (await expect(201, manager, 'POST', '/events', eventInput('Sự kiện do quản lý tạo'))).event;
  assert.equal(managerEvent.organizationId, groupId);
  assert.equal(managerEvent.organizerId, manager.id);
  const spare = (await expect(201, manager, 'POST', '/events', {
    ...eventInput('Sự kiện để xoá'), organizationId: groupId,
  })).event;
  await expect(403, finance, 'POST', '/events', { ...eventInput('Sự kiện bị chặn'), organizationId: groupId });
  await expect(403, marketing, 'POST', '/events', eventInput('Marketing không tạo được sự kiện'));
  await expect(404, outsider, 'POST', '/events', { ...eventInput('Sự kiện bị chặn'), organizationId: groupId });

  const { data: secondGroup } = await expect(201, owner, 'POST', '/organizations', { name: `${prefix} thứ hai` });
  assert.equal((await expect(400, owner, 'POST', '/events', eventInput('Sự kiện phải chọn nhóm'))).message,
    'Vui lòng chọn nhóm');
  // Khách không thuộc nhóm nào có quyền tạo sự kiện: 403, không tự tạo nhóm.
  await expect(403, buyer, 'POST', '/events', eventInput('Khách không được tạo sự kiện'));
  const isolated = (await expect(201, owner, 'POST', '/events', {
    ...eventInput('Sự kiện nhóm thứ hai'), organizationId: secondGroup.id,
  })).event;
  await expect(404, manager, 'GET', `/organizer/dashboard?eventId=${isolated.id}`);

  const qrCode = randomUUID();
  const confirmedOrder = (ticketTypeId, code) => prisma.order.create({
    data: {
      userId: buyer.id, status: 'CONFIRMED', subtotalAmount: 125000, totalAmount: 125000,
      tickets: { create: { ticketTypeId, qrCode: code } },
    },
  });
  await confirmedOrder(event.ticketTypes[0].id, qrCode);
  const toRefund = await confirmedOrder(otherEvent.ticketTypes[0].id, randomUUID());

  const roles = [
    { user: owner, role: 'OWNER', allowed: [true, true, true, true, true, true, true] },
    { user: manager, role: 'MANAGER', allowed: [true, true, true, true, true, false, true] },
    { user: finance, role: 'FINANCE', allowed: [false, false, false, false, false, true, false] },
    { user: marketing, role: 'MARKETING', allowed: [false, true, false, false, true, false, false] },
  ];
  const actions = [
    ['PUT', eventPath, { ...eventInput(event.title), ticketTypes: undefined }],
    ['GET', eventPath + '/promo-codes'],
    ['GET', eventPath + '/staff'],
    ['GET', eventPath + '/check-in/stats'],
    ['POST', eventPath + '/broadcasts', { subject: 'Thông báo thử nghiệm', message: 'Nội dung thử nghiệm cho khách tham dự.' }],
    ['GET', eventPath + '/refunds'],
    ['POST', '/uploads'],
  ];

  for (const { user, role, allowed } of roles) {
    const { data: team } = await expect(200, user, 'GET', club);
    assert.equal(team.find(member => member.userId === user.id)?.role, role);
    for (const [i, [method, endpoint, body]] of actions.entries()) {
      // Test tải ảnh hiện có kiểm tra quyền tải của người tổ chức.
      if (role === 'OWNER' && endpoint === '/uploads') continue;
      // Upload thiếu file phải qua bước kiểm quyền trước khi trả 400.
      const status = allowed[i] ? (i === 4 ? 201 : i === 6 ? 400 : 200) : 403;
      await expect(status, user, method, endpoint, body);
    }
    await expect(200, user, 'GET', eventPath + '/attendees');
    const dashboard = `/organizer/dashboard?eventId=${event.id}`;
    await expect(role === 'MARKETING' ? 404 : 200, user, 'GET', dashboard);
    if (role !== 'OWNER') {
      await expect(403, user, 'POST', `/events/${otherEvent.id}/cancel`, { reason: 'Lý do huỷ kiểm thử sự kiện' });
      await expect(403, user, 'DELETE', `/events/${spare.id}`);
    }
  }

  const inaccessible = await expect(404, outsider, 'POST', eventPath + '/check-in', { qrCode });
  assert.deepEqual(inaccessible, await expect(404, outsider, 'POST', eventPath + '/check-in', { qrCode: randomUUID() }));
  assert.deepEqual(inaccessible, await expect(404, outsider, 'POST', `/events/${randomUUID()}/check-in`, { qrCode }));
  await expect(400, owner, 'POST', eventPath + '/staff', { email: manager.email });
  assert.equal((await expect(200, manager, 'POST', eventPath + '/check-in', { qrCode })).result, 'VALID');
  await expect(200, owner, 'POST', `/events/${otherEvent.id}/cancel`, { reason: 'Lý do huỷ kiểm thử sự kiện' });
  await expect(200, finance, 'POST', `/events/${otherEvent.id}/refunds/${toRefund.id}`);
  assert.equal((await prisma.order.findUnique({ where: { id: toRefund.id } })).refundStatus, 'REFUNDED');
  await expect(200, owner, 'DELETE', `/events/${spare.id}`);

  const events = (await expect(200, manager, 'GET', `/organizer/events?organizationId=${groupId}`)).data;
  assert.deepEqual(new Set(events.map(row => row.id)), new Set([event.id, otherEvent.id, managerEvent.id]));
  // Còn hiệu lực lên trước, đã huỷ/kết thúc xuống cuối; lật từng trang vẫn đúng thứ tự, không sót không lặp.
  assert.equal(events.at(-1).id, otherEvent.id);
  const paged = [];
  for (let page = 1; page <= 3; page += 1) {
    const res = await expect(200, manager, 'GET', `/organizer/events?organizationId=${groupId}&limit=1&page=${page}`);
    assert.equal(res.pagination.total, 3);
    paged.push(...res.data.map(row => row.id));
  }
  assert.deepEqual(paged, events.map(row => row.id));
  for (const row of events) {
    assert.deepEqual(row.organization, { id: groupId, name: groupName });
    assert.equal(row.myRole, 'MANAGER');
    assert.ok(row.permissions.includes('event.edit') && !row.permissions.includes('event.delete'));
  }
  const stats = (await expect(200, manager, 'GET', `/organizer/stats?organizationId=${groupId}`)).data;
  assert.equal(stats.events, 3);
  assert.equal(Number(stats.revenue), 125000);
  const dashboard = (await expect(200, finance, 'GET', `/organizer/dashboard?organizationId=${groupId}`)).data;
  assert.deepEqual(new Set(dashboard.events.map(row => row.id)), new Set([event.id, otherEvent.id, managerEvent.id]));
  assert.equal(dashboard.summary.revenue, 125000);
  await expect(200, admin, 'GET', `/organizer/dashboard?eventId=${event.id}`);

  await expect(200, owner, 'DELETE', `${club}/${manager.id}`);
  await expect(404, manager, 'GET', `/events/${managerEvent.id}/staff`);
  await expect(404, manager, 'GET', `/organizer/dashboard?eventId=${managerEvent.id}`);
  await expect(200, marketing, 'DELETE', `${club}/${marketing.id}`);

  assert.equal((await expect(409, owner, 'DELETE', `${club}/${owner.id}`)).code, 'LAST_OWNER');
  await expect(200, owner, 'PATCH', `${club}/${finance.id}`, { role: 'OWNER' });
  const demotions = await Promise.all([
    request(owner, 'PATCH', `${club}/${finance.id}`, { role: 'FINANCE' }),
    request(finance, 'PATCH', `${club}/${owner.id}`, { role: 'MANAGER' }),
  ]);
  assert.deepEqual(demotions.map(result => result.status).sort(), [200, 403]);
  const [remainingOwner] = await prisma.organizationMember.findMany({
    where: { organizationId: groupId, role: 'OWNER' },
  });
  const actor = remainingOwner.userId === owner.id ? owner : finance;
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: groupId, role: 'OWNER' } }), 1);
  assert.equal((await expect(409, actor, 'PATCH', `${club}/${actor.id}`, { role: 'FINANCE' })).code, 'LAST_OWNER');

  const occupied = await prisma.organizationMember.count({ where: { organizationId: groupId } });
  const fillers = Array.from({ length: 51 - occupied }, (_, index) => ({
    id: randomUUID(), email: `cho-${index}-${stamp}@test.local`, fullName: 'Thành viên kiểm thử',
    password: owner.password,
  }));
  userIds.push(...fillers.map(user => user.id));
  await prisma.user.createMany({ data: fillers });
  const contenders = fillers.splice(-2);
  await prisma.organizationMember.createMany({
    data: fillers.map(user => ({ organizationId: groupId, userId: user.id, role: 'FINANCE' })),
  });
  const joined = await Promise.all(contenders.map(user => request(actor, 'POST', club, { email: user.email, role: 'FINANCE' })));
  assert.deepEqual(joined.map(result => result.status).sort(), [201, 409]);
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: groupId } }), 50);

  console.log('✅ Nhóm ban tổ chức, ma trận quyền, sự kiện dùng chung và giới hạn đồng thời');
}

async function cleanup() {
  const groups = await prisma.organization.findMany({ where: { name: { startsWith: prefix } }, select: { id: true } });
  const groupIds = groups.map(group => group.id);
  await prisma.order.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.event.deleteMany({ where: { organizationId: { in: groupIds } } });
  await prisma.organization.deleteMany({ where: { id: { in: groupIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

main().finally(async () => {
  try {
    if (userIds.length) await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
