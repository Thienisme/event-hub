import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { DEMO_ACCOUNTS } from '../src/config/demo';

export async function ensureDemoAccounts(prisma: PrismaClient, passwordHash: string) {
  const adminHash = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
  return prisma.$transaction(async tx => {
    const ids: Record<string, string> = {};
    let created = 0;
    const now = new Date();
    for (const { key, email, fullName, role } of DEMO_ACCOUNTS) {
      const user = await tx.user.findUnique({ where: { email } });
      if (user) {
        if (user.role !== role || user.email.toLowerCase() !== email) {
          throw new Error(`Tài khoản ${user.email} không khớp ${email} (cần ${role}, hiện là ${user.role}).`);
        }
        ids[key] = user.id;
      } else {
        const added = await tx.user.create({
          data: { email, fullName, role, isActive: true, emailVerifiedAt: now,
            password: key === 'admin' ? adminHash : passwordHash },
        });
        ids[key] = added.id;
        created++;
      }
    }

    const owner = await tx.organizationMember.findFirst({
      where: { userId: ids.owner, role: 'OWNER' },
      orderBy: [{ createdAt: 'asc' }, { organizationId: 'asc' }],
    });
    if (!owner) throw new Error('organizer@eventhub.demo chưa sở hữu nhóm nào. Hãy tạo nhóm trước.');
    const { organizationId } = owner;
    await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId} FOR UPDATE`;
    for (const [userId, role] of [[ids.manager, 'MANAGER'], [ids.finance, 'FINANCE']] as const) {
      await tx.organizationMember.upsert({
        where: { organizationId_userId: { organizationId, userId } },
        create: { organizationId, userId, role, addedById: ids.owner },
        update: { role },
      });
    }
    await tx.organizationMember.deleteMany({
      where: { organizationId, userId: { in: [ids.customer, ids.checkin] } },
    });

    // Đọc có khoá để thấy cả lượt gán vừa commit sau khi transaction bắt đầu.
    const events = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM events WHERE organizationId = ${organizationId}
      AND endTime > ${now} AND cancelledAt IS NULL ORDER BY id FOR UPDATE`;
    let assigned = 0;
    for (const { id: eventId } of events) {
      const staff = await tx.$queryRaw<{ userId: string }[]>`
        SELECT userId FROM event_staff WHERE eventId = ${eventId} FOR UPDATE`;
      if (staff.length >= 20 || staff.some(s => s.userId === ids.checkin)) continue;
      await tx.eventStaff.create({ data: { eventId, userId: ids.checkin } });
      assigned++;
    }
    const members = await tx.organizationMember.count({ where: { organizationId } });
    return { created, existing: DEMO_ACCOUNTS.length - created, members, assigned };
  }, { timeout: 60_000 });
}
