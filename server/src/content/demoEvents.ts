import { EventCategory } from '@prisma/client';

/**
 * Sự kiện mẫu do job mở lần đầu (jobs/demoEvents.job.ts), không cần chạy seed vào database thật.
 * Mô tả ghi rõ gửi xe, trẻ em, trang phục, đồ ăn vì trợ lý trích nguyên văn mô tả để trả lời khách.
 * Các lượt sau dời ngày liên tục nên nội dung không được gắn với mùa hay ngày lễ.
 */
export interface DemoEventTemplate {
  title: string;
  category: EventCategory;
  organizer: 'organizer' | 'organizer2' | 'organizer3' | 'organizer4';
  location: string;
  /** Giờ Việt Nam, dạng "HH:mm". */
  start: string;
  hours: number;
  /** Mã ảnh trên images.unsplash.com. */
  photo: string;
  description: string;
  tickets: Array<[name: string, price: number, quantity: number]>;
}

export const DEMO_EVENT_TEMPLATES: readonly DemoEventTemplate[] = [
  {
    title: 'Đại Nhạc Hội Sóng Biển Vũng Tàu', category: 'MUSIC', organizer: 'organizer',
    location: 'Quảng trường Tam Thắng, Phường Thắng Tam, Vũng Tàu', start: '18:30', hours: 4, photo: '1470229722913-7c0e2dbbafd3',
    description: 'Sân khấu ngoài trời sát biển với sáu nghệ sĩ trẻ và dàn nhạc sống.\n'
      + 'Trẻ em dưới 6 tuổi vào cửa miễn phí khi đi cùng người lớn.\nCó bãi giữ xe máy và ô tô cạnh quảng trường, mở từ 16:00.\n'
      + 'Nên mang áo khoác mỏng vì buổi tối gió biển khá mạnh.\nKhu ăn uống có hơn 20 quầy hải sản và đồ uống.',
    tickets: [['Vé Đứng', 250_000, 800], ['Vé Ghế Ngồi', 450_000, 300], ['VIP Gần Sân Khấu', 900_000, 100]],
  },
  {
    title: 'Đêm Rock Sinh Viên Hà Nội', category: 'MUSIC', organizer: 'organizer2',
    location: 'Nhà thi đấu Bách Khoa, Quận Hai Bà Trưng, Hà Nội', start: '19:00', hours: 3.5, photo: '1459749411175-04bf5292ceea',
    description: 'Năm ban nhạc sinh viên tranh tài cùng một khách mời bí mật.\n'
      + 'Khán giả từ 13 tuổi trở lên, dưới 16 tuổi cần người lớn đi cùng.\nGửi xe miễn phí trong sân trường, vào từ cổng Tạ Quang Bửu.\n'
      + 'Nên đi giày thể thao vì khu vực trước sân khấu chỉ có chỗ đứng.\nKhông mang chai thuỷ tinh vào nhà thi đấu.',
    tickets: [['Vé Sinh Viên', 80_000, 500], ['Vé Thường', 150_000, 400]],
  },
  {
    title: 'Đêm EDM Phố Biển Nha Trang', category: 'MUSIC', organizer: 'organizer3',
    location: 'Quảng trường 2 Tháng 4, Phường Lộc Thọ, Nha Trang', start: '20:00', hours: 4, photo: '1516450360452-9312f5e86fc7',
    description: 'Bốn DJ cùng dàn đèn laser và màn hình LED khổ lớn ngay bên bãi biển.\n'
      + 'Chỉ nhận khách từ 18 tuổi trở lên, vui lòng mang giấy tờ tuỳ thân.\nBãi giữ xe ở đường Trần Phú, cách cổng vào 200 m.\n'
      + 'Đồ uống bán tại quầy, không mang đồ ăn từ ngoài vào.',
    tickets: [['Vé Thường', 350_000, 600], ['Vé Fast Lane', 600_000, 200], ['Bàn VIP 6 Người', 6_000_000, 15]],
  },
  {
    title: 'Phòng Trà Bolero Tây Đô', category: 'MUSIC', organizer: 'organizer',
    location: 'Phòng trà Ninh Kiều, Quận Ninh Kiều, Cần Thơ', start: '20:00', hours: 2.5, photo: '1475721027785-f74eccf877e2',
    description: 'Đêm bolero ấm cúng với ban nhạc sống và phần hát theo yêu cầu của khán giả.\n'
      + 'Vé đã gồm một phần đồ uống, có thể gọi thêm món nhẹ tại bàn.\nCó chỗ gửi xe máy ngay trước cửa.\n'
      + 'Trang phục lịch sự, không mang dép lê.',
    tickets: [['Bàn Thường', 200_000, 80], ['Bàn Gần Sân Khấu', 350_000, 30]],
  },
  {
    title: 'Giải Đạp Xe Vòng Quanh Hồ Tây', category: 'SPORTS', organizer: 'organizer2',
    location: 'Vườn hoa Lý Tự Trọng, Quận Tây Hồ, Hà Nội', start: '06:00', hours: 4, photo: '1517649763962-0c623066013b',
    description: 'Hai cự ly 17 km và 34 km quanh Hồ Tây, có xe kỹ thuật theo đoàn.\n'
      + 'Người tham gia từ 15 tuổi trở lên, bắt buộc đội mũ bảo hiểm xe đạp.\nBan tổ chức cho thuê xe đạp, đăng ký trước 3 ngày.\n'
      + 'Có điểm giữ xe máy cho người đi cùng.\nMỗi vận động viên nhận nước uống, đồ ăn nhẹ và huy chương hoàn thành.',
    tickets: [['Cự Ly 17 km', 220_000, 300], ['Cự Ly 34 km', 320_000, 200]],
  },
  {
    title: 'Giải Bóng Rổ 3x3 Đường Phố Sài Gòn', category: 'SPORTS', organizer: 'organizer',
    location: 'Nhà thi đấu Phú Thọ, Quận 11, TP.HCM', start: '08:00', hours: 9, photo: '1546519638-68e109498ffc',
    description: 'Ba mươi hai đội tranh tài thể thức 3x3, có DJ và thi ném ba điểm cho khán giả.\n'
      + 'Khán giả mọi lứa tuổi, trẻ em dưới 10 tuổi miễn phí.\nGửi xe tại hầm nhà thi đấu.\n'
      + 'Vận động viên mang giày bóng rổ, áo thi đấu do ban tổ chức phát.\nCó căng tin bán đồ ăn và nước uống cả ngày.',
    tickets: [['Vé Khán Giả', 50_000, 600], ['Đăng Ký Đội 4 Người', 800_000, 32]],
  },
  {
    title: 'Hội Thảo Khởi Nghiệp Trẻ Miền Trung', category: 'CONFERENCE', organizer: 'organizer3',
    location: 'Cung Hội nghị Ariyana, Quận Ngũ Hành Sơn, Đà Nẵng', start: '08:30', hours: 8, photo: '1587825140708-dfaf72ae4b04',
    description: 'Mười diễn giả chia sẻ về gọi vốn, xây sản phẩm và tuyển đội ngũ đầu tiên.\n'
      + 'Buổi chiều có phần trình bày ý tưởng trước nhà đầu tư, đăng ký tại bàn lễ tân.\nVé gồm cơm trưa, trà và đồ ăn nhẹ giữa giờ.\n'
      + 'Trang phục công sở hoặc lịch sự.\nCó bãi đỗ xe ô tô và xe máy miễn phí.',
    tickets: [['Vé Sinh Viên', 150_000, 100], ['Vé Tiêu Chuẩn', 400_000, 250]],
  },
  {
    title: 'Ngày Hội Việc Làm Công Nghệ TP.HCM', category: 'CONFERENCE', organizer: 'organizer',
    location: 'Trung tâm Triển lãm SECC, Quận 7, TP.HCM', start: '09:00', hours: 8, photo: '1531058020387-3be344556be6',
    description: 'Hơn 60 công ty công nghệ tuyển thực tập sinh và nhân viên, phỏng vấn ngay tại gian hàng.\n'
      + 'Nên mang theo CV in sẵn và mặc trang phục lịch sự.\nCó góc sửa CV miễn phí cùng chuyên gia nhân sự.\n'
      + 'Bãi giữ xe trong khuôn viên trung tâm, khu ẩm thực ở sảnh B.',
    tickets: [['Vé Vào Cửa', 0, 1500], ['Vé Kèm Tư Vấn CV 1-1', 100_000, 80]],
  },
  {
    title: 'Diễn Đàn Du Lịch Bền Vững Quy Nhơn', category: 'CONFERENCE', organizer: 'organizer3',
    location: 'Trung tâm ICISE, Phường Ghềnh Ráng, Quy Nhơn', start: '08:00', hours: 7, photo: '1511578314322-379afb476865',
    description: 'Các khách sạn, công ty lữ hành và địa phương bàn cách làm du lịch ít rác thải.\n'
      + 'Có phiên dịch Việt - Anh trong mọi phiên thảo luận.\nVé gồm cơm trưa và xe đưa đón từ trung tâm thành phố.\n'
      + 'Trang phục lịch sự, giày thoải mái để tham quan bãi biển buổi chiều.',
    tickets: [['Vé Tham Dự', 300_000, 180], ['Vé Kèm Tour Chiều', 550_000, 60]],
  },
  {
    title: 'Workshop Nấu Ăn Món Huế', category: 'WORKSHOP', organizer: 'organizer4',
    location: 'Nhà vườn Thuỷ Biều, Phường Thuỷ Biều, Huế', start: '09:00', hours: 3.5, photo: '1556910103-1c02745aae4d',
    description: 'Tự tay làm bánh bèo, nem lụi và chè sen cùng đầu bếp người Huế.\n'
      + 'Trẻ em từ 8 tuổi trở lên tham gia được khi có người lớn đi cùng.\nNguyên liệu, tạp dề và dụng cụ đã chuẩn bị sẵn.\n'
      + 'Có chỗ gửi xe trong sân vườn.\nCuối buổi cả lớp cùng ăn trưa bằng món mình nấu, có lựa chọn chay.',
    tickets: [['Vé Một Người', 420_000, 20], ['Vé Gia Đình 3 Người', 1_100_000, 6]],
  },
  {
    title: 'Workshop Vẽ Màu Nước Cơ Bản', category: 'WORKSHOP', organizer: 'organizer2',
    location: 'Xưởng vẽ Phố Huế, Quận Hai Bà Trưng, Hà Nội', start: '14:00', hours: 3, photo: '1513364776144-60967b0f800f',
    description: 'Lớp nhỏ 16 người, học pha màu và hoàn thành một bức tĩnh vật mang về.\n'
      + 'Không cần biết vẽ, hoạ cụ có sẵn.\nPhù hợp với trẻ em từ 10 tuổi trở lên.\n'
      + 'Nên mặc quần áo tối màu vì màu nước có thể dây ra tay áo.\nGửi xe máy ở tầng một, không có chỗ đỗ ô tô.',
    tickets: [['Vé Kèm Hoạ Cụ', 350_000, 16]],
  },
  {
    title: 'Workshop Trồng Cây Trong Phố', category: 'WORKSHOP', organizer: 'organizer',
    location: 'Vườn ươm Thảo Điền, TP. Thủ Đức, TP.HCM', start: '08:30', hours: 2.5, photo: '1416879595882-3373a0480b5b',
    description: 'Hướng dẫn trộn đất, chọn cây hợp ban công và chăm cây khi đi vắng.\n'
      + 'Gia đình có trẻ em từ 5 tuổi trở lên tham gia được, trẻ em không cần mua vé riêng.\nMỗi người mang về hai chậu cây tự trồng.\n'
      + 'Nên đi giày kín mũi và mang nón vì có phần thực hành ngoài trời.\nCó bãi giữ xe miễn phí.',
    tickets: [['Vé Một Người', 180_000, 30]],
  },
  {
    title: 'Kịch Nói Người Giữ Đèn', category: 'THEATER', organizer: 'organizer2',
    location: 'Nhà hát Lớn Hải Phòng, Quận Hồng Bàng, Hải Phòng', start: '20:00', hours: 2, photo: '1507924538820-ede94a04019d',
    description: 'Câu chuyện về người gác hải đăng và ba lá thư chưa từng được gửi.\n'
      + 'Vở diễn hợp với khán giả từ 12 tuổi trở lên.\nCửa đóng khi vở diễn bắt đầu, vui lòng đến trước 20 phút.\n'
      + 'Trang phục lịch sự.\nGửi xe tại quảng trường Nhà hát, không mang đồ ăn vào khán phòng.',
    tickets: [['Ghế Tầng 2', 150_000, 150], ['Ghế Tầng 1', 280_000, 200], ['Hàng Ghế Đầu', 450_000, 30]],
  },
  {
    title: 'Nhạc Kịch Thiếu Nhi Khu Rừng Kỳ Diệu', category: 'THEATER', organizer: 'organizer2',
    location: 'Nhà hát Tuổi Trẻ, Quận Hai Bà Trưng, Hà Nội', start: '09:30', hours: 1.5, photo: '1489599849927-2ee91cede3ba',
    description: 'Vở nhạc kịch vui nhộn về chú sóc nhỏ đi tìm tiếng hát, có phần giao lưu với diễn viên.\n'
      + 'Dành cho trẻ em từ 3 đến 10 tuổi và gia đình.\nMỗi trẻ em cần có ít nhất một người lớn đi cùng.\n'
      + 'Có phòng thay tã và chỗ để xe đẩy.\nGửi xe tại sân nhà hát, quầy bắp nước mở trước giờ diễn.',
    tickets: [['Vé Trẻ Em', 120_000, 200], ['Vé Người Lớn', 160_000, 200], ['Combo Gia Đình 4 Người', 480_000, 50]],
  },
  {
    title: 'Triển Lãm Tranh Hoạ Sĩ Trẻ Sài Gòn', category: 'EXHIBITION', organizer: 'organizer',
    location: 'Nhà Văn hoá Thanh niên, Quận 1, TP.HCM', start: '09:00', hours: 11, photo: '1536924940846-227afb31e2a5',
    description: 'Tám mươi bức tranh sơn dầu và acrylic của các hoạ sĩ dưới 30 tuổi.\n'
      + 'Vào cửa tự do cho mọi lứa tuổi.\nĐược chụp ảnh nhưng không dùng đèn flash.\nCó bãi giữ xe máy ở cổng Phạm Ngọc Thạch.',
    tickets: [['Vé Tham Quan', 0, 1000], ['Vé Kèm Thuyết Minh', 60_000, 100]],
  },
  {
    title: 'Triển Lãm Mô Hình Lắp Ráp Đà Nẵng', category: 'EXHIBITION', organizer: 'organizer3',
    location: 'Trung tâm Hội chợ Triển lãm Đà Nẵng, Quận Cẩm Lệ, Đà Nẵng', start: '09:00', hours: 10, photo: '1587654780291-39c9404d746b',
    description: 'Hơn 200 mô hình lắp ráp, có cầu Rồng dài 6 mét làm từ 80.000 mảnh ghép.\n'
      + 'Khu chơi tự do cho trẻ em từ 3 tuổi trở lên, gia đình đi cùng được nghỉ ở khu ghế bên cạnh.\n'
      + 'Bãi đỗ xe rộng cho cả ô tô và xe máy.\nCó quầy đồ ăn nhẹ và nước uống.',
    tickets: [['Vé Trẻ Em', 50_000, 500], ['Vé Người Lớn', 90_000, 500]],
  },
  {
    title: 'Đêm Hội Phố Cổ Hội An', category: 'FESTIVAL', organizer: 'organizer3',
    location: 'Vườn tượng An Hội, Phường Minh An, Hội An', start: '18:00', hours: 4, photo: '1467810563316-b5476525c0f9',
    description: 'Thả đèn trên sông Hoài, bài chòi và biểu diễn nhạc cụ dân tộc quanh phố cổ.\n'
      + 'Phù hợp với gia đình và mọi lứa tuổi.\nPhố cổ là phố đi bộ, vui lòng gửi xe ở bãi xe Trần Hưng Đạo rồi đi bộ 5 phút.\n'
      + 'Khách mặc áo dài được tặng một đèn lồng nhỏ.\nVé kèm phiếu ăn thử cao lầu và bánh vạc.',
    tickets: [['Vé Vào Cửa', 80_000, 700], ['Vé Kèm Thả Đèn', 150_000, 300]],
  },
  {
    title: 'Ngày Hội Đồ Nướng Sài Gòn', category: 'FOOD', organizer: 'organizer',
    location: 'Công viên Bờ sông Sài Gòn, TP. Thủ Đức, TP.HCM', start: '16:00', hours: 6, photo: '1544025162-d76694265947',
    description: 'Ba mươi quầy nướng từ sườn, hải sản tới bắp nướng mỡ hành, kèm nhạc acoustic.\n'
      + 'Trẻ em dưới 1,2 m vào cửa miễn phí.\nCó bãi giữ xe máy, ô tô gửi ở hầm bên kia đường.\n'
      + 'Có quầy đồ ăn chay riêng, bếp nướng không dùng chung.\nNên mặc quần áo thoải mái vì khu bếp khá nóng.',
    tickets: [['Vé Vào Cửa', 40_000, 1000], ['Combo Ăn Thử 5 Món', 220_000, 300]],
  },
  {
    title: 'Bữa Tối Fine Dining Trên Đồi Đà Lạt', category: 'FOOD', organizer: 'organizer4',
    location: 'Biệt thự Trần Hưng Đạo, Phường 10, Đà Lạt', start: '18:30', hours: 3, photo: '1550966871-3ed3cdb5ed0c',
    description: 'Thực đơn bảy món từ rau củ và nông sản Đà Lạt, bếp trưởng giới thiệu từng món.\n'
      + 'Khách từ 12 tuổi trở lên.\nTrang phục trang trọng, không mặc quần short hoặc đi dép.\n'
      + 'Báo trước dị ứng hoặc ăn chay ít nhất 2 ngày.\nCó chỗ đỗ xe ô tô trong sân biệt thự.',
    tickets: [['Set 7 Món', 1_200_000, 40], ['Set 7 Món Kèm Rượu Vang', 1_800_000, 20]],
  },
  {
    title: 'Cắm Trại & Lửa Trại Hồ Tuyền Lâm', category: 'OTHER', organizer: 'organizer4',
    location: 'Khu du lịch Hồ Tuyền Lâm, Phường 4, Đà Lạt', start: '15:00', hours: 18, photo: '1478131143081-80f7f84ca84d',
    description: 'Một đêm bên hồ với lửa trại, nhạc guitar và chèo SUP buổi sáng.\n'
      + 'Trẻ em từ 6 tuổi trở lên tham gia được cùng gia đình.\nLều, túi ngủ và đèn đã có sẵn.\n'
      + 'Mang theo áo ấm, giày thể thao và thuốc cá nhân vì ban đêm khoảng 12 độ.\nVé gồm bữa tối nướng và bữa sáng, có bãi giữ xe qua đêm.',
    tickets: [['Vé Một Người', 650_000, 60], ['Lều Gia Đình 4 Người', 2_300_000, 12]],
  },
  {
    title: 'Yoga Bình Minh Trên Biển Phú Quốc', category: 'OTHER', organizer: 'organizer',
    location: 'Bãi Trường, Phường Dương Tơ, Phú Quốc', start: '05:30', hours: 2, photo: '1506126613408-eca07ce68773',
    description: 'Lớp yoga ngoài trời cho người mới, kết thúc bằng 15 phút thiền nghe sóng.\n'
      + 'Người tham gia từ 14 tuổi trở lên.\nMặc quần áo co giãn, đi chân trần, thảm tập có sẵn.\n'
      + 'Gửi xe miễn phí ở nhà hàng cạnh bãi biển.\nVé gồm nước dừa và bữa sáng nhẹ.',
    tickets: [['Vé Tham Gia', 0, 40], ['Vé Kèm Bữa Sáng', 150_000, 40]],
  },
];
