import { isRestrictedDemo } from '../config/demo';
import { loadEventWithPermission } from '../utils/orgPermissions';
import { resolveEventOrganization } from '../utils/organizations';
import { runWithDeadlockRetry } from '../utils/deadlockRetry';
import { Request, Response } from 'express';
import { EventCategory, Prisma } from '@prisma/client';
import prisma from '../utils/prisma';
import { notifyWaitlist } from '../utils/waitlistNotify';
import { createEventSlug } from '../utils/slug';
import { AppError, handleControllerError } from '../utils/errors';
import {
  cacheGetOrLoad,
  detailCacheKey,
  getListVersion,
  invalidateEventList,
  invalidateEventDetails,
  listCacheKey,
} from '../utils/cache';
import { parseEventFilters } from '../utils/eventFilters';
import { parsePagination } from '../utils/pagination';
import { locationNames, searchSpellings } from '../utils/places';

/** Giới hạn tham số của API danh sách công khai. */
const MAX_SEARCH_LENGTH = 100;

/**
 * Thông tin nhà tổ chức được phép xuất hiện ở API CÔNG KHAI.
 * Không có email: người chưa đăng nhập không được thu thập email từ đây.
 */
const PUBLIC_ORGANIZER_SELECT = { id: true, fullName: true } as const;
const PUBLIC_EVENT_INCLUDE = {
  organizer: { select: PUBLIC_ORGANIZER_SELECT },
  ticketTypes: true,
} as const;

/**
 * Xoá các đơn EXPIRED và CANCELLED đang tham chiếu tới những loại vé sắp bị xoá.
 *
 * Các đơn này đã trả vé về kho nhưng vẫn giữ dòng `Ticket` để người mua xem lại
 * lịch sử. Khoá ngoại tickets -> ticket_types là RESTRICT, nên nếu không dọn thì
 * mọi sự kiện từng có đơn hết hạn hoặc bị huỷ đều không xoá được.
 *
 * Tìm id trước rồi mới xoá: `deleteMany` với điều kiện quan hệ sinh câu truy vấn
 * mà MySQL từ chối (lỗi 1093). Đơn PENDING/CONFIRMED không bị đụng tới: khoá ngoại
 * vẫn chặn (P2003) và transaction của nơi gọi được rollback toàn bộ.
 */
const deleteReleasedOrdersOf = async (
  tx: Prisma.TransactionClient,
  ticketTypeIds: string[]
): Promise<void> => {
  if (ticketTypeIds.length === 0) return;

  const orders = await tx.order.findMany({
    where: { status: { in: ['EXPIRED', 'CANCELLED'] }, tickets: { some: { ticketTypeId: { in: ticketTypeIds } } } },
    select: { id: true },
  });

  if (orders.length > 0) {
    await tx.order.deleteMany({ where: { id: { in: orders.map((order) => order.id) } } });
  }
};

// 1. Tạo sự kiện mới
export const createEvent = async (req: Request, res: Response) => {
  try {
    const { title, description, location, category, queueEnabled, dynamicQrOnly, queueActiveLimit, bannerUrl, startTime, endTime, ticketTypes } = req.body;
    const organizerId = req.user?.userId;

    if (!organizerId) {
      return res.status(401).json({ message: 'Không xác định được thông tin người tạo!' });
    }

    if (!title || !location || !startTime || !endTime) {
      return res.status(400).json({ message: 'Vui lòng nhập đầy đủ các trường bắt buộc!' });
    }

    const isSandbox = isRestrictedDemo(req.user?.email ?? '');
    const create = () => runWithDeadlockRetry(async tx => {
      const organizationId = await resolveEventOrganization(req, tx, req.body.organizationId);
      return tx.event.create({
        data: {
          slug: createEventSlug(title),
          title,
          description,
          location,
          category,
          queueEnabled,
          dynamicQrOnly,
          queueActiveLimit,
          bannerUrl,
          startTime: new Date(startTime),
          endTime: new Date(endTime),
          organizerId,
          organizationId,
          isSandbox,
          ticketTypes: ticketTypes && ticketTypes.length > 0 ? {
            create: ticketTypes.map((ticket: { name: string; price: number; totalQuantity: number; saleStart?: string | null; saleEnd?: string | null }) => ({
              name: ticket.name,
              price: ticket.price,
              totalQuantity: ticket.totalQuantity,
              saleStart: ticket.saleStart ? new Date(ticket.saleStart) : null,
              saleEnd: ticket.saleEnd ? new Date(ticket.saleEnd) : null,
              availableQuantity: ticket.totalQuantity,
            })),
          } : undefined,
        },
        include: {
          ticketTypes: true,
        },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });

    let newEvent;
    for (let attempt = 0; ; attempt++) {
      try { newEvent = await create(); break; }
      catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002' || attempt >= 3) throw error;
      }
    }

    // Vô hiệu cache danh sách khi có event mới.
    // Chỉ tăng version (O(1)) thay cho `KEYS events:list:*` (O(N) và chặn Redis).
    await invalidateEventList();

    return res.status(201).json({
      message: isSandbox
        ? 'Tạo sự kiện thành công! Sự kiện tạo bằng tài khoản demo không hiện trên trang chủ.'
        : 'Tạo sự kiện thành công!',
      event: newEvent,
    });
  } catch (error) {
    return handleControllerError(res, 'createEvent', error);
  }
};

// 2. Lấy danh sách sự kiện (Có Redis Cache)
export const getEvents = async (req: Request, res: Response) => {
  try {
    // Đây là API công khai và các giá trị này còn nằm trong khoá cache, nên phải
    // giới hạn: không để một request tải cả bảng hay làm phình Redis.
    const { page, limit, skip } = parsePagination(req.query, 10);
    const search = String(req.query.search ?? '').trim().slice(0, MAX_SEARCH_LENGTH);

    // Khoá cache có kèm version: khi version tăng, mọi key cũ trở nên vô hình.
    const version = await getListVersion();
    const status = req.query.status === 'ended' ? 'ended' : 'upcoming';
    const filters = parseEventFilters(req.query);
    const cacheKey = listCacheKey(version, page, limit, search, status, filters);

    // cacheGetOrLoad lo cả ba việc: đọc cache, chống stampede, và cho biết dữ liệu
    // đến từ đâu ('cache' | 'database') — vừa để FE biết, vừa để đo hit rate.
    const { value: result, source } = await cacheGetOrLoad(cacheKey, async () => {
      const now = new Date();
      const whereCondition: Prisma.EventWhereInput = {
        cancelledAt: null,
        isSandbox: false,
        category: filters.category,
        startTime: filters.from || filters.to ? { gte: filters.from, lte: filters.to } : undefined,
        ticketTypes: filters.minPrice !== undefined || filters.maxPrice !== undefined
          ? { some: { price: { gte: filters.minPrice, lte: filters.maxPrice } } }
          : undefined,
        AND: [
          { endTime: status === 'ended' ? { lt: now } : { gte: now } },
          ...(search
            ? [{ OR: searchSpellings(search).flatMap(text => [{ title: { contains: text } }, { location: { contains: text } }]) }]
            : []),
          ...(filters.location ? [{ OR: locationNames(filters.location).map(name => ({ location: { contains: name } })) }] : []),
        ],
      };

      const [events, total] = await Promise.all([
        prisma.event.findMany({
          where: whereCondition,
          skip,
          take: limit,
          orderBy: [{ startTime: status === 'ended' ? 'desc' : 'asc' }, { id: 'asc' }],
          include: PUBLIC_EVENT_INCLUDE,
        }),
        prisma.event.count({ where: whereCondition }),
      ]);

      return {
        data: events,
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      };
    });

    return res.json({
      source,
      ...result,
    });
  } catch (error) {
    return handleControllerError(res, 'getEvents', error);
  }
};

// Dùng chung version danh sách để mọi thay đổi sự kiện/tồn kho vô hiệu cả discovery.
export const getEventCategories = async (_req: Request, res: Response) => {
  try {
    const version = await getListVersion();
    const { value } = await cacheGetOrLoad(`events:list:v${version}:categories`, async () => {
      const groups = await prisma.event.groupBy({
        by: ['category'],
        where: { cancelledAt: null, isSandbox: false, endTime: { gt: new Date() } },
        _count: { _all: true },
      });
      const counts = new Map(groups.map(group => [group.category, group._count._all]));
      return Object.values(EventCategory).map(category => ({ category, count: counts.get(category) ?? 0 }));
    });
    return res.json({ data: value });
  } catch (error) {
    return handleControllerError(res, 'getEventCategories', error);
  }
};

export const getEventHighlights = async (_req: Request, res: Response) => {
  try {
    const version = await getListVersion();
    const { value } = await cacheGetOrLoad(`events:list:v${version}:highlights`, async () => {
      const now = new Date();
      const weekEnd = new Date(now.getTime() + 7 * 86400000);
      // Demo nhỏ: chỉ đọc tối đa 200 sự kiện chưa kết thúc mới nhất rồi lọc bằng JS.
      const events = await prisma.event.findMany({
        where: { cancelledAt: null, isSandbox: false, endTime: { gt: now } },
        take: 200,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        include: PUBLIC_EVENT_INCLUDE,
      });
      // Tỷ lệ thấp nhất trong các loại vé còn bán được; loại hết vé không tham gia.
      const remainingRatio = (event: typeof events[number]) => Math.min(
        ...event.ticketTypes
          .filter(ticket => ticket.totalQuantity > 0 && ticket.availableQuantity > 0
            && ticket.availableQuantity * 5 <= ticket.totalQuantity)
          .map(ticket => ticket.availableQuantity / ticket.totalQuantity)
      );
      const almostSoldOut = events
        .map(event => ({ event, ratio: remainingRatio(event) }))
        .filter(item => Number.isFinite(item.ratio))
        .sort((a, b) => a.ratio - b.ratio || a.event.id.localeCompare(b.event.id))
        .slice(0, 8).map(item => item.event);
      const almostSoldOutIds = new Set(almostSoldOut.map(event => event.id));
      // Mỗi sự kiện chỉ ở một hàng (ưu tiên: sắp hết vé > tuần này > mới mở bán) để trang chủ không lặp.
      // endTime > now đã bảo đảm sự kiện bắt đầu trước now vẫn đang diễn ra.
      const thisWeek = events.filter(event => event.startTime < weekEnd && !almostSoldOutIds.has(event.id))
        .sort((a, b) => a.startTime.getTime() - b.startTime.getTime() || a.id.localeCompare(b.id))
        .slice(0, 8);
      const shownIds = new Set([...almostSoldOutIds, ...thisWeek.map(event => event.id)]);
      return {
        thisWeek,
        almostSoldOut,
        newlyOnSale: events.filter(event => !shownIds.has(event.id)).slice(0, 8),
      };
    });
    return res.json({ data: value });
  } catch (error) {
    return handleControllerError(res, 'getEventHighlights', error);
  }
};

/** Sự kiện công khai sắp diễn ra cho sitemap.xml. */
export const loadSitemapEvents = async () => {
  const version = await getListVersion();
  const { value } = await cacheGetOrLoad(`events:list:v${version}:sitemap`, () => prisma.event.findMany({
    where: { cancelledAt: null, isSandbox: false, endTime: { gt: new Date() } },
    select: { slug: true, updatedAt: true },
    orderBy: { startTime: 'asc' },
    take: 1000,
  }));
  return value;
};

// Slug chỉ tra ID; mọi đường đọc dùng chung cache theo ID để vô hiệu nhất quán.
export const loadEventDetail = async (idOrSlug: string) => {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrSlug);
  const id = isUuid ? idOrSlug.toLowerCase() : (await prisma.event.findUnique({ where: { slug: idOrSlug }, select: { id: true } }))?.id;
  return cacheGetOrLoad(detailCacheKey(id ?? idOrSlug), () => id ? prisma.event.findUnique({
    where: { id }, include: { organizer: { select: PUBLIC_ORGANIZER_SELECT }, ticketTypes: true },
  }) : Promise.resolve(null));
};

// 3. Lấy chi tiết 1 sự kiện (Có Redis Cache)
export const getEventById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const { value: event, source } = await loadEventDetail(id);

    if (!event) {
      return res.status(404).json({ message: 'Không tìm thấy sự kiện!' });
    }

    return res.json({
      source,
      data: event,
    });
  } catch (error) {
    return handleControllerError(res, 'getEventById', error);
  }
};

// 4. Cập nhật sự kiện
export const updateEvent = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { title, description, location, category, queueEnabled, dynamicQrOnly, queueActiveLimit, bannerUrl, startTime, endTime } = req.body;

    // `undefined` (client không gửi) = KHÔNG đụng tới loại vé.
    // Mảng rỗng `[]` = người dùng đã xoá hết loại vé -> reconcile thật sự.
    // Phân biệt hai ý này là điều kiện để không "xoá oan" khi sửa mỗi tiêu đề.
    const ticketTypesInput:
      | Array<{ id?: string; name: string; price: number; totalQuantity: number; saleStart?: string | null; saleEnd?: string | null }>
      | undefined = req.body.ticketTypes;

    const event = await loadEventWithPermission(req, id, 'event.edit');
    // Sự kiện mẫu hiện công khai: khách dùng thử không được đổi nội dung.
    if (!event.isSandbox && isRestrictedDemo(req.user?.email ?? '')) {
      throw new AppError('Tài khoản demo chỉ sửa được sự kiện do tài khoản demo tạo!', 403);
    }
    const existingEvent = { ...event, ticketTypes: await prisma.ticketType.findMany({ where: { eventId: id } }) };

    if (existingEvent.cancelledAt) throw new AppError('Sự kiện đã bị huỷ!', 409);

    const effectiveTickets = ticketTypesInput ?? existingEvent.ticketTypes;
    for (const ticket of effectiveTickets) {
      const old = 'id' in ticket ? existingEvent.ticketTypes.find(t => t.id === ticket.id) : undefined;
      const saleStart = ticket.saleStart === undefined ? old?.saleStart : ticket.saleStart;
      const saleEnd = ticket.saleEnd === undefined ? old?.saleEnd : ticket.saleEnd;
      if (saleEnd && ((saleStart && new Date(saleEnd) <= new Date(saleStart)) || new Date(saleEnd) > new Date(endTime))) {
        throw new AppError('Thời gian ngừng bán phải sau mở bán và không sau khi sự kiện kết thúc!');
      }
    }

    // Bước 1: phân loại yêu cầu thành 3 nhóm rõ ràng dựa trên ID.
    // Match theo ID (không theo index) vì thứ tự mảng không được đảm bảo.
    type UpdatePlan = {
      id: string;
      name: string;
      price: number;
      totalQuantity: number;
      saleStart?: string | null;
      saleEnd?: string | null;
      oldTotal: number;
      delta: number;
    };

    const updates: UpdatePlan[] = [];
    const creates: Array<{ name: string; price: number; totalQuantity: number; saleStart?: string | null; saleEnd?: string | null }> = [];
    const deletes: string[] = [];

    if (ticketTypesInput !== undefined) {
      const existingById = new Map(existingEvent.ticketTypes.map((t) => [t.id, t]));
      const seenIds = new Set<string>();

      for (const input of ticketTypesInput) {
        if (input.id) {
          const current = existingById.get(input.id);

          // ID không thuộc sự kiện này -> chặn ngay, tránh sửa dữ liệu event khác.
          if (!current) {
            return res.status(400).json({
              message: 'Loại vé không thuộc sự kiện này!',
            });
          }

          if (seenIds.has(input.id)) {
            return res.status(400).json({
              message: `Loại vé "${input.name}" bị gửi trùng trong yêu cầu!`,
            });
          }
          seenIds.add(input.id);

          const sold = current.totalQuantity - current.availableQuantity;
          if (input.totalQuantity < sold) {
            return res.status(400).json({
              message: `Số lượng vé "${input.name}" không được giảm xuống dưới ${sold} (số vé đã bán)!`,
            });
          }

          updates.push({
            id: input.id,
            saleStart: input.saleStart,
            saleEnd: input.saleEnd,
            name: input.name,
            price: input.price,
            totalQuantity: input.totalQuantity,
            oldTotal: current.totalQuantity,
            delta: input.totalQuantity - current.totalQuantity,
          });
        } else {
          creates.push({
            saleStart: input.saleStart,
            saleEnd: input.saleEnd,
            name: input.name,
            price: input.price,
            totalQuantity: input.totalQuantity,
          });
        }
      }

      // Loại vé cũ không còn trong input -> chỉ được xoá nếu chưa bán vé nào.
      for (const current of existingEvent.ticketTypes) {
        if (seenIds.has(current.id)) continue;

        const sold = current.totalQuantity - current.availableQuantity;
        if (sold > 0) {
          return res.status(400).json({
            message: `Không thể xoá loại vé "${current.name}" vì đã có ${sold} vé được bán!`,
          });
        }
        deletes.push(current.id);
      }
    }

    // Bước 2: ghi tất cả trong MỘT transaction.
    // dùng `increment delta` thay vì gán `availableQuantity` tuyệt đối:
    // nếu có người mua chen giữa lúc đọc và lúc ghi, phép cộng vẫn đúng
    // (available = total - sold), còn gán tuyệt đối sẽ ghi đè mất lượt mua đó.
    const updatedEvent = await prisma.$transaction(async (tx) => {
      const changed = await tx.event.updateMany({
        where: { id, cancelledAt: null },
        data: {
          title,
          description,
          location,
          category,
          queueEnabled,
          dynamicQrOnly,
          queueActiveLimit,
          bannerUrl,
          startTime: new Date(startTime),
          endTime: new Date(endTime),
        },
      });

      if (!changed.count) throw new AppError('Sự kiện đã bị huỷ!', 409);

      for (const plan of updates) {
        const result = await tx.ticketType.updateMany({
          where: {
            id: plan.id,
            eventId: id,
            // Optimistic concurrency: totalQuantity phải còn đúng như lúc đọc.
            totalQuantity: plan.oldTotal,
            // Nếu thu hẹp tổng, đảm bảo không kéo tồn kho xuống âm.
            ...(plan.delta < 0 ? { availableQuantity: { gte: -plan.delta } } : {}),
          },
          data: {
            saleStart: plan.saleStart === undefined ? undefined : plan.saleStart ? new Date(plan.saleStart) : null,
            saleEnd: plan.saleEnd === undefined ? undefined : plan.saleEnd ? new Date(plan.saleEnd) : null,
            name: plan.name,
            price: plan.price,
            totalQuantity: plan.totalQuantity,
            availableQuantity: { increment: plan.delta },
          },
        });

        if (result.count === 0) {
          throw new AppError(
            'Loại vé vừa được thay đổi bởi thao tác khác, vui lòng tải lại và thử lại!'
          );
        }
      }

      if (deletes.length > 0) {
        await deleteReleasedOrdersOf(tx, deletes);
        await tx.ticketType.deleteMany({
          where: { id: { in: deletes }, eventId: id },
        });
      }

      if (creates.length > 0) {
        await tx.ticketType.createMany({
          data: creates.map((ticket) => ({
            eventId: id,
            name: ticket.name,
            price: ticket.price,
            totalQuantity: ticket.totalQuantity,
            saleStart: ticket.saleStart ? new Date(ticket.saleStart) : null,
            saleEnd: ticket.saleEnd ? new Date(ticket.saleEnd) : null,
            availableQuantity: ticket.totalQuantity,
          })),
        });
      }

      return tx.event.findUniqueOrThrow({
        where: { id },
        include: {
          ticketTypes: true,
          organizer: {
            select: { id: true, fullName: true, email: true },
          },
        },
      });
    });

    void notifyWaitlist(updates.filter(plan => plan.delta > 0).map(plan => ({
      ticketTypeId: plan.id, quantity: plan.delta,
    }))).catch(() => console.error('[waitlist] Lỗi báo vé bổ sung'));

    // Vô hiệu cache chi tiết và danh sách
    await Promise.all([invalidateEventDetails(id), invalidateEventList()]);

    return res.json({
      message: 'Cập nhật sự kiện thành công!',
      event: updatedEvent,
    });
  } catch (error: any) {
    // Lưới an toàn cuối: FK RESTRICT của tickets -> ticket_types.
    if (error?.code === 'P2003') {
      return res.status(400).json({ message: 'Không thể xóa loại vé đã có người mua!' });
    }
    return handleControllerError(res, 'updateEvent', error);
  }
};

// 5. Xóa sự kiện
export const deleteEvent = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    // Xóa sự kiện (cascade xóa ticket types), kèm các đơn đã hết hạn hoặc bị huỷ của nó.
    // Còn đơn PENDING/CONFIRMED thì FK RESTRICT giữ lại -> P2003 -> rollback cả
    // transaction, nên các đơn đó cũng không bị xoá oan.
    await runWithDeadlockRetry(async (tx) => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${id} FOR UPDATE`;
      await loadEventWithPermission(req, id, 'event.delete', tx);
      const ticketTypes = await tx.ticketType.findMany({ where: { eventId: id }, select: { id: true } });
      const pending = await tx.order.findFirst({
        where: { refundStatus: 'PENDING', tickets: { some: { ticketType: { eventId: id } } } },
        select: { id: true },
      });
      if (pending) throw new AppError('Còn đơn chưa hoàn tiền, chưa thể xoá sự kiện!', 409);
      await deleteReleasedOrdersOf(tx, ticketTypes.map(ticketType => ticketType.id));
      await tx.event.delete({ where: { id } });
    });

    // Vô hiệu cache
    await Promise.all([invalidateEventDetails(id), invalidateEventList()]);

    return res.json({
      message: 'Xóa sự kiện thành công!',
    });
  } catch (error: any) {
    if (error?.code === 'P2003') {
      return res.status(400).json({
        message: 'Không thể xóa sự kiện vì đang có đơn giữ chỗ hoặc vé đã bán!',
      });
    }
    return handleControllerError(res, 'deleteEvent', error);
  }
};