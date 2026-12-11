import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../utils/prisma';
import { AppError, handleControllerError } from '../utils/errors';
import { runWithDeadlockRetry } from '../utils/deadlockRetry';
import { releasePromoUsage, returnTicketsToStock } from '../utils/orderInventory';
import { invalidateEventCache } from '../utils/cache';
import { CancellationRecipient, sendCancelEventEmails } from '../utils/cancelEventEmail';

async function requireOwner(tx: Prisma.TransactionClient, req: Request) {
  const event = await tx.event.findUnique({
    where: { id: req.params.id },
    select: {
      id: true, title: true, slug: true, startTime: true, endTime: true,
      cancelledAt: true, cancelReason: true, organizerId: true,
    },
  });
  if (!event) throw new AppError('Không tìm thấy sự kiện!', 404);
  const { currentRole, userId } = req.user!;
  if (currentRole !== 'ADMIN' && (currentRole !== 'ORGANIZER' || event.organizerId !== userId)) {
    throw new AppError('Bạn không có quyền quản lý việc huỷ và hoàn tiền của sự kiện này!', 403);
  }
  const { organizerId, endTime, ...detail } = event;
  return { event: detail, endTime };
}

const ordersOfEvent = (eventId: string): Prisma.OrderWhereInput => ({
  tickets: { some: { ticketType: { eventId } } },
});

export const cancelEvent = async (req: Request, res: Response) => {
  try {
    const reason: string = req.body.reason;
    const { event, recipients, data } = await runWithDeadlockRetry(async tx => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${req.params.id} FOR UPDATE`;
      const { event, endTime } = await requireOwner(tx, req);
      const cancelledAt = new Date();
      const alreadyCancelled = 'Sự kiện đã bị huỷ trước đó!';
      if (event.cancelledAt) throw new AppError(alreadyCancelled, 409);
      if (endTime <= cancelledAt) throw new AppError('Sự kiện đã kết thúc, không thể huỷ!', 409);

      const claimed = await tx.event.updateMany({
        where: { id: event.id, cancelledAt: null },
        data: { cancelledAt, cancelReason: reason, cancelledById: req.user!.userId },
      });
      if (!claimed.count) throw new AppError(alreadyCancelled, 409);

      const candidates = await tx.order.findMany({
        where: { ...ordersOfEvent(event.id), status: { in: ['PENDING', 'CONFIRMED'] } },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      const recipients = new Map<string, CancellationRecipient>();
      const addRecipient = (email: string, refund: boolean, transferred: boolean) => {
        const key = email.toLowerCase();
        const existing = recipients.get(key);
        recipients.set(key, { email, refund: refund || !!existing?.refund, transferred: transferred || !!existing?.transferred });
      };
      let cancelledOrders = 0;
      let refundOrders = 0;
      let refundAmount = new Prisma.Decimal(0);

      for (const { id } of candidates) {
        // Thanh toán, đổi mã và hết hạn có thể vừa cập nhật đơn. Khoá trước
        // khi đọc trạng thái và số tiền hiện tại để xử lý đúng nhánh.
        await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} FOR UPDATE`;
        const order = await tx.order.findUnique({
          where: { id },
          select: {
            status: true, totalAmount: true, promoCodeId: true, userId: true,
            user: { select: { email: true } },
            tickets: { select: { ticketTypeId: true, holderId: true, holder: { select: { email: true } } } },
          },
        });
        if (!order || (order.status !== 'PENDING' && order.status !== 'CONFIRMED')) continue;
        const refund = order.status === 'CONFIRMED' && order.totalAmount.gt(0);
        const changed = await tx.order.updateMany({
          where: { id, status: order.status },
          data: { status: 'CANCELLED', refundStatus: refund ? 'PENDING' : 'NONE' },
        });
        if (!changed.count) continue;

        cancelledOrders++;
        if (order.status === 'PENDING') {
          await returnTicketsToStock(tx, order.tickets);
          await releasePromoUsage(tx, order);
          continue;
        }
        if (refund) {
          refundOrders++;
          refundAmount = refundAmount.plus(order.totalAmount);
        }
        addRecipient(order.user.email, refund, false);
        for (const ticket of order.tickets) {
          if (ticket.holder && ticket.holderId !== order.userId) addRecipient(ticket.holder.email, false, true);
        }
      }
      return {
        event, recipients,
        data: { cancelledAt, cancelledOrders, refundOrders, refundAmount: refundAmount.toNumber(), notifiedEmails: recipients.size },
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 60_000 });

    void sendCancelEventEmails(event, reason, recipients.values());
    await invalidateEventCache([event.id]);
    return res.json({ message: 'Đã huỷ sự kiện!', data });
  } catch (error) {
    return handleControllerError(res, 'cancelEvent', error);
  }
};

export const listEventRefunds = async (req: Request, res: Response) => {
  try {
    const { event } = await requireOwner(prisma, req);
    const rows = await prisma.order.findMany({
      where: { ...ordersOfEvent(event.id), refundStatus: { in: ['PENDING', 'REFUNDED'] } },
      orderBy: [{ refundStatus: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true, totalAmount: true, refundStatus: true, refundedAt: true, createdAt: true,
        user: { select: { fullName: true, email: true } },
        _count: { select: { tickets: true } },
        payments: {
          where: { status: 'SUCCEEDED' },
          orderBy: [{ needsRefund: 'asc' }, { paidAt: 'asc' }, { id: 'asc' }],
          take: 1,
          select: { provider: true, txnRef: true, providerTransactionId: true },
        },
      },
    });
    let pending = 0;
    let refunded = 0;
    let pendingAmount = new Prisma.Decimal(0);
    let refundedAmount = new Prisma.Decimal(0);
    const orders = rows.map(row => {
      if (row.refundStatus === 'PENDING') {
        pending++;
        pendingAmount = pendingAmount.plus(row.totalAmount);
      } else {
        refunded++;
        refundedAmount = refundedAmount.plus(row.totalAmount);
      }
      const payment = row.payments[0];
      return {
        orderId: row.id, buyerName: row.user.fullName, buyerEmail: row.user.email,
        ticketCount: row._count.tickets, amount: row.totalAmount.toNumber(),
        paymentMethod: payment?.provider ?? 'MOCK', txnRef: payment?.txnRef ?? null,
        providerTransactionId: payment?.providerTransactionId ?? null,
        refundStatus: row.refundStatus, refundedAt: row.refundedAt, createdAt: row.createdAt,
      };
    });
    return res.json({
      event, orders,
      summary: { pending, refunded, pendingAmount: pendingAmount.toNumber(), refundedAmount: refundedAmount.toNumber() },
    });
  } catch (error) {
    return handleControllerError(res, 'listEventRefunds', error);
  }
};

export const markEventRefunded = async (req: Request, res: Response) => {
  try {
    const data = await runWithDeadlockRetry(async tx => {
      await tx.$queryRaw`SELECT id FROM events WHERE id = ${req.params.id} FOR UPDATE`;
      const { event } = await requireOwner(tx, req);
      const order = await tx.order.findFirst({
        where: { ...ordersOfEvent(event.id), id: req.params.orderId },
        select: { id: true },
      });
      if (!order) throw new AppError('Không tìm thấy đơn hàng!', 404);
      const refundedAt = new Date();
      const updated = await tx.order.updateMany({
        where: { id: order.id, refundStatus: 'PENDING' },
        data: { refundStatus: 'REFUNDED', refundedAt, refundedById: req.user!.userId },
      });
      if (!updated.count) throw new AppError('Đơn này đã được đánh dấu hoàn tiền!', 409);
      return { orderId: order.id, refundStatus: 'REFUNDED', refundedAt };
    });
    return res.json(data);
  } catch (error) {
    return handleControllerError(res, 'markEventRefunded', error);
  }
};
