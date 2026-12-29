# Đăng nhập nhanh bằng tài khoản demo

Trên trang đăng nhập, chọn một vai trò trong **Dùng thử nhanh** để vào ngay. Các phiên dùng chung dữ liệu của từng tài khoản. Chỉ bật trên môi trường dành cho trình diễn.

| Vai trò | Tài khoản | Chức năng chính |
|---|---|---|
| Khách hàng | khach@eventhub.demo | Đặt vé, xem QR |
| Chủ nhóm | organizer@eventhub.demo | Quản lý sự kiện của nhóm |
| Quản lý | quanly@eventhub.demo | Sự kiện, mã giảm giá, thống kê |
| Kế toán | ketoan@eventhub.demo | Thống kê, ghi nhận hoàn tiền |
| Soát vé | soatve@eventhub.demo | Quét vé tại sự kiện được gán |
| Quản trị | quantri@eventhub.demo | Chỉ xem |

## Chuẩn bị và bật tính năng

Trong `server/`, trỏ `DATABASE_URL` tới database demo. Cần có nhóm do organizer@eventhub.demo sở hữu. Với database mới, `npm run seed:demo` tạo cả dữ liệu mẫu và tài khoản. Lệnh này đặt lại dữ liệu demo cũ.

Để bổ sung tài khoản trên database đã có sự kiện, chạy `npm run seed:demo-accounts` để xem đích và kế hoạch, sau đó chạy `npm run seed:demo-accounts -- --yes`. Script giữ mật khẩu cũ, dừng nếu sai vai trò và không xoá sự kiện, đơn hay vé. Tài khoản mới dùng `SEED_DEMO_PASSWORD` hoặc mật khẩu ngẫu nhiên nếu thiếu. Quản trị mới luôn dùng mật khẩu ngẫu nhiên riêng.

Script chọn nhóm OWNER lâu nhất, đặt vai trò quản lý và kế toán, gỡ khách và nhân viên soát vé khỏi thành viên nhóm. Nhân viên được gán vào sự kiện chưa kết thúc, chưa huỷ và còn chỗ trong giới hạn 20 người. Chạy lại để gán thêm sự kiện mới.

Đặt `DEMO_LOGIN_ENABLED=true` rồi khởi động lại server. Đặt `false` hoặc bỏ biến để ẩn danh sách và tắt đăng nhập nhanh. Thao tác này không thu hồi phiên cũ. Quản trị demo luôn chỉ xem, các tài khoản demo khác hết hạn chế riêng khi tắt cờ.

## Giới hạn

Khi bật cờ, mọi tài khoản đuôi `@eventhub.demo` được che email ngoài miền demo trong JSON và CSV. Tuỳ quyền hiện có, có thể đặt và thanh toán vé, dùng phòng chờ và danh sách chờ, chuyển vé trong miền demo, tạo sự kiện thử, tải ảnh, quản lý mã giảm giá, soát vé và ghi nhận hoàn tiền.

Sự kiện tạo bằng tài khoản demo được đánh dấu `isSandbox`: hiện trong **Sự kiện của tôi** nhưng không xuất hiện ở trang chủ, tìm kiếm, danh mục; ai có link vẫn mở được. Tài khoản demo chỉ sửa được các sự kiện này, không sửa được sự kiện mẫu. Nhãn này giữ nguyên khi tắt cờ.

Mặc định chặn các thao tác ghi còn lại, gồm đổi hồ sơ, đổi mật khẩu, đăng xuất mọi thiết bị, gửi email hàng loạt, sửa thành viên hoặc nhân viên, huỷ và xoá sự kiện. Quản trị demo không được ghi và chỉ tìm người dùng theo tên. Hệ thống luôn chặn đăng ký miền demo và bỏ qua thư Brevo gửi tới miền này.

## Sự kiện mẫu luôn mới

Đặt `DEMO_AUTO_EVENTS=true` thì server kiểm tra lúc khởi động và mỗi ngày một lần (`server/src/jobs/demoEvents.job.ts`). Sự kiện mẫu nào trong danh sách không còn lượt sắp diễn ra thì được mở lượt mới trong khoảng 60 ngày tới, chép nội dung, ảnh, loại vé, mã giảm giá công khai và nhân viên soát vé từ lượt gần nhất. Vé về đủ số lượng ban đầu.

Chỉ thêm sự kiện, không sửa hay xoá sự kiện và đơn hàng cũ. Sự kiện trong `server/src/content/demoEvents.ts` chưa từng có thì được tạo mới, ảnh tải từ Unsplash về kho ảnh của web: muốn thêm sự kiện mẫu lên web thật chỉ cần thêm vào file đó rồi deploy. Cần có sẵn tài khoản ban tổ chức demo (`organizer@eventhub.demo`...): chạy `seed:demo` hoặc `seed:more` trước. Khoá Redis `demo-events:lock` giữ cho hai server chạy song song lúc deploy không tạo trùng.
