import { Prisma } from '@prisma/client';
import { Request } from 'express';
import { AppError } from './errors';
import { getOrganizationPermissions, requireOrgPermission, rolesWithPermission } from './orgPermissions';
import { LIMITS } from './validation';

const MAX_OWNED_ORGANIZATIONS = 10;

export async function lockOrganizationUser(tx: Prisma.TransactionClient, userId: string) {
  const [user] = await tx.$queryRaw<Array<{ id: string; fullName: string }>>`
    SELECT id, fullName FROM users WHERE id = ${userId} FOR UPDATE`;
  if (!user) throw new AppError('Không tìm thấy tài khoản!', 404);
  return user;
}

export async function checkOwnedOrganizationLimit(tx: Prisma.TransactionClient, userId: string) {
  await lockOrganizationUser(tx, userId);
  const owned = await tx.$queryRaw<Array<{ organizationId: string }>>`
    SELECT organizationId FROM organization_members WHERE userId = ${userId} AND role = 'OWNER' FOR UPDATE`;
  if (owned.length >= MAX_OWNED_ORGANIZATIONS) {
    throw new AppError(`Mỗi tài khoản có thể sở hữu tối đa ${MAX_OWNED_ORGANIZATIONS} nhóm!`, 409);
  }
}

export function createOwnedOrganization(tx: Prisma.TransactionClient, userId: string, name: string) {
  return tx.organization.create({
    data: { name, members: { create: { userId, role: 'OWNER' } } },
    select: { id: true, name: true },
  });
}

export async function resolveEventOrganization(req: Request, tx: Prisma.TransactionClient, organizationId?: string) {
  if (organizationId !== undefined) {
    const organization = await tx.organization.findUnique({ where: { id: organizationId }, select: { id: true } });
    const permissions = await getOrganizationPermissions(req, organizationId, tx);
    if (!organization || permissions.length === 0) throw new AppError('Không tìm thấy nhóm!', 404);
    requireOrgPermission(permissions, 'event.create');
    return organization.id;
  }

  const { userId, currentRole } = req.user!;
  // ORGANIZER/ADMIN được lập nhóm: lượt tạo sự kiện đầu tiên tự tạo nhóm riêng. Khoá dòng user
  // để hai lượt tạo đồng thời dùng chung một nhóm.
  const canOwn = currentRole === 'ORGANIZER' || currentRole === 'ADMIN';
  const organizer = canOwn ? await lockOrganizationUser(tx, userId) : null;
  const memberships = await tx.organizationMember.findMany({
    where: { userId },
    select: { organizationId: true, role: true },
  });
  const createRoles = rolesWithPermission('event.create');
  const eligible = memberships.filter(({ role }) => currentRole === 'ADMIN' || createRoles.includes(role));
  if (eligible.length === 1) return eligible[0].organizationId;
  if (eligible.length === 0) {
    if (!organizer) throw new AppError('Bạn không có quyền tạo sự kiện!', 403);
    const name = Array.from(organizer.fullName).slice(0, LIMITS.ORGANIZATION_NAME).join('');
    return (await createOwnedOrganization(tx, userId, name)).id;
  }
  throw new AppError('Vui lòng chọn nhóm');
}
