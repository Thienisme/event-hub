/** Tạo một nhóm kiểm thử cho mỗi người tạo sự kiện, rồi dọn sau khi xoá sự kiện. */
function organizationFixtures(prisma) {
  const groupsByUser = new Map();

  function idFor(userId) {
    if (!groupsByUser.has(userId)) {
      groupsByUser.set(userId, prisma.organization.create({
        data: {
          name: 'Nhóm kiểm thử',
          members: { create: { userId, role: 'OWNER' } },
        },
        select: { id: true },
      }).then(group => group.id));
    }
    return groupsByUser.get(userId);
  }

  async function cleanup() {
    const groups = await Promise.allSettled(groupsByUser.values());
    const ids = groups.filter(result => result.status === 'fulfilled').map(result => result.value);
    if (ids.length) await prisma.organization.deleteMany({ where: { id: { in: ids } } });
  }

  return { idFor, cleanup };
}

module.exports = { organizationFixtures };
