# Nhóm ban tổ chức nhiều thành viên

Trước đây mỗi sự kiện thuộc đúng một tài khoản (`events.organizerId`). Một công ty tổ chức sự kiện có nhiều người, mỗi người một việc, nên sự kiện nay thuộc về **nhóm** (organization); thành viên nhóm có vai trò riêng và quyền được suy ra từ vai trò.

## Mô hình dữ liệu

- `organizations`: `id` (uuid), `name` (VarChar 120), `createdAt`, `updatedAt`.
- `organization_members`: khoá chính `(organizationId, userId)`, `role` enum `OrgRole { OWNER MANAGER FINANCE MARKETING }`, `createdAt`, `addedById` (nullable). Index theo `userId`. Xoá nhóm/user thì cascade (user thực tế không bị xoá, chỉ bị khoá).
- `events.organizationId` (bắt buộc, FK `RESTRICT`, index). `events.organizerId` giữ nguyên, nay nghĩa là **người tạo** sự kiện (hiển thị, audit), **không còn dùng để phân quyền**.
- Migration backfill: mỗi user đang có sự kiện hoặc có role ORGANIZER được tạo một nhóm riêng tên theo `fullName` (dùng `UUID()`), làm OWNER; gán `organizationId` cho mọi sự kiện của họ; rồi mới đặt NOT NULL + FK. SQL phải chạy được trên MySQL 8 và TiDB (không `FOR SHARE`, không dựa vào `CHECK`).

## Vai trò và quyền

Quyền nằm trong một bảng hằng số ở `server/src/utils/orgPermissions.ts` (không rải `role === ...` khắp controller). Client nhận danh sách quyền từ server, không tự suy ra.

| Quyền | OWNER | MANAGER | FINANCE (kế toán) | MARKETING |
|---|:-:|:-:|:-:|:-:|
| `event.create` tạo sự kiện cho nhóm | ✓ | ✓ | | |
| `event.edit` sửa sự kiện, loại vé, ảnh, cài đặt (QR động, phòng chờ) | ✓ | ✓ | | |
| `event.cancel` huỷ sự kiện | ✓ | | | |
| `event.delete` xoá sự kiện | ✓ | | | |
| `promo.manage` mã giảm giá | ✓ | ✓ | | ✓ |
| `staff.manage` nhân viên soát vé | ✓ | ✓ | | |
| `checkin.scan` soát vé, xem thống kê vào cổng | ✓ | ✓ | | |
| `attendee.view` danh sách khách, xuất CSV, lịch sử email | ✓ | ✓ | ✓ | ✓ |
| `attendee.broadcast` gửi email cho khách | ✓ | ✓ | | ✓ |
| `refund.manage` xem và ghi nhận hoàn tiền | ✓ | | ✓ | |
| `dashboard.view` bảng điều khiển bán vé | ✓ | ✓ | ✓ | |
| `org.manage` đổi tên nhóm, thêm/xoá/đổi vai trò thành viên | ✓ | | | |

- Mọi thành viên xem được danh sách thành viên của nhóm mình.
- **ADMIN** (`currentRole`) có mọi quyền trên mọi nhóm và sự kiện, như trước.
- **Nhân viên soát vé** (`event_staff`) giữ nguyên: chỉ `checkin.scan` cho đúng sự kiện được gán.
- Vai trò hệ thống ORGANIZER nay nghĩa là **được phép tạo nhóm mới**. Thành viên nhóm có thể chỉ là CUSTOMER: quyền đến từ tư cách thành viên, đọc thẳng DB mỗi request, nên gỡ khỏi nhóm là mất quyền ngay. Vì vậy các route quản lý sự kiện **không dùng `authorize('ORGANIZER', 'ADMIN')` nữa**: chỉ `authenticate`, rồi controller kiểm quyền theo nhóm của sự kiện.
- Kiểm quyền **trước** khi trả chi tiết; sự kiện tồn tại nhưng không có quyền xem gì trả 404 như không tồn tại (giữ hành vi cũ), có quyền xem nhưng thiếu quyền thao tác trả 403 "Bạn không có quyền ..." (không chứa chữ "token").

## API

Tất cả cần đăng nhập. Lỗi theo `AppError` hiện có.

- `GET /api/organizations` → `{ data: [{ id, name, myRole, permissions: string[], memberCount, eventCount }] }` các nhóm mình là thành viên (ADMIN: cũng chỉ nhóm của mình; trang admin không đổi).
- `POST /api/organizations` `{ name }` → 201 nhóm mới, người tạo là OWNER. Chỉ ORGANIZER/ADMIN (`currentRole`). Mỗi user tối đa 10 nhóm mình là OWNER.
- `PATCH /api/organizations/:id` `{ name }` → `org.manage`.
- `GET /api/organizations/:id/members` → `{ data: [{ userId, fullName, email, role, createdAt }] }`, mọi thành viên (hoặc ADMIN); người ngoài 404.
- `POST /api/organizations/:id/members` `{ email, role }` → `org.manage`. Người được thêm phải có tài khoản đang hoạt động; đã là thành viên trả 409. Tối đa **50 thành viên** mỗi nhóm: transaction khoá dòng `organizations` bằng `FOR UPDATE` rồi mới đếm. Sau commit gửi email báo (`sendMailSafe`, escape HTML, link `APP_PUBLIC_URL/organizations`).
- `PATCH /api/organizations/:id/members/:userId` `{ role }` → `org.manage`.
- `DELETE /api/organizations/:id/members/:userId` → `org.manage`, hoặc chính mình rời nhóm.
- **Luôn còn ít nhất một OWNER:** hạ vai trò, xoá hay tự rời của một OWNER chạy trong transaction khoá các dòng OWNER của nhóm bằng `FOR UPDATE`, đếm trong JS, qua `runWithDeadlockRetry`; nếu là OWNER cuối trả 409 `LAST_OWNER`. Hai OWNER cùng hạ nhau đồng thời thì đúng một lượt thắng.
- `POST /api/events` nhận thêm `organizationId` (tuỳ chọn). Thiếu thì: nếu user có đúng một nhóm có `event.create` thì dùng nhóm đó; ORGANIZER/ADMIN không có nhóm nào được tạo sự kiện thì tự tạo nhóm riêng tên theo `fullName` (OWNER); người không có quyền tạo ở nhóm nào trả 403; còn lại (nhiều nhóm) trả 400 "Vui lòng chọn nhóm". Cần `event.create` trong nhóm đó.
- `GET /api/organizer/events` (Sự kiện của tôi) trả mọi sự kiện thuộc các nhóm mình là thành viên, mỗi sự kiện thêm `organization: { id, name }`, `myRole`, `permissions`. Query tuỳ chọn `organizationId`. `GET /api/organizer/stats` tính trên cùng tập sự kiện.
- `GET /api/organizer/dashboard` tính trên sự kiện thuộc các nhóm mà user có `dashboard.view`; query tuỳ chọn `organizationId`; `eventId` không thuộc tập đó trả 404. ORGANIZER chưa có nhóm thấy bảng trống; ADMIN thấy mọi sự kiện (lọc được theo `organizationId`).
- `GET /api/auth/me` thêm `organizations: [{ id, name, role }]`.
- `POST /api/uploads`: cho phép ORGANIZER/ADMIN hoặc người có `event.create`/`event.edit` ở ít nhất một nhóm.

## Giới hạn đã biết

- Thêm thành viên trực tiếp bằng email tài khoản có sẵn, chưa có lời mời chờ chấp nhận.
- Chưa có nhật ký thao tác của nhóm, chưa chuyển sự kiện giữa các nhóm, chưa xoá nhóm.

## Test

`server/tests/test-organizations.cjs` (`npm run test:organizations`, trong `test:all`), chỉ chạy với database tạm. Bao gồm ma trận quyền theo từng vai trò trên các route chính, thành viên CUSTOMER làm được việc theo vai trò, gỡ thành viên là mất quyền ngay, người ngoài nhận 404, giới hạn 50 thành viên đồng thời, OWNER cuối (bắn đồng thời hai lượt hạ quyền), tạo sự kiện tự chọn/tự tạo nhóm, dashboard và "Sự kiện của tôi" gồm sự kiện của cả nhóm.
