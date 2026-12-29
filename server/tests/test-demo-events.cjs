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

  // Lỗi gõ trong danh sách sự kiện mẫu sẽ làm job dừng giữa chừng trên web thật, nên kiểm trước.
  const { DEMO_EVENT_TEMPLATES } = require(resolve(SERVER_DIR, 'src/content/demoEvents'));
  const { LIMITS } = require(resolve(SERVER_DIR, 'src/utils/validation'));
  assert.equal(new Set(DEMO_EVENT_TEMPLATES.map(event => event.title)).size, DEMO_EVENT_TEMPLATES.length);
  assert.equal(new Set(DEMO_EVENT_TEMPLATES.map(event => event.photo)).size, DEMO_EVENT_TEMPLATES.length);
  for (const event of DEMO_EVENT_TEMPLATES) {
    assert.ok(event.title.length <= LIMITS.TITLE && event.location.length <= LIMITS.LOCATION && event.description.length <= LIMITS.DESCRIPTION, event.title);
    assert.match(event.start, /^([01]\d|2[0-3]):[0-5]\d$/, event.title);
    assert.ok(event.hours > 0 && event.tickets.length && event.tickets.every(([name, price, quantity]) => name && price >= 0 && quantity > 0), event.title);
  }

  const stamp = randomUUID();
  const now = new Date();
  const user = (name, domain) => prisma.user.create({ data: { email: `${name}-${stamp}@${domain}`, password: 'x', fullName: name } });
  const users = [];
  const realFetch = global.fetch;
  // Không gọi mạng: mọi ảnh đều lỗi nên phải dùng link gốc.
  let downloads = 0;
  global.fetch = async () => { downloads++; return new Response('', { status: 503 }); };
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

    // Sự kiện chưa từng có: chỉ tạo khi có ban tổ chức demo, đúng nội dung, chạy lại không tạo thêm.
    const template = DEMO_EVENT_TEMPLATES.find(item => item.organizer === 'organizer4');
    const mine = { organizationId, title: template.title };
    assert.equal(await prisma.event.count({ where: mine }), 0);
    const email = 'organizer4@eventhub.demo';
    assert.equal(await prisma.user.count({ where: { email } }), 0, `Database test không được có sẵn ${email}`);
    const host = await prisma.user.create({ data: { email, password: 'x', fullName: 'Ban tổ chức', role: 'ORGANIZER' } }); users.push(host);
    await refreshDemoEvents(now);
    assert.equal(await prisma.event.count({ where: mine }), 0);
    await prisma.organizationMember.create({ data: { organizationId, userId: host.id, role: 'OWNER' } });
    downloads = 0;
    await refreshDemoEvents(now);
    const wanted = DEMO_EVENT_TEMPLATES.filter(item => item.organizer === 'organizer4');
    assert.equal(downloads, wanted.length);
    const opened = await prisma.event.findMany({ where: { organizationId, organizerId: host.id }, include: { ticketTypes: { orderBy: { price: 'asc' } } } });
    assert.deepEqual(opened.map(row => row.title).sort(), wanted.map(item => item.title).sort());
    const first = opened.find(row => row.title === template.title);
    assert.equal(first.description, template.description);
    assert.equal(first.category, template.category);
    assert.ok(first.bannerUrl.includes(template.photo));
    assert.equal(first.endTime - first.startTime, template.hours * 3_600_000);
    assert.equal(first.startTime.toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' }), template.start);
    assert.ok(first.startTime > now);
    assert.deepEqual(first.ticketTypes.map(t => [t.name, Number(t.price), t.totalQuantity, t.availableQuantity]),
      [...template.tickets].sort((a, b) => a[1] - b[1]).map(([name, price, quantity]) => [name, price, quantity, quantity]));
    await refreshDemoEvents(now);
    assert.equal(await prisma.event.count({ where: { organizerId: host.id } }), wanted.length);
    assert.equal(downloads, wanted.length);
    // Lượt sau chép lại ảnh, không tải nữa.
    await refreshDemoEvents(new Date(first.startTime.getTime() + DAY));
    assert.equal(await prisma.event.count({ where: mine }), 2);
    assert.equal(downloads, wanted.length);
    console.log('✅ Đã kiểm tra mở lượt mới cho sự kiện mẫu.');
  } finally {
    global.fetch = realFetch;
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
