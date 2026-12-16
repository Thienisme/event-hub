import { loadEventWithPermission } from '../utils/orgPermissions';
import { Request, Response } from 'express';
import prisma from '../utils/prisma';
import { currentQrStep, parseDynamicQr, verifyDynamicQr } from '../utils/dynamicQr';
import { AppError, handleControllerError } from '../utils/errors';

/**
 * Kết quả soát vé. Client hiển thị theo `result`, không dựa vào message.
 *   VALID          200  vé hợp lệ, vừa được đánh dấu đã vào cổng
 *   ALREADY_USED   409  vé đã check-in trước đó (kèm thời điểm)
 *   QR_EXPIRED    409  chữ ký đúng nhưng mã đã ngoài cửa sổ thời gian
 *   STATIC_QR_NOT_ALLOWED 409 sự kiện chỉ nhận mã động
 *   NOT_FOUND      404  không có vé nào mang mã này
 *   WRONG_EVENT    409  vé có thật nhưng thuộc sự kiện khác
 *   NOT_CONFIRMED  409  đơn của vé chưa thanh toán (phòng xa: chỉ đơn CONFIRMED mới có QR)
 */
export type CheckInResult = 'VALID' | 'ALREADY_USED' | 'NOT_FOUND' | 'WRONG_EVENT' | 'NOT_CONFIRMED' | 'QR_EXPIRED' | 'STATIC_QR_NOT_ALLOWED';

const TICKET_SELECT = {
  id: true,
  qrCode: true,
  checkedInAt: true,
  ticketType: { select: { name: true, eventId: true, event: { select: { title: true } } } },
  order: { select: { status: true, user: { select: { fullName: true } } } },
  // Người giữ vé sau chuyển nhượng; NULL = người mua.
  holder: { select: { fullName: true } },
} as const;

/**
 * POST /api/events/:id/check-in  { qrCode }
 *
 * CHỐNG QUÉT TRÙNG: hai máy quét cùng một vé cùng lúc thì chỉ một máy được báo
 * hợp lệ. Việc đánh dấu là MỘT câu `updateMany` có điều kiện `checkedInAt: null`;
 * MySQL khoá dòng khi UPDATE nên câu thứ hai thấy điều kiện không còn đúng và
 * trả `count = 0`. Không được đổi thành kiểu "đọc thấy chưa check-in rồi mới ghi":
 * hai request đọc cùng lúc đều thấy NULL và cùng báo hợp lệ.
 *
 * Khoá chia sẻ sự kiện khi ghi để soát vé và huỷ sự kiện có thứ tự rõ ràng.
 */
export const checkInTicket = async (req: Request, res: Response) => {
  try {
    const event = await loadEventWithPermission(req, req.params.id, 'checkin.scan');
    // Kiểm quyền trên sự kiện trước khi tra mã QR.
    const qrCode: string = req.body.qrCode;

    const parsed = parseDynamicQr(qrCode);
    const ticket = await prisma.ticket.findUnique({
      where: parsed ? { id: parsed.ticketId } : { qrCode },
      select: TICKET_SELECT,
    });

    if (!ticket || (parsed && (!ticket.qrCode || !verifyDynamicQr(parsed, ticket.qrCode)))) {
      return res.status(404).json({ result: 'NOT_FOUND', message: 'Vé không tồn tại!' });
    }

    // Cửa sổ ±1 step chịu lệch đồng hồ và thời gian khách đứng chờ tại cổng.
    if (parsed && Math.abs(Number(parsed.step) - currentQrStep()) > 1) {
      return res.status(409).json({
        result: 'QR_EXPIRED',
        message: 'Mã QR đã hết hạn, nhờ khách mở lại vé trên điện thoại!',
      });
    }

    if (ticket.ticketType.eventId !== event.id) {
      // Chỉ nói vé thuộc sự kiện nào (thông tin công khai), không lộ người mua.
      return res.status(409).json({
        result: 'WRONG_EVENT',
        message: 'Vé không thuộc sự kiện này!',
        ticket: { eventTitle: ticket.ticketType.event.title },
      });
    }

    const info = {
      ticketTypeName: ticket.ticketType.name,
      eventTitle: ticket.ticketType.event.title,
      holderName: (ticket.holder ?? ticket.order.user).fullName,
    };

    if (ticket.order.status !== 'CONFIRMED') {
      return res.status(409).json({
        result: 'NOT_CONFIRMED',
        message: 'Vé thuộc đơn chưa thanh toán!',
        ticket: info,
      });
    }

    if (!parsed && event.dynamicQrOnly) {
      return res.status(409).json({
        result: 'STATIC_QR_NOT_ALLOWED',
        message: 'Sự kiện chỉ nhận mã QR động, nhờ khách mở vé trên điện thoại!',
        ticket: info,
      });
    }

    const now = new Date();
    const claimed = await prisma.$transaction(async tx => {
      const [current] = await tx.$queryRaw<Array<{ cancelledAt: Date | null }>>`
        SELECT cancelledAt FROM events WHERE id = ${event.id} FOR UPDATE`;
      if (!current || current.cancelledAt) return null;
      return tx.ticket.updateMany({
        // Kèm mã vừa tra để vé đã đổi người giữ không soát được bằng mã cũ.
        where: { id: ticket.id, checkedInAt: null, qrCode: ticket.qrCode },
        data: { checkedInAt: now, checkedInById: req.user!.userId },
      });
    });
    if (!claimed) {
      return res.status(409).json({ result: 'NOT_CONFIRMED', message: 'Sự kiện đã bị huỷ!', ticket: info });
    }

    if (claimed.count === 0) {
      const used = await prisma.ticket.findUnique({
        where: { id: ticket.id },
        select: { checkedInAt: true, qrCode: true },
      });
      if (used?.qrCode !== ticket.qrCode) {
        return res.status(404).json({ result: 'NOT_FOUND', message: 'Vé không tồn tại!' });
      }
      return res.status(409).json({
        result: 'ALREADY_USED',
        message: 'Vé đã được sử dụng!',
        ticket: { ...info, checkedInAt: used?.checkedInAt ?? ticket.checkedInAt },
      });
    }

    return res.json({
      result: 'VALID',
      message: 'Vé hợp lệ, mời vào!',
      ticket: { ...info, checkedInAt: now },
    });
  } catch (error) {
    return handleControllerError(res, 'checkInTicket', error);
  }
};

/**
 * GET /api/events/:id/check-in/stats
 * Số vé đã thanh toán và số vé đã vào cổng của sự kiện.
 */
export const getCheckInStats = async (req: Request, res: Response) => {
  try {
    const event = await loadEventWithPermission(req, req.params.id, 'checkin.scan');
    const where = { ticketType: { eventId: event.id }, order: { status: 'CONFIRMED' as const } };

    const [total, checkedIn] = await Promise.all([
      prisma.ticket.count({ where }),
      prisma.ticket.count({ where: { ...where, checkedInAt: { not: null } } }),
    ]);

    return res.json({
      message: 'Lấy thống kê soát vé thành công!',
      data: { eventId: event.id, eventTitle: event.title, total, checkedIn },
    });
  } catch (error) {
    return handleControllerError(res, 'getCheckInStats', error);
  }
};
