import { Router } from 'express';
import {
  addOrganizationMember, createOrganization, listOrganizationMembers, listOrganizations,
  removeOrganizationMember, renameOrganization, updateOrganizationMember,
} from '../controllers/organization.controller';
import { authenticate } from '../middlewares/auth.middleware';
import { addOrganizationMemberSchema, organizationNameSchema, updateOrganizationMemberSchema, validateBody } from '../utils/validation';

const router = Router();

router.use(authenticate);
router.get('/', listOrganizations);
router.post('/', validateBody(organizationNameSchema), createOrganization);
router.patch('/:id', validateBody(organizationNameSchema), renameOrganization);
router.get('/:id/members', listOrganizationMembers);
router.post('/:id/members', validateBody(addOrganizationMemberSchema), addOrganizationMember);
router.patch('/:id/members/:userId', validateBody(updateOrganizationMemberSchema), updateOrganizationMember);
router.delete('/:id/members/:userId', removeOrganizationMember);

export default router;
