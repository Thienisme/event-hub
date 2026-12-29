# Trợ lý EventHub

Khách hỏi bằng câu thường ("cuối tuần này ở Đà Nẵng có gì dưới 500k?"), trợ lý trả về danh sách sự kiện bấm được. Hỏi quy định hoặc cách dùng ("có được hoàn tiền không?") thì trả lời từ tài liệu hỏi đáp.

## Luồng

1. `POST /api/chat` `{ message, previous, eventId }`, không cần đăng nhập. Client giữ `previous` (tiêu chí lượt trước, để hiểu "rẻ hơn") và `eventId` (sự kiện duy nhất ở câu trả lời trước, để hiểu "thế có gửi xe không").
2. AI phân loại câu hỏi (`search`, `event`, `help`, `about`, `again`, `praise`, `complaint`, `other`), mỗi câu hỏi **một lượt gọi** (hai nếu phải thử lại). `search` kèm tiêu chí JSON (`criteriaSchema`); `help` kèm tối đa 2 mã mục trong `content/faq.ts`, server trả **nguyên văn** mục đó, không để AI viết lại.
3. Server kiểm lại tiêu chí bằng zod, tự truy vấn database và tự viết câu trả lời.
4. Câu trùng trong ngày dùng lại tiêu chí đã nhớ trong Redis (`assistantCache.ts`, tối đa 24 giờ), không gọi AI và không tính lượt. Khoá là mã băm của câu hỏi, chỉ lưu cách hiểu câu hỏi; giá và số vé vẫn đọc database.
5. Gemini lỗi 5xx hoặc rớt mạng thì thử lại một lần, tổng cộng vẫn tối đa 8 giây. Lỗi 429 không thử lại. AI vẫn bận, hết lượt hoặc từ chối câu hỏi thì tìm theo từ khoá (`keywordCriteria`) và nói rõ với khách. Từ khoá chỉ thấy chữ "sự kiện" mà không nhận ra điều kiện nào (`unsure`) thì nói "chưa hiểu hết câu này" thay vì "phù hợp". Từ khoá cũng không hiểu thì trả 503 (422 nếu bị Google chặn).
6. Không có kết quả thì nói thẳng là không có và nhắc lại điều khách tìm (`describeNoMatch`), rồi nới giá, ngày, từ khoá (`relaxCriteria`). Từ khoá chỉ là dịp hoặc đối tượng (`theme`, vd "hẹn hò") thì bỏ từ khoá trước để giữ ngày khách rảnh. Có kết quả theo danh mục nhưng không sự kiện nào nhắc tới từ khoá khách hỏi ("concert Sơn Tùng") thì cũng nói rõ (`describeMissingName`).
7. Câu trả lời kèm `filters`: từng điều kiện đang lọc. Bấm × gọi `POST /api/chat/filters` `{ criteria, remove }`, server bỏ điều kiện đó rồi tìm lại, **không gọi AI và không tính lượt**.
8. Câu chỉ có chào, cảm ơn hoặc hỏi "bạn là ai", "giúp được gì" được đáp ngay (`smallTalkReply`), cũng không gọi AI. Cách hỏi lạ hơn thì AI trả `about`. Câu chỉ khen hoặc chê cũng vậy (`praise`, `complaint`).

### Tìm kiếm và hỏi một sự kiện

- `search` tìm theo danh mục hoặc từ khoá, loại tiếp các danh mục trong `excludeCategories`. Loại được chọn trực tiếp luôn ưu tiên hơn loại bị loại trừ. Từ khoá riêng tìm cả trong tên và mô tả. Từ lặp danh mục chỉ tìm trong tên. Thẻ lọc ghi “nhắc tới”. Khi xếp theo ngày, ưu tiên tên khớp rồi đến mô tả khớp, không phân biệt hoa thường. Từ khoá có dấu phải khớp đúng dấu và nguyên từ ("Trịnh" không khớp "chương trình").
- Nơi gõ không dấu ("Da Nang", "Dalat") được đổi về tên chuẩn vì database coi "đ" khác "d"; nơi ngoài danh sách thành phố thì tìm thêm cách viết chữ "đ" (`utils/places.ts`, dùng chung với bộ lọc nơi và ô tìm kiếm của trang danh sách). Tên vùng ("miền Trung", "Tây Nguyên") thành danh sách tỉnh thành, so với cuối địa chỉ (`locationWhere`).
- Trong tối đa 200 sự kiện lấy theo ngày, `cheapest` xếp theo giá vé thấp nhất, `available` theo tổng số vé còn lại giảm dần, `popular` ("hot nhất") theo số vé đã bán, không hiện con số. Server trả tối đa 5 thẻ, không gửi mô tả. Bản từ khoá hiểu “còn nhiều vé” nhưng không tra chi tiết theo tên.
- `event` dùng khi khách nêu tên và hỏi giá, số vé, giờ, nơi hoặc muốn đặt vé. Gemini chỉ trích tên khách hỏi vào `eventName`. Tên thiếu hoặc ngoài 2–100 ký tự thì dùng `search`. Server so từng từ nguyên vẹn với tiêu đề của tối đa 200 sự kiện công khai còn hiệu lực, bỏ từ chung nếu còn từ khác, giữ nhóm điểm cao nhất khớp ít nhất nửa số từ.
- Một kết quả thì trả giờ Việt Nam, nơi và tối đa 8 loại vé theo giá tăng dần, kèm tình trạng mở bán. Đồng điểm thì mời chọn trong tối đa 5 thẻ. Hai trường hợp này trả `criteria: null` để giữ ngữ cảnh tìm trước đó. Không khớp thì nói rõ và gợi ý sự kiện cùng loại; không biết loại thì mời tìm theo loại, nơi hoặc ngày. Trợ lý không tạo đơn.
- Khách hỏi điều khác về sự kiện ("có cho trẻ em vào không") thì Gemini đưa các cách nói vào `details`, server **trích nguyên văn** câu trong mô tả có nhắc tới (`quoteDescription`), không kết luận thay ban tổ chức. Không có đúng từ thì thử từ cùng chủ đề trong `DETAIL_TOPICS` (trang phục → áo khoác, giày); vẫn không có thì nói là không tìm thấy, không khẳng định ban tổ chức chưa ghi.
- Không khớp tên nào sắp tới thì xem sự kiện đã kết thúc có đủ mọi từ, rồi mới đoán tên gõ sai (`typo`: từ 4 chữ sai 1, từ 8 chữ sai 2) và hỏi lại "Có phải bạn hỏi…".
- Hỏi tiếp về sự kiện vừa xem: server tra `eventId` (chỉ sự kiện công khai, chưa huỷ), không tin tên do client gửi. Câu rõ ràng (`readFollowUp`: giá, vé, giờ, nơi, chủ đề trong `DETAIL_TOPICS`, không còn từ lạ) trả lời ngay không gọi AI; câu khác gửi kèm tên sự kiện để AI đặt `sameEvent`. Câu trả lời có danh sách mới thì client quên sự kiện cũ, câu hỏi đáp và chào hỏi thì vẫn giữ.
- `past: true` khi khách hỏi sự kiện đã kết thúc, hoặc cả khoảng ngày đã qua: gần đây nhất đứng đầu.
- `again`: vừa xem sự kiện đã qua (`previous.past`) rồi tiếc, hỏi bao giờ có lại hoặc cái tương tự. Câu rõ ràng (`isClearAgain`) được nhận ra trước khi gọi AI. Server so tên với sự kiện sắp tới để tìm lần mở lại, không có thì gợi ý cùng loại (`answerAgain`). Trả `criteria: null` để giữ ngữ cảnh.

`GET /api/chat/status` trả `{ enabled, mock }`; `enabled: false` thì giao diện ẩn nút.

## Lịch sử đoạn chat

Chỉ lưu trên trình duyệt (`client/src/utils/chatHistory.ts`, `localStorage`), server không lưu. Giữ 40 tin gần nhất cùng tiêu chí đang tìm và mã sự kiện vừa xem, nên tải lại trang vẫn hỏi nối tiếp được. Quá 24 giờ kể từ câu trả lời cuối thì xoá ở lần mở trang sau; bấm "Hỏi lại từ đầu" hoặc đăng xuất (`clearSession`) thì xoá ngay, kể cả ở tab khác. Thẻ sự kiện lấy lại là dữ liệu lúc lưu, nên giao diện ghi rõ giá và số vé có thể đã đổi. Đổi dạng `ChatMessage` thì tăng số phiên bản trong khoá.

## Không được phá

- **AI không viết tên, giá, số vé hay ngày diễn ra.** Mọi con số hiện cho khách phải đọc từ database.
- **AI không viết quy định.** Câu trả lời lấy nguyên văn từ `faq.ts`; không có mục phù hợp thì nói chưa có thông tin.
- `server/src/content/faq.ts` và `client/src/content/faq.ts` phải giống hệt nhau (test so từng ký tự). Đổi tính năng liên quan tới khách thì sửa cả hai.
- Không gửi thông tin tài khoản, email hay đơn hàng sang AI. Gói miễn phí của Google được dùng nội dung để cải thiện sản phẩm và có thể có người đọc. Muốn làm tra cứu đơn hàng thì phải chuyển sang gói trả phí trước.
- Giữ `store: false`: mặc định Google lưu lại câu hỏi. Không ghi câu hỏi vào log.
- Truy vấn phải giữ `cancelledAt: null`, `isSandbox: false`, `endTime >= now` như `getEvents`. Chỉ khi khách hỏi sự kiện đã kết thúc (`past`) thì đổi thành `endTime < now`.
- Kết quả AI và `previous` đều là dữ liệu không tin được, server kiểm tra tên, mã hỏi đáp và tiêu chí (qua `criteriaSchema`).

## Cấu hình

| Biến | Ý nghĩa |
|---|---|
| `GEMINI_API_KEY` | Khoá tạo ở Google AI Studio. Có khoá thì tự dùng Gemini |
| `GEMINI_MODEL` | Mặc định `gemini-3.5-flash-lite` |
| `AI_PROVIDER` | Ép `gemini`, `mock` hoặc `off`. Để trống và không có khoá: dev chạy `mock`, production `off` |
| `AI_DAILY_LIMIT` | Trần lượt gọi mỗi 24 giờ của cả web, mặc định 400. Xem hạn mức thật trong AI Studio rồi chỉnh |

Hạn mức: 10 câu/phút theo IP; khi dùng Gemini thêm 60 câu/ngày theo IP và trần chung. Hết hạn mức ngày thì không chặn mà chuyển sang tìm theo từ khoá; chỉ hạn mức mỗi phút trả 429. Phần bán vé không bị ảnh hưởng.

Bộ lọc nội dung của Google không tắt được và đôi khi chặn nhầm câu vô hại, nhất là câu nhắc tới trẻ em (đã gặp với "chỗ nào dẫn con nít đi chơi cuối tuần sau", lúc chặn lúc không). Khi đó tìm theo từ khoá; câu không có từ khoá nào thì trả 422 `ASSISTANT_REJECTED` và mời khách hỏi cách khác.

Điều khoản gói miễn phí của Google: không phục vụ người dùng ở EEA, Anh, Thuỵ Sĩ; ứng dụng không hướng tới người dưới 18 tuổi.

## Test

`node tests/test-chat.cjs`: cần server chạy `AI_PROVIDER=mock` (mặc định ở dev khi không có khoá) và database tạm. Phần Gemini dùng `fetch` giả, không gọi mạng. `mock` chỉ đoán theo từ khoá và không hiểu câu nối tiếp.

Chạy eval riêng từ `server/` với server bật Gemini. Bắt buộc đặt `BASE_URL` gồm cả `/api`. Script chỉ gọi HTTP, không nằm trong `test:all` vì có thể tốn lượt AI.

```bash
BASE_URL=http://localhost:5000/api node tests/eval-assistant.cjs
BASE_URL=http://localhost:5000/api node tests/eval-assistant.cjs --only=1,6,15
```

15 hội thoại gồm 19 câu, cách nhau 6,5 giây. Mỗi hội thoại bắt đầu với `previous: null`, sau đó giữ tiêu chí và `eventId` như client. Chấm cách hiểu từng câu, không phụ thuộc danh sách sự kiện cụ thể. Câu 3 nhận 422 vẫn tính đạt và ghi chú Google chặn. Có câu sai thì thoát với mã 1.
