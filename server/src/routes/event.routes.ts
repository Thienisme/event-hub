import { cancelEvent, listEventRefunds, markEventRefunded } from '../controllers/eventCancellation.controller';
import { Router } from 'express';
import { createEvent, getEventCategories, getEventHighlights, getEvents, getEventById, updateEvent, deleteEvent } from '../controllers/event.controller';
import { authenticate } from '../middlewares/auth.middleware';
import { checkInTicket, getCheckInStats } from '../controllers/checkin.controller';
import { validateBody, cancelEventSchema, createEventSchema, checkInSchema, createPromoSchema, addEventStaffSchema, createBroadcastSchema } from '../utils/validation';
import { addEventStaff, listEventStaff, removeEventStaff } from '../controllers/eventStaff.controller';
import { eventStaffRateLimiter } from '../middlewares/rateLimit.middleware';

import { listPromoCodes, createPromoCode, getEventOffers } from '../controllers/promo.controller';

import { getMyWaitlist } from '../controllers/waitlist.controller';

import { joinEventQueue, getMyQueueStatus, leaveEventQueue } from '../controllers/queue.controller';

import { listAttendees, exportAttendees, listBroadcasts, createBroadcast } from '../controllers/attendee.controller';

const router = Router();
router.post('/:id/queue', authenticate, joinEventQueue);
router.get('/:id/queue/me', authenticate, getMyQueueStatus);
router.delete('/:id/queue', authenticate, leaveEventQueue);
router.get('/:id/waitlist/me', authenticate, getMyWaitlist);
router.get('/:id/promo-codes', authenticate, listPromoCodes);
router.post('/:id/promo-codes', authenticate, validateBody(createPromoSchema), createPromoCode);

// Public Routes (Xem danh sách & chi tiết)
router.get('/', getEvents);
router.get('/categories', getEventCategories);
router.get('/highlights', getEventHighlights);
router.get('/:id/offers', getEventOffers);
router.get('/:id', getEventById);

// Protected Route (Chỉ ORGANIZER hoặc ADMIN mới được phép quản lý sự kiện)
router.post('/', authenticate, validateBody(createEventSchema), createEvent);
router.put('/:id', authenticate, validateBody(createEventSchema), updateEvent);
router.delete('/:id', authenticate, deleteEvent);

router.post('/:id/cancel', authenticate, validateBody(cancelEventSchema), cancelEvent);
router.get('/:id/refunds', authenticate, listEventRefunds);
router.post('/:id/refunds/:orderId', authenticate, markEventRefunded);

// Soát vé: ORGANIZER của chính sự kiện, ADMIN hoặc nhân viên soát vé được gán.
// Không dùng authorize(role) vì nhân viên thường là CUSTOMER; controller kiểm quyền.
router.post('/:id/check-in', authenticate, validateBody(checkInSchema), checkInTicket);
router.get('/:id/check-in/stats', authenticate, getCheckInStats);

// Quản lý nhân viên soát vé: chỉ ORGANIZER của chính sự kiện hoặc ADMIN.
router.get('/:id/staff', authenticate, listEventStaff);
router.post('/:id/staff', authenticate, eventStaffRateLimiter, validateBody(addEventStaffSchema), addEventStaff);
router.delete('/:id/staff/:userId', authenticate, removeEventStaff);

router.get('/:id/attendees', authenticate, listAttendees);
router.get('/:id/attendees/export', authenticate, exportAttendees);
router.get('/:id/broadcasts', authenticate, listBroadcasts);
router.post('/:id/broadcasts', authenticate, validateBody(createBroadcastSchema), createBroadcast);

export default router;
