import prisma from '../utils/prisma';
import { DAY_MS } from '../utils/refreshTokens';

const BATCH_SIZE = 1000;

async function cleanUpRefreshTokens() {
  try {
    const now = Date.now();
    const oneDayAgo = new Date(now - DAY_MS);
    // Giữ token đã xoay lâu hơn để còn phát hiện dùng lại.
    const sevenDaysAgo = new Date(now - 7 * DAY_MS);
    for (;;) {
      const rows = await prisma.refreshToken.findMany({
        where: { OR: [
          { expiresAt: { lt: oneDayAgo } },
          { revokedAt: { lt: oneDayAgo } },
          { usedAt: { lt: sevenDaysAgo } },
        ] },
        select: { id: true },
        take: BATCH_SIZE,
      });
      if (rows.length === 0) break;
      await prisma.refreshToken.deleteMany({ where: { id: { in: rows.map(({ id }) => id) } } });
      if (rows.length < BATCH_SIZE) break;
    }
  } catch (error) {
    console.error('[refresh] Không thể dọn refresh token:', error);
  }
}

export function startRefreshTokenCleanupJob(): void {
  void cleanUpRefreshTokens();
  setInterval(() => void cleanUpRefreshTokens(), 60 * 60 * 1000).unref();
}
