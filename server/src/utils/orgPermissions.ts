import { OrgRole, Prisma } from '@prisma/client';
import { Request } from 'express';
import { AppError } from './errors';
import prisma from './prisma';

const permissionMessages = {
  'event.create': 'Bạn không có quyền tạo sự kiện cho nhóm này!',
  'event.edit': 'Bạn không có quyền sửa sự kiện này!',
  'event.cancel': 'Bạn không có quyền huỷ sự kiện này!',
  'event.delete': 'Bạn không có quyền xóa sự kiện này!',
  'promo.manage': 'Bạn không có quyền quản lý mã giảm giá của sự kiện này!',
  'staff.manage': 'Bạn không có quyền quản lý nhân viên của sự kiện này!',
  'checkin.scan': 'Bạn không có quyền soát vé cho sự kiện này!',
  'attendee.view': 'Bạn không có quyền xem khách tham dự của sự kiện này!',
  'attendee.broadcast': 'Bạn không có quyền gửi email cho khách tham dự!',
  'refund.manage': 'Bạn không có quyền quản lý hoàn tiền của sự kiện này!',
  'dashboard.view': 'Bạn không có quyền xem bảng điều khiển bán vé!',
  'org.manage': 'Bạn không có quyền quản lý nhóm này!',
};

export type OrgPermission = keyof typeof permissionMessages;

const allPermissions = Object.keys(permissionMessages) as OrgPermission[];

export const ORG_PERMISSIONS: Record<OrgRole, readonly OrgPermission[]> = {
  OWNER: allPermissions,
  MANAGER: ['event.create', 'event.edit', 'promo.manage', 'staff.manage', 'checkin.scan', 'attendee.view', 'attendee.broadcast', 'dashboard.view'],
  FINANCE: ['attendee.view', 'refund.manage', 'dashboard.view'],
  MARKETING: ['promo.manage', 'attendee.view', 'attendee.broadcast'],
};

export const rolesWithPermission = (permission: OrgPermission) =>
  (Object.keys(ORG_PERMISSIONS) as OrgRole[]).filter(role => ORG_PERMISSIONS[role].includes(permission));

export function permissionsForRole(role: OrgRole | null, isAdmin = false): readonly OrgPermission[] {
  if (isAdmin) return allPermissions;
  return role ? ORG_PERMISSIONS[role] : [];
}

export function requireOrgPermission(permissions: readonly OrgPermission[], permission: OrgPermission) {
  if (!permissions.includes(permission)) throw new AppError(permissionMessages[permission], 403);
}

export async function getOrganizationPermissions(
  req: Request, organizationId: string, db: Prisma.TransactionClient = prisma,
) {
  const { userId, currentRole } = req.user!;
  if (currentRole === 'ADMIN') return permissionsForRole(null, true);
  const membership = await db.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
    select: { role: true },
  });
  return permissionsForRole(membership?.role ?? null);
}

export async function loadEventWithPermission(
  req: Request, eventId: string, permission: OrgPermission, db: Prisma.TransactionClient = prisma,
) {
  const event = await db.event.findUnique({ where: { id: eventId } });
  if (!event) throw new AppError('Không tìm thấy sự kiện!', 404);

  const permissions = await getOrganizationPermissions(req, event.organizationId, db);
  if (permissions.includes(permission)) return event;

  const staff = await db.eventStaff.findUnique({
    where: { eventId_userId: { eventId, userId: req.user!.userId } },
    select: { userId: true },
  });
  if (!staff && permissions.length === 0) throw new AppError('Không tìm thấy sự kiện!', 404);
  if (staff && permission === 'checkin.scan') return event;

  requireOrgPermission(permissions, permission);
  return event;
}

export function organizationFilter(req: Request): { organizationId?: string } {
  const organizationId = req.query.organizationId;
  return typeof organizationId === 'string' && organizationId.trim() ? { organizationId: organizationId.trim() } : {};
}
