import { organizationFilter, permissionsForRole } from '../utils/orgPermissions';
import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';
import prisma from '../utils/prisma';
import { handleControllerError } from '../utils/errors';
import { parsePagination } from '../utils/pagination';

function myEventsWhere(req: Request): Prisma.EventWhereInput {
  const search = String(req.query.search ?? '').trim();
  return {
    ...organizationFilter(req),
    organization: { members: { some: { userId: req.user!.userId } } },
    ...(search ? { OR: [{ title: { contains: search } }, { location: { contains: search } }] } : {}),
  };
}

export const listMyEvents = async (req: Request, res: Response) => {
  try {
    const { userId, currentRole } = req.user!;
    const { page, limit, skip } = parsePagination(req.query);
    const where = myEventsWhere(req);

    // Sự kiện còn hiệu lực lên trước (gần nhất trước), rồi tới sự kiện đã kết thúc hoặc đã huỷ
    // (mới nhất trước). Prisma không sắp theo điều kiện được nên đọc hai nhóm nối tiếp nhau.
    const now = new Date();
    const activeWhere: Prisma.EventWhereInput = { AND: [where, { cancelledAt: null, endTime: { gt: now } }] };
    const pastWhere: Prisma.EventWhereInput = {
      AND: [where, { OR: [{ cancelledAt: { not: null } }, { endTime: { lte: now } }] }],
    };
    const [activeCount, pastCount] = await Promise.all([
      prisma.event.count({ where: activeWhere }),
      prisma.event.count({ where: pastWhere }),
    ]);
    const total = activeCount + pastCount;
    const activeTake = Math.min(limit, Math.max(0, activeCount - skip));
    const findGroup = (group: Prisma.EventWhereInput, direction: Prisma.SortOrder, groupSkip: number, take: number) =>
      prisma.event.findMany({
        where: group,
        orderBy: [{ startTime: direction }, { id: 'asc' }],
        skip: groupSkip,
        take,
        select: {
          id: true,
          title: true,
          location: true,
          bannerUrl: true,
          category: true,
          startTime: true,
          endTime: true,
          cancelledAt: true,
          cancelReason: true,
          isSandbox: true,
          createdAt: true,
          organization: {
            select: {
              id: true,
              name: true,
              members: { where: { userId }, select: { role: true } },
            },
          },
          ticketTypes: {
            select: {
              id: true,
              name: true,
              price: true,
              totalQuantity: true,
              availableQuantity: true,
            },
          },
        },
      });
    const [active, past] = await Promise.all([
      activeTake > 0 ? findGroup(activeWhere, 'asc', skip, activeTake) : [],
      activeTake < limit ? findGroup(pastWhere, 'desc', Math.max(0, skip - activeCount), limit - activeTake) : [],
    ]);
    const events = [...active, ...past];

    const refunds = events.length ? await prisma.$queryRaw<Array<{ eventId: string; pending: bigint }>>`
      SELECT tt.eventId, COUNT(DISTINCT o.id) AS pending
      FROM ticket_types tt
      JOIN tickets t ON t.ticketTypeId = tt.id
      JOIN orders o ON o.id = t.orderId
      WHERE tt.eventId IN (${Prisma.join(events.map(event => event.id))}) AND o.refundStatus = 'PENDING'
      GROUP BY tt.eventId` : [];
    const pendingByEvent = new Map(refunds.map(row => [row.eventId, Number(row.pending)]));
    return res.json({
      message: 'Lấy danh sách sự kiện của bạn thành công!',
      data: events.map(({ organization: { members, ...organization }, ...event }) => {
        const myRole = members[0]?.role ?? null;
        return {
          ...event, organization, myRole, permissions: permissionsForRole(myRole, currentRole === 'ADMIN'),
          pendingRefunds: pendingByEvent.get(event.id) ?? 0,
        };
      }),
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    return handleControllerError(res, 'organizer.listMyEvents', error);
  }
};

/**
 * Thống kê của organizer: bao nhiêu sự kiện, bán được bao nhiêu vé, thu được bao
 * nhiêu tiền.
 *
 * Doanh thu chỉ tính đơn CONFIRMED — đơn PENDING là vé đang giữ chỗ, chưa thu
 * được tiền; EXPIRED/CANCELLED thì không tính.
 */
export const getOrganizerStats = async (req: Request, res: Response) => {
  try {
    const where = myEventsWhere(req);

    const [eventCount, ticketTypeAgg, orderAgg, upcoming] = await Promise.all([
      prisma.event.count({ where }),
      prisma.ticketType.aggregate({
        where: { event: where },
        _sum: { totalQuantity: true, availableQuantity: true },
      }),
      prisma.order.aggregate({
        where: { status: 'CONFIRMED', tickets: { some: { ticketType: { event: where } } } },
        _sum: { totalAmount: true },
        _count: { _all: true },
      }),
      prisma.event.count({
        where: { ...where, startTime: { gte: new Date() } },
      }),
    ]);

    const totalQuantity = ticketTypeAgg._sum.totalQuantity ?? 0;
    const availableQuantity = ticketTypeAgg._sum.availableQuantity ?? 0;

    return res.json({
      message: 'Lấy thống kê thành công!',
      data: {
        events: eventCount,
        upcomingEvents: upcoming,
        totalTickets: totalQuantity,
        soldTickets: Math.max(0, totalQuantity - availableQuantity),
        confirmedOrders: orderAgg._count._all,
        revenue: orderAgg._sum.totalAmount ?? 0,
      },
    });
  } catch (error) {
    return handleControllerError(res, 'organizer.getStats', error);
  }
};
