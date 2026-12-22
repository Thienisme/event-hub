import { DEMO_ACCOUNTS, isDemoEmail, isDemoLoginEnabled } from '../config/demo';
import { Request, Response } from 'express';
import type { Role, User } from '@prisma/client';
import { sendVerificationEmail } from './emailAuth.controller';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import prisma from '../utils/prisma';
import { AppError, handleControllerError } from '../utils/errors';
import { invalidateUserState } from '../utils/userState';
import { saveImage } from '../utils/storage';
import { getJwtSecret } from '../config/auth';
import { runWithDeadlockRetry } from '../utils/deadlockRetry';
import { parseAllowedOrigins } from '../utils/cors';
import {
  clearRefreshCookie, getRefreshToken, hashRefreshToken, issueRefreshToken, lockSessionUser,
  refreshReuseGraceMs, revokeRefreshFamily, revokeUserRefreshTokens, setRefreshCookie,
} from '../utils/refreshTokens';

// Người dùng tự đăng ký luôn được gán role CUSTOMER.
// Role ORGANIZER/ADMIN chỉ có thể thay đổi thông qua cơ chế nội bộ (ví dụ: admin panel).
const SELF_REGISTER_ROLE = 'CUSTOMER';

/** Token mang `tv` = tokenVersion lúc cấp; xem `authenticate`. */
const signAccessToken = (user: { id: string; role: Role; tokenVersion: number }) =>
  jwt.sign({ userId: user.id, role: user.role, tv: user.tokenVersion }, getJwtSecret(), {
    algorithm: 'HS256',
    expiresIn: (process.env.ACCESS_TOKEN_TTL || '15m') as jwt.SignOptions['expiresIn'],
  });

const PROFILE_SELECT = {
  id: true,
  email: true,
  fullName: true,
  avatarUrl: true,
  role: true,
  createdAt: true,
  emailVerifiedAt: true,
} as const;

export const register = async (req: Request, res: Response) => {
  try {
    const { email, password, fullName } = req.body;

    if (!email || !password || !fullName) {
      return res.status(400).json({ message: 'Vui lòng điền đầy đủ thông tin!' });
    }

    // Luôn gán role = CUSTOMER, bỏ qua giá trị role từ client
    // để ngăn chặn leo thang đặc quyền
    const finalRole = SELF_REGISTER_ROLE;

    if (isDemoEmail(email) || await prisma.user.findUnique({ where: { email } })) {
      return res.status(400).json({ message: 'Email này đã được sử dụng!' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await prisma.user.create({
      data: {
        email,
        password: hashedPassword,
        fullName,
        role: finalRole,
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        createdAt: true,
        emailVerifiedAt: true,
      },
    });

    // Lỗi tạo/gửi thư không làm hỏng tài khoản vừa đăng ký.
    // Không chờ gửi thư: dịch vụ email chậm không được làm chậm đăng ký.
    void sendVerificationEmail(user).catch(() => console.error('[email] Không thể tạo thư xác minh'));

    return res.status(201).json({
      message: 'Đăng ký tài khoản thành công!',
      user,
    });
  } catch (error) {
    return handleControllerError(res, 'register', error);
  }
};

async function startSession(res: Response, user: User, expectedRole?: Role) {
  const session = await runWithDeadlockRetry(async (tx) => {
    const current = await lockSessionUser(tx, user.id);
    if (expectedRole && current?.role !== expectedRole) {
      throw new AppError('Không tìm thấy tài khoản demo!', 404);
    }
    if (!current || current.tokenVersion !== user.tokenVersion) {
      throw new AppError('Email hoặc mật khẩu không chính xác!', 401);
    }
    if (!current.isActive) {
      throw new AppError('Tài khoản đã bị khoá. Vui lòng liên hệ quản trị viên!', 403);
    }
    const token = signAccessToken(current);
    const refresh = await issueRefreshToken(tx, current, new Date());
    return { token, refresh, role: current.role };
  });
  setRefreshCookie(res, session.refresh);

  return res.json({
    message: 'Đăng nhập thành công!',
    token: session.token,
    user: {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      role: session.role,
      emailVerifiedAt: user.emailVerifiedAt,
    },
  });
}

export const demoAccounts = async (_req: Request, res: Response) => {
  if (!isDemoLoginEnabled()) return res.json({ data: [] });
  try {
    const users = await prisma.user.findMany({
      where: { email: { in: DEMO_ACCOUNTS.map(a => a.email) }, isActive: true },
      select: { email: true, role: true, fullName: true },
    });
    const data = DEMO_ACCOUNTS.flatMap(({ key, email, role }) => {
      const user = users.find(u => u.email.toLowerCase() === email && u.role === role);
      return user ? [{ key, fullName: user.fullName }] : [];
    });
    return res.json({ data });
  } catch (error) {
    return handleControllerError(res, 'demoAccounts', error);
  }
};

export const demoLogin = async (req: Request, res: Response) => {
  try {
    const account = DEMO_ACCOUNTS.find(a => a.key === req.body.account);
    if (!account) throw new AppError('Không tìm thấy tài khoản demo!', 404);
    const user = await prisma.user.findUnique({ where: { email: account.email } });
    if (!user || user.email.toLowerCase() !== account.email || user.role !== account.role) {
      throw new AppError('Không tìm thấy tài khoản demo!', 404);
    }
    return await startSession(res, user, account.role);
  } catch (error) {
    return handleControllerError(res, 'demoLogin', error);
  }
};

export const login = async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: 'Vui lòng nhập Email và Mật khẩu!' });
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      return res.status(401).json({ message: 'Email hoặc mật khẩu không chính xác!' });
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      return res.status(401).json({ message: 'Email hoặc mật khẩu không chính xác!' });
    }

    return await startSession(res, user);
  } catch (error) {
    return handleControllerError(res, 'login', error);
  }
};

/**
 * PATCH /api/auth/me  { fullName }
 * Chỉ đổi được tên. Email và role không đổi qua đây.
 */
export const updateProfile = async (req: Request, res: Response) => {
  try {
    const user = await prisma.user.update({
      where: { id: req.user!.userId },
      data: { fullName: req.body.fullName },
      select: PROFILE_SELECT,
    });

    return res.json({ message: 'Cập nhật hồ sơ thành công!', user });
  } catch (error) {
    return handleControllerError(res, 'updateProfile', error);
  }
};

/** Ảnh đại diện chỉ được cập nhật cho tài khoản đang đăng nhập. */
export const updateAvatar = async (req: Request, res: Response) => {
  try {
    if (!req.file) return res.status(400).json({ message: 'Vui lòng chọn ảnh đại diện!' });
    const avatarUrl = await saveImage(req.file.buffer);
    const user = await prisma.user.update({
      where: { id: req.user!.userId },
      data: { avatarUrl },
      select: PROFILE_SELECT,
    });
    return res.json({ message: 'Cập nhật ảnh đại diện thành công!', user });
  } catch (error) {
    return handleControllerError(res, 'updateAvatar', error);
  }
};

export const removeAvatar = async (req: Request, res: Response) => {
  try {
    const user = await prisma.user.update({
      where: { id: req.user!.userId },
      data: { avatarUrl: null },
      select: PROFILE_SELECT,
    });
    return res.json({ message: 'Đã xoá ảnh đại diện!', user });
  } catch (error) {
    return handleControllerError(res, 'removeAvatar', error);
  }
};

/**
 * POST /api/auth/change-password  { currentPassword, newPassword }
 *
 * THU HỒI TOKEN: tăng `tokenVersion` cùng lúc với đổi mật khẩu. Mọi token cấp
 * trước đó mang `tv` cũ nên `authenticate` từ chối ngay ở request kế tiếp (cache
 * trạng thái được xoá ngay sau khi ghi). Thiết bị đang đổi mật khẩu nhận token
 * mới trong response để không bị đăng xuất.
 *
 * Mật khẩu sai trả 400, KHÔNG phải 401: client coi mọi 401 là hết phiên.
 *
 * Ghi bằng `updateMany` có điều kiện `tokenVersion` vừa đọc: hai request đổi
 * mật khẩu cùng lúc (cùng chứng minh bằng mật khẩu cũ) thì chỉ một bên thắng.
 * Không có điều kiện này, bên thua vẫn ghi đè mật khẩu dù mật khẩu cũ nó dùng
 * để chứng minh đã không còn đúng.
 */
export const changePassword = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const { currentPassword, newPassword } = req.body;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, password: true, tokenVersion: true },
    });
    if (!user) throw new AppError('Không tìm thấy tài khoản!', 404);

    if (!(await bcrypt.compare(currentPassword, user.password))) {
      throw new AppError('Mật khẩu hiện tại không đúng!', 400);
    }
    if (currentPassword === newPassword) {
      throw new AppError('Mật khẩu mới phải khác mật khẩu hiện tại!', 400);
    }

    const hashed = await bcrypt.hash(newPassword, 10);
    const session = await runWithDeadlockRetry(async (tx) => {
      const claimed = await tx.user.updateMany({
        where: { id: userId, tokenVersion: user.tokenVersion },
        data: { password: hashed, tokenVersion: { increment: 1 } },
      });
      if (!claimed.count) {
        throw new AppError('Mật khẩu vừa được đổi ở nơi khác, vui lòng thử lại!', 409);
      }

      await revokeUserRefreshTokens(tx, userId);
      const updated = { ...user, tokenVersion: user.tokenVersion + 1 };
      const token = signAccessToken(updated);
      const refresh = await issueRefreshToken(tx, updated, new Date());
      return { token, refresh };
    });

    await invalidateSessionsCache(userId);
    setRefreshCookie(res, session.refresh);
    return res.json({ message: 'Đổi mật khẩu thành công!', token: session.token });
  } catch (error) {
    return handleControllerError(res, 'changePassword', error);
  }
};

const SESSION_EXPIRED = 'Phiên đăng nhập đã hết, vui lòng đăng nhập lại!';

async function invalidateSessionsCache(userId: string) {
  await invalidateUserState(userId);
  // Một request đọc DB trước commit có thể ghi cache cũ sau lần xoá đầu.
  setTimeout(() => void invalidateUserState(userId), 1000).unref();
}

export const refresh = async (req: Request, res: Response) => {
  try {
    const cookie = getRefreshToken(req);
    if (!cookie) return res.status(401).json({ message: SESSION_EXPIRED });

    const origin = req.get('origin');
    if (origin !== undefined && origin !== `${req.protocol}://${req.get('host')}`
      && !parseAllowedOrigins(process.env.CORS_ORIGINS).includes(origin)) {
      return res.status(403).json({ message: 'Origin không được phép!' });
    }

    const tokenHash = hashRefreshToken(cookie);
    const result = await runWithDeadlockRetry(async (tx) => {
      const now = new Date();
      // Chỉ một request được xoay vòng. Dòng đã dùng giúp phát hiện token bị dùng lại.
      const claimed = await tx.refreshToken.updateMany({
        where: { tokenHash, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      const row = await tx.refreshToken.findUnique({ where: { tokenHash } });
      if (!row || row.revokedAt || row.expiresAt <= now) return { kind: 'expired' } as const;

      if (!claimed.count) {
        if (!row.usedAt) return { kind: 'expired' } as const;
        // Tab thua đua giữ cookie để trình duyệt dùng token mới từ tab thắng.
        if (now.getTime() - row.usedAt.getTime() <= refreshReuseGraceMs()) {
          return { kind: 'race' } as const;
        }
        await lockSessionUser(tx, row.userId);
        await revokeRefreshFamily(tx, row.familyId);
        return { kind: 'reused', familyId: row.familyId } as const;
      }

      const user = await lockSessionUser(tx, row.userId);
      if (!user) return { kind: 'expired' } as const;
      if (!user.isActive) throw new AppError('Tài khoản đã bị khoá!', 403);
      if (row.tokenVersion !== user.tokenVersion) return { kind: 'expired' } as const;

      const issuedAt = new Date();
      if (row.expiresAt <= issuedAt || row.sessionExpiresAt <= issuedAt) {
        return { kind: 'expired' } as const;
      }
      const next = await issueRefreshToken(tx, user, issuedAt, row);
      return { kind: 'rotated', token: signAccessToken(user), next } as const;
    }, { isolationLevel: 'ReadCommitted' });

    if (result.kind === 'rotated') {
      setRefreshCookie(res, result.next);
      return res.json({ token: result.token });
    }
    if (result.kind === 'race') {
      return res.status(409).json({
        code: 'REFRESH_RACE',
        message: 'Phiên vừa được gia hạn ở tab khác, vui lòng thử lại.',
      });
    }
    if (result.kind === 'reused') {
      console.warn('[refresh] Phát hiện dùng lại token đã xoay vòng, thu hồi phiên:', result.familyId);
    }
    clearRefreshCookie(res);
    return res.status(401).json({ message: SESSION_EXPIRED });
  } catch (error) {
    return handleControllerError(res, 'refresh', error);
  }
};

export const logout = async (req: Request, res: Response) => {
  try {
    const cookie = getRefreshToken(req);
    if (cookie) {
      const tokenHash = hashRefreshToken(cookie);
      await runWithDeadlockRetry(async (tx) => {
        const row = await tx.refreshToken.findUnique({
          where: { tokenHash }, select: { userId: true, familyId: true },
        });
        if (row && await lockSessionUser(tx, row.userId)) {
          await revokeRefreshFamily(tx, row.familyId);
        }
      });
    }
    clearRefreshCookie(res);
    return res.status(204).end();
  } catch (error) {
    return handleControllerError(res, 'logout', error);
  }
};

export const logoutAll = async (req: Request, res: Response) => {
  try {
    const { userId, tv } = req.user!;
    await runWithDeadlockRetry(async (tx) => {
      const claimed = await tx.user.updateMany({
        where: { id: userId, tokenVersion: tv ?? 0 },
        data: { tokenVersion: { increment: 1 } },
      });
      if (!claimed.count) throw new AppError('Token đã hết hiệu lực, vui lòng đăng nhập lại!', 403);
      await revokeUserRefreshTokens(tx, userId);
    });
    await invalidateSessionsCache(userId);
    clearRefreshCookie(res);
    return res.json({ message: 'Đã đăng xuất khỏi mọi thiết bị!' });
  } catch (error) {
    return handleControllerError(res, 'logoutAll', error);
  }
};
