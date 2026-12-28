/** Chạy thẳng job mở sự kiện mẫu trên MySQL tạm; không cần server. */
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const SERVER_DIR = resolve(__dirname, '..');
process.env.TS_NODE_PROJECT = resolve(SERVER_DIR, 'tsconfig.json');
require('dotenv/config');
require('ts-node/register/transpile-only');

const DAY = 86_400_000;
const TITLE = 'Triển Lãm Sắc Màu';

async function main() {
  const url = new URL(process.env.DATABASE_URL || 'file:///');
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && /(test|tmp|temp)/i.test(url.pathname),
    'Chỉ chạy trên MySQL cục bộ có tên database chứa test/tmp/temp');
  const prisma = require(resolve(SERVER_DIR, 'src/utils/prisma')).default;
  const { cacheClient, redisClient } = require(resolve(SERVER_DIR, 'src/config/redis'));
  const { nextStart, refreshDemoEvents } = require(resolve(SERVER_DIR, 'src/jobs/demoEvents.job'));

  // Thứ hai 28/12/2026, 23:30 giờ Việt Nam: ngày UTC và ngày Việt Nam vẫn phải tính đúng.
  const monday = new Date('2026-12-28T16:30:00Z');
  const evening = new Date('2026-11-05T12:30:00Z');
  const early = new Date('2026-11-05T22:00:00Z');
  assert.equal(nextStart(evening, 2, 0, monday).toISOString(), '2027-01-02T12:30:00.000Z');
  assert.equal(nextStart(evening, 2, 1, monday).toISOString(), '2027-01-03T12:30:00.000Z');
  assert.equal(nextStart(evening, 2, 2, monday).toISOString(), '2026-12-30T12:30:00.000Z');
  assert.equal(nextStart(evening, 5, 0, monday).toISOString(), '2027-01-02T12:30:00.000Z');
  // 5 giờ sáng thứ bảy ở Việt Nam là 22 giờ thứ sáu theo UTC.
  assert.equal(nextStart(early, 2, 0, monday).toISOString(), '2027-01-01T22:00:00.000Z');

  const stamp = randomUUID();
  const now = new Date();
  const user = (name, domain) => prisma.user.create({ data: { email: `${name}-${stamp}@${domain}`, password: 'x', fullName: name } });
  const users = [];
  let organizationId;
  try {
    const demo = await user('to-chuc', 'eventhub.demo'); users.push(demo);
    const other = await user('nguoi-khac', 'example.com'); users.push(other);
    ({ id: organizationId } = await prisma.organization.create({ data: { name: 'Nhóm thử sự kiện mẫu' } }));
    const past = (title, organizerId, days, extra = {}) => prisma.event.create({ data: {
      title, organizerId, organizationId, slug: randomUUID(), location: 'Huế', description: `Lượt ${days}`, bannerUrl: '/uploads/a.webp',
      startTime: new Date(now.getTime() - days * DAY), endTime: new Date(now.getTime() - days * DAY + 7_200_000), ...extra,
    } });
    await past(TITLE, demo.id, 40);
    const source = await past(TITLE, demo.id, 10, {
      ticketTypes: { create: { name: 'Vé tham quan', price: 120000, totalQuantity: 100, availableQuantity: 3, saleEnd: now } },
      promoCodes: { create: [
        { code: 'CONGKHAI', discountType: 'PERCENT', discountValue: 10, maxUses: 5, usedCount: 5, isPublic: true },
        { code: 'RIENG', discountType: 'PERCENT', discountValue: 50 },
      ] },
      staff: { create: { userId: other.id } },
    });
    // Không được mở lại: tên lạ, sự kiện thử của tài khoản demo, sự kiện của người dùng thật.
    await past(`Sự kiện lạ ${stamp}`, demo.id, 10);
    await past('Hội Chợ Sách Hà Nội', demo.id, 10, { isSandbox: true });
    await past('Lần Hẹn Hò Acoustic', other.id, 10);
    const before = await prisma.event.findUnique({ where: { id: source.id }, include: { ticketTypes: true, promoCodes: true } });

    await refreshDemoEvents(now);
    const upcoming = await prisma.event.findMany({
      where: { organizationId, startTime: { gt: now } }, include: { ticketTypes: true, promoCodes: true, staff: true },
    });
    assert.equal(upcoming.length, 1);
    const [event] = upcoming;
    assert.equal(event.title, TITLE);
    assert.equal(event.category, 'EXHIBITION');
    assert.equal(event.description, 'Lượt 10');
    assert.equal(event.bannerUrl, '/uploads/a.webp');
    assert.equal(event.isSandbox, false);
    assert.equal(event.endTime - event.startTime, 7_200_000);
    assert.ok(event.startTime - now > DAY && event.startTime - now < 68 * DAY);
    assert.deepEqual(event.ticketTypes.map(t => [t.name, Number(t.price), t.totalQuantity, t.availableQuantity, t.saleEnd]),
      [['Vé tham quan', 120000, 100, 100, null]]);
    assert.deepEqual(event.promoCodes.map(p => [p.code, p.usedCount, p.isPublic]), [['CONGKHAI', 0, true]]);
    assert.deepEqual(event.staff.map(s => s.userId), [other.id]);
    assert.deepEqual(await prisma.event.findUnique({ where: { id: source.id }, include: { ticketTypes: true, promoCodes: true } }), before);

    await refreshDemoEvents(now);
    assert.equal(await prisma.event.count({ where: { organizationId } }), 6);
    // Lượt mới cũng đã qua thì mở tiếp, chép từ lượt gần nhất.
    await refreshDemoEvents(new Date(event.startTime.getTime() + DAY));
    assert.equal(await prisma.event.count({ where: { organizationId, title: TITLE } }), 4);
    console.log('✅ Đã kiểm tra mở lượt mới cho sự kiện mẫu.');
  } finally {
    if (organizationId) {
      await prisma.event.deleteMany({ where: { organizationId } });
      await prisma.organization.delete({ where: { id: organizationId } });
    }
    await prisma.user.deleteMany({ where: { id: { in: users.map(u => u.id) } } });
    await prisma.$disconnect();
    redisClient.disconnect();
    cacheClient.disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
