/**
 * Chạy toàn bộ bộ test server theo thứ tự, tự chờ hết cửa sổ rate limit.
 *
 * Vì sao cần script này:
 *
 * `apiRateLimiter` giới hạn 100 request/phút cho mọi API. Mỗi bộ test riêng lẻ
 * dùng chưa tới 40 request nên chạy thoải mái — nhưng chạy CẢ 7 bộ liên tiếp
 * trong một lần thì tổng vượt 100, và các test sau nhận 429. Triệu chứng rất dễ
 * hiểu nhầm: script CORS báo "không kết nối được server", script validation báo
 * "Unexpected token 'Q' ... is not valid JSON" — trong khi thực tế server vẫn
 * chạy tốt, chỉ là bị chặn tạm.
 *
 * Thay vì ngủ cứng 60 giây, script này đọc header `RateLimit-Remaining` và
 * `RateLimit-Reset` (server bật `standardHeaders: true`) để chờ đúng số giây
 * còn thiếu. Hết hạn sớm thì chạy tiếp ngay.
 *
 * Dùng: npm run test:all (từ thư mục server/)
 */
const { spawn } = require('child_process');

const API = process.env.BASE_URL || 'http://localhost:5000/api';

// Thứ tự: test rẻ và nhanh trước, test nặng (race, load) sau.
const SUITES = [
  ['test:waiting-room', 'test-waiting-room.cjs'],
  ['test:chat', 'test-chat.cjs'],
  ['test:discovery', 'test-discovery.cjs'],
  ['test:waitlist', 'test-waitlist.cjs'],
  ['test:payments', 'test-payments.cjs'],
  ['test:promo-codes', 'test-promo-codes.cjs'],
  ['test:sale-window-slug', 'test-sale-window-slug.cjs'],
  ['test:security', 'test-jwt-security.cjs'],
  ['test:race', 'test-admin-race.cjs'],
  ['test:limits', 'test-event-limits.cjs'],
  ['test:errors', 'test-error-mapping.cjs'],
  ['test:order', 'test-order-amount.cjs'],
  ['test:validation', 'test-validation.cjs'],
  ['test:cors', 'test-cors.cjs'],
  ['test:client-ip', 'test-client-ip.cjs'],
  ['test:host-redirect', 'test-host-redirect.cjs'],
  ['test:regressions', 'test-regressions.cjs'],
  ['test:filters', 'test-event-filters.cjs'],
  ['test:lifecycle', 'test-order-lifecycle.cjs'],
  ['test:multi-type-order', 'test-multi-type-order.cjs'],
  ['test:checkin', 'test-checkin.cjs'],
  ['test:transfer', 'test-ticket-transfer.cjs'],
  ['test:staff', 'test-event-staff.cjs'],
  ['test:attendees', 'test-attendees.cjs'],
  ['test:cancel-event', 'test-cancel-event.cjs'],
  ['test:organizations', 'test-organizations.cjs'],
  ['test:dashboard', 'test-dashboard.cjs'],
  ['test:upload', 'test-upload.cjs'],
  ['test:profile', 'test-profile.cjs'],
  ['test:password-reset', 'test-password-reset.cjs'],
  ['test:ticket-email', 'test-ticket-email.cjs'],
  ['test:refresh-token', 'test-refresh-token.cjs'],
  ['test:demo-events', 'test-demo-events.cjs'],
  ['test:demo-login', 'test-demo-login.cjs'],
  ['test:rate-limit-redis', 'test-rate-limit-redis.cjs'],
];

const G = '\u001b[32m';
const R = '\u001b[31m';
const D = '\u001b[2m';
const X = '\u001b[0m';

function run(script) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [require('path').join(__dirname, script)], { stdio: 'inherit' });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

/** Số request tối thiểu cần còn lại trước khi chạy một bộ test. */
const MIN_QUOTA_PER_SUITE = 60;

/** Hỏi server còn bao nhiêu hạn mức request, và cửa sổ reset sau bao lâu. */
async function rateLimitState() {
  try {
    const res = await fetch(`${API}/health`);
    const remaining = Number(res.headers.get('ratelimit-remaining'));
    const reset = Number(res.headers.get('ratelimit-reset'));
    if (Number.isNaN(remaining) || Number.isNaN(reset)) return null;
    return { remaining, reset };
  } catch {
    return null;
  }
}

/** Chờ tới khi server reset hạn mức (hoặc hết giờ chờ tối đa). */
async function waitForQuota(minimum = MIN_QUOTA_PER_SUITE) {
  const state = await rateLimitState();
  if (!state) return;

  // Chờ cả khi CÒN ÍT chứ không chỉ khi về 0: bộ test kế tiếp có thể cần vài
  // chục request (test:upload ~45), chạy giữa chừng thì nhận 429 và fail oan.
  if (state.remaining >= minimum) return;

  // `RateLimit-Reset` là số giây còn lại của cửa sổ hiện tại.
  const waitMs = Math.min(Math.max(state.reset, 1), 70) * 1000;
  console.log(
    `${D}   hạn mức đã hết, chờ ${Math.round(waitMs / 1000)}s cho cửa sổ rate limit reset...${X}`
  );
  await new Promise((r) => setTimeout(r, waitMs));
}

async function main() {
  console.log(`\n${D}=== Chạy toàn bộ bộ test server ===${X}\n`);

  const health = await fetch(`${API}/health`).catch(() => null);
  if (!health) {
    console.log(
      `${R}Không kết nối được ${API}/health. Hãy chạy "npm run dev" ở thư mục server trước.${X}`
    );
    process.exit(1);
  }

  const failed = [];

  for (const [name, script] of SUITES) {
    // Bộ CORS cần đăng nhập thành công, nhưng các bộ trước cố tình đăng nhập sai
    // và `authRateLimiter` chỉ cho 5 lần thất bại/phút. `waitForQuota` chỉ thấy
    // hạn mức chung, nên phải chờ hết cửa sổ của limiter này. Khởi động lại
    // server không xoá bộ đếm trong Redis.
    if (name === 'test:cors') {
      console.log(`${D}   chờ 61s cho hạn mức đăng nhập thất bại reset...${X}`);
      await new Promise((r) => setTimeout(r, 61_000));
    }

    console.log(`\n${D}──────── ${name} ────────${X}`);
    const code = await run(script);
    if (code !== 0) failed.push(name);
    await waitForQuota(name === 'test:organizations' ? 99 : MIN_QUOTA_PER_SUITE);
  }

  console.log(`\n${D}======== Kết quả tổng ========${X}`);
  if (failed.length === 0) {
    console.log(`${G}✅ Tất cả ${SUITES.length} bộ test đều PASS${X}`);
    process.exit(0);
  }

  console.log(`${R}❌ FAIL: ${failed.join(', ')}${X}`);
  process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
