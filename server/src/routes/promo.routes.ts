import { Router } from 'express';
import { authenticate } from '../middlewares/auth.middleware';
import { validateBody, updatePromoSchema, previewPromoSchema } from '../utils/validation';
import { updatePromoCode, deletePromoCode, previewPromoCode } from '../controllers/promo.controller';

const router = Router();
router.post('/preview', authenticate, validateBody(previewPromoSchema), previewPromoCode);
router.patch('/:id', authenticate, validateBody(updatePromoSchema), updatePromoCode);
router.delete('/:id', authenticate, deletePromoCode);
export default router;
