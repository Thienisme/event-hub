import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Prisma, Role } from '@prisma/client';
import { Request, Response } from 'express';
import { clearCookie, parseCookies, serializeCookie } from './cookies';

const COOKIE_NAME = 'eh_rt';
export const DAY_MS = 86_400_000;

function readDuration(name: string, fallback: number, min: number): number {
  const raw = process.env[name]?.trim();
  const value = raw ? Number(raw) : fallback;
  return Number.isSafeInteger(value) && value >= min ? value : fallback;
}

function cookieOptions() {
  return {
    path: '/api/auth',
    secure: process.env.COOKIE_SECURE === undefined
      ? process.env.NODE_ENV === 'production'
      : process.env.COOKIE_SECURE === 'true',
  };
}

export function getRefreshToken(req: Request): string | undefined {
  return parseCookies(req.headers.cookie)[COOKIE_NAME];
}

export function setRefreshCookie(res: Response, refresh: { token: string; expiresAt: Date }): void {
  const maxAge = Math.max(0, Math.floor((refresh.expiresAt.getTime() - Date.now()) / 1000));
  res.append('Set-Cookie', serializeCookie(COOKIE_NAME, refresh.token, { ...cookieOptions(), maxAge }));
}

export function clearRefreshCookie(res: Response): void {
  res.append('Set-Cookie', clearCookie(COOKIE_NAME, cookieOptions()));
}

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function refreshReuseGraceMs(): number {
  return readDuration('REFRESH_REUSE_GRACE_SECONDS', 20, 0) * 1000;
}

export async function issueRefreshToken(
  tx: Prisma.TransactionClient,
  user: { id: string; tokenVersion: number },
  now: Date,
  family?: { familyId: string; sessionExpiresAt: Date },
) {
  const familyId = family?.familyId ?? randomUUID();
  const sessionExpiresAt = family?.sessionExpiresAt
    ?? new Date(now.getTime() + readDuration('REFRESH_SESSION_MAX_DAYS', 90, 1) * DAY_MS);
  const expiresAt = new Date(Math.min(
    sessionExpiresAt.getTime(),
    now.getTime() + readDuration('REFRESH_TOKEN_DAYS', 30, 1) * DAY_MS,
  ));
  const token = randomBytes(32).toString('base64url');
  await tx.refreshToken.create({
    data: {
      userId: user.id, familyId, tokenHash: hashRefreshToken(token), expiresAt, sessionExpiresAt,
      // Ghim phiên bản lúc cấp để từ chối phiên sau đổi mật khẩu hoặc logout-all.
      tokenVersion: user.tokenVersion,
    },
  });
  return { token, expiresAt };
}

type SessionUser = { id: string; role: Role; isActive: boolean; tokenVersion: number };

// Đồng bộ cấp/xoay phiên với thu hồi phiên và đọc trạng thái user mới nhất.
export async function lockSessionUser(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<SessionUser | undefined> {
  const [user] = await tx.$queryRaw<SessionUser[]>`
    SELECT id, role, isActive, tokenVersion FROM users WHERE id = ${userId} FOR UPDATE
  `;
  return user;
}

export async function revokeUserRefreshTokens(tx: Prisma.TransactionClient, userId: string) {
  await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}

export async function revokeRefreshFamily(tx: Prisma.TransactionClient, familyId: string) {
  await tx.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date() } });
}
