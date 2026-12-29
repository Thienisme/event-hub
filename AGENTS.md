# AGENTS.md

Hướng dẫn chung cho mọi AI làm việc trong repo này (Claude Code, Codex, opencode, kilo...). Đọc file này trước, rồi chỉ mở đúng file cần cho việc được giao.

Hệ thống bán vé sự kiện: `client/` (Vue 3, Pinia, Tailwind, shadcn-vue) và `server/` (Express 4, Prisma 5, MySQL 8, Redis 7). Hai package độc lập, không có workspace, cài dependency riêng trong từng thư mục. Comment trong code và thông báo API bằng tiếng Việt: giữ nguyên ngôn ngữ này.

## Luật cho AI

- **Không đọc:** `.env*` (chứa mật khẩu thật), `backups/` (dump database thật), `**/package-lock.json`, `**/dist/`, `node_modules/`.
- `PROJECT_NOTES.md`, `TRICK.md`, `docs/PHONG-VAN.md` và `docs/GHI-CHU-RIENG.md` là ghi chú học riêng của chủ dự án, chỉ có ở máy (không nằm trong repo). **Không đọc nguyên**: cần lý do thiết kế thì tìm mục bằng `grep -n '^##' PROJECT_NOTES.md` rồi chỉ đọc khoảng dòng đó. Chúng có thể lệch với code: **lấy code làm chuẩn**. Không commit các file này.
- Không commit, push hay tạo nhánh nếu người giao việc không yêu cầu. Chỉ sửa đúng các file được giao.
- Không chạy test trên database thật hoặc TiDB production (xem mục Test).
- `docs/DEVOPS-HOC-TAP.md` là sổ tay học CI/CD và deploy của chủ dự án (kèm sự cố đã gặp). Gặp sự cố CI/deploy mới đáng nhớ thì thêm một dòng vào mục 4 của file đó.

## Cần gì thì mở đâu

| Chủ đề | File |
|---|---|
| Đặt vé, xác nhận, huỷ đơn | `server/src/controllers/order.controller.ts`, `server/src/utils/orderInventory.ts` |
| Email vé, nhắc lịch | `server/src/utils/ticketEmail.ts`, `server/src/jobs/eventReminder.job.ts`, `server/tests/test-ticket-email.cjs` |
| Đơn hết hạn | `server/src/jobs/expireOrders.job.ts` |
| Thanh toán VNPay/MoMo, mã giảm giá, danh sách chờ | `docs/PAYMENTS.md` (luồng, chốt chặn, cách test), `server/src/payments/`, `server/src/controllers/payment.controller.ts` |
| Phòng chờ ảo | `docs/WAITING-ROOM.md`, `server/src/utils/waitingRoom.ts`, `server/src/controllers/queue.controller.ts`, `server/tests/test-waiting-room.cjs` |
| Chuyển nhượng vé | `server/src/controllers/ticket.controller.ts`, `server/tests/test-ticket-transfer.cjs`, `client/src/components/TransferTicketDialog.vue` |
| Soát vé QR (check-in) | `server/src/controllers/checkin.controller.ts`, `client/src/views/CheckInView.vue` |
| Nhân viên soát vé | `server/src/controllers/eventStaff.controller.ts`, `client/src/views/EventStaffView.vue`, `client/src/views/CheckInEventsView.vue`, `server/tests/test-event-staff.cjs` |
| Khách tham dự, xuất CSV, gửi email | `server/src/controllers/attendee.controller.ts`, `server/src/utils/csv.ts`, `server/src/utils/broadcastEmail.ts`, `server/tests/test-attendees.cjs` |
| Huỷ sự kiện, ghi nhận hoàn tiền | `server/src/controllers/eventCancellation.controller.ts`, `server/src/utils/cancelEventEmail.ts`, `server/tests/test-cancel-event.cjs` |
| Nhóm ban tổ chức | `docs/ORGANIZATIONS.md`, `server/src/utils/orgPermissions.ts`, `server/src/controllers/organization.controller.ts`, `server/tests/test-organizations.cjs` |
| Sự kiện, loại vé | `server/src/controllers/event.controller.ts` |
| Trợ lý EventHub (AI), câu hỏi thường gặp | `docs/CHAT.md`, `server/src/content/faq.ts` (chép y hệt sang `client/src/content/faq.ts`), `server/src/config/ai.ts`, `server/src/utils/eventAssistant.ts`, `server/src/utils/assistantCache.ts`, `server/src/controllers/chat.controller.ts`, `server/tests/test-chat.cjs`, `client/src/components/ChatAssistant.vue` |
| Danh mục, bộ lọc danh sách sự kiện | `server/src/utils/eventFilters.ts`, `server/src/utils/places.ts` (tên nơi gõ không dấu), `client/src/utils/categories.ts`, `client/src/views/HomeView.vue` |
| Đăng nhập nhanh demo | `docs/DEMO-LOGIN.md`, `server/src/config/demo.ts`, `server/src/middlewares/demoGuard.ts`, `server/prisma/demo-accounts.ts` |
| Đăng nhập, phân quyền | `server/src/middlewares/auth.middleware.ts`, `server/src/utils/userState.ts` |
| Email, quên mật khẩu, xác minh email | `server/src/utils/mailer.ts`, `server/src/controllers/emailAuth.controller.ts`, `server/tests/test-password-reset.cjs` |
| Hồ sơ, đổi mật khẩu | `server/src/controllers/auth.controller.ts`, `client/src/views/ProfileView.vue` |
| Bảng điều khiển bán vé | `server/src/controllers/dashboard.controller.ts`, `client/src/views/SalesDashboardView.vue`, `client/src/components/RevenueChart.vue`, `CategoryDonut.vue`, `StatTile.vue`, `server/tests/test-dashboard.cjs` |
| Quản trị | `server/src/controllers/admin.controller.ts` |
| Cache, Redis | `server/src/utils/cache.ts`, `server/src/config/redis.ts` |
| Validation, giới hạn dữ liệu | `server/src/utils/validation.ts`, `server/prisma/schema.prisma` |
| Ảnh tải lên | `server/src/utils/storage.ts`, `server/src/controllers/upload.controller.ts` |
| Giám sát lỗi Sentry | `server/src/config/sentry.ts`, `client/src/utils/sentry.ts` |
| Lỗi và mã HTTP | `server/src/utils/errors.ts` |
| Dữ liệu mẫu | `server/prisma/seed.ts` (admin), `server/prisma/seed-demo.ts` (demo) |
| Client gọi API | `client/src/api/axios.ts`, `client/src/stores/` |
| Giao diện: màu, chữ, bo góc, thành phần | `DESIGN.md`, `client/src/style.css` |
| Deploy | `render.yaml`, `Dockerfile` (gốc), `deploy/ENVIRONMENTS.md`, `deploy/cloud/` |

## Lệnh

```bash
docker compose up -d                 # chỉ bật MySQL và Redis; server và client chạy local

# server/ (mặc định http://localhost:5000, cần .env với DATABASE_URL và JWT_SECRET >= 32 ký tự)
npm run dev                          # ts-node-dev, tự reload
npx tsc --noEmit                     # kiểm tra kiểu
npm run build && npm start           # biên dịch rồi chạy dist/app.js
npx prisma migrate deploy            # áp dụng migration
npx prisma migrate dev --name <ten>  # tạo migration mới (kèm DROP DEFAULT của actorEmail do schema đang lệch)
npm run seed                         # tạo hoặc đặt lại admin@test.com
npm run seed:demo                    # dữ liệu demo

# client/ (http://localhost:5173)
npm run dev
npm run build                        # vue-tsc rồi vite build
```

Không có linter. CI ở `.github/workflows/ci.yml` chạy trên pull request. Client có test E2E bằng Playwright (job CI riêng).

### Test

Test là script Node tự viết ở gốc `server/` (`test-*.cjs`), không dùng test framework. Chúng gọi API thật và ghi thẳng vào database, nên cần server, MySQL và Redis đang chạy.

```bash
npm run test:all                     # tất cả bộ test, chạy tuần tự
node tests/test-regressions.cjs      # một bộ; không lọc được từng case
BASE_URL=http://localhost:5055/api npm run test:all   # server ở cổng khác
```

- **Test ghi vào database mà `DATABASE_URL` trỏ tới.** Biến môi trường đã đặt sẵn được ưu tiên hơn `.env`, nên hãy trỏ sang MySQL tạm. `test-admin-race.cjs` tạm hạ quyền toàn bộ admin và chỉ chạy với host cục bộ, trừ khi đặt `ALLOW_DESTRUCTIVE_TESTS=true`.
- Rate limit nằm trong Redis dùng chung (prefix mặc định `rl:`, 100 request/phút, 30 request admin/phút, 5 lần đăng nhập sai/phút). Khởi động lại server không xoá bộ đếm Redis. Nếu nhận 429 dạng JSON `{ message }` khi test, chờ hết cửa sổ hoặc xoá khoá trên Redis cục bộ bằng `redis-cli --scan --pattern 'rl:*' | xargs -r redis-cli del`. **Không chạy lệnh này trên Redis production.** Server test tạm dùng chung Redis với dev server thì đặt `RATE_LIMIT_PREFIX` riêng (vd `rltmp:`), nếu không test bắn nhiều request sẽ chặn luôn dev server.
- Trần 100 request/phút đọc từ `API_RATE_LIMIT_MAX` (mặc định 100). CI đặt `100000` để `run-all-tests.cjs` không phải chờ giữa các bộ; chạy test ở máy thì đặt biến này cho server tạm cũng nhanh hơn. Không đặt biến này trên production.
- Test nằm trong `server/tests/`, load test và script tái hiện tranh chấp trong `server/load-tests/`. Bộ test mới cần thêm vào `SUITES` trong `tests/run-all-tests.cjs` và `scripts` trong `package.json`; đường dẫn tới `src/` hay `.env` tính từ `SERVER_DIR` (gốc `server/`), không dùng `__dirname` trực tiếp.
- `load-tests/load-test*.js` chạy bằng k6. `load-tests/oversell-*.cjs` tái hiện tranh chấp vé, không nằm trong `test:all`.

### E2E client (Playwright)

- Chỉ dùng database tạm, migrate rồi `cd server && npm run seed:demo`; server chạy `NODE_ENV=development` để bật MOCK. Không dùng database thật.
- Chạy client dev ở 5173 và server ở 5000, rồi `cd client && E2E_API_URL=http://localhost:5000/api npm run test:e2e`. Client phải gọi đúng API server. Nếu server phục vụ cả client build: `E2E_BASE_URL=http://127.0.0.1:5000 npm run test:e2e`.
- Dữ liệu: ba tài khoản demo, mật khẩu `E2E_PASSWORD` (mặc định `demo12345`, khớp `SEED_DEMO_PASSWORD` lúc seed). Mỗi test tự tạo đơn/QR cần dùng qua API; đổi hồ sơ phải khôi phục trong `finally`. Seed lại database tạm khi cần đặt lại tồn kho/đơn sau nhiều lượt chạy.
- Selector ưu tiên `getByRole`, `getByLabel`, chữ tiếng Việt; không dựa vào class CSS. Chỉ thêm `data-testid` khi không có selector ổn định. Chạy tuần tự một worker vì dùng chung database.
- Server phục vụ client build (`SERVE_CLIENT_DIR`) giữ sẵn `index.html` đã chèn thẻ OG cho `/events/:slug`: build lại client thì **khởi động lại server**, nếu không trang sự kiện trắng vì trỏ tới file JS cũ đã bị xoá.
- `cd client && npx playwright test --list` chỉ liệt kê test, không cần server. Báo cáo trong `client/playwright-report/`, ảnh và trace trong `client/test-results/`.

## Kiến trúc

Luồng request: `routes/` gắn middleware theo thứ tự `authenticate` → `authorize` hoặc rate limiter → `validateBody(schema)` → controller. Không có tầng service, logic nghiệp vụ nằm trong controller.

### Nhóm ban tổ chức

- Sự kiện thuộc `organizationId`. `organizerId` lưu người tạo. Quyền quản lý sự kiện đọc trực tiếp từ thành viên nhóm qua `loadEventWithPermission`, ADMIN có mọi quyền và `event_staff` chỉ có quyền soát vé theo sự kiện.
- Khoá dòng nhóm bằng `FOR UPDATE` trước khi đếm thành viên. Khi hạ quyền hoặc gỡ OWNER, khoá các dòng OWNER, đếm trong JS và dùng `runWithDeadlockRetry` để giữ ít nhất một OWNER.
- Xem ma trận quyền, API và backfill tại `docs/ORGANIZATIONS.md`. Test `npm run test:organizations` dùng database tạm.
- `GET /api/organizer/events` xếp sự kiện còn hiệu lực trước (gần nhất lên đầu), rồi tới đã kết thúc hoặc đã huỷ (mới nhất lên đầu), đúng cả khi lật trang.

### Đặt vé và tồn kho

`availableQuantity` là số vé còn lại; số đã "bán" là `totalQuantity - availableQuantity`, gồm cả vé đang giữ chỗ.

- Một đơn nhận `items` gồm 1–10 loại vé khác nhau của cùng sự kiện, tối đa 100 vé. Dạng cũ `ticketTypeId` / `quantity` được chuẩn hoá thành một item.
- Lấy Redlock cho mọi loại vé theo ID tăng dần và trừ kho theo cùng thứ tự trong một transaction. Một loại vé thất bại thì rollback toàn đơn.
- **Chốt chặn chống bán quá số vé là `updateMany` có điều kiện `availableQuantity >= quantity`** trong `createOrder`, cùng `CHECK` ở database. Redlock chỉ là lớp bên ngoài. Không đổi thành kiểu đọc rồi mới ghi.
- Vòng đời đơn: `createOrder` tạo `PENDING`; chỉ một trong các đường sau đổi được trạng thái nhờ `updateMany` có điều kiện: `confirmOrder` (`CONFIRMED`, sinh `qrCode`, thanh toán giả lập), `completePayment` (`CONFIRMED` khi VNPay/MoMo báo trả tiền), `cancelOrder` (`CANCELLED`) và job hết hạn (`EXPIRED`). Hai đường sau trả vé qua `returnTicketsToStock` trong cùng transaction.
- Hạn mức theo tài khoản: câu đầu tiên của transaction trong `createOrder` phải là `SELECT ... FOR UPDATE` trên dòng user. Redlock khoá theo loại vé nên không bảo vệ được hạn mức, và đọc thường trước đó sẽ chụp snapshot cũ.
- Đơn `EXPIRED` và `CANCELLED` vẫn giữ dòng `Ticket`, mà `tickets -> ticket_types` là FK `RESTRICT`. Xoá sự kiện hoặc loại vé phải xoá các đơn đó trong cùng transaction (`deleteReleasedOrdersOf`).
- `updateEvent` đối chiếu loại vé theo `id` và dùng `increment` theo chênh lệch. `ticketTypes` là `undefined` nghĩa là không đụng tới, `[]` nghĩa là xoá hết các loại chưa bán.
- MySQL từ chối `deleteMany` có điều kiện quan hệ (lỗi 1093): tìm id trước rồi xoá theo id.

- `GET /api/orders/my-orders?status=PENDING|CONFIRMED|closed` lọc ở server; `counts` và `upcomingEvents` luôn tính trên mọi trang. Quy tắc trong `myOrdersFilters` phải khớp `displayStatus` ở `MyOrdersView.vue`.

### Huỷ sự kiện và hoàn tiền

- `POST /api/events/:id/cancel` chỉ dành cho chủ sự kiện hoặc ADMIN. Transaction huỷ khoá dòng `events` bằng `FOR UPDATE`; `createOrder` khoá user trước rồi giữ `FOR UPDATE` trên cùng dòng sự kiện tới commit để lượt huỷ quét đủ đơn.
- Huỷ đơn PENDING trả kho và lượt mã giảm giá. Huỷ đơn CONFIRMED giữ nguyên tồn kho, đặt `refundStatus: PENDING` nếu đơn có tiền, rồi báo email cho người mua và người đang giữ vé chuyển nhượng sau commit.
- Hoàn tiền làm tay ngoài hệ thống. API refunds ghi nhận `REFUNDED`, thời điểm và người thao tác. `deleteEvent` chặn khi còn đơn `refundStatus: PENDING`.
- Test `npm run test:cancel-event` dùng MySQL tạm có tên chứa test/tmp/temp, bật MOCK và dùng chung `MAIL_OUTBOX_DIR` với server.

### Thanh toán, mã giảm giá, danh sách chờ

Chi tiết và cách test ở `docs/PAYMENTS.md`. Những điều không được phá:

- IPN và route return đều đi qua `completePayment`: khoá dòng `payments` bằng `FOR UPDATE` theo `txnRef`, chỉ xử lý Payment `PENDING`, so số tiền với lúc tạo, đổi đơn bằng `updateMany` có điều kiện `PENDING`. Tiền về khi đơn đã huỷ/hết hạn thì đánh dấu `needsRefund`, không xác nhận đơn.
- Kiểm chữ ký bằng `timingSafeEqual`; IPN VNPay luôn trả HTTP 200 kèm `RspCode`.
- `/pay` kéo `expiresAt` của đơn qua thời điểm cổng đóng (`PAYMENT_HOLD_MINUTES` + 5 phút); tối đa 3 Payment mỗi đơn; đơn 0 đ xác nhận luôn.
- Đơn đã có Payment thì không đổi mã giảm giá nữa (409), để số tiền gửi sang cổng luôn khớp đơn.
- Lượt dùng mã: chiếm bằng `claimPromoUsage` (UPDATE có điều kiện `usedCount < maxUses`), trả bằng `releasePromoUsage` trong cùng transaction khi huỷ/hết hạn. Hạn mức `perUserLimit` cần `SELECT ... FOR UPDATE` dòng user trước, như `createOrder`.
- Danh sách chờ chỉ báo email, không giữ vé; chiếm lượt báo bằng `updateMany` có điều kiện `notifiedAt: null` trước khi gửi.
- Test thanh toán và mã giảm giá tự ký callback bằng khoá giả (`TESTTMN`/`testsecret`, `MOMO`/`testaccess`/`testmomosecret`): server phải chạy với cùng bộ khoá đó, database tên chứa `test`/`tmp`/`temp`.

### Soát vé (check-in)

- `POST /api/events/:id/check-in` `{ qrCode }`, trả `result`: `VALID` (200), `ALREADY_USED` (409, kèm `checkedInAt`), `NOT_FOUND` (404), `WRONG_EVENT` (409), `NOT_CONFIRMED` (409). `GET /api/events/:id/check-in/stats` đếm vé đã thanh toán và đã vào cổng.
- Được soát: ORGANIZER của chính sự kiện, ADMIN (`currentRole`), hoặc nhân viên được gán trong bảng `event_staff` (mọi role). **Kiểm tra quyền trước khi tra mã QR** để người ngoài không dò được mã nào tồn tại.
- Route soát vé không dùng `authorize(role)` vì nhân viên thường là CUSTOMER; quyền kiểm trong `loadEventForStaff`, đọc thẳng DB mỗi request nên gỡ nhân viên là mất quyền ngay.
- Nhân viên chỉ quét vé và xem thống kê của sự kiện được gán; mọi route sửa sự kiện, loại vé, mã giảm giá, nhân viên vẫn yêu cầu ORGANIZER chủ sự kiện hoặc ADMIN.
- Quản lý nhân viên: `GET/POST /api/events/:id/staff`, `DELETE /api/events/:id/staff/:userId`; nhân viên xem sự kiện được gán qua `GET /api/check-in/events`, `/auth/me` trả `isCheckInStaff`. Tối đa 20 người mỗi sự kiện: `POST` khoá dòng `events` bằng `FOR UPDATE` rồi mới đếm.
- **Chốt chặn quét trùng là `updateMany` có điều kiện `checkedInAt: null`**, ghi kèm `checkedInById`. Không đổi thành đọc rồi mới ghi. `test-checkin.cjs` bắn 20 request đồng thời cùng một mã và chỉ chấp nhận đúng 1 `VALID`.
- QR động có dạng `EH1.<ticketId>.<step>.<sig>`; HMAC-SHA256 dùng UTF-8 của `ticket.qrCode` làm khoá, lấy 16 byte đầu rồi base64url.
- Mỗi step dài 30 giây, nhận cửa sổ ±1 step theo đồng hồ server; `my-orders` trả `serverTime` để client bù lệch giờ.
- `dynamicQrOnly` mặc định false nhận cả mã tĩnh và động; true chỉ nhận mã động.
- Chữ ký đúng ngoài cửa sổ trả `QR_EXPIRED` (409); mã tĩnh đúng sự kiện chỉ nhận động trả `STATIC_QR_NOT_ALLOWED` (409). Chữ ký sai trả `NOT_FOUND`.

### Chuyển nhượng vé

- `POST /api/tickets/:id/transfer` `{ email }`: người giữ hiện tại là `holderId ?? order.userId`; người nhận phải có tài khoản đang hoạt động. Chỉ vé của đơn CONFIRMED, chưa check-in, sự kiện chưa bắt đầu. Vé không tồn tại và vé của người khác trả cùng 404.
- **Chốt chặn là `updateMany` có điều kiện `qrCode` + `holderId` vừa đọc + `checkedInAt: null`**, đổi người giữ và sinh `qrCode` mới cùng lúc; thua trả 409 `TICKET_CHANGED`. Mã cũ (tĩnh, động, email, ảnh chụp) chết ngay vì khoá QR động là `qrCode`.
- Check-in chiếm vé kèm điều kiện `qrCode` vừa tra, nên vé bị chuyển giữa lúc tra và lúc chiếm trả `NOT_FOUND`. `test-ticket-transfer.cjs` bắn chuyển và soát đồng thời, không bao giờ được cả hai cùng thắng.
- Mọi response trả `tickets` của đơn cho người mua phải che `qrCode` vé đã chuyển (`hideTransferredQr`, `MYOrders`); email vé và nhắc lịch chỉ liệt kê vé người mua còn giữ (`holderId: null`). Email báo người nhận không ghi mã vé.
- Giới hạn: người nhận chưa có email nhắc lịch; vé đã chuyển vẫn tính vào hạn mức mua của người mua.

### Khách tham dự và gửi email

- Chỉ ORGANIZER chủ sự kiện hoặc ADMIN (theo `currentRole`) được xem danh sách, xuất CSV, xem lịch sử và gửi email. Mỗi dòng là một vé thuộc đơn CONFIRMED, dùng người giữ hiện tại và không trả mã QR.
- CSV có BOM cho Excel, dùng giờ Việt Nam và thêm dấu nháy đơn trước các ký tự đầu ô có thể kích hoạt công thức.
- Giới hạn 3 lượt mỗi sự kiện trong 24 giờ trượt, lưu trong `event_broadcasts` qua restart. Transaction khoá dòng sự kiện bằng `FOR UPDATE` trước khi đếm và ghi lượt.
- Sau commit, gửi nền từng email riêng cho người giữ vé chưa bị khoá, gộp email không phân biệt hoa thường. Test dùng database tạm, `MAIL_DRIVER=log` và `MAIL_OUTBOX_DIR` dùng chung với server.

### Phòng chờ ảo

- Cấp lượt bằng Lua nguyên khối, lấy giờ từ Redis TIME; không tách đọc/ghi thành lệnh JS vì có thể cấp quá giới hạn.
- Cửa trong `createOrder` trước Redlock yêu cầu ACTIVE còn hạn cho sự kiện bật phòng chờ; thiếu lượt trả 409 `QUEUE_REQUIRED`, lỗi Redis trả 503.
- Chỉ trả lượt sau khi transaction tạo đơn thành công; lỗi trả lượt chỉ log, không làm hỏng đơn đã tạo.
- Dùng `redisClient`, không dùng `cacheClient`; sự kiện tắt phòng chờ không truy cập Redis phòng chờ.

### Cache và Redis

- **Hai Redis client có chủ đích:** `redisClient` cho Redlock (kiên nhẫn chờ, thử lại) và `cacheClient` (lỗi nhanh, timeout 200 ms). Cache phải dùng `cacheClient`, và lỗi Redis không được làm hỏng request đọc. `REDIS_URL` (nếu có) được ưu tiên hơn `REDIS_HOST`/`REDIS_PORT`.
- Store rate limit dùng `cacheClient` để lỗi nhanh và dùng Lua để tăng bộ đếm, đặt TTL trong cùng thao tác. Khi lệnh Redis lỗi, limiter dùng MemoryStore riêng của instance. Lệnh kế tiếp vẫn thử Redis.
- Giới hạn theo IP dùng `ipKey` (`utils/clientIp.ts`), không dùng `req.ip` trực tiếp: IPv6 gộp theo /64. Trên Render, `CLIENT_IP_HEADER=cf-connecting-ip` cho IP thật của khách; không lấy phần tử đầu của `X-Forwarded-For` vì khách tự khai được. Test `npm run test:client-ip`.
- `RATE_LIMIT_STORE=memory` dùng RAM như trước. Mặc định là Redis. `RATE_LIMIT_PREFIX` mặc định là `rl:` và phải giống nhau giữa các instance cần dùng chung hạn mức.
- Cache danh sách dùng version trong khoá: vô hiệu bằng `INCR`, không dùng `KEYS`. Mọi thao tác đổi số vé phải gọi `invalidateEventCache`.
- `GET /api/events` lọc theo `category`, `location` (chứa chuỗi), `from`/`to` (ngày giờ Việt Nam, `to` gồm hết ngày), `minPrice`/`maxPrice` (có ít nhất một loại vé trong khoảng). `parseEventFilters` chuẩn hoá và **bỏ qua giá trị sai thay vì trả 400**, giống `parsePagination`. **Khoá cache phải gồm mọi bộ lọc đã chuẩn hoá**: thêm bộ lọc mới thì thêm vào `listCacheKey`, nếu không người dùng sẽ nhận kết quả của bộ lọc khác.
- Danh mục là enum `EventCategory` (mặc định `OTHER`); thêm giá trị mới cần migration và nhãn tiếng Việt trong `client/src/utils/categories.ts`.
- `getUserState` cache role và trạng thái khoá trong 30 giây; đổi role hoặc khoá tài khoản phải gọi `invalidateUserState`.

### Đăng nhập nhanh demo

Khi bật `DEMO_LOGIN_ENABLED=true`, tài khoản `@eventhub.demo` bị che email ngoài miền demo. Route ghi mới qua `authenticate` mặc định bị chặn với tài khoản demo. Muốn cho phép thì thêm đúng phương thức và đường dẫn vào danh sách trong `demoGuard.ts`. Riêng `quantri@eventhub.demo` luôn chỉ đọc, kể cả khi tắt cờ, và không tính vào số admin hoạt động. Sự kiện do tài khoản demo tạo có `isSandbox = true`: **mọi truy vấn danh sách công khai phải lọc `isSandbox: false`**, và tài khoản demo chỉ sửa được sự kiện có nhãn này.

`DEMO_AUTO_EVENTS=true` cho `jobs/demoEvents.job.ts` mỗi ngày mở lượt mới của sự kiện mẫu đã qua ngày; chỉ thêm, không sửa hay xoá dữ liệu cũ. Test `npm run test:demo-events`.

### Xác thực và phân quyền

- `authenticate` gán `req.user.currentRole` từ database (qua cache). **Kiểm tra quyền bằng `currentRole`, không dùng `role` trong JWT** vì role trong token là bản sao tại thời điểm cấp.
- **Thu hồi token bằng `users.tokenVersion`:** JWT mang `tv` lúc cấp (thiếu thì coi là 0), `authenticate` trả 403 nếu `tv` khác `tokenVersion` trong `getUserState`. Đổi mật khẩu (`POST /api/auth/change-password`) tăng `tokenVersion` bằng `updateMany` có điều kiện số cũ, gọi `invalidateUserState` và trả token mới. Cấp token mới chỉ qua `signAccessToken` để luôn có `tv`. Message 403 này phải chứa chữ "token" để client coi là hết phiên.
- Access token mặc định 15 phút (`ACCESS_TOKEN_TTL=15m`). Refresh token chỉ lưu SHA-256 trong database, gửi qua cookie `eh_rt` với HttpOnly, SameSite=Strict, Path=/api/auth. `COOKIE_SECURE` mặc định bật ở production, có thể đặt `true` hoặc `false`.
- `POST /api/auth/refresh` xoay vòng bằng `updateMany` có điều kiện. Hai tab đua nhau nhận một lượt thành công, lượt thua trả 409 `REFRESH_RACE` và giữ cookie trong thời gian ân hạn (`REFRESH_REUSE_GRACE_SECONDS=20`). Dùng lại sau ân hạn thu hồi cả family. Hạn refresh trượt theo `REFRESH_TOKEN_DAYS=30`, tối đa `REFRESH_SESSION_MAX_DAYS=90` kể từ lúc cấp family.
- Dòng refresh giữ `tokenVersion` lúc cấp và đối chiếu với DB cùng trạng thái khoá. Khi admin khoá tài khoản, lần refresh kế tiếp bị từ chối. `logout` thu hồi family hiện tại. `logout-all`, đổi và đặt lại mật khẩu tăng phiên bản và thu hồi mọi refresh token của user. Đổi mật khẩu cấp family mới cho thiết bị đang thao tác.
- Sai mật khẩu hiện tại trả **400, không phải 401**: client coi 401 (và 403 có chữ "token") là hết phiên, thử gia hạn rồi đăng xuất.
- Đổi quyền admin khoá các dòng admin bằng `FOR UPDATE`, đếm kết quả trong JS (không dùng `count()`), và chạy qua `runWithDeadlockRetry`.

### Email và token dùng một lần

- `MAIL_DRIVER=log` mặc định: ghi JSON vào `MAIL_OUTBOX_DIR` nếu có, nếu không chỉ log tiêu đề và người nhận. Thư mục outbox chứa token thật, không phục vụ public. `MAIL_DRIVER=brevo` cần `BREVO_API_KEY` và `MAIL_FROM` dạng `Tên <email>`; fetch timeout 10 giây, không thêm thư viện.
- `APP_PUBLIC_URL` là origin giao diện dùng dựng link (mặc định `http://localhost:5173`). `REDIRECT_HOSTS` (production: URL gốc của Render) chuyển 301 trang giao diện sang origin này, **không bao giờ chuyển `/api`** vì IPN thanh toán không đi theo 301 (`utils/hostRedirect.ts`, `tests/test-host-redirect.cjs`). Escape mọi giá trị chèn vào HTML email. `sendMail` ném lỗi; `sendMailSafe` chỉ log lỗi, không làm hỏng đăng ký hay yêu cầu quên mật khẩu.
- Hai bảng token chỉ lưu SHA-256, hạn reset 30 phút, xác minh 24 giờ. Chiếm token bằng `updateMany` có điều kiện chưa dùng/chưa hết hạn trong cùng transaction với cập nhật user. Reset tăng `tokenVersion`, vô hiệu mọi token reset còn lại và gọi `invalidateUserState` sau commit; không cấp JWT mới.
- Quên mật khẩu trả cùng thông báo cho email tồn tại/không tồn tại; giới hạn 5/15 phút riêng theo IP và email. Gửi lại xác minh cần đăng nhập, giới hạn 3/15 phút theo user. Chưa xác minh không bị chặn tính năng.
- `test-password-reset.cjs` cần server và script dùng chung `MAIL_OUTBOX_DIR`, driver `log`, database tạm; thêm trong `test:all`. Không chạy trên database thật.

### Email vé và nhắc lịch

- `confirmOrder` chỉ gửi email vé qua `sendTicketEmail` sau commit và khi CAS thực sự chuyển sang CONFIRMED; gửi nền, bắt mọi lỗi, không await và không gửi lại khi xác nhận lần hai.
- `sweepEventReminders` quét tối đa 100 đơn CONFIRMED chưa có `reminderSentAt`, sự kiện trong (now, now + 24h]. `startEventReminderJob` chạy cạnh job hết hạn, ngay lúc khởi động rồi mỗi `REMINDER_SWEEP_INTERVAL_MS` (mặc định 15 phút).
- Chống gửi nhắc trùng giữa các instance bằng `updateMany` có điều kiện `reminderSentAt: null` trước khi gửi. Đây là dấu chiếm: lỗi gửi hoặc tiến trình dừng sau khi chiếm sẽ không tự thử lại, tránh gửi trùng. Mỗi đơn bắt lỗi riêng, lượt quét nền cũng bắt lỗi.
- Nội dung HTML phải escape, thời gian dùng `Asia/Ho_Chi_Minh`, chỉ ghi mã vé và link `/my-orders`, không nhúng QR.
- `test-ticket-email.cjs` import job TypeScript qua ts-node, không cần route dev. Chỉ chạy với database tạm, server/script dùng chung `MAIL_OUTBOX_DIR`, `MAIL_DRIVER=log` và bật thanh toán giả lập.

### Bảng điều khiển bán vé

- `GET /api/organizer/dashboard?eventId=&days=7|30|90` (ORGANIZER/ADMIN, chỉ sự kiện của chính mình; `eventId` không phải của mình trả 404). Chỉ tính đơn `CONFIRMED`; doanh thu là `totalAmount` sau giảm giá.
- Ngày là ngày đặt đơn theo giờ Việt Nam, gom bằng `DATE_ADD(createdAt, INTERVAL 7 HOUR)` trong SQL (chạy được cả TiDB, không cần bảng múi giờ). Ngày không bán vẫn trả về với số 0.
- Doanh thu theo loại vé phân bổ tổng tiền đơn theo tỉ trọng giá từng vé. Nếu tổng giá vé bằng 0 thì chia đều cho các vé trong đơn.
- Trả thêm `period` (kỳ hiện tại và kỳ liền trước cùng độ dài, dùng cho % tăng giảm ở ô số) và `byCategory` (doanh thu theo danh mục, toàn thời gian); sự kiện, loại vé, dòng soát vé có `category`.
- Tỉ lệ vào cổng chỉ tính sự kiện đã bắt đầu (hoặc đã có người vào cổng sớm): `eventsCheckIn` và `summary.startedSold`/`startedCheckedIn`; sự kiện sắp diễn ra gom trong `upcomingCheckIn`. Client chỉ xếp hạng loại vé đã bán, hiện 5 dòng đầu kèm "Xem tất cả".
- Biểu đồ tự vẽ bằng SVG (`RevenueChart.vue`, `CategoryDonut.vue`, sparkline trong `StatTile.vue`), không thêm thư viện; một chuỗi số liệu màu `chart-1`, theo danh mục dùng tông danh mục, không dùng `brand`. Có tooltip chuột/phím mũi tên và bảng số liệu trong `<details>`.

### Giám sát lỗi (Sentry)

- Render dùng `SENTRY_DSN` cho server và truyền vào bản build Vue qua `VITE_SENTRY_DSN`. Thiếu DSN thì tắt. `SENTRY_ENVIRONMENT` mặc định theo `NODE_ENV` ở server và Vite mode ở client. Release dùng `RENDER_GIT_COMMIT` khi có.
- Tắt PII mặc định và tracing. Loại body, cookie, header xác thực, query trong URL request và breadcrumb, cùng breadcrumb console. Client loại lỗi Axios có HTTP dưới 500, request bị huỷ và lỗi mà mọi frame đều nằm trong extension trình duyệt (`chrome-extension://`...). Server bỏ qua lỗi 4xx thông thường và request bị khách huỷ giữa chừng (`isClientAbort`: `ECONNABORTED` "Request aborted" khi gửi file, `request.aborted` khi đọc body), thay message lỗi Prisma bằng "Lỗi Prisma" và gửi mã lỗi (`P1017`...) qua tag `prisma_code`.
- `/api/health` thử lại khi gặp `P1017` (kết nối cũ bị TiDB đóng sau khi Render ngủ dậy); lỗi khác trả 500 ngay.

### Thống kê truy cập (Cloudflare Web Analytics)

- `client/src/utils/analytics.ts` chèn script beacon sau `app.mount` khi bản build có `VITE_CF_BEACON_TOKEN` (32 ký tự hex). Không cookie, tự theo dõi đổi trang SPA. Dev và CI không có token nên không gửi số liệu.
- Render đặt `CF_BEACON_TOKEN`: Dockerfile truyền vào bản build, server dùng cùng biến để thêm `static.cloudflareinsights.com` (script-src) và `cloudflareinsights.com` (connect-src) vào CSP. Đổi tên miền thì thêm site mới trên Cloudflare.

### Xử lý lỗi

- Controller bọc `try/catch` và gọi `handleControllerError`. **Handler async bắt buộc phải tự bắt lỗi:** Express 4 không bắt được promise bị reject và tiến trình Node sẽ thoát.
- Chỉ message của `AppError` được trả nguyên văn cho client. Lỗi Prisma đã biết được `mapPrismaError` chuyển thành 400 hoặc 409.
- `app.ts` phải giữ `import 'dotenv/config'` ở dòng import đầu tiên.

### SEO

- `/robots.txt` và `/sitemap.xml` do `app.ts` tạo (origin theo `APP_PUBLIC_URL`), chỉ có khi đặt `SERVE_CLIENT_DIR`. Sitemap bỏ sự kiện sandbox, đã huỷ, đã kết thúc. Không chặn `/api` trong robots vì Google cần để dựng trang.
- Thẻ mô tả/OG trong `client/index.html` là của trang chung; trang sự kiện gỡ chúng rồi chèn thẻ riêng. `/api/*` không tồn tại trả JSON 404.

### Tải ảnh

- `POST /api/uploads` (ORGANIZER/ADMIN, field `file`) nhận diện ảnh bằng **magic bytes**, encode lại bằng sharp thành WEBP, bỏ metadata, giới hạn 40 triệu pixel và thu nhỏ tối đa 1920×1920. Trả về đường dẫn **tương đối** `/uploads/<uuid>.webp`; client ghép origin qua `resolveMediaUrl`. Không lưu host vào database.
- `/uploads/<uuid>.webp?w=480|1200` trả ảnh thu nhỏ (giữ trong RAM, tối đa 60 ảnh; `STORAGE_DRIVER=db` còn lưu vào `stored_files` với tên `<uuid>.webp@480` để không phải làm lại sau deploy); bề rộng khác trả ảnh gốc. Thêm cỡ thì sửa `IMAGE_WIDTHS` ở cả `server/src/utils/storage.ts` và `client/src/utils/media.ts`.
- `STORAGE_DRIVER=disk` (mặc định) ghi vào `UPLOAD_DIR`; `STORAGE_DRIVER=db` lưu ảnh trong database (dùng trên Render vì ổ đĩa không bền).
- Đổi giới hạn 5MB thì sửa cả `MAX_IMAGE_BYTES` và `MAX_BANNER_BYTES` ở client.

### Validation

Giới hạn trong `LIMITS` (`utils/validation.ts`) phải khớp với độ dài cột trong `schema.prisma`. `CHECK` constraint không biểu diễn được trong Prisma, nên viết tay trong migration SQL.

### Skill UI/UX (`ui-ux-pro-max`)

- `.claude/skills/ui-ux-pro-max/` là skill bên ngoài (MIT, nextlevelbuilder/ui-ux-pro-max-skill, ghim commit `2de1134`, đã bỏ thư mục test). Claude Code tự nạp; AI khác đọc `SKILL.md` và `references/` nếu cần. Không sửa tay file trong đó; nâng cấp thì chép lại bản mới và soát lại script.
- Chạy từ gốc repo: `python3 .claude/skills/ui-ux-pro-max/scripts/search.py "<truy vấn>" --domain ux` (hoặc `--design-system`, `--stack vue`, `--stack shadcn`). `SKILL.md` ghi đường dẫn theo `${CLAUDE_PLUGIN_ROOT}` của bản plugin; ở repo này bỏ phần đó. Script chỉ dùng thư viện chuẩn Python, không gọi mạng.
- Kết quả của skill là gợi ý, **`DESIGN.md` và token trong `style.css` luôn thắng**. Kiểm lại trước khi dùng: font phải có dấu tiếng Việt (skill từng gợi ý Righteous, Poppins không có), màu chữ trên nút phải đạt tương phản 4.5:1.
- Không dùng `--persist` ghi `design-system/` vào repo nếu chưa được chủ dự án đồng ý.

### Client

- **Sửa giao diện phải theo `DESIGN.md`:** chỉ dùng class theo token (`bg-primary`, `text-muted-foreground`, `border-border`, `text-brand`...), không viết class màu thô của Tailwind (`indigo-*`, `gray-*`...) hay mã hex trong component. Hệ "Cuống vé": nền than tối, vé giấy `.paper` cho thẻ sự kiện/khung chọn vé/vé của tôi; màu cam `brand` chỉ cho nút mua hàng, giá vé và khan hiếm (trên giấy `text-brand` tự thành đỏ mộc).
- **`api/axios.ts` nhận diện loại lỗi 403 bằng regex trên message tiếng Việt** ("token", "bị khoá", "không có quyền"). Đổi các thông báo này ở `auth.middleware.ts` thì phải sửa cả regex.
- Sau deploy, tab cũ gọi file JS đã bị xoá: server trả 404 cho `/assets/*` không tồn tại (không trả `index.html`), `router.onError` trong `main.ts` tải hẳn trang đích một lần (chặn lặp 10 giây qua `sessionStorage`).
- `api/session.ts` là kênh callback giữa axios và `main.ts`, tránh vòng import với router.
- `token` lưu ở `localStorage`, `user` chỉ nằm trong RAM. Router guard của route cần role phải chờ `authStore.ensureProfile()`.
- **Gia hạn phiên trong `api/axios.ts`:** gặp 401 hoặc 403 có chữ "token", interceptor gọi `/auth/refresh` đúng một lần (single-flight: nhiều request hết hạn cùng lúc chung một lượt gọi), 409 `REFRESH_RACE` thì chờ 300 ms thử lại một lần, rồi gửi lại request gốc. Không thử với `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/register`. `apiClient` dùng `withCredentials` để gửi cookie `eh_rt`; token mới báo cho store qua `notifyTokenRefreshed` trong `api/session.ts`. `logout()` gọi `/auth/logout` trong nền để thu hồi phiên ở server.
- **Không để khách mất việc đang làm:** chưa đăng nhập mà bấm "Tiếp tục" thì `utils/ticketSelection.ts` giữ số vé trong `sessionStorage` (dùng một lần, 30 phút, không phải giữ chỗ); đăng ký xong tự đăng nhập rồi về `?redirect=` (kiểm qua `utils/redirect.ts`); form sự kiện hỏi "Bỏ thay đổi?" khi rời trang, thêm trường mới vào form thì thêm vào `formSnapshot`.
- Dải nhắc đơn chưa thanh toán (`PendingOrderBanner.vue`) đọc `heldOrder` trong order store, lưu ở `localStorage`, không gọi API; chỉ nhắc đơn đã mở trên chính trình duyệt đó. Trả tiền xong về `/my-orders?order=<id>` để mở sẵn mã QR của đơn. E2E: `client/e2e/ux.spec.ts`.
- Prisma `Decimal` được serialize thành chuỗi, phải chuyển sang số trước khi tính toán.
- `confirmOrder`/`cancelOrder` chỉ trả `tickets` trần, nên store ghép lại `ticketType` cũ theo ticket id.
- Trang soát vé (`/my-events/:id/check-in`) quét QR bằng `vue-qrcode-reader`. Camera chỉ chạy trên HTTPS hoặc localhost; luôn giữ ô nhập mã tay dự phòng. File WASM của bộ giải mã được tự phục vụ qua `setZXingModuleOverrides` (mặc định nó tải từ CDN), và CSP ở `app.ts` cần `'wasm-unsafe-eval'` trong `script-src`.

## Deploy

Bảng đầy đủ các môi trường ở `deploy/ENVIRONMENTS.md`, các bước deploy ở `deploy/cloud/README.md`.

- **Production demo: Render free + TiDB Cloud Starter + Render Key Value.** Một image từ `Dockerfile` ở gốc: Node phục vụ cả build Vue (`SERVE_CLIENT_DIR`) và `/api`, chạy `prisma migrate deploy` khi khởi động. Cấu hình trong `render.yaml` (Blueprint, Singapore), tự deploy khi push `main`.
- Giữ **một web service duy nhất** (750 giờ miễn phí mỗi tháng) và image `linux/amd64`.
- Render ngủ sau 15 phút không có request: UptimeRobot gọi `/api/health` mỗi 5 phút và báo email khi web chết; `.github/workflows/keepalive.yml` chỉ là dự phòng vì lịch của GitHub Actions hay chạy trễ hàng giờ.
- `main` có branch protection: phải qua PR và ba check CI xanh (Server, Client, E2E). Đổi tên job trong `ci.yml` thì sửa cả tên check bắt buộc.
- **Không dùng `FOR SHARE` / `LOCK IN SHARE MODE`:** TiDB mặc định trả lỗi cho khoá chia sẻ (MySQL ở máy và CI vẫn chạy), từng làm hỏng mọi lượt đặt vé trên production. Cần khoá dòng thì dùng `FOR UPDATE`; `test-regressions.cjs` quét `src/` để chặn.
- **TiDB có thể tắt `CHECK` constraint**, nên lớp chống bán quá số vé ở database có thể không có tác dụng. Chạy test trên TiDB trước khi khẳng định.
- Backup và khôi phục: `deploy/cloud/backup-db.sh`, `deploy/cloud/restore-db.sh`. Chúng đọc `server/.env.render.local` mà không `source` file đó.
