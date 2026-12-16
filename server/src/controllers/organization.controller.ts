import { OrgRole, Prisma } from '@prisma/client';
import { Request, Response } from 'express';
import prisma from '../utils/prisma';
import { AppError, handleControllerError } from '../utils/errors';
import { runWithDeadlockRetry } from '../utils/deadlockRetry';
import { escapeHtml, sendMailSafe } from '../utils/mailer';
import { getOrganizationPermissions, permissionsForRole, requireOrgPermission } from '../utils/orgPermissions';
import { checkOwnedOrganizationLimit, createOwnedOrganization } from '../utils/organizations';

const MAX_MEMBERS = 50;
// Đọc trạng thái mới sau khi lấy được khoá dòng nhóm trên cả MySQL và TiDB.
const writeOptions = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted };
const memberSelect = {
  role: true,
  createdAt: true,
  user: { select: { id: true, fullName: true, email: true } },
} satisfies Prisma.OrganizationMemberSelect;

function memberData({ user, role, createdAt }: Prisma.OrganizationMemberGetPayload<{ select: typeof memberSelect }>) {
  return { userId: user.id, fullName: user.fullName, email: user.email, role, createdAt };
}

async function lockOrganization(tx: Prisma.TransactionClient, id: string) {
  const [organization] = await tx.$queryRaw<Array<{ id: string; name: string }>>`
    SELECT id, name FROM organizations WHERE id = ${id} FOR UPDATE`;
  if (!organization) throw new AppError('Không tìm thấy nhóm!', 404);
  return organization;
}

async function requireOrganizationAccess(
  req: Request, tx: Prisma.TransactionClient, manage = false,
) {
  const permissions = await getOrganizationPermissions(req, req.params.id, tx);
  if (!permissions.length) throw new AppError('Không tìm thấy nhóm!', 404);
  if (manage) requireOrgPermission(permissions, 'org.manage');
}

export const listOrganizations = async (req: Request, res: Response) => {
  try {
    const { userId, currentRole } = req.user!;
    const memberships = await prisma.organizationMember.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'asc' }, { organizationId: 'asc' }],
      select: {
        role: true,
        organization: { select: { id: true, name: true, _count: { select: { members: true, events: true } } } },
      },
    });
    return res.json({
      data: memberships.map(({ role, organization: { id, name, _count } }) => ({
        id, name, myRole: role, permissions: permissionsForRole(role, currentRole === 'ADMIN'),
        memberCount: _count.members, eventCount: _count.events,
      })),
    });
  } catch (error) {
    return handleControllerError(res, 'listOrganizations', error);
  }
};

export const createOrganization = async (req: Request, res: Response) => {
  try {
    const { userId, currentRole } = req.user!;
    if (currentRole !== 'ORGANIZER' && currentRole !== 'ADMIN') {
      throw new AppError('Bạn không có quyền tạo nhóm!', 403);
    }
    const organization = await runWithDeadlockRetry(async tx => {
      await checkOwnedOrganizationLimit(tx, userId);
      return createOwnedOrganization(tx, userId, req.body.name);
    }, writeOptions);
    return res.status(201).json({ data: organization });
  } catch (error) {
    return handleControllerError(res, 'createOrganization', error);
  }
};

export const renameOrganization = async (req: Request, res: Response) => {
  try {
    const data = await runWithDeadlockRetry(async tx => {
      const { id } = await lockOrganization(tx, req.params.id);
      await requireOrganizationAccess(req, tx, true);
      return tx.organization.update({ where: { id }, data: { name: req.body.name }, select: { id: true, name: true } });
    }, writeOptions);
    return res.json({ data });
  } catch (error) {
    return handleControllerError(res, 'renameOrganization', error);
  }
};

export const listOrganizationMembers = async (req: Request, res: Response) => {
  try {
    await requireOrganizationAccess(req, prisma);
    const organization = await prisma.organization.findUnique({
      where: { id: req.params.id },
      select: { members: { select: memberSelect, orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }] } },
    });
    if (!organization) throw new AppError('Không tìm thấy nhóm!', 404);
    return res.json({ data: organization.members.map(memberData) });
  } catch (error) {
    return handleControllerError(res, 'listOrganizationMembers', error);
  }
};

async function sendMemberAddedEmail(email: string, name: string) {
  const link = new URL('/organizations', process.env.APP_PUBLIC_URL || 'http://localhost:5173').toString();
  const message = `Bạn đã được thêm vào nhóm ban tổ chức ${name} trên EventHub.`;
  await sendMailSafe({
    to: email,
    subject: 'Bạn đã được thêm vào nhóm ban tổ chức',
    text: `${message}\n\nXem nhóm: ${link}`,
    html: `<p>${escapeHtml(message)}</p><p><a href="${escapeHtml(link)}">Xem nhóm</a></p>`,
  });
}

export const addOrganizationMember = async (req: Request, res: Response) => {
  try {
    const { email, role }: { email: string; role: OrgRole } = req.body;
    const { organization, member } = await runWithDeadlockRetry(async tx => {
      const organization = await lockOrganization(tx, req.params.id);
      await requireOrganizationAccess(req, tx, true);
      const user = await tx.user.findUnique({ where: { email }, select: { id: true, isActive: true } });
      if (!user?.isActive) throw new AppError('Không tìm thấy tài khoản với email này!', 404);

      const where = { organizationId: organization.id, userId: user.id };
      const existing = await tx.organizationMember.findUnique({ where: { organizationId_userId: where } });
      if (existing) throw new AppError('Tài khoản này đã là thành viên của nhóm!', 409);
      if (await tx.organizationMember.count({ where: { organizationId: organization.id } }) >= MAX_MEMBERS) {
        throw new AppError(`Mỗi nhóm có tối đa ${MAX_MEMBERS} thành viên!`, 409);
      }
      if (role === 'OWNER') await checkOwnedOrganizationLimit(tx, user.id);

      const member = await tx.organizationMember.create({
        data: { ...where, role, addedById: req.user!.userId },
        select: memberSelect,
      });
      return { organization, member };
    }, writeOptions);
    void sendMemberAddedEmail(member.user.email, organization.name)
      .catch(() => console.error('[email] Không thể tạo thư báo thêm thành viên nhóm'));
    return res.status(201).json({ data: memberData(member) });
  } catch (error) {
    return handleControllerError(res, 'addOrganizationMember', error);
  }
};

async function changeMembership(req: Request, role?: OrgRole) {
  return runWithDeadlockRetry(async tx => {
    const { id: organizationId } = await lockOrganization(tx, req.params.id);
    const userId = req.params.userId;
    const isLeaving = role === undefined && userId === req.user!.userId;
    await requireOrganizationAccess(req, tx, !isLeaving);

    const where = { organizationId_userId: { organizationId, userId } };
    const member = await tx.organizationMember.findUnique({ where, select: { role: true } });
    if (!member) throw new AppError('Không tìm thấy thành viên trong nhóm!', 404);

    if (member.role === 'OWNER' && role !== 'OWNER') {
      const owners = await tx.$queryRaw<Array<{ userId: string }>>`
        SELECT userId FROM organization_members WHERE organizationId = ${organizationId} AND role = 'OWNER' FOR UPDATE`;
      if (owners.length <= 1) throw new AppError('Nhóm phải còn ít nhất một chủ nhóm!', 409, { code: 'LAST_OWNER' });
    }
    if (role === undefined) {
      return tx.organizationMember.delete({ where, select: memberSelect });
    }
    if (role === 'OWNER' && member.role !== 'OWNER') await checkOwnedOrganizationLimit(tx, userId);
    return tx.organizationMember.update({ where, data: { role }, select: memberSelect });
  }, writeOptions);
}

export const updateOrganizationMember = async (req: Request, res: Response) => {
  try {
    const member = await changeMembership(req, req.body.role);
    return res.json({ data: memberData(member) });
  } catch (error) {
    return handleControllerError(res, 'updateOrganizationMember', error);
  }
};

export const removeOrganizationMember = async (req: Request, res: Response) => {
  try {
    await changeMembership(req);
    return res.json({ message: 'Đã xoá thành viên khỏi nhóm!' });
  } catch (error) {
    return handleControllerError(res, 'removeOrganizationMember', error);
  }
};
