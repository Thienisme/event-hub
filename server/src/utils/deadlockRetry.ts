import { Prisma } from '@prisma/client';
import prisma from './prisma';

const MAX_TRANSACTION_ATTEMPTS = 4;

const isDeadlock = (error: unknown): boolean => {
  const { code, message } = error as { code?: string; message?: string };
  return code === 'P2034' || (code === 'P2010' && /\b1213\b/.test(message ?? ''));
};

// MySQL rollback giao dịch khi deadlock; lần thử lại đọc trạng thái mới.
export const runWithDeadlockRetry = async <T>(
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: { isolationLevel?: Prisma.TransactionIsolationLevel; timeout?: number },
): Promise<T> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(work, options);
    } catch (error) {
      if (attempt >= MAX_TRANSACTION_ATTEMPTS || !isDeadlock(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 50 * attempt));
    }
  }
};
