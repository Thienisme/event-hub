# Event Hub 🎟️

Hệ thống bán vé sự kiện full-stack (Vue 3 + Express + MySQL + Redis). Dự án xoay quanh bài toán khó nhất của bán vé: **nhiều người cùng mua một lúc mà không bán quá số vé, không trừ tiền hai lần, không cho một vé vào cổng hai lần**.

**Demo:** https://eventhub.truongvanthi3n.cv (Render free nên lần đầu có thể chờ ~30 giây)

Trên trang đăng nhập, chọn **Dùng thử nhanh** để vào vai khách hàng, chủ nhóm, quản lý, kế toán, nhân viên soát vé hoặc quản trị (chỉ xem). Không cần mật khẩu. Xem [tài khoản, giới hạn và cách bật demo](docs/DEMO-LOGIN.md).

Thanh toán VNPay/MoMo ở chế độ sandbox, demo có thêm nút thanh toán giả lập.

## Tính năng

- **Khách hàng:** tìm và lọc sự kiện, phòng chờ ảo khi mở bán vé hot, mua nhiều loại vé trong một đơn, giữ chỗ 10 phút, thanh toán VNPay/MoMo, mã giảm giá, danh sách chờ khi hết vé, email vé và nhắc lịch, QR động đổi mỗi 30 giây, chuyển nhượng vé.
- **Trợ lý AI:** hỏi bằng câu thường ("cuối tuần này ở Đà Nẵng có gì dưới 500k?"), hỏi tiếp về sự kiện vừa xem, hỏi quy định mua vé và hoàn tiền.
- **Nhà tổ chức:** làm việc theo nhóm với vai trò riêng (chủ nhóm, quản lý, kế toán, marketing), quản lý sự kiện và loại vé, mã giảm giá, nhân viên soát vé, soát vé bằng camera, danh sách khách tham dự (xuất CSV, gửi email), bảng điều khiển doanh thu, huỷ sự kiện và theo dõi hoàn tiền.
- **Quản trị:** đổi vai trò, khoá tài khoản (có hiệu lực ngay ở request kế tiếp), nhật ký thao tác.

## Điểm kỹ thuật

Mỗi chốt chặn có test tích hợp riêng; nhiều test đã được kiểm chứng bằng cách tạm gỡ chốt chặn để chắc test bắt được lỗi.

| Bài toán | Cách giải quyết |
|---|---|
| Bán quá số vé khi tranh mua | `UPDATE ... WHERE availableQuantity >= n` trong transaction, Redlock nhiều khoá theo thứ tự ID, `CHECK` ở database |
| Vé hot làm sập hệ thống | Phòng chờ ảo: Redis sorted set, cấp lượt bằng Lua nguyên khối theo giờ Redis |
| Một đơn bị xác nhận/huỷ/hết hạn cùng lúc | Mỗi đường đổi trạng thái là `updateMany` có điều kiện, chỉ một đường thắng |
| Webhook thanh toán gọi lại hoặc giả mạo | Khoá dòng `FOR UPDATE`, so số tiền, kiểm chữ ký bằng `timingSafeEqual`, tiền về muộn thì đánh dấu cần hoàn |
| Vé bị quét hai lần, chụp màn hình QR | Chiếm vé có điều kiện "chưa check-in"; QR động HMAC theo khung 30 giây |
| Chuyển nhượng tranh chấp với soát vé | Đổi người giữ và sinh mã mới trong cùng một `updateMany` có điều kiện |
| Token bị lộ hoặc quyền cũ còn trong token | Access token 15 phút, refresh token xoay vòng trong cookie HttpOnly, phát hiện dùng lại; `tokenVersion` thu hồi mọi phiên; role đọc từ DB |
| Tải đọc cao, nhiều instance | Cache Redis có version, single-flight, Redis lỗi thì đọc thẳng DB; rate limit dùng chung qua Redis |
| Trợ lý AI bịa giá, bịa sự kiện hoặc hết lượt | Gemini chỉ phân loại câu hỏi thành JSON; server kiểm lại bằng Zod, tự truy vấn DB và tự viết câu trả lời; AI bận thì tìm theo từ khoá |
| Ảnh tải lên độc hại | Nhận diện bằng magic bytes, encode lại WEBP, bỏ metadata, chặn pixel bomb |

## Kiến trúc

```mermaid
flowchart LR
  B[Trình duyệt<br/>Vue 3 + Pinia] -->|/api| S[Express + Prisma]
  S --> M[(MySQL / TiDB)]
  S --> R[(Redis<br/>cache, Redlock,<br/>phòng chờ, rate limit)]
  S --> P[VNPay / MoMo]
  P -->|IPN| S
  S --> E[Brevo email]
  S --> G[Gemini<br/>phân loại câu hỏi]
  S -.->|lỗi| SE[Sentry]
```

Production là **một image Docker**: Node phục vụ cả `/api` lẫn bản build Vue, tự `prisma migrate deploy` khi khởi động, deploy tự động lên Render mỗi khi merge vào `main`.

| Tầng | Công nghệ |
|---|---|
| Frontend | Vue 3, TypeScript, Vite, Pinia, Tailwind CSS, shadcn-vue |
| Backend | Node.js, Express 4, TypeScript, Prisma 5, Zod |
| Dữ liệu | MySQL 8 (TiDB Cloud ở production), Redis 7 |
| Vận hành | Docker, GitHub Actions, Playwright, Render, Sentry, UptimeRobot |

## Cấu trúc thư mục

```
event-hub/
├── client/              # Vue 3
│   ├── src/             # api/, components/, router/, stores/, views/
│   └── e2e/             # Test Playwright
├── server/              # Express API
│   ├── src/             # routes/ → middlewares/ → controllers/, jobs/, payments/, utils/
│   ├── prisma/          # Schema, migration, seed
│   ├── tests/           # Test tích hợp (gọi API thật)
│   └── load-tests/      # k6 và script tái hiện tranh chấp vé
├── docs/                # Thiết kế thanh toán, phòng chờ ảo, trợ lý AI, sổ tay DevOps
├── deploy/              # Môi trường, deploy Render + TiDB, backup
├── Dockerfile           # Image production
├── docker-compose.yml   # MySQL + Redis cho dev
└── render.yaml          # Cấu hình Render
```

## Chạy ở máy

Cần Node.js 20.19+ và Docker.

```bash
docker compose up -d
```

```bash
cd server
cp .env.example .env    # đặt DATABASE_URL và JWT_SECRET (>= 32 ký tự)
npm install
npx prisma migrate deploy
npm run seed:demo       # tài khoản và sự kiện demo
npm run dev             # http://localhost:5000
```

```bash
cd client
cp .env.example .env
npm install
npm run dev             # http://localhost:5173
```

Sinh `JWT_SECRET`: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Các biến còn lại có giá trị mặc định và được giải thích trong `server/.env.example`.

## Test

Test tích hợp gọi API thật và **ghi vào database**, chỉ chạy trên database dev hoặc database tạm.

```bash
cd server && npm run test:all                                  # 35 bộ test, cần server đang chạy
cd client && E2E_API_URL=http://localhost:5000/api npm run test:e2e   # 34 test Playwright
```

CI chạy cả ba nhóm (test tích hợp server, build client, E2E) với MySQL và Redis thật trên mỗi pull request. `main` có branch protection: CI chưa xanh thì không merge được.

## Tài liệu

| Tài liệu | Nội dung |
|---|---|
| [docs/PAYMENTS.md](docs/PAYMENTS.md) | Luồng VNPay/MoMo, mã giảm giá, danh sách chờ |
| [docs/WAITING-ROOM.md](docs/WAITING-ROOM.md) | Thiết kế phòng chờ ảo |
| [docs/CHAT.md](docs/CHAT.md) | Trợ lý AI: luồng xử lý và giới hạn lượt |
| [docs/ORGANIZATIONS.md](docs/ORGANIZATIONS.md) | Nhóm ban tổ chức, vai trò và quyền |
| [DESIGN.md](DESIGN.md) | Hệ thiết kế giao diện |
| [deploy/ENVIRONMENTS.md](deploy/ENVIRONMENTS.md) | Môi trường, biến, seed, backup, xử lý sự cố |
| [deploy/cloud/README.md](deploy/cloud/README.md) | Các bước deploy Render + TiDB lần đầu |
| [docs/DEVOPS-HOC-TAP.md](docs/DEVOPS-HOC-TAP.md) | Sổ tay CI/CD và các sự cố đã gặp |
| [AGENTS.md](AGENTS.md) | Quy ước code và kiến trúc chi tiết (cho người và AI cùng làm) |

## Giới hạn

- VNPay và MoMo mới chạy sandbox; hoàn tiền làm tay, hệ thống chỉ ghi nhận.
- Chưa có sơ đồ chọn ghế và bán lại vé.
- TiDB có thể tắt `CHECK` constraint, nên ở production chỉ còn chốt chặn trong code.
- Render free ngủ khi không có truy cập; UptimeRobot giữ thức nhưng không bảo đảm uptime.

## Giấy phép

[MIT](LICENSE)
