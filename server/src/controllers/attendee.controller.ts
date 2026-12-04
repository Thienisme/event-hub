import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';
import prisma from '../utils/prisma';
import { AppError, handleControllerError } from '../utils/errors';
import { createCsv } from '../utils/csv';
import { sendBroadcastEmails } from '../utils/broadcastEmail';

const BROADCAST_LIMIT = 3;
const VIETNAM_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const csvDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: VIETNAM_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
const csvTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: VIETNAM_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

async function requireOwner(tx: Prisma.TransactionClient, req: Request) {
  const event = await tx.event.findUnique({
    where: { id: req.params.id },
    select: { id: true, title: true, slug: true, startTime: true, cancelledAt: true, cancelReason: true, organizerId: true },
  });
  if (!event) throw new AppError('Không tìm thấy sự kiện!', 404);
  if (req.user!.currentRole !== 'ADMIN' &&
      (req.user!.currentRole !== 'ORGANIZER' || event.organizerId !== req.user!.userId)) {
    throw new AppError('Bạn không có quyền quản lý khách tham dự của sự kiện này!', 403);
  }
  const { id, title, slug, startTime, cancelledAt, cancelReason } = event;
  return { id, title, slug, startTime, cancelledAt, cancelReason };
}

function confirmedTickets(eventId: string): Prisma.TicketWhereInput {
  return { ticketType: { eventId }, order: { status: 'CONFIRMED' } };
}

async function loadAttendees(eventId: string) {
  const person = { fullName: true, email: true } as const;
  const tickets = await prisma.ticket.findMany({
    where: confirmedTickets(eventId),
    orderBy: [{ order: { createdAt: 'asc' } }, { id: 'asc' }],
    select: {
      id: true, holderId: true, checkedInAt: true, orderId: true,
      ticketType: { select: { name: true } },
      holder: { select: person },
      order: { select: { createdAt: true, user: { select: person } } },
    },
  });

  return tickets.map((ticket) => {
    const buyer = ticket.order.user;
    const holder = ticket.holder ?? buyer;
    return {
      ticketId: ticket.id,
      ticketType: ticket.ticketType.name,
      holderName: holder.fullName,
      holderEmail: holder.email,
      buyerName: buyer.fullName,
      buyerEmail: buyer.email,
      orderId: ticket.orderId,
      purchasedAt: ticket.order.createdAt,
      checkedInAt: ticket.checkedInAt,
      transferred: ticket.holderId !== null,
    };
  });
}

export const listAttendees = async (req: Request, res: Response) => {
  try {
    const event = await requireOwner(prisma, req);
    const attendees = await loadAttendees(event.id);
    const checkedIn = attendees.filter((ticket) => ticket.checkedInAt !== null).length;
    return res.json({ event, total: attendees.length, checkedIn, attendees });
  } catch (error) {
    return handleControllerError(res, 'listAttendees', error);
  }
};

export const exportAttendees = async (req: Request, res: Response) => {
  try {
    const event = await requireOwner(prisma, req);
    const attendees = await loadAttendees(event.id);
    const header = ['Mã vé', 'Loại vé', 'Người giữ vé', 'Email người giữ', 'Người mua', 'Email người mua',
      'Mã đơn', 'Ngày mua', 'Đã vào cổng', 'Giờ vào cổng'];
    const formatTime = (date: Date) => `${csvDate.format(date)} ${csvTime.format(date)}`;
    const rows = attendees.map((ticket) => [
      ticket.ticketId, ticket.ticketType, ticket.holderName, ticket.holderEmail,
      ticket.buyerName, ticket.buyerEmail, ticket.orderId, formatTime(ticket.purchasedAt),
      ticket.checkedInAt ? 'Có' : 'Chưa', ticket.checkedInAt ? formatTime(ticket.checkedInAt) : '',
    ]);
    const stamp = csvDate.format(new Date()).split('/').reverse().join('');
    const safeSlug = /^[a-z0-9-]+$/i.test(event.slug) ? event.slug : event.id;
    res.append('Access-Control-Expose-Headers', 'Content-Disposition');
    return res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="khach-${safeSlug}-${stamp}.csv"`,
    }).send(createCsv([header, ...rows]));
  } catch (error) {
    return handleControllerError(res, 'exportAttendees', error);
  }
};

function recentBroadcasts(eventId: string): Prisma.EventBroadcastWhereInput {
  return { eventId, createdAt: { gt: new Date(Date.now() - 86_400_000) } };
}

export const listBroadcasts = async (req: Request, res: Response) => {
  try {
    const event = await requireOwner(prisma, req);
    const [rows, used] = await prisma.$transaction([
      prisma.eventBroadcast.findMany({
        where: { eventId: event.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
        select: {
          id: true, subject: true, recipientCount: true, createdAt: true,
          sentBy: { select: { fullName: true } },
        },
      }),
      prisma.eventBroadcast.count({ where: recentBroadcasts(event.id) }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const broadcasts = rows.map(({ sentBy, ...row }) => ({
      ...row, sentByName: sentBy?.fullName ?? 'Tài khoản đã xoá',
    }));
    return res.json({ broadcasts, limit: BROADCAST_LIMIT, remainingToday: Math.max(0, BROADCAST_LIMIT - used) });
  } catch (error) {
    return handleControllerError(res, 'listBroadcasts', error);
  }
};

export const createBroadcast = async (req: Request, res: Response) => {
  try {
    const { subject, message }: { subject: string; message: string } = req.body;
    const { event, recipients, broadcast } = await prisma.$transaction(async (tx) => {
      // Khoá trước khi đọc để các lượt gửi đồng thời không cùng chiếm một lượt.
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${req.params.id} FOR UPDATE`;
      const event = await requireOwner(tx, req);
      const used = await tx.eventBroadcast.count({ where: recentBroadcasts(event.id) });
      if (used >= BROADCAST_LIMIT) {
        throw new AppError('Mỗi sự kiện chỉ gửi tối đa 3 email trong 24 giờ!', 409);
      }

      const person = { email: true, isActive: true } as const;
      const tickets = await tx.ticket.findMany({
        where: confirmedTickets(event.id),
        select: { holder: { select: person }, order: { select: { user: { select: person } } } },
      });
      const emails = new Map<string, string>();
      for (const ticket of tickets) {
        const holder = ticket.holder ?? ticket.order.user;
        if (holder.isActive) emails.set(holder.email.toLowerCase(), holder.email);
      }
      const recipients = [...emails.values()];
      if (!recipients.length) throw new AppError('Sự kiện chưa có khách nào để gửi email!', 400);

      const broadcast = await tx.eventBroadcast.create({
        data: { eventId: event.id, sentById: req.user!.userId, subject, message, recipientCount: recipients.length },
        select: { id: true, recipientCount: true },
      });
      return { event, recipients, broadcast };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });

    void sendBroadcastEmails(event, recipients, subject, message);
    return res.status(201).json(broadcast);
  } catch (error) {
    return handleControllerError(res, 'createBroadcast', error);
  }
};
