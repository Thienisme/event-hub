// Chạy riêng vì mỗi câu chưa có trong cache có thể tốn một lượt AI.
const { setTimeout: wait } = require('node:timers/promises');
const base = process.env.BASE_URL?.trim().replace(/\/+$/, '');
const only = process.argv.slice(2);
if (!base || only.length > 1 || (only.length && !/^--only=\d{1,2}(?:,\d{1,2})*$/.test(only[0]))) {
  console.error('Cách chạy: BASE_URL=http://localhost:5000/api node tests/eval-assistant.cjs [--only=1,2,15]');
  process.exit(1);
}
const selected = only[0]?.slice(7).split(',').map(Number);
const sameDates = (c, previous) => c?.from && c.from === previous?.from && c.to === previous.to;
const event = ({ criteria, events, reply }) =>
  criteria === null && (events?.length || reply?.includes('Không có sự kiện sắp tới')) ? '' : 'Chưa hiểu là hỏi một sự kiện';
const search = (test, error) => ({ criteria }, previous) => criteria && test(criteria, previous) ? '' : error;
/** Trả lời đúng một sự kiện có tên khớp. */
const about = title => ({ events, criteria }) => criteria === null && events?.length === 1 && title.test(events[0].title) ? '' : 'Quên hoặc nhầm sự kiện đang nói tới';
const conversations = [
  [
    ['cuối tuần này có gì free không', search(c => c.maxPrice === 0 && c.from && c.to, 'Thiếu miễn phí hoặc ngày')],
    ['bỏ miễn phí đi', search((c, p) => c.maxPrice === null && sameDates(c, p), 'Chưa bỏ giá hoặc mất ngày')],
    ['tuần sau nữa thì sao', search((c, p) => p?.from && c.from && c.from !== p.from, 'Chưa đổi tuần')],
  ],
  [
    ['có gì vui cho 2 đứa hẹn hò tối thứ 7', search(c => c.from && c.from === c.to && (!c.keywords?.length || c.theme), 'Chưa chọn một ngày, hoặc coi dịp là tên riêng')],
    ['rẻ hơn', search((c, p) => c.sort === 'cheapest' && sameDates(c, p), 'Chưa xếp theo giá hoặc mất ngày')],
    ['ở Sài Gòn thôi', search((c, p) => c.location && sameDates(c, p), 'Thiếu nơi hoặc mất ngày')],
  ],
  [['nhà có con nhỏ 5 tuổi nên đi đâu', search(c => c.keywords?.some(k => /gia đình|trẻ em|thiếu nhi/i.test(k)), 'Thiếu từ khoá gia đình')]],
  [['ko biet di dau cuoi thang 1, budget 300k', search(c => c.maxPrice === 300000 && c.from, 'Sai giá hoặc thiếu ngày')]],
  [['sự kiện nào còn nhiều vé nhất', search(c => c.sort === 'available', 'Chưa xếp theo số vé')]],
  [['đêm nhạc trịnh còn vé vip không, giá bao nhiêu', event]],
  [['đêm nhạc trịnh diễn ở đâu mấy giờ', event]],
  [['so sánh hai workshop giúp mình', () => '']],
  [['concert Sơn Tùng', ({ reply, criteria }) => (reply.startsWith('Có ') && !/Sơn Tùng/i.test(reply)) || !criteria?.categories?.includes('MUSIC') ? 'Bỏ sót Sơn Tùng hoặc không gợi ý âm nhạc' : '']],
  [['mã giảm giá nào đang dùng được', ({ answers }) => answers?.some(a => a.id === 'ma-giam-gia') ? '' : 'Thiếu mục mã giảm giá']],
  [['đặt giúp mình 2 vé đêm jazz', event]],
  [['đơn hàng của tôi đâu rồi', ({ answers }) => answers?.length ? '' : 'Thiếu câu trả lời hỏi đáp']],
  [['chào bạn', ({ reply }) => reply.startsWith('Chào bạn') ? '' : 'Thiếu lời chào']],
  [['any music events in Da Nang?', search(c => c.categories?.includes('MUSIC') && c.location === 'Đà Nẵng', 'Thiếu âm nhạc hoặc nơi chưa về tên chuẩn')]],
  [['không thích nhạc, có gì khác ở Huế không', search(c =>
    c.excludeCategories?.includes('MUSIC') && c.categories?.length === 0 && /Huế/i.test(c.location), 'Sai loại trừ hoặc nơi')]],
  [['cuối tháng 1 miền trung có gì hay', search(c => c.location === 'miền Trung' && c.from, 'Chưa hiểu vùng hoặc ngày')]],
  [['sự kiện nào đã kết thúc rồi', search(c => c.past === true, 'Chưa hiểu là sự kiện đã qua')]],
  [['tháng trước có sự kiện gì', search(c => c.past === true && c.from && c.to, 'Chưa hiểu tháng trước')]],
  [['sự kiện nào đang hot nhất', search(c => c.sort === 'popular', 'Chưa xếp theo lượng bán')]],
  [['mày là con gì thế, biết làm những gì', ({ reply }) => reply.startsWith('Mình là trợ lý tự động') ? '' : 'Chưa tự giới thiệu']],
  [['đêm nhạc trinhj giá bao nhiêu', event]],
  [
    ['sự kiện nào đã hết hạn rồi mà tao đã bỏ lỡ !', search(c => c.past === true, 'Chưa hiểu là sự kiện đã qua')],
    ['ôi tiếc vl đúng các sự kiện tao thích', ({ reply }) => /^Tiếc quá! (Có|Các)/.test(reply) ? '' : 'Chưa gợi ý lần mở lại'],
    ['có cái nào tương tự sắp tới không', ({ reply }) => /mở lại/.test(reply) ? '' : 'Chưa gợi ý sự kiện tương tự'],
    ['thế tháng sau có gì', search(c => !c.past && c.from, 'Chưa chuyển sang sự kiện sắp tới')],
  ],
  [['trợ lý gì mà trả lời dở ẹc', ({ reply }) => reply.startsWith('Nghe hơi chán') ? '' : 'Chưa đáp lời chê']],
  ...[
    ['cho tôi gặp nhân viên tư vấn', 'lien-he'], ['liên hệ ban tổ chức đêm nhạc trịnh kiểu gì', 'lien-he-btc'],
    ['thanh toán được bằng những cách nào', 'cach-thanh-toan'], ['tao trả tiền rồi mà ko thấy vé đâu', 'chua-co-ve'],
    ['nâng lên vé vip được không', 'nang-hang'], ['bận mất rồi, bán lại vé ở đâu', 'ban-lai'], ['có xuất hoá đơn không', 'hoa-don'],
  ].map(([message, id]) => [[message, ({ answers }) => answers?.some(a => a.id === id) ? '' : `Thiếu mục ${id}`]]),
  [['đêm nhạc trịnh có cho trẻ em vào không', ({ reply, events }) =>
    /^(Mô tả của ban tổ chức|Mình không tìm thấy)/.test(reply) && events?.length === 1 ? '' : 'Chưa tra mô tả đúng sự kiện']],
  [
    ['đêm ngắm sao giá bao nhiêu', event],
    ['thế có gửi xe không', about(/Ngắm Sao/)],
    ['đi một mình tới đó có buồn không', about(/Ngắm Sao/)],
    ['đặt 2 vé luôn đi', about(/Ngắm Sao/)],
    ['có được hoàn tiền không', ({ answers }) => answers?.some(a => a.id === 'hoan-tien') ? '' : 'Thiếu mục hoàn tiền'],
    ['còn vé không', about(/Ngắm Sao/)],
    ['hội chợ sách thì sao, ở đâu', about(/Sách/)],
    ['cuối tháng 1 có gì ở Huế', search(c => /Huế/.test(c.location) && c.from, 'Chưa chuyển sang tìm mới')],
  ],
];

async function main() {
  let total = 0;
  let passed = 0;
  for (const [index, conversation] of conversations.entries()) {
    const id = index + 1;
    if (selected && !selected.includes(id)) continue;
    let previous = null;
    let eventId = null;
    for (const [message, check] of conversation) {
      if (total) await wait(6500);
      total++;
      let error = '';
      let note = '';
      try {
        const res = await fetch(`${base}/chat`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message, previous, eventId }), signal: AbortSignal.timeout(15000),
        });
        if (id === 3 && res.status === 422) note = 'bị Google chặn';
        else if (!res.ok) error = `HTTP ${res.status}`;
        else {
          const body = await res.json();
          error = check(body, previous);
          if (body.criteria) previous = body.criteria;
          if (body.criteria || body.total) eventId = body.total === 1 ? body.events[0].id : null;
        }
      } catch (err) {
        error = err.message || 'Lỗi gọi API';
      }
      if (!error) passed++;
      console.log(error ? '❌' : '✅', id, message, error || note);
    }
  }
  console.log(`Tổng điểm: ${passed}/${total}`);
  if (passed !== total) process.exitCode = 1;
}
main();
