import { EventCategory } from '@prisma/client';
import { DEMO_DOMAIN, isAutoDemoEventsEnabled } from '../config/demo';
import { redisClient } from '../config/redis';
import { DEMO_EVENT_TEMPLATES, type DemoEventTemplate } from '../content/demoEvents';
import { invalidateEventList } from '../utils/cache';
import { logUnexpectedError } from '../utils/errors';
import prisma from '../utils/prisma';
import { createEventSlug } from '../utils/slug';
import { saveImage } from '../utils/storage';

const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;
const FIRST_DAY = 2;
const LAST_DAY = 60;
const LOCK_KEY = 'demo-events:lock';
const LOCK_SECONDS = 10 * 60;

/**
 * Sự kiện mẫu được mở lại. Ghi rõ tên để không nhân bản sự kiện ai đó tạo thử; ghi danh mục vì
 * các sự kiện mẫu đời đầu trong database còn là OTHER.
 */
const DEMO_EVENTS: ReadonlyArray<readonly [title: string, category: EventCategory]> = [
  ['Lần Hẹn Hò Acoustic', 'MUSIC'],
  ['Lễ Hội Hải Sản Biển Đông Đà Nẵng', 'FOOD'],
  ['Triển Lãm Sắc Màu', 'EXHIBITION'],
  ['Giải Chạy Cầu Cần Thơ', 'SPORTS'],
  ['Đêm Nhạc Trịnh Giữa Lòng Sài Gòn', 'MUSIC'],
  ['Workshop Nhiếp Ảnh Phố Cổ Hà Nội', 'WORKSHOP'],
  ['Lễ Hội Hoa Đăng Sông Hương', 'FESTIVAL'],
  ['Tối Stand-up Sài Gòn', 'THEATER'],
  ['Diễn Đàn AI & Sản Phẩm Số Việt Nam', 'CONFERENCE'],
  ['Đêm Nhạc Jazz Bên Bờ Sông Hàn', 'MUSIC'],
  ['Hội Chợ Sách Hà Nội', 'FESTIVAL'],
  ['Giải Chạy Đường Biển Nha Trang', 'SPORTS'],
  ['Triển Lãm Pháp Lam & Cổ Vật Triều Nguyễn', 'EXHIBITION'],
  ['Đêm Indie Trên Đồi Thông Đà Lạt', 'MUSIC'],
  ['Workshop Làm Gốm Thủ Công Duyên Hải', 'WORKSHOP'],
  ['Lễ Hội Ẩm Thực Phố Cũ', 'FOOD'],
  ['Đêm Nhã Nhạc & Tuồng Cổ Cung Đình', 'THEATER'],
  ['Đêm Ngắm Sao & Giao Lưu Thiên Văn Cao Nguyên', 'OTHER'],
  ['Lễ Hội Ánh Sáng & Âm Nhạc Sông Hàn', 'FESTIVAL'],
  ...DEMO_EVENT_TEMPLATES.map(({ title, category }) => [title, category] as const),
];

/** Cùng giờ với lượt trước; hai phần ba số sự kiện dời tới thứ bảy hoặc chủ nhật kế tiếp. */
export function nextStart(previous: Date, daysAhead: number, index: number, now: Date): Date {
  const timeOfDay = (previous.getTime() + VN_OFFSET_MS) % DAY_MS;
  let day = Math.floor((now.getTime() + VN_OFFSET_MS) / DAY_MS) + daysAhead;
  if (index % 3 !== 2) {
    const weekday = new Date(day * DAY_MS).getUTCDay();
    day += ((index % 3 === 0 ? 6 : 7) - weekday + 7) % 7;
  }
  return new Date(day * DAY_MS + timeOfDay - VN_OFFSET_MS);
}

/** Lưu ảnh vào kho của web; tải lỗi thì dùng thẳng link gốc, vì các lượt sau chép lại ảnh của lượt này. */
async function saveBanner(photo: string): Promise<string> {
  const url = `https://images.unsplash.com/photo-${photo}?w=1600&q=80&auto=format&fit=crop`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await saveImage(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.warn('[demo-events] Không lưu được ảnh mẫu:', error instanceof Error ? error.message : error);
    return url;
  }
}

/** Lượt đầu của sự kiện chưa từng có. Trả false khi chưa có tài khoản hoặc nhóm ban tổ chức demo. */
async function createFromTemplate(template: DemoEventTemplate, daysAhead: number, index: number, now: Date): Promise<boolean> {
  const owner = await prisma.organizationMember.findFirst({
    where: { role: 'OWNER', user: { email: template.organizer + DEMO_DOMAIN } },
    orderBy: { createdAt: 'asc' },
    select: { userId: true, organizationId: true },
  });
  if (!owner) return false;
  const { title, category, location, description, start, hours, photo, tickets } = template;
  const startTime = nextStart(new Date(`2026-01-01T${start}:00+07:00`), daysAhead, index, now);
  await prisma.event.create({
    data: {
      title, category, location, description, startTime,
      slug: createEventSlug(title),
      endTime: new Date(startTime.getTime() + hours * 3_600_000),
      bannerUrl: await saveBanner(photo),
      organizerId: owner.userId,
      organizationId: owner.organizationId,
      ticketTypes: { create: tickets.map(([name, price, quantity]) => ({ name, price, totalQuantity: quantity, availableQuantity: quantity })) },
    },
  });
  return true;
}

/**
 * Mở lượt mới cho sự kiện mẫu không còn lượt nào sắp diễn ra, chép nội dung và ảnh từ lượt gần nhất.
 * Chưa có lượt nào thì tạo theo content/demoEvents.ts.
 * Không sửa hay xoá sự kiện, đơn hàng đang có. Chạy lại ngay sau đó thì không tạo thêm.
 */
export async function refreshDemoEvents(now = new Date()): Promise<number> {
  const known = { title: { in: DEMO_EVENTS.map(([title]) => title) }, isSandbox: false, organizer: { email: { endsWith: DEMO_DOMAIN } } };
  const upcoming = new Set((await prisma.event.findMany({
    where: { ...known, cancelledAt: null, startTime: { gt: now } }, select: { title: true },
  })).map(event => event.title));
  const missing = DEMO_EVENTS.filter(([title]) => !upcoming.has(title));

  let created = 0;
  for (const [index, [title, category]] of missing.entries()) {
    const source = await prisma.event.findFirst({
      where: { ...known, title },
      orderBy: { startTime: 'desc' },
      include: { ticketTypes: true, promoCodes: { where: { active: true, isPublic: true } }, staff: true },
    });
    // Thiếu nhiều thì rải đều từ ngày kia tới 60 ngày sau; thiếu một thì đặt ở cuối khoảng.
    const daysAhead = LAST_DAY - Math.round((index * (LAST_DAY - FIRST_DAY)) / Math.max(missing.length - 1, 1));
    const position = DEMO_EVENTS.findIndex(([name]) => name === title);
    if (!source) {
      const template = DEMO_EVENT_TEMPLATES.find(item => item.title === title);
      if (template && await createFromTemplate(template, daysAhead, position, now)) created++;
      continue;
    }
    const startTime = nextStart(source.startTime, daysAhead, position, now);
    await prisma.event.create({
      data: {
        title, category, startTime,
        slug: createEventSlug(title),
        description: source.description,
        location: source.location,
        bannerUrl: source.bannerUrl,
        endTime: new Date(startTime.getTime() + source.endTime.getTime() - source.startTime.getTime()),
        queueEnabled: source.queueEnabled,
        queueActiveLimit: source.queueActiveLimit,
        dynamicQrOnly: source.dynamicQrOnly,
        organizerId: source.organizerId,
        organizationId: source.organizationId,
        ticketTypes: { create: source.ticketTypes.map(({ name, price, totalQuantity }) =>
          ({ name, price, totalQuantity, availableQuantity: totalQuantity })) },
        promoCodes: { create: source.promoCodes.map(({ code, discountType, discountValue, maxUses, perUserLimit }) =>
          ({ code, discountType, discountValue, maxUses, perUserLimit, endsAt: startTime, isPublic: true })) },
        staff: { create: source.staff.map(({ userId }) => ({ userId })) },
      },
    });
    created++;
  }
  if (created > 0) await invalidateEventList();
  return created;
}

/** Chạy lúc khởi động rồi mỗi ngày một lần, chỉ khi DEMO_AUTO_EVENTS=true. */
export function startDemoEventsJob(): void {
  if (!isAutoDemoEventsEnabled()) return;
  const run = async () => {
    try {
      // Lúc deploy có hai server cùng chạy: chỉ một bên giữ được khoá. Khoá tự hết hạn.
      if (await redisClient.set(LOCK_KEY, '1', 'EX', LOCK_SECONDS, 'NX') !== 'OK') return;
      const created = await refreshDemoEvents();
      if (created > 0) console.log(`[demo-events] Đã mở ${created} sự kiện mẫu mới`);
    } catch (error) {
      logUnexpectedError('demo-events', error, ['[demo-events] Lỗi khi mở sự kiện mẫu mới']);
    }
  };
  void run();
  setInterval(() => void run(), DAY_MS).unref();
}
