# Sổ tay DevOps: học từ chính dự án Event Hub

Ghi lại những gì đã làm để đưa Event Hub lên Internet, **vì sao làm vậy**, và **các sự cố thật đã gặp**.
Đọc theo thứ tự từ trên xuống. Cuối file có câu hỏi phỏng vấn và bài tập tự làm.

Tra cứu nhanh môi trường và biến: [`deploy/ENVIRONMENTS.md`](../deploy/ENVIRONMENTS.md).
Hướng dẫn deploy từng bước: [`deploy/cloud/README.md`](../deploy/cloud/README.md).

---

## 1. Bức tranh tổng thể

```
 ① Code trên nhánh feat/...
        │ git push + mở Pull Request
        ▼
 ② GitHub Actions chạy ci.yml (CI): máy ảo trắng → dựng MySQL, Redis → ~20 bộ test → build client → ✅/❌ trên PR (~3,5 phút)
        │ Merge vào main (branch protection: chỉ merge được khi ✅)
        ▼
 ③ GitHub gửi webhook cho Render: "main vừa có commit mới"
        ▼
 ④ Render (CD): clone đúng commit → docker build theo Dockerfile → chạy container mới
      + bơm biến môi trường → container chạy `prisma migrate deploy` rồi `node dist/app.js`
      → Render gọi /api/health: 200 thì chuyển người dùng sang bản mới; lỗi thì giữ bản cũ
        ▼
 ⑤ https://eventhub.truongvanthi3n.cv chạy bản mới
    UptimeRobot gọi /api/health mỗi 5 phút để Render free không ngủ, web chết thì gửi email
    (GitHub Actions keepalive.yml chỉ còn là dự phòng)
```

| Việc | Ai làm | Nhờ file nào |
|---|---|---|
| Kiểm tra code (CI) | GitHub Actions | `.github/workflows/ci.yml` |
| Chặn merge khi CI đỏ, cấm push thẳng `main` | GitHub branch protection | Settings → Branches (cấu hình trên GitHub, không nằm trong repo) |
| Báo có code mới | GitHub (webhook) | GitHub App của Render (cài khi đăng ký bằng GitHub) |
| Build + deploy (CD) | Render | `Dockerfile`, `render.yaml` |
| Cập nhật cấu trúc database | Chính container lúc khởi động | `CMD` trong `Dockerfile` |
| Giữ web không ngủ, báo khi web chết | UptimeRobot (dự phòng: GitHub Actions theo lịch) | Monitor trên UptimeRobot; `.github/workflows/keepalive.yml` |
| Giữ bí mật | Render Environment, TiDB | không nằm trong code |

---

## 2. Sáu khái niệm cốt lõi

### 2.1. CI và CD
- **CI (Continuous Integration):** mỗi thay đổi đều được **tự động build và test** trên một máy sạch trước khi gộp vào nhánh chính. Mục tiêu: phát hiện lỗi sớm, chặn kiểu "chạy được trên máy em".
- **CD (Continuous Delivery/Deployment):** code đã qua kiểm tra được **tự động đưa lên môi trường chạy thật**. Delivery là sẵn sàng deploy bằng một nút bấm; Deployment là tự deploy luôn (dự án này dùng kiểu sau).
- Ví von: CI là bộ phận **kiểm tra chất lượng** trong nhà máy, CD là **xe tải tự chở hàng đã qua kiểm tra** ra cửa hàng.

### 2.2. Git là nguồn sự thật duy nhất
Mọi thứ, kể cả hạ tầng (`render.yaml`), cấu hình build (`Dockerfile`) và quy trình (`.github/workflows/`), đều nằm trong Git.
Không sửa tay trên server. Muốn đổi gì thì sửa code → PR → merge. Nhờ vậy luôn biết server đang chạy đúng commit nào và quay lại được.

### 2.3. Webhook và kiến trúc theo sự kiện (event-driven)
Khi đăng ký Render bằng GitHub, ta đã **cài GitHub App của Render** vào repo với quyền đọc code và nhận sự kiện.
Mỗi lần có push/merge, GitHub **chủ động gửi một HTTP request (webhook)** tới Render. Render không cần hỏi liên tục.
GitHub Actions cũng chạy theo sự kiện: `on: pull_request`, `on: push`, `on: schedule` (lịch hẹn giờ kiểu cron).

### 2.4. Docker: cùng công thức, cùng kết quả
- **Image** là "hộp cơm đóng sẵn": code đã build + Node + thư viện. **Container** là hộp cơm đang được hâm nóng và ăn (image đang chạy).
- `Dockerfile` là công thức tạo image. Dự án dùng **multi-stage build**: stage build client, stage build server, stage cuối chỉ chép những gì cần chạy → image gọn hơn.
- Docker cần nhân Linux; trên macOS/Windows phải chạy qua một máy ảo Linux nhỏ (Docker Desktop, Colima).
- Kiến trúc chip phải khớp: image **amd64** (Intel/AMD) không chạy trên máy **ARM64** và ngược lại.

### 2.5. Biến môi trường: tách cấu hình khỏi code (12-Factor App)
Code chỉ viết `process.env.DATABASE_URL`. Mỗi môi trường bơm giá trị riêng lúc chạy:

| Môi trường | `DATABASE_URL` lấy từ |
|---|---|
| Máy cá nhân | `server/.env` → MySQL trong Docker |
| CI | khai báo trong `ci.yml` → MySQL tạm |
| Render | trang Environment → TiDB Cloud |

Cùng một image chạy được ở mọi nơi, và repo public vẫn không lộ bí mật.
File chứa bí mật (`.env`, `.env.*.local`, `.env.home`, `.env.prod`) phải nằm trong `.gitignore`; chỉ commit file `*.example`.

### 2.6. Infrastructure as Code và health check
- `render.yaml` mô tả hạ tầng bằng văn bản: 1 web Docker gói free ở Singapore, 1 Key Value (Redis), các biến môi trường, tự deploy khi có commit. Render đọc và tự dựng. Dựng lại = bấm lại; ai đọc repo cũng biết hạ tầng gồm gì.
- `healthCheckPath: /api/health` là **cổng kiểm soát**: bản mới phải trả 200 mới được nhận người dùng. Đây là **zero-downtime deploy**: chạy bản mới song song, chỉ chuyển khi bản mới khoẻ.

### 2.7. Branch protection: biến CI từ "tín hiệu" thành "cái khoá"
CD tự deploy mọi commit vào `main`. Không có branch protection thì vẫn merge được PR khi CI đỏ, hoặc push thẳng `main` không qua CI, và lỗi lên thẳng production.
`main` của dự án bắt buộc: phải qua PR, hai check `Server (typecheck + integration tests)` và `Client (build)` phải ✅, áp dụng cả admin, cấm force-push và xoá nhánh.
Lưu ý: tên check bắt buộc là **tên job** trong `ci.yml`. Đổi tên job mà quên sửa trong Settings → Branches thì PR treo mãi ở "Expected — Waiting for status".

---

## 3. Các thành phần đang chạy

Web (Vue + API trong một image Docker) chạy trên Render free, MySQL là TiDB Cloud Starter (bắt buộc TLS), Redis là Render Key Value, ảnh banner nằm trong database, UptimeRobot giữ web thức và báo email khi web chết. Bảng chi tiết từng dịch vụ, gói và các phương án đã thử rồi bỏ (Oracle Cloud, máy nhà + Cloudflare Tunnel, Vercel + nhiều dịch vụ): [`deploy/ENVIRONMENTS.md`](../deploy/ENVIRONMENTS.md) mục 1, 2 và 8.

Bài học: chọn hạ tầng là **đánh đổi** giữa chi phí, độ phức tạp, độ tin cậy và mức "học được". Không có lựa chọn hoàn hảo.

---

## 4. Sự cố thật đã gặp và bài học

| # | Sự cố | Nguyên nhân | Bài học |
|---|---|---|---|
| 1 | Render: `render.yaml not found on main branch` | PR chứa file chưa được merge | Render (và mọi CD) chỉ thấy code **trên nhánh của GitHub**, không thấy máy cá nhân |
| 2 | Deploy failed: `P1000: Authentication failed` | Sai mật khẩu TiDB trong `DATABASE_URL` | Đọc log: tìm **dòng `Error` đầu tiên**; các dòng `Exited`, `restarted` sau đó chỉ là hệ quả |
| 3 | Seed chạy nhưng web vẫn trống | File env viết `DATABASE_URL= '...'` (dấu cách sau `=`): bash gán **rỗng** rồi chạy giá trị như một lệnh → seed lặng lẽ ghi vào database dev | **Lỗi im lặng nguy hiểm hơn lỗi ồn ào.** Luôn kiểm tra đích trước khi chạy lệnh ghi dữ liệu (in host ra xem) |
| 4 | Mật khẩu lộ ra màn hình | `source` một file env sai định dạng → bash in nguyên dòng lỗi | Không `source` file chứa bí mật khi chưa chắc định dạng; đọc bằng chương trình riêng và không bao giờ in giá trị |
| 5 | Seed lỗi `Transaction already closed… 5000 ms` | Máy ở VN gọi TiDB Singapore, mỗi câu 50–100ms đi về; giao dịch nhiều câu vượt 5 giây | **Độ trễ mạng giữa các vùng** làm lộ lỗi không bao giờ thấy ở local |
| 6 | Backup lỗi `SAVEPOINT sp does not exist` | TiDB không giống MySQL 100%; `mysqldump --single-transaction` dùng SAVEPOINT | Dịch vụ "tương thích X" không phải X; phải chạy thử trên dịch vụ thật |
| 7 | Script đếm thời gian chờ treo 60 giây trên macOS | Tiến trình chạy nền giữ stdout, `$(...)` phải chờ nó | Script phải test đúng môi trường đích (bash 3.2 trên Mac khác bash Linux) |
| 8 | File secret `.env.home` không nằm trong `.gitignore` | Quên khai báo | Mỗi file secret mới → thêm `.gitignore` ngay và kiểm tra bằng `git check-ignore -v <file>` |
| 9 | CI mất ~9 phút, càng thêm test càng chậm | Bước test 551 giây nhưng chỉ ~1 phút chạy thật: rate limit 100 request/phút theo IP áp cả lên CI (mọi test gọi từ `127.0.0.1`), `run-all-tests.cjs` phải chờ cửa sổ reset 8 lần | **Đo trước khi sửa:** xem thời gian từng bước (`gh api .../jobs`) rồi đọc log bước chậm nhất. Cấu hình bảo vệ production (rate limit, timeout) nên đọc từ biến môi trường có mặc định an toàn (`API_RATE_LIMIT_MAX`); CI đặt cao → còn ~3,5 phút (PR #23) |
| 10 | Đặt keepalive mỗi 10 phút mà Render vẫn ngủ | Lịch `schedule` của GitHub Actions là việc ưu tiên thấp: thực tế chạy cách nhau 3–8 tiếng | Xem **lịch sử chạy thật** (`gh run list`), đừng tin cấu hình. Việc cần đúng giờ dùng dịch vụ chuyên (UptimeRobot), được thêm cả cảnh báo khi web chết |
| 11 | `gh pr create` báo `must be a collaborator` | Máy đăng nhập hai tài khoản GitHub, tài khoản đang active chỉ có quyền đọc repo | `gh auth status` xem tài khoản nào active; dùng token tài khoản chủ repo cho từng lệnh: `GH_TOKEN=$(gh auth token --user <tên>) gh ...` |
| 12 | Gắn tên miền riêng: Render báo `verified` nhưng `weren't able to issue a certificate` | Render xin chứng chỉ ngay khi vừa thấy bản ghi CNAME, lúc DNS chưa lan khắp nơi | Kiểm tra DNS bằng `dig` (CNAME đúng, không có AAAA hay CAA chặn) và kiểm tra thật bằng `curl`/`openssl s_client`; DNS sạch thì chỉ cần **Retry Verification**. Đổi tên miền thì sửa cả `APP_PUBLIC_URL` (link email, URL trả về sau thanh toán) và `CORS_ORIGINS` |
| 13 | Sentry báo `PrismaClientKnownRequestError` ở `POST /api/orders` trên production, CI vẫn xanh | Câu `SELECT ... FOR SHARE` (khoá chia sẻ dòng sự kiện) chạy được trên MySQL nhưng TiDB mặc định từ chối, nên mọi lượt đặt vé lỗi; test chỉ chạy trên MySQL | Dịch vụ "tương thích MySQL" vẫn khác ở chi tiết (như #6): **bật giám sát lỗi ở production** mới thấy; đổi sang `FOR UPDATE` và thêm test quét mã nguồn chặn `FOR SHARE` quay lại |
| 14 | Sentry báo `PrismaClientKnownRequestError` ở `GET /api/health` lác đác (khoảng 1% lượt UptimeRobot), tag `server_name` có chữ `hibernate` | Render free ngủ rồi thức dậy, các kết nối cũ trong pool Prisma đã bị TiDB đóng; mỗi câu lấy phải kết nối chết hỏng với `P1017` | Health check thử lại khi gặp `P1017` (database sập thật thì vẫn 500 ngay). Sentry che message lỗi Prisma nên gửi kèm mã `prisma_code` làm tag: thiếu mã lỗi thì chỉ đoán được nguyên nhân |
| 15 | Sentry báo `Error: Request aborted` ở `GET *` (route trả giao diện), tăng dần; URL là `/application/.env`, `/.env`... | Bot quét lỗ hổng dò file `.env` trên mọi website, nhận trang HTML rồi ngắt kết nối giữa chừng. Express gọi callback `sendFile` với lỗi `ECONNABORTED` không có mã HTTP, code chuyển cho `next()` nên bị coi là lỗi 500 | **Phân biệt lỗi thật với nhiễu:** khách huỷ request không phải lỗi server, bỏ qua bằng `isClientAbort` (PR #51). Thấy bot dò `.env` thì tự kiểm tra bằng `curl` xem có lộ gì không, đừng hoảng: `.env` nằm ngoài thư mục web, trên Render bí mật là biến môi trường |

---

## 5. Backup và khôi phục

- **Backup** = bản sao dữ liệu cất ở chỗ khác; **restore** = nạp lại khi cần.
- Mất dữ liệu thường do **con người** (xoá nhầm, chạy nhầm database, migration lỗi, bug), không phải do phần cứng.
- **Backup trước mọi thao tác rủi ro**: migration lớn, script xoá, sửa tay bằng SQL.
- **Quy tắc 3-2-1**: 3 bản sao, trên 2 loại nơi lưu, 1 bản ngoài hệ thống chính.
- **Chưa thử restore = chưa có backup.** Dự án đã thử thật: backup production, restore vào `eventhub_verify`, đối chiếu 7 bảng và 24 ảnh khớp từng byte.

| Kiểu backup | Là gì | Ở dự án |
|---|---|---|
| Dump (logical) | Xuất ra file lệnh SQL | `deploy/cloud/backup-db.sh` (mysqldump) |
| Snapshot (physical) | Chụp nguyên trạng ổ đĩa/cluster | Tính năng của nhà cung cấp |
| Point-in-time (PITR) | Khôi phục về đúng một giây | Thường là gói trả phí |

```bash
bash deploy/cloud/backup-db.sh                                      # backup production → backups/
bash deploy/cloud/restore-db.sh backups/<file>.sql.gz --database eventhub_verify   # thử khôi phục
```

---

## 6. Bảo mật khi deploy

- Bí mật chỉ nằm ở: trang Environment của Render, TiDB, file `*.local` đã gitignore. **Không dán vào chat, không commit.**
- Kết nối database phải **mã hoá TLS** (`?sslaccept=strict`) và xác minh chứng chỉ máy chủ.
- TiDB đang mở cho mọi IP (`0.0.0.0/0`): chấp nhận được vì có TLS + mật khẩu dài ngẫu nhiên, và Render free không có IP cố định.
- Mật khẩu không đặt trên dòng lệnh (người khác trên máy xem được qua `ps`); dùng file cấu hình tạm quyền 600.
- Agent AI không đáng tin (ví dụ freebuff) không được đọc bí mật; nhốt bằng sandbox hoặc không dùng.
- Lộ bí mật → **đổi ngay** (rotate), rồi cập nhật mọi nơi dùng nó.

---

## 7. Lệnh hay dùng

```bash
# Git / GitHub
git checkout -b feat/ten-tinh-nang          # nhánh mới cho mỗi việc
gh pr create                                  # mở PR
gh pr checks <số>                             # xem CI của PR
gh run list --limit 5                         # các lần chạy GitHub Actions
gh api repos/<chủ>/<repo>/actions/runs/<id>/jobs --jq '.jobs[].steps[] | "\(.name): \(((.completed_at|fromdate)-(.started_at|fromdate)))s"'   # thời gian từng bước, tìm bước chậm

# Docker
docker compose up -d                          # bật MySQL + Redis cho dev
docker compose logs -f <service>              # xem log
docker build -t ten:tag .                     # build image theo Dockerfile

# Kiểm tra web thật
curl https://eventhub.truongvanthi3n.cv/api/health
```

---

## 8. Câu hỏi phỏng vấn tự luyện

1. CI và CD khác nhau thế nào? Dự án của bạn CI chạy ở đâu, CD chạy ở đâu?
2. Vì sao không ghi mật khẩu database vào code? Bạn quản lý bí mật thế nào khi repo public?
3. Khi merge vào `main`, chuyện gì xảy ra từng bước cho tới khi người dùng thấy bản mới?
4. Zero-downtime deploy là gì? Health check đóng vai trò gì?
5. Vì sao ảnh không lưu trên ổ đĩa server mà lưu trong database? Nhược điểm của cách đó?
6. Migration chạy lúc nào? Nếu migration lỗi thì người dùng có bị ảnh hưởng không?
7. Bạn đã gặp lỗi deploy nào và debug thế nào? (Kể sự cố P1000 hoặc dấu cách trong file env.)
8. Backup của bạn thế nào? Làm sao biết bản backup dùng được?
9. Push-based deploy (GitHub đẩy vào server qua SSH) khác pull-based (server tự kéo bản mới) thế nào?
10. Vì sao dịch vụ "tương thích MySQL" vẫn có thể làm hỏng app? Cho ví dụ.
11. CI của bạn từng chậm thế nào, bạn tìm nguyên nhân và sửa ra sao? (Kể sự cố 9: đo từng bước, rate limit, biến môi trường.)
12. Branch protection là gì? Vì sao cần nó khi đã có CI?
13. Vì sao không nên dựa vào cron của GitHub Actions cho việc cần đúng giờ?

---

## 9. Bài tập tự làm

- [x] Bật **branch protection** cho `main`: bắt buộc CI ✅ mới cho merge (Settings → Branches). Sau đó CI không chỉ là tín hiệu mà là cái khoá. *(Đã làm 17/11/2026, xem mục 2.7.)*
- [ ] Thêm `buildFilter` vào `render.yaml` để thay đổi chỉ ở `docs/`, `*.md` không kích hoạt deploy.
- [ ] Tự chạy backup và thử khôi phục vào `eventhub_verify`, đối chiếu số dòng.
- [ ] Cố tình làm một deploy lỗi (ví dụ đổi tạm `DATABASE_URL` sai) rồi đọc log, xác nhận Render giữ bản cũ; sau đó sửa lại.
- [ ] Viết backup tự động hằng đêm bằng GitHub Actions (dùng GitHub Secrets cho `DATABASE_URL`).
- [ ] So sánh PaaS (Render) với tự quản server (VPS + Caddy + SSH). Bộ file VPS cũ đã gỡ khỏi repo ngày 2026-12-03, xem lại bằng `git show 5e5dbae:deploy/README.md`.
