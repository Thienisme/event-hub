/**
 * Câu hỏi thường gặp: trang /faq hiển thị, trợ lý dùng để trả lời.
 *
 * File này có hai bản giống hệt nhau ở server/src/content và client/src/content vì hai
 * package build độc lập. Sửa một bản thì chép sang bản kia; test-chat.cjs so hai bản.
 *
 * `keywords` viết không dấu, dùng khi trợ lý phải tìm theo từ khoá thay cho AI.
 */
export interface FaqItem { id: string; question: string; answer: string; keywords: string[] }
export interface FaqGroup { id: string; title: string; questions: FaqItem[] }

export const FAQ_GROUPS: FaqGroup[] = [
  {
    id: 'mua-ve',
    title: 'Mua vé',
    questions: [
      {
        id: 'dat-ve',
        question: 'Đặt vé như thế nào?',
        answer: 'Đăng nhập, mở sự kiện, chọn loại vé đang bán và số lượng rồi tạo đơn. Ở trang thanh toán, kiểm tra lại thông tin, nhập mã giảm giá nếu có và chọn cách thanh toán.',
        keywords: ['cach dat ve', 'dat ve nhu the nao', 'dat ve the nao', 'lam sao de dat ve', 'lam sao mua ve', 'cach mua ve', 'mua ve nhu the nao', 'mua ve the nao'],
      },
      {
        id: 'giu-cho',
        question: 'Đơn giữ chỗ bao lâu?',
        answer: 'Mặc định 10 phút từ khi tạo đơn. Khi bạn chuyển sang VNPay hoặc MoMo, hạn được kéo dài thêm để kịp thanh toán. Hãy theo dõi hạn ghi trên đơn; quá hạn thì đơn hết hiệu lực và vé được trả về kho.',
        keywords: ['giu cho', 'giu ve', 'don het han'],
      },
      {
        id: 'so-ve-toi-da',
        question: 'Mỗi tài khoản được mua bao nhiêu vé?',
        answer: 'Mặc định tối đa 100 vé/sự kiện, cộng mọi loại vé trong đơn chờ và đã xác nhận. Đơn huỷ hoặc hết hạn không tính. Hạn mức có thể thay đổi theo cấu hình.',
        keywords: ['bao nhieu ve', 'may ve', 'toi da bao nhieu'],
      },
      {
        id: 'chua-dat-duoc',
        question: 'Vì sao còn vé nhưng chưa đặt được?',
        answer: 'Từng loại vé có thể có giờ mở bán và ngừng bán riêng. Chỉ đặt được trong khoảng bán, khi còn đủ vé và sự kiện chưa kết thúc.',
        keywords: ['khong dat duoc', 'chua dat duoc', 'chua mo ban'],
      },
      {
        id: 'nang-hang',
        question: 'Đổi hoặc nâng hạng vé được không?',
        answer: 'Chưa hỗ trợ đổi loại vé. Đơn chưa thanh toán thì huỷ rồi đặt lại loại bạn muốn. Đơn đã thanh toán thì cần đặt thêm đơn mới; vé cũ có thể chuyển cho người khác trước khi sự kiện bắt đầu.',
        keywords: ['nang hang', 'nang ve', 'nang len ve', 'doi loai ve', 'doi sang ve', 'len ve vip'],
      },
      {
        id: 'ma-giam-gia',
        question: 'Dùng mã giảm giá thế nào?',
        answer: 'Nhập mã ở trang thanh toán trước khi bắt đầu trả tiền. Ưu đãi công khai của sự kiện cũng hiện ở đó để bạn chọn. Mã có thể có thời hạn, số lượt dùng và giới hạn cho mỗi tài khoản.',
        keywords: ['ma giam gia', 'khuyen mai', 'voucher', 'uu dai'],
      },
      {
        id: 'het-ve',
        question: 'Hết vé thì làm sao?',
        answer: 'Bấm “Báo tôi khi có vé” ở loại vé đã hết. Khi có vé trở lại, hệ thống gửi email theo thứ tự đăng ký. Email chỉ báo tin, không giữ chỗ, nên ai đặt trước được trước.',
        keywords: ['het ve thi', 'danh sach cho', 'bao toi khi co ve'],
      },
      {
        id: 'phong-cho',
        question: 'Phòng chờ là gì?',
        answer: 'Sự kiện đông người có thể bật phòng chờ. Bạn xếp hàng theo thứ tự và giữ trang mở; tới lượt thì có khoảng 5 phút để tạo đơn. Hết lượt mà chưa đặt thì cần xếp hàng lại.',
        keywords: ['phong cho', 'xep hang'],
      },
    ],
  },
  {
    id: 'thanh-toan',
    title: 'Thanh toán và huỷ',
    questions: [
      {
        id: 'cach-thanh-toan',
        question: 'Thanh toán được bằng những cách nào?',
        answer: 'Trang thanh toán chỉ hiện những cách đang bật: VNPay, ví MoMo hoặc Thanh toán thử. Chưa nhận tiền mặt hay chuyển khoản trực tiếp. Mọi cách đều chạy ở chế độ thử nghiệm, không thu tiền thật.',
        keywords: ['cach thanh toan', 'cach nao thanh toan', 'thanh toan bang', 'thanh toan duoc bang', 'tra tien mat', 'thanh toan tien mat', 'chuyen khoan', 'hinh thuc thanh toan', 'phuong thuc thanh toan'],
      },
      {
        id: 'chua-co-ve',
        question: 'Đã thanh toán mà chưa thấy vé?',
        answer: 'Mở Đơn hàng của tôi: đơn đã xác nhận thì vé và QR nằm ở đó, kể cả khi email đến chậm. Đơn vẫn chờ thanh toán thì đợi vài phút rồi tải lại trang. Nếu tiền về sau khi đơn đã hết hạn hoặc bị huỷ, hệ thống không cấp vé mà ghi nhận khoản cần hoàn.',
        keywords: ['chua thay ve', 'chua co ve', 'chua nhan duoc ve', 'khong nhan duoc ve', 'khong thay ve', 'bi tru tien ma', 'thanh toan roi ma', 'thanh toan loi'],
      },
      {
        id: 'tru-tien-that',
        question: 'Thanh toán có trừ tiền thật không?',
        answer: 'Không. EventHub là bản demo/đồ án, các cổng thanh toán chạy ở chế độ thử nghiệm nên không thu tiền thật. Đừng nhập thông tin thẻ thật; với VNPay, hãy dùng thẻ thử hiện ở trang thanh toán.',
        keywords: ['tien that', 'tru tien', 'thanh toan', 'vnpay', 'momo'],
      },
      {
        id: 'huy-don',
        question: 'Khi nào được huỷ đơn?',
        answer: 'Bạn chỉ tự huỷ được đơn đang chờ thanh toán, vé sẽ trả về kho. Đơn đã xác nhận hoặc đã hết hạn thì không huỷ được. Nếu không đi được, bạn có thể chuyển vé cho người khác trước khi sự kiện bắt đầu.',
        keywords: ['huy don', 'huy ve', 'tra ve'],
      },
      {
        id: 'email-ve',
        question: 'Khi nào nhận email vé và nhắc lịch?',
        answer: 'Email vé được gửi sau lần xác nhận thanh toán thành công đầu tiên. Đơn đã xác nhận được nhắc lịch khi sự kiện còn trong 24 giờ tới, với lượt quét mặc định mỗi 15 phút; không bảo đảm đúng mốc 24 giờ. Nếu thư đến chậm, vẫn xem được vé trong Đơn hàng của tôi.',
        keywords: ['email ve', 'nhac lich', 'chua nhan duoc email', 'khong nhan duoc email'],
      },
      {
        id: 'hoan-tien',
        question: 'Có được hoàn tiền không?',
        answer: 'Khi ban tổ chức huỷ sự kiện, đơn đã thanh toán được ghi nhận chờ hoàn tiền và bạn nhận email báo. Ban tổ chức hoàn tiền ngoài hệ thống; trạng thái hiện trong Đơn hàng của tôi. Tự đổi ý sau khi đã thanh toán thì chưa hỗ trợ hoàn tiền.',
        keywords: ['hoan tien', 'hoan lai tien', 'lay lai tien', 'su kien bi huy'],
      },
      {
        id: 'hoa-don',
        question: 'Có xuất hoá đơn không?',
        answer: 'Chưa xuất hoá đơn, kể cả hoá đơn VAT. Bạn xem lại số tiền và các vé đã đặt trong Đơn hàng của tôi. EventHub là bản demo nên không phát sinh giao dịch thật.',
        keywords: ['hoa don', 'xuat vat'],
      },
    ],
  },
  {
    id: 'vao-cong',
    title: 'Vào cổng',
    questions: [
      {
        id: 'xem-qr',
        question: 'Lấy QR ở đâu?',
        answer: 'Mở Đơn hàng của tôi để xem QR của từng vé trong đơn đã xác nhận. Email chứa mã vé và liên kết tới trang này, không nhúng hình QR.',
        keywords: ['qr o dau', 'xem ve o dau', 've cua toi', 'lay qr', 'ma qr'],
      },
      {
        id: 'qr-may-lan',
        question: 'QR dùng được mấy lần?',
        answer: 'Mỗi mã QR chỉ soát vé thành công một lần tại đúng sự kiện. Lần sau báo đã sử dụng. Hãy giữ kín mã để tránh người khác dùng trước.',
        keywords: ['qr dung duoc may lan', 'dung lai qr'],
      },
      {
        id: 'camera',
        question: 'Camera không quét được thì sao?',
        answer: 'Ban tổ chức có thể nhập mã vé bằng tay. Camera cần HTTPS hoặc localhost. Vé sai sự kiện, đã dùng hoặc chưa xác nhận thanh toán sẽ bị từ chối.',
        keywords: ['camera', 'khong quet duoc'],
      },
      {
        id: 'chuyen-ve',
        question: 'Chuyển vé cho người khác được không?',
        answer: 'Được, trong Đơn hàng của tôi, nếu vé đã xác nhận, chưa soát và sự kiện chưa bắt đầu. Người nhận cần có tài khoản EventHub. Chuyển xong, mã QR cũ hết hiệu lực và người nhận có mã mới.',
        keywords: ['chuyen ve', 'chuyen nhuong', 'tang ve', 'cho nguoi khac'],
      },
      {
        id: 'ban-lai',
        question: 'Bán lại vé được không?',
        answer: 'EventHub chưa có chỗ rao bán lại vé. Bạn có thể chuyển vé cho người có tài khoản EventHub trong Đơn hàng của tôi. Việc trả tiền giữa hai người nằm ngoài hệ thống, EventHub không giữ tiền và không bảo đảm.',
        keywords: ['ban lai ve', 'ban lai', 'sang nhuong', 'pass ve'],
      },
      {
        id: 'quy-dinh-rieng',
        question: 'Có chỗ gửi xe không, trẻ em vào được không?',
        answer: 'Những việc này do ban tổ chức từng sự kiện quy định và ghi trong phần mô tả ở trang sự kiện. Hỏi trợ lý kèm tên sự kiện, trợ lý sẽ tìm trong phần mô tả giúp bạn.',
        keywords: ['gui xe', 'do xe', 'tre em vao duoc', 'cho tre em vao khong', 'quy dinh trang phuc', 'an mac'],
      },
    ],
  },
  {
    id: 'tai-khoan',
    title: 'Tài khoản',
    questions: [
      {
        id: 'quen-mat-khau',
        question: 'Quên mật khẩu thì làm gì?',
        answer: 'Dùng chức năng quên mật khẩu với email đăng ký. Nếu tài khoản đang hoạt động, hệ thống gửi liên kết có hiệu lực 30 phút, dùng một lần. Sau khi đặt lại thành công, hãy đăng nhập lại.',
        keywords: ['quen mat khau', 'dat lai mat khau'],
      },
      {
        id: 'xac-minh-email',
        question: 'Có cần xác minh email không?',
        answer: 'Email xác minh được gửi sau đăng ký. Liên kết có hiệu lực 24 giờ, dùng một lần. Khi đăng nhập, bạn có thể yêu cầu gửi lại tối đa 3 lần/15 phút. Hiện chưa xác minh không chặn tính năng.',
        keywords: ['xac minh email', 'xac thuc email'],
      },
      {
        id: 'qua-nhieu-yeu-cau',
        question: 'Vì sao bị báo quá nhiều yêu cầu?',
        answer: 'API chung giới hạn 100 yêu cầu/phút theo IP; đăng nhập 5 lần thất bại/phút theo IP; tạo đơn 15 yêu cầu/5 phút theo tài khoản. Quên mật khẩu giới hạn 5 yêu cầu/15 phút riêng theo IP và email. Hãy chờ hết khoảng giới hạn rồi thử lại.',
        keywords: ['qua nhieu yeu cau', 'bi chan'],
      },
      {
        id: 'phien-dang-nhap',
        question: 'Phiên đăng nhập lưu ở đâu?',
        answer: 'Token đăng nhập được lưu trong localStorage của trình duyệt. Hãy đăng xuất khi dùng máy chung, giữ kín mật khẩu, token và liên kết đặt lại mật khẩu.',
        keywords: ['phien dang nhap'],
      },
    ],
  },
  {
    id: 'ho-tro',
    title: 'Hỗ trợ và riêng tư',
    questions: [
      {
        id: 'lien-he',
        question: 'Gặp nhân viên hỗ trợ ở đâu?',
        answer: 'EventHub là bản demo/đồ án nên chưa có tổng đài hay nhân viên trực. Bạn xem trang Câu hỏi thường gặp hoặc hỏi trợ lý về cách đặt vé, thanh toán, nhận vé và vào cổng.',
        keywords: ['gap nhan vien', 'nhan vien tu van', 'nhan vien ho tro', 'tu van vien', 'tong dai', 'hotline', 'so dien thoai ho tro', 'gap nguoi that', 'lien he ho tro', 'cskh', 'cham soc khach hang'],
      },
      {
        id: 'lien-he-btc',
        question: 'Liên hệ ban tổ chức thế nào?',
        answer: 'Tên ban tổ chức hiện ở trang sự kiện, nhưng EventHub chưa hiện thông tin liên hệ và chưa có chỗ nhắn tin. Ban tổ chức có thể gửi email cho người đang giữ vé khi cần báo tin.',
        keywords: ['lien he ban to chuc', 'lien lac ban to chuc', 'nhan tin cho ban to chuc', 'lien he btc'],
      },
      {
        id: 'rieng-tu',
        question: 'Thông tin cá nhân được dùng thế nào?',
        answer: 'EventHub lưu họ tên, email, đơn hàng và mật khẩu đã băm. Ban tổ chức xem được họ tên, email của người giữ vé sự kiện mình. Câu hỏi cho trợ lý được gửi tới Google AI, nên đừng nhập thông tin cá nhân. Chi tiết ở trang Chính sách bảo mật.',
        keywords: ['thong tin ca nhan', 'rieng tu', 'bao mat', 'du lieu ca nhan', 'lo thong tin'],
      },
    ],
  },
  {
    id: 'ban-to-chuc',
    title: 'Dành cho ban tổ chức',
    questions: [
      {
        id: 'tao-su-kien',
        question: 'Ai được tạo sự kiện và soát vé?',
        answer: 'Tài khoản tự đăng ký luôn là khách hàng; quản trị cấp quyền ban tổ chức. Sự kiện thuộc về một nhóm, thành viên có quyền theo vai trò. Người soát vé được ban tổ chức gán riêng cho từng sự kiện.',
        keywords: ['tao su kien', 'ban to chuc', 'dang su kien'],
      },
      {
        id: 'gio-ban-anh',
        question: 'Đặt giờ bán và tải ảnh thế nào?',
        answer: 'Có thể đặt giờ mở bán, ngừng bán riêng cho mỗi loại vé. Ảnh JPG, PNG hoặc WEBP tối đa 5 MB được kiểm tra, chuyển thành WEBP, bỏ metadata và thu nhỏ trong khung 1920 × 1920. Giới hạn tải lên 20 ảnh/10 phút theo tài khoản.',
        keywords: ['tai anh', 'gio ban'],
      },
    ],
  },
];
