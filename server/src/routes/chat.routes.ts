import { Router } from 'express';
import { askAssistant, getChatStatus, recallSameQuestion, requireAssistant } from '../controllers/chat.controller';
import { chatDailyLimiter, chatIpDailyLimiter, chatIpLimiter } from '../middlewares/rateLimit.middleware';
import { chatSchema, validateBody } from '../utils/validation';

const router = Router();

// Công khai: khách chưa đăng nhập cũng tìm được sự kiện. Kiểm body trước để câu hỏi
// sai không tiêu lượt; trần chung đứng cuối để IP bị chặn không tiêu lượt của người khác.
router.get('/status', getChatStatus);
router.post(
  '/', requireAssistant, validateBody(chatSchema), chatIpLimiter,
  recallSameQuestion, chatIpDailyLimiter, chatDailyLimiter, askAssistant,
);

export default router;
