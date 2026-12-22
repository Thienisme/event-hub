import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { ensureDemoAccounts } from './demo-accounts';

async function main() {
  const url = new URL(process.env.DATABASE_URL ?? '');
  console.log(`Database đích: ${url.host}${url.pathname}`);
  console.log('Bổ sung tài khoản demo còn thiếu, cập nhật thành viên nhóm và gán nhân viên soát vé.');
  if (!process.argv.includes('--yes')) {
    console.log('Chưa ghi dữ liệu. Thêm --yes để thực hiện.');
    return;
  }
  const prisma = new PrismaClient();
  try {
    const hash = await bcrypt.hash(process.env.SEED_DEMO_PASSWORD || randomBytes(32).toString('hex'), 10);
    const result = await ensureDemoAccounts(prisma, hash);
    console.log(`Tạo mới: ${result.created}, đã có: ${result.existing}, thành viên nhóm: ${result.members}, sự kiện mới gán: ${result.assigned}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => {
  console.error(error.constructor === Error ? error.message : 'Không thể bổ sung tài khoản demo. Kiểm tra cấu hình và database.');
  process.exitCode = 1;
});
