import { Router } from 'express';
import { listMyEvents, getOrganizerStats } from '../controllers/organizer.controller';
import { authenticate } from '../middlewares/auth.middleware';
import { getSalesDashboard } from '../controllers/dashboard.controller';

const router = Router();

// Controller lọc sự kiện theo nhóm và quyền của tài khoản đang đăng nhập.
router.use(authenticate);

router.get('/events', listMyEvents);
router.get('/stats', getOrganizerStats);
// Bảng điều khiển bán vé: doanh thu theo ngày, loại vé bán chạy, tỉ lệ vào cổng.
router.get('/dashboard', getSalesDashboard);

export default router;
