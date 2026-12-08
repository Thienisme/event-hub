# Deploy Event Hub lên Render + TiDB (lần đầu)

Các bước dựng bản demo từ đầu: một web service Docker trên Render, một Render Key Value và TiDB Cloud Starter, tất cả gói miễn phí.
Biến môi trường, seed, backup và xử lý sự cố khi đã chạy: xem [`deploy/ENVIRONMENTS.md`](../ENVIRONMENTS.md).

```text
Người xem --HTTPS--> Render Singapore (Node: Vue + /api)
                         |                |
                         | TLS/MySQL      | Redis nội bộ
                         v                v
                    TiDB Starter     Render Key Value
                    dữ liệu + ảnh    cache, Redlock, rate limit
UptimeRobot --mỗi 5 phút--> /api/health   (keepalive.yml của GitHub Actions là dự phòng)
```

## Khái niệm cần biết

- **PaaS**: nhà cung cấp chạy container, cấp URL HTTPS và quản lý máy chủ cho bạn.
- **Blueprint / Infrastructure as Code**: `render.yaml` mô tả dịch vụ bằng mã; Render đọc file để tạo hạ tầng lặp lại được.
- **Một image duy nhất**: `Dockerfile` ở gốc build Vue vào `/app/public`, Node phục vụ cả giao diện lẫn `/api`, chạy `prisma migrate deploy` trước khi nhận request (Render free không có pre-deploy command).
- **Ngủ / cold start**: Render free ngủ sau 15 phút không có truy cập; request kế tiếp phải chờ container thức dậy.
- **Ảnh trong database**: ổ đĩa của Render free bị xoá khi deploy hoặc ngủ, nên `STORAGE_DRIVER=db` giữ ảnh trong TiDB.

## Bước 1 — Tạo TiDB Cloud Starter

1. Mở [TiDB Cloud](https://tidbcloud.com/), chọn đăng ký/đăng nhập bằng GitHub.
2. Trong dashboard, chọn tạo cluster mới, gói **Starter (free)**, region **Singapore**, rồi chờ cluster sẵn sàng. Kiểm tra vẫn là gói miễn phí trước khi xác nhận.
3. Mở cluster, vào **SQL Editor**, chạy:
   ```sql
   CREATE DATABASE IF NOT EXISTS eventhub;
   ```
4. Bấm **Connect**, chọn **Connect with: Prisma** hoặc **General** (tên màn hình có thể thay đổi). Đặt mật khẩu nếu được yêu cầu và lưu vào trình quản lý mật khẩu ngay; mật khẩu có thể chỉ hiện một lần.
5. Lấy URL kết nối, đổi database thành `eventhub`, giữ port `4000` và bật TLS:
   ```text
   mysql://USER:PASS@HOST:4000/eventhub?sslaccept=strict
   ```
   Thay các phần viết hoa bằng giá trị thật. Mật khẩu có ký tự đặc biệt như `@`, `:`, `#`, `%` cần được URL-encode. Nếu URL đã có query, nối `&sslaccept=strict` thay vì thêm dấu `?` thứ hai; không lặp tham số.
6. Nếu Connect yêu cầu cấu hình network access, cho phép IP máy local khi seed và dải outbound IP của web service Render (xem Render **Connect / Outbound**). Giữ TLS và tránh mở mọi IP nếu không cần.

**Không dán mật khẩu hoặc URL thật vào chat, issue, ảnh chụp màn hình hay commit.** Prisma/TiDB có [hướng dẫn kết nối chính thức](https://docs.pingcap.com/tidbcloud/integrate-tidbcloud-with-netlify/).

## Bước 2 — Tạo Blueprint trên Render

1. Đăng nhập [Render](https://dashboard.render.com/) bằng GitHub. Nếu màn hình yêu cầu thêm thẻ hoặc nâng gói, **dừng lại và báo người phụ trách**, không nhập thẻ để tiếp tục.
2. Chọn **New > Blueprint**, kết nối GitHub và cấp quyền repo cần thiết, chọn **Thienisme/event-hub**, branch **main**.
3. Render đọc `render.yaml` ở gốc. Kiểm tra có đúng web service `eventhub` (Docker, Free, Singapore) và Key Value `eventhub-redis` (Free, Singapore).
4. Nhập hai giá trị được hỏi: **DATABASE_URL** lấy từ TiDB; **SEED_DEMO_PASSWORD** là mật khẩu mạnh do bạn tự đặt cho các tài khoản demo. Chọn **Apply** / **Deploy Blueprint**.
5. Mở service `eventhub` > **Logs**. Theo dõi lần lượt build Docker, `prisma migrate deploy`, rồi server chạy. Migration được chạy lại an toàn khi container khởi động; không dùng `migrate dev` trên cloud.
6. Khi service Live, mở URL hiển thị, ví dụ `https://eventhub-xxxx.onrender.com`, rồi mở `/api/health`; phải nhận HTTP 200. Kiểm tra giao diện tải được và API hoạt động cùng origin.
7. Nếu tên `eventhub` đã được dùng, Render có thể thêm hậu tố. Vào **Environment**, sửa `CORS_ORIGINS` thành đúng URL HTTPS, không có dấu `/` cuối, rồi lưu và deploy lại. Khi sau này cập nhật Blueprint, kiểm tra giá trị này để tránh bị file ghi đè; người bảo trì nên đồng bộ URL trong Blueprint khi được phép sửa.

Danh sách đầy đủ các biến: [ENVIRONMENTS.md mục 3](../ENVIRONMENTS.md#3-biến-môi-trường-trên-render). Key Value chỉ cho kết nối nội bộ (`ipAllowList: []`). `maxmemoryPolicy: noeviction` tránh xoá ngầm khoá Redlock khi đầy RAM; lúc đầy, thao tác ghi có thể lỗi và cần kiểm tra bộ nhớ. Tham chiếu: [Blueprint YAML](https://render.com/docs/blueprint-spec).

## Bước 3 — Seed dữ liệu demo

Render free không có Shell, nên seed chạy từ máy cá nhân trỏ thẳng vào TiDB, sau khi migrate trên Render đã thành công. Cách làm và các lưu ý an toàn: [ENVIRONMENTS.md mục 5](../ENVIRONMENTS.md#5-seed-dữ-liệu-lên-production). Seed xong, mở web kiểm tra có sự kiện, có ảnh và thử đặt vé bằng thanh toán giả lập.

## Bước 4 — Giữ Render thức bằng UptimeRobot

1. Đăng nhập [UptimeRobot](https://uptimerobot.com/) (đăng nhập bằng GitHub được).
2. Tạo monitor **HTTP(s)**, URL: `https://<tên-service>.onrender.com/api/health`.
3. Monitor interval **5 minutes** (mức nhỏ nhất của gói miễn phí; phải dưới 15 phút thì Render mới không ngủ). Tích **E-mail** để nhận thư khi web chết.
4. Sau 5–10 phút monitor phải hiện **Up**; Render Logs có `GET /api/health` lặp lại mỗi 5 phút.

## Bước 4b — Keepalive GitHub Actions (dự phòng)

1. Mở repo GitHub > **Settings > Secrets and variables > Actions**.
2. Chọn tab **Variables > New repository variable**.
3. Name: `APP_URL`; Value: URL Render thật, ví dụ `https://eventhub-xxxx.onrender.com`. Đây là URL công khai, không phải secret. Bấm **Add variable**.
4. Mở tab **Actions**, cho phép Actions nếu đang tắt. Chọn workflow **Keepalive**, bấm **Run workflow**, chọn branch `main`, xác nhận chạy.
5. Mở lần chạy > job **health**: log phải hiện HTTP 200. Chưa có `APP_URL` thì workflow bỏ qua và vẫn xanh; URL sai sẽ đỏ sau ba lần thử.

Workflow trên branch mặc định gọi `/api/health` mỗi 10 phút, mỗi lần chờ tối đa 90 giây, thử tổng cộng ba lần cách nhau 20 giây. GitHub có thể chạy trễ lịch; repo public không có hoạt động 60 ngày có thể bị tắt workflow lịch. Kiểm tra và bật lại trong Actions khi cần; không coi đây là dịch vụ giám sát có cam kết thời gian. Xem [quy tắc schedule của GitHub](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).

## CD sau lần deploy đầu

Mỗi lần merge vào `main`, `autoDeployTrigger: commit` làm Render build lại image và deploy. `main` có branch protection nên chỉ merge được khi CI xanh, tức là mọi bản lên Render đều đã qua test. Xem tiến độ ở **Render > eventhub > Events**, chi tiết ở **Logs**.

## Giới hạn miễn phí

- Render cấp **750 giờ/tháng cho cả workspace**. Một web service chạy liên tục tháng 31 ngày dùng khoảng **744 giờ**: không tạo thêm web service free thứ hai dùng chung hạn mức.
- Web free có **512 MB RAM** khi chạy. Build có thể chậm; bộ nhớ build là giới hạn riêng, không đồng nhất với RAM runtime.
- Key Value free **không lưu bền**, có thể mất dữ liệu khi khởi động lại/bảo trì. Chấp nhận cho demo vì chỉ chứa cache/khoá, không chứa đơn hàng gốc; mất khoá có thể ảnh hưởng thao tác đang chạy, còn database vẫn cần bảo vệ tồn kho bằng transaction.
- TiDB Starter có hạn mức miễn phí **5 GiB** (thường gọi 5 GB); ảnh trong DB cũng chiếm dung lượng. Kiểm tra quota hiện trên dashboard, gồm cả compute/request nếu có.
- Keepalive làm tiêu thụ giờ chạy. Ngoài giờ còn có hạn mức bandwidth/build; theo dõi Usage. Nếu Render yêu cầu thẻ, dừng và báo lại.

Hạn mức và màn hình có thể đổi: đối chiếu [Render Free](https://render.com/docs/free), [các loại instance](https://render.com/pricing) và [TiDB Starter](https://docs.pingcap.com/tidbcloud/learn-about-tidb-cloud-starter/) trước khi Apply.

Gặp lỗi khi deploy: xem [ENVIRONMENTS.md mục 7](../ENVIRONMENTS.md#7-khi-có-sự-cố).
