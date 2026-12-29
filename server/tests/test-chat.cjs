/** Cần server chạy AI_PROVIDER=mock, MySQL tạm và Redis. Phần Gemini dùng fetch giả, không gọi mạng. */
require('dotenv').config({ path: require('node:path').join(__dirname, '..', '.env') });
require('ts-node/register/transpile-only');
// Phần hạn mức chạy route ngay trong tiến trình test, nên đặt trần nhỏ và bộ đếm riêng trước khi nạp code.
process.env.RATE_LIMIT_PREFIX = `rlchat-${process.pid}-${Date.now()}:`;
process.env.AI_DAILY_LIMIT = '2';
const assert = require('node:assert/strict');
const express = require('express');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { FAQ_GROUPS } = require('../src/content/faq');
const { randomUUID } = require('node:crypto');
const prisma = require('../src/utils/prisma').default;
const groups = require('./organization-fixtures.cjs').organizationFixtures(prisma);
const { criteriaSchema, keywordCriteria, thisWeekend, understandQuestion, understandByKeywords, locationNames, relaxCriteria,
  criteriaFilters, withoutFilter, describeCriteria, describeNoMatch, describeMissingName, matchEventsByName, smallTalkReply, quoteDescription, isClearAgain, readFollowUp } = require('../src/utils/eventAssistant');

const { answerKey, rememberAnswer } = require('../src/utils/assistantCache');
const { redisClient, cacheClient } = require('../src/config/redis');
const chatRoutes = require('../src/routes/chat.routes').default;

const API = process.env.BASE_URL || 'http://localhost:5000/api';
const stamp = `${Date.now()}-${process.pid}`;
let user, organizationId;
let passed = 0;
const check = (name, run) => Promise.resolve(run()).then(() => { passed++; console.log(`  ✅ ${name}`); });
const ask = body => post('/chat', body);
const removeFilter = body => post('/chat/filters', body);
async function post(route, body) {
  const res = await fetch(`${API}${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function unitTests() {
  await check('cuối tuần tính đúng cho ngày thường, thứ bảy và chủ nhật', () => {
    assert.deepEqual(thisWeekend('2026-12-23'), { from: '2026-12-26', to: '2026-12-27' });
    assert.deepEqual(thisWeekend('2026-12-26'), { from: '2026-12-26', to: '2026-12-27' });
    assert.deepEqual(thisWeekend('2026-12-27'), { from: '2026-12-27', to: '2026-12-27' });
  });
  await check('bản từ khoá đọc được loại, nơi, ngày, giá', () => {
    const found = keywordCriteria('Cuối tuần này ở Đà Nẵng có lễ hội nào dưới 500k?', '2026-12-23');
    assert.deepEqual(found, {
      categories: ['FESTIVAL'], excludeCategories: [], keywords: [], theme: false, location: 'Đà Nẵng', from: '2026-12-26', to: '2026-12-27',
      minPrice: null, maxPrice: 500000, sort: 'soonest', past: false,
    });
    assert.equal(keywordCriteria('triển lãm dưới 1,5 triệu', '2026-12-23').maxPrice, 1500000);
    assert.equal(keywordCriteria('triển lãm dưới 500.000đ', '2026-12-23').maxPrice, 500000);
    assert.equal(keywordCriteria('viết hộ tôi bài thơ', '2026-12-23'), null);
  });
  await check('bản từ khoá phân biệt tuần này, tuần sau, tháng này, tháng sau', () => {
    const range = (text, today) => { const { from, to } = keywordCriteria(text, today); return [from, to]; };
    assert.deepEqual(range('cuối tuần sau có gì', '2026-12-26'), ['2027-01-02', '2027-01-03']);
    assert.deepEqual(range('cuối tuần sau có gì', '2026-12-27'), ['2027-01-02', '2027-01-03']);
    assert.deepEqual(range('tuần này có gì', '2026-12-23'), ['2026-12-23', '2026-12-27']);
    assert.deepEqual(range('tuần sau có gì', '2026-12-23'), ['2026-12-28', '2027-01-03']);
    assert.deepEqual(range('tháng này có gì', '2026-12-23'), ['2026-12-23', '2026-12-31']);
    assert.deepEqual(range('tháng sau có gì', '2026-12-23'), ['2027-01-01', '2027-01-31']);
    assert.deepEqual(range('tháng sau có gì', '2027-01-31'), ['2027-02-01', '2027-02-28']);
  });
  await check('khoá nhớ câu trùng: bỏ qua hoa thường và dấu hỏi, phân biệt ngày và ngữ cảnh, không lộ câu hỏi', () => {
    const key = answerKey('Cuối tuần này có gì?', null, '2026-12-26');
    assert.equal(key, answerKey('  cuối  tuần này CÓ GÌ ', null, '2026-12-26'));
    assert.notEqual(key, answerKey('Cuối tuần này có gì?', null, '2026-12-27'));
    assert.notEqual(key, answerKey('Cuối tuần này có gì?', criteriaSchema.parse({ location: 'Huế' }), '2026-12-26'));
    assert.match(key, /^chat:answer:[0-9a-f]{64}$/);
  });
  await check('TP.HCM khớp mọi cách viết, nơi khác giữ nguyên', () => {
    for (const name of ['TP.HCM', 'Sài Gòn', 'Thành phố Hồ Chí Minh', 'hcm']) assert.ok(locationNames(name).length > 1, name);
    assert.deepEqual(locationNames('Huế'), ['Huế']);
    assert.deepEqual(locationNames('Đà Nẵng'), ['Đà Nẵng']);
    assert.deepEqual(locationNames('Dak Lak'), ['Dak Lak', 'đak Lak']);
  });
  await check('tên thành phố không dấu hoặc viết liền đổi về tên chuẩn', () => {
    const place = location => criteriaSchema.parse({ location }).location;
    for (const name of ['Da Nang', 'da nang', 'Danang', 'Da Nang City']) assert.equal(place(name), 'Đà Nẵng', name);
    assert.deepEqual(['Dalat', 'Hanoi', 'Hue', 'Saigon', 'Sài Gòn', 'Dak Lak', 'Nhà hát Lớn', 'city', '', null].map(place),
      ['Đà Lạt', 'Hà Nội', 'Huế', 'TP.HCM', 'Sài Gòn', 'Dak Lak', 'Nhà hát Lớn', 'city', null, null]);
  });
  await check('tiêu chí đảo khoảng ngược, từ chối ngày và danh mục sai', () => {
    const value = criteriaSchema.parse({ from: '2027-01-05', to: '2027-01-01', minPrice: 9, maxPrice: 1 });
    assert.deepEqual([value.from, value.to, value.minPrice, value.maxPrice], ['2027-01-01', '2027-01-05', 1, 9]);
    assert.equal(criteriaSchema.safeParse({ from: '2027-02-30' }).success, false);
    assert.equal(criteriaSchema.safeParse({ categories: ['HACK'] }).success, false);
  });
  await check('hỏi đáp: hai bản giống nhau, mã không trùng, từ khoá không dấu', () => {
    const read = side => readFileSync(path.join(__dirname, '..', '..', side, 'src/content/faq.ts'), 'utf8');
    assert.equal(read('client'), read('server'), 'Chép server/src/content/faq.ts sang client/src/content/faq.ts');
    const items = FAQ_GROUPS.flatMap(group => group.questions);
    const ids = [...FAQ_GROUPS, ...items].map(item => item.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const item of items) for (const keyword of item.keywords) assert.match(keyword, /^[a-z0-9 ]+$/, item.id);
  });
  await check('từ khoá phân biệt câu hỏi quy định với câu tìm sự kiện', () => {
    const kind = text => { const found = understandByKeywords(text, '2026-12-23'); return found.faq?.[0] ?? found.kind; };
    assert.deepEqual(
      ['Có được hoàn tiền không?', 'quên mật khẩu', 'chuyển vé cho bạn', 'sự kiện bị huỷ thì sao', 'hết vé thì sao', 'mua vé như thế nào'].map(kind),
      ['hoan-tien', 'quen-mat-khau', 'chuyen-ve', 'hoan-tien', 'het-ve', 'dat-ve']);
    for (const text of ['lễ hội miễn phí ở Huế', 'cuối tuần này có gì', 'vé hoà nhạc dưới 500k', 'Sự kiện miễn phí ở Sài Gòn', 'Lễ hội sắp tới']) assert.equal(kind(text), 'search', text);
    assert.equal(kind('viết hộ tôi bài thơ'), 'other');
  });
  await check('nới giá, ngày rồi từ khoá; không bỏ từ khoá khi chẳng còn điều kiện nào', () => {
    const dropped = value => relaxCriteria(criteriaSchema.parse(value)).map(item => item.offer);
    assert.deepEqual(dropped({ keywords: ['trẻ em'], from: '2027-01-02', maxPrice: 1 }), [
      'Các sự kiện ở mức giá khác:', 'Các sự kiện vào ngày khác:', 'Các sự kiện ở ngày và mức giá khác:', 'Các sự kiện khác trong thời gian này:']);
    // Dịp hoặc đối tượng: giữ ngày khách rảnh, bỏ từ khoá trước.
    assert.deepEqual(dropped({ keywords: ['hẹn hò'], theme: true, from: '2027-01-02' }), ['Các sự kiện khác trong thời gian này:', 'Các sự kiện vào ngày khác:']);
    assert.deepEqual(dropped({ maxPrice: 0 }), ['Các sự kiện có phí:']);
    assert.deepEqual(dropped({ keywords: ['trẻ em'] }), []);
    assert.deepEqual(dropped({ keywords: ['nhạc'], categories: ['MUSIC'], location: 'Huế' }), []);
    assert.deepEqual(relaxCriteria(criteriaSchema.parse({ keywords: ['trẻ em'], location: 'Huế' }))[0].criteria,
      criteriaSchema.parse({ location: 'Huế' }));
  });
  await check('loại trừ, bỏ lọc và ưu tiên loại được chọn', () => {
    const value = criteriaSchema.parse({ categories: ['FOOD'], excludeCategories: ['MUSIC', 'SPORTS', 'FOOD'] });
    assert.deepEqual(value.excludeCategories, ['MUSIC', 'SPORTS']);
    assert.deepEqual(criteriaFilters(value)[1], { key: 'exclude', label: 'trừ Âm nhạc, Thể thao' });
    assert.equal(describeNoMatch(value), 'Không có sự kiện nào thuộc loại Ẩm thực ngoài loại Âm nhạc, Thể thao.');
    assert.deepEqual(withoutFilter(value, 'exclude'), criteriaSchema.parse({ categories: ['FOOD'] }));
  });
  await check('còn nhiều vé nhất không cần điều kiện khác', () => {
    const value = keywordCriteria('còn nhiều vé nhất', '2026-12-23');
    assert.equal(value.sort, 'available');
    assert.deepEqual(criteriaFilters(value), [{ key: 'sort', label: 'còn nhiều vé nhất trước' }]);
    assert.equal(withoutFilter(value, 'sort').sort, 'soonest');
  });
  await check('tên khớp theo từ nguyên vẹn, lấy nhóm điểm cao nhất và đủ nửa số từ', () => {
    const rows = ['Đêm Đàn Jazz', 'Jazz Huế', 'Đàn tranh'].map(title => ({ title }));
    assert.deepEqual(matchEventsByName('show DAN-jazz', rows), [rows[0]]);
    assert.deepEqual(matchEventsByName('đêm jazz', rows), rows.slice(0, 2));
    assert.deepEqual(matchEventsByName('an', rows), []);
    assert.deepEqual(matchEventsByName('jazz xanh tím', rows), []);
    assert.deepEqual(matchEventsByName('đêm', rows), [rows[0]]);
    assert.deepEqual(matchEventsByName('đêm nhạc trịnh', [{ title: 'Đêm Nhạc Jazz' }]), []);
  });
  await check('tên gõ sai vẫn đoán được, từ ngắn hoặc khác hẳn thì không', () => {
    const rows = ['Đêm Nhạc Trịnh', 'Lần Hẹn Hò Acoustic', 'Triển Lãm Lan'].map(title => ({ title }));
    const guess = name => matchEventsByName(name, rows, { typo: true }).map(row => row.title);
    assert.deepEqual(matchEventsByName('đêm nhạc trinhj', rows), []);
    for (const name of ['đêm nhạc trinhj', 'nhạc trnih', 'nhac trnh']) assert.deepEqual(guess(name), ['Đêm Nhạc Trịnh'], name);
    assert.deepEqual(guess('acuostik'), ['Lần Hẹn Hò Acoustic']);
    for (const name of ['lat', 'đêm rock', 'kịch câm']) assert.deepEqual(guess(name), [], name);
    assert.deepEqual(matchEventsByName('acoustic mùa đông', rows, { full: true }), []);
  });
  await check('hiểu sự kiện đã qua và bán chạy khi dùng từ khoá', () => {
    const read = text => keywordCriteria(text, '2026-12-28');
    assert.equal(read('sự kiện nào đã kết thúc rồi').past, true);
    assert.deepEqual([read('tháng trước có gì').from, read('tháng trước có gì').to], ['2026-11-01', '2026-11-30']);
    assert.deepEqual([read('tuần trước có gì').from, read('tuần trước có gì').to], ['2026-12-21', '2026-12-27']);
    assert.equal(read('sự kiện nào hot nhất').sort, 'popular');
    assert.equal(read('sự kiện ở Huế').past, false);
    const past = criteriaSchema.parse({ past: true, from: '2026-11-01', to: '2026-11-30' });
    assert.deepEqual(criteriaFilters(past).map(item => item.key), ['past', 'dates']);
    assert.deepEqual(withoutFilter(past, 'past'), criteriaSchema.parse({}));
    assert.equal(describeNoMatch(criteriaSchema.parse({ past: true, location: 'Huế' })), 'Không có sự kiện nào đã kết thúc ở Huế.');
  });
  await check('từ khoá: nhiều cách nói về sự kiện đã qua, câu không hiểu hết thì đánh dấu', () => {
    const read = text => understandByKeywords(text, '2026-12-28');
    for (const text of ['sự kiện nào đã hết hạn rồi mà tao đã bỏ lỡ !', 'tao lỡ mất sự kiện nào rồi', 'những sự kiện cũ', 'sự kiện nào xong rồi', 'sự kiện nào kết thúc rồi'])
      assert.equal(read(text).criteria?.past, true, text);
    for (const text of ['sự kiện nào sắp hết hạn', 'không bỏ lỡ sự kiện nào', 'sự kiện cụ thể', 'sự kiện chưa kết thúc'])
      assert.ok(!read(text).criteria?.past, text);
    for (const text of ['có sự kiện nào không', 'xem tất cả sự kiện sắp tới', 'sự kiện ở Huế', 'sự kiện nào hot nhất']) assert.equal(read(text).unsure, undefined, text);
    for (const text of ['sự kiện có máy lạnh', 'sự kiện nào hợp với người già']) assert.equal(read(text).unsure, true, text);
  });
  await check('tiếc sự kiện đã qua, khen, chê thì đáp đúng ý', () => {
    const past = criteriaSchema.parse({ past: true });
    const kind = (text, previous = past) => understandByKeywords(text, '2026-12-28', previous).kind;
    for (const text of ['ôi tiếc vl đúng các sự kiện tao thích', 'bao giờ tổ chức lại', 'có cái nào tương tự sắp tới không']) assert.equal(kind(text), 'again', text);
    assert.notEqual(kind('sự kiện có tiệc tối'), 'again');
    assert.notEqual(kind('ôi tiếc quá các sự kiện', null), 'again');
    for (const text of ['chán thế', 'ôi buồn quá', 'tệ vl']) assert.match(smallTalkReply(text) ?? '', /^Nghe hơi chán/, text);
    for (const text of ['hay quá', 'tuyệt vời', 'xịn đấy']) assert.match(smallTalkReply(text) ?? '', /^Vui quá/, text);
    for (const text of ['có gì hay', 'buồn quá có gì chơi không', 'tiếc quá']) assert.equal(smallTalkReply(text), null, text);
  });
  await check('từ khoá nhận ra Vũng Tàu, Hội An, Quy Nhơn, Phú Quốc', () => {
    for (const [text, place] of [['vũng tàu có sự kiện gì', 'Vũng Tàu'], ['lễ hội ở hội an', 'Hội An'], ['sự kiện Quy Nhon', 'Quy Nhơn'], ['phú quốc có sự kiện gì', 'Phú Quốc']])
      assert.equal(keywordCriteria(text, '2026-12-29')?.location, place, text);
    assert.equal(keywordCriteria('cho hỏi ăn uống ở sự kiện', '2026-12-29')?.location, null);
    assert.equal(keywordCriteria('lễ hội ẩm thực', '2026-12-29')?.location, null);
  });
  await check('câu tiếc rõ ràng thì không cần AI, câu có thêm ý thì để AI đọc', () => {
    const past = criteriaSchema.parse({ past: true });
    for (const text of ['ôi tiếc vl đúng các sự kiện tao thích', 'tiếc ghê', 'ôi tiếc quá toàn cái mình thích', 'bao giờ tổ chức lại', 'có cái nào tương tự sắp tới không'])
      assert.equal(isClearAgain(text, past), true, text);
    for (const text of ['tiếc quá, ở Huế có không', 'có cái nào tương tự ở Huế không', 'đêm jazz bao giờ mở lại', 'tiếc quá đêm jazz còn vé không', 'sự kiện có tiệc tối', 'tháng sau có gì'])
      assert.equal(isClearAgain(text, past), false, text);
    assert.equal(isClearAgain('tiếc ghê', criteriaSchema.parse({})), false);
    assert.equal(isClearAgain('tiếc ghê', null), false);
  });
  await check('hỏi tiếp về sự kiện vừa xem: câu rõ ràng không cần AI, câu có tên hay điều kiện khác thì để AI đọc', () => {
    const jazz = { title: 'Đêm Jazz', ended: false };
    for (const [text, details] of [
      ['còn vé không', []], ['giá bao nhiêu', []], ['còn bao nhiêu vé', []], ['ở đâu thế', []], ['mấy giờ bắt đầu', []],
      ['sự kiện đó còn vé vip không', []], ['thế có gửi xe không', ['gửi xe']], ['trẻ em vào được không', ['trẻ em']], ['nên mặc gì', ['trang phục']],
    ]) assert.deepEqual(readFollowUp(text, jazz), { kind: 'event', name: 'Đêm Jazz', categories: [], details, same: true }, text);
    for (const text of ['sự kiện nào còn vé', 'vé của tôi ở đâu', 'đêm trịnh còn vé không', 'ở Huế còn vé không', 'cuối tuần có gì',
      'giá rẻ nhất', 'có hoàn tiền không', 'cho trẻ em thì có gì', 'được mua bao nhiêu vé', 'workshop giá bao nhiêu', 'không'])
      assert.equal(readFollowUp(text, jazz), null, text);
    assert.equal(readFollowUp('còn vé không', null), null);
    assert.equal(isClearAgain('bao giờ tổ chức lại', null, { ...jazz, ended: true }), true);
    assert.equal(isClearAgain('bao giờ tổ chức lại', criteriaSchema.parse({ past: true }), jazz), false);
    assert.notEqual(answerKey('có đông không', null, '2026-12-29', jazz), answerKey('có đông không', null, '2026-12-29'));
  });
  await check('trích mô tả theo từ cùng chủ đề khi không có đúng từ khách hỏi', () => {
    const text = 'Ngắm sao trên đồi.\nVui lòng mang theo áo khoác ấm và giày thể thao. Có bãi giữ xe máy.\nMặc dù trời lạnh vẫn rất vui.';
    assert.deepEqual(quoteDescription(text, ['trang phục', 'quần áo']), ['Vui lòng mang theo áo khoác ấm và giày thể thao.']);
    assert.deepEqual(quoteDescription(text, ['gửi xe']), ['Có bãi giữ xe máy.']);
    assert.deepEqual(quoteDescription(text, ['trẻ em']), []);
    assert.deepEqual(quoteDescription(text, ['xe lăn']), []);
    assert.deepEqual(quoteDescription('Trang phục trắng. Tặng nón lá.', ['trang phục']), ['Trang phục trắng.']);
  });
  await check('câu khách hay hỏi ra đúng mục hỏi đáp', () => {
    for (const [text, id] of [
      ['cho tôi gặp nhân viên tư vấn', 'lien-he'], ['liên hệ ban tổ chức đêm nhạc trịnh kiểu gì', 'lien-he-btc'],
      ['thanh toán được bằng những cách nào', 'cach-thanh-toan'], ['thanh toán rồi mà chưa có vé', 'chua-co-ve'],
      ['nâng lên vé vip được không', 'nang-hang'], ['tôi muốn bán lại vé', 'ban-lai'], ['có xuất hoá đơn không', 'hoa-don'],
      ['có lộ thông tin cá nhân không', 'rieng-tu'], ['có chỗ gửi xe không', 'quy-dinh-rieng'],
      ['thanh toán có trừ tiền thật không', 'tru-tien-that'], ['chuyển vé cho bạn', 'chuyen-ve'],
    ]) assert.deepEqual(understandByKeywords(text, '2026-12-28').faq, [id], text);
    for (const text of ['sự kiện cho trẻ em vào cuối tuần', 'sự kiện cho nhân viên văn phòng']) assert.equal(understandByKeywords(text, '2026-12-28').kind, 'search', text);
  });
  await check('trích nguyên văn câu trong mô tả, không nhắc tới thì rỗng', () => {
    const text = 'Hội chợ miễn phí. Gia đình và bạn đọc mọi lứa tuổi.\nMang theo áo khoác!';
    assert.deepEqual(quoteDescription(text, ['trẻ em', 'gia đình']), ['Gia đình và bạn đọc mọi lứa tuổi.']);
    assert.deepEqual(quoteDescription(text, ['áo khoác', 'miễn phí']), ['Hội chợ miễn phí.', 'Mang theo áo khoác!']);
    assert.deepEqual([quoteDescription(text, ['gửi xe']), quoteDescription(null, ['gửi xe']), quoteDescription(text, [])], [[], [], []]);
    assert.equal(quoteDescription(`gia đình ${'a'.repeat(400)}`, ['gia đình'])[0].length, 300);
  });
  await check('hỏi trợ lý là ai, giúp được gì thì tự giới thiệu', () => {
    for (const text of ['bạn là ai', 'Bạn là ai vậy?', 'em tên gì', 'bạn là robot à', 'bạn giúp gì cho tôi', 'bạn giúp gì được cho tôi', 'bạn có thể làm gì', 'xin chào, bạn là ai'])
      assert.match(smallTalkReply(text) ?? '', /^Mình là trợ lý tự động/, text);
    for (const text of ['bạn có thể tìm lễ hội ở Huế không', 'em có thể làm gì ở Đà Nẵng', 'bạn giúp tôi đặt vé đêm jazz', 'ai được tạo sự kiện'])
      assert.equal(smallTalkReply(text), null, text);
  });
  await check('bỏ từng điều kiện, các điều kiện khác giữ nguyên', () => {
    let value = criteriaSchema.parse({
      categories: ['MUSIC'], keywords: ['trịnh'], location: 'Huế', from: '2027-01-02', to: '2027-01-03', maxPrice: 0, sort: 'cheapest',
    });
    const keys = () => criteriaFilters(value).map(item => item.key);
    assert.deepEqual(criteriaFilters(value).map(item => item.label),
      ['Âm nhạc hoặc nhắc tới “trịnh”', 'Huế', '02/01/2027 – 03/01/2027', 'miễn phí', 'rẻ nhất trước']);
    assert.equal(describeCriteria(value), 'Âm nhạc hoặc nhắc tới “trịnh” · Huế · 02/01/2027 – 03/01/2027 · miễn phí');
    for (const key of ['topic', 'location', 'dates', 'price', 'sort']) {
      const before = keys();
      value = withoutFilter(value, key);
      assert.deepEqual(keys(), before.filter(item => item !== key));
    }
    assert.deepEqual(value, criteriaSchema.parse({}));
    assert.equal(describeCriteria(criteriaSchema.parse({ categories: ['MUSIC'], keywords: ['nhạc'] })), 'Âm nhạc');
    assert.equal(describeCriteria(criteriaSchema.parse({ keywords: ['gia đình', 'trẻ em'] })), 'nhắc tới “gia đình” hoặc “trẻ em”');
  });
  await check('không có kết quả thì nhắc lại đúng điều khách tìm', () => {
    const say = value => describeNoMatch(criteriaSchema.parse(value));
    assert.equal(say({ maxPrice: 0, from: '2027-01-02', to: '2027-01-03' }), 'Không có sự kiện nào miễn phí từ 02/01/2027 đến 03/01/2027.');
    assert.equal(say({ categories: ['FESTIVAL'], location: 'Huế', maxPrice: 50000 }), 'Không có sự kiện nào thuộc loại Lễ hội giá tối đa 50.000 đ ở Huế.');
    assert.equal(say({ keywords: ['trẻ em'] }), 'Không có sự kiện nào nhắc tới “trẻ em”.');
    assert.equal(say({ categories: ['MUSIC'], keywords: ['nhạc'] }), 'Không có sự kiện nào thuộc loại Âm nhạc.');
    assert.equal(say({}), 'Hiện chưa có sự kiện nào sắp diễn ra.');
  });
  await check('nói rõ khi không sự kiện nào mang tên khách hỏi', () => {
    const say = (value, titles) => describeMissingName(criteriaSchema.parse(value), titles.map(title => ({ title, description: null })));
    assert.equal(say({ categories: ['MUSIC'], keywords: ['Sơn Tùng'] }, ['Đêm Jazz']),
      'Không có sự kiện nào nhắc tới “Sơn Tùng”. Các sự kiện khác thuộc loại Âm nhạc:');
    assert.equal(say({ categories: ['MUSIC'], keywords: ['trịnh'], location: 'Hà Nội' }, ['Đêm Jazz']),
      'Không có sự kiện nào nhắc tới “trịnh” ở Hà Nội. Các sự kiện khác thuộc loại Âm nhạc:');
    assert.equal(say({ categories: ['MUSIC'], keywords: ['trịnh'] }, ['Đêm Jazz', 'Đêm Nhạc Trịnh']),
      'Có 1 sự kiện nhắc tới “trịnh”, cùng 1 sự kiện khác thuộc loại Âm nhạc.');
    assert.equal(describeMissingName(criteriaSchema.parse({ categories: ['MUSIC'], keywords: ['trinh'] }),
      [{ title: 'Acoustic', description: 'Nhạc Trịnh' }]), '');
    assert.match(describeMissingName(criteriaSchema.parse({ categories: ['MUSIC'], keywords: ['Trịnh'] }),
      [{ title: 'Acoustic', description: 'Chương trình đặc biệt' }]), /^Không có sự kiện nào nhắc tới “Trịnh”/);
    for (const word of ['nhạc', 'âm nhạc', 'concert']) assert.equal(say({ categories: ['MUSIC'], keywords: [word] }, ['Acoustic']), '', word);
    assert.equal(say({ keywords: ['trẻ em'] }, []), '');
  });
  await check('câu chỉ chào hoặc cảm ơn được đáp ngay, câu có yêu cầu thì không', () => {
    for (const text of ['Chào bạn', 'xin chào!', 'hello', 'Hi shop', 'Cảm ơn nhiều nhé', 'thank you']) assert.ok(smallTalkReply(text), text);
    for (const text of ['chào, có lễ hội nào không', 'hi vọng có vé', 'Lễ hội chào năm mới', 'ảo thuật']) assert.equal(smallTalkReply(text), null, text);
  });
}

async function geminiTests() {
  const saved = { fetch: global.fetch, error: console.error, provider: process.env.AI_PROVIDER, key: process.env.GEMINI_API_KEY };
  delete process.env.AI_PROVIDER;
  process.env.GEMINI_API_KEY = 'khoa-gia';
  const logs = [];
  console.error = (...args) => logs.push(args.join(' '));
  const result = { intent: 'search', categories: ['MUSIC'], keywords: ['nhạc'], location: 'Huế', from: null, to: null, minPrice: null, maxPrice: 200000, sort: 'soonest' };
  const reply = value => new Response(JSON.stringify({ status: 'completed', steps: [
    { type: 'thought' },
    { type: 'model_output', content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }] },
  ] }));
  const unavailable = error => error.statusCode === 503 && error.details.code === 'ASSISTANT_UNAVAILABLE';
  try {
    await check('gọi Gemini đúng định dạng và tắt lưu trữ', async () => {
      let sent;
      global.fetch = async (url, init) => { sent = { url, init, body: JSON.parse(init.body) }; return reply(result); };
      const previous = criteriaSchema.parse({ location: 'Huế' });
      const criteria = criteriaSchema.parse(result);
      assert.deepEqual(await understandQuestion('nhạc rẻ hơn 200k', previous), { kind: 'search', criteria });
      assert.equal(sent.init.headers['x-goog-api-key'], 'khoa-gia');
      assert.ok(!sent.url.includes('khoa-gia'));
      assert.equal(sent.body.store, false);
      assert.match(sent.body.input, /nhạc rẻ hơn 200k/);
      assert.match(sent.body.input, /"location":"Huế"/);
    });
    await check('hỏi sự kiện cụ thể, thiếu tên hợp lệ thì tìm theo tiêu chí', async () => {
      const event = { ...result, intent: 'event' };
      global.fetch = async () => reply({ ...event, eventName: ' Đêm Jazz ' });
      assert.deepEqual(await understandQuestion('Đêm Jazz còn vé?', null), { kind: 'event', name: 'Đêm Jazz', categories: ['MUSIC'], details: [] });
      global.fetch = async () => reply({ ...event, eventName: 'Đêm Jazz', details: ['trẻ em', 'gia đình'] });
      assert.deepEqual((await understandQuestion('Đêm Jazz trẻ em vào được không', null)).details, ['trẻ em', 'gia đình']);
      for (const eventName of [undefined, null, ' ', 'x', 'a'.repeat(101), 42]) {
        global.fetch = async () => reply({ ...event, eventName });
        assert.deepEqual(await understandQuestion('còn vé?', null), { kind: 'search', criteria: criteriaSchema.parse(result) });
      }
    });
    await check('AI nhận ra câu hỏi tiếp về sự kiện vừa xem, tên khác thì không gán nhầm', async () => {
      const focus = { title: 'Đêm Jazz Sông Hàn', ended: false };
      const event = { ...result, intent: 'event', eventName: null, sameEvent: true, details: ['đông'] };
      let input;
      global.fetch = async (_url, init) => { input = JSON.parse(init.body).input; return reply(event); };
      const same = { kind: 'event', name: focus.title, categories: [], details: ['đông'], same: true };
      assert.deepEqual(await understandQuestion('chỗ đó có đông lắm không', null, focus), same);
      assert.match(input, /Sự kiện vừa xem: "Đêm Jazz Sông Hàn"/);
      global.fetch = async () => reply({ ...event, eventName: 'đêm jazz sông hàn' });
      assert.deepEqual(await understandQuestion('đêm jazz sông hàn đông không', null, focus), same);
      global.fetch = async () => reply({ ...event, eventName: 'Đêm Trịnh' });
      assert.equal((await understandQuestion('thế đêm trịnh', null, focus)).same, undefined);
      // Không có sự kiện nào vừa xem mà AI vẫn báo true thì bỏ qua.
      global.fetch = async () => reply(event);
      assert.equal((await understandQuestion('có đông không', null)).kind, 'search');
    });
    await check('câu hỏi quy định chỉ nhận mã có trong tài liệu', async () => {
      global.fetch = async () => reply({ ...result, intent: 'help', faq: ['hoan-tien', 'bia-ra', 'hoan-tien'] });
      assert.deepEqual(await understandQuestion('hoàn tiền sao', null), { kind: 'help', faq: ['hoan-tien'] });
    });
    await check('câu lạc đề trả other', async () => {
      global.fetch = async () => reply({ ...result, intent: 'other' });
      assert.deepEqual(await understandQuestion('thời tiết hôm nay', null), { kind: 'other' });
    });
    await check('Google chặn nội dung thì mời hỏi cách khác, không báo hết lượt', async () => {
      global.fetch = async () => new Response(JSON.stringify({ error: { code: 'prohibited_content', message: 'x' } }), { status: 400 });
      await assert.rejects(understandQuestion('câu hỏi bí mật', null),
        error => error.statusCode === 422 && error.details.code === 'ASSISTANT_REJECTED');
      assert.equal(logs.length, 0);
    });
    await check('Gemini lỗi tạm thời thì thử lại và trả lời bình thường', async () => {
      for (const failure of [async () => new Response('{}', { status: 503 }), async () => { throw new TypeError('fetch failed'); }]) {
        let calls = 0;
        global.fetch = async () => (++calls === 1 ? failure() : reply(result));
        assert.equal((await understandQuestion('nhạc ở Huế', null)).kind, 'search');
        assert.equal(calls, 2);
      }
      assert.equal(logs.length, 0);
    });
    await check('Gemini hết lượt, trả sai hoặc mất mạng đều thành 503, không lộ câu hỏi', async () => {
      const failures = [
        async () => new Response('{}', { status: 429 }),
        async () => new Response('không phải json', { status: 500 }),
        async () => reply('không phải json'),
        async () => reply({ ...result, categories: ['HACK'] }),
        async () => new Response('{}'),
        async () => { throw new TypeError('fetch failed'); },
      ];
      // Chỉ lỗi 5xx và rớt mạng được gọi lại, đúng một lần.
      const expectedCalls = [1, 2, 1, 1, 1, 2];
      for (const [index, failure] of failures.entries()) {
        let calls = 0;
        global.fetch = () => { calls++; return failure(); };
        await assert.rejects(understandQuestion('câu hỏi bí mật', null), unavailable);
        assert.equal(calls, expectedCalls[index]);
      }
      assert.equal(logs.length, failures.length);
      assert.ok(logs.every(line => !line.includes('bí mật') && !line.includes('khoa-gia')));
    });
  } finally {
    global.fetch = saved.fetch;
    console.error = saved.error;
    for (const [name, value] of [['AI_PROVIDER', saved.provider], ['GEMINI_API_KEY', saved.key]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}

/** Chạy route thật với Gemini giả: trần 2 lượt AI mỗi ngày cho cả web. */
async function quotaTests() {
  const saved = { fetch: global.fetch, error: console.error, provider: process.env.AI_PROVIDER, key: process.env.GEMINI_API_KEY };
  if (cacheClient.status !== 'ready') await new Promise(resolve => cacheClient.once('ready', resolve));
  delete process.env.AI_PROVIDER;
  process.env.GEMINI_API_KEY = 'khoa-gia';
  const app = express();
  app.use(express.json());
  app.use('/chat', chatRoutes);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  let calls = 0;
  let gemini;
  global.fetch = (url, init) => {
    if (!String(url).includes('googleapis.com')) return saved.fetch(url, init);
    calls++;
    return gemini();
  };
  const found = { intent: 'search', categories: ['THEATER'], keywords: [], location: 'Cần Thơ', from: null, to: null, minPrice: null, maxPrice: null, sort: 'soonest' };
  const send = async (message, previous = null, eventId = null) => {
    const res = await saved.fetch(`http://127.0.0.1:${server.address().port}/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, previous, eventId }),
    });
    return { status: res.status, body: await res.json() };
  };
  // Cả phần này gửi hơn 10 câu trong một phút: xoá bộ đếm mỗi phút (prefix riêng của tiến trình test).
  const resetMinute = async () => {
    const keys = await cacheClient.keys(`${process.env.RATE_LIMIT_PREFIX}chat-ip:*`);
    assert.ok(keys.length);
    await cacheClient.del(...keys);
  };
  const name = `Jazz${stamp.replace('-', '')}`;
  const question = `${name} còn vé không?`;
  const key = answerKey(question, null);
  try {
    await check('tra tên chỉ thấy vé sự kiện công khai, không tốn lượt', async () => {
      const location = `Nhà hát ${stamp}`;
      const create = extra => prisma.event.create({ data: {
        slug: `chat-${randomUUID()}`, title: name, location, organizerId: user.id, organizationId,
        description: 'Nội dung riêng', startTime: new Date(Date.now() + 3600000), endTime: new Date(Date.now() + 7200000),
        ...extra,
      } });
      const event = await create({ ticketTypes: { create: [
        { name: 'VIP', price: 500000, totalQuantity: 15, availableQuantity: 12 },
        { name: 'Thường', price: 0, totalQuantity: 5, availableQuantity: 0 },
      ] } });
      await create({ isSandbox: true });
      await create({ cancelledAt: new Date() });
      await rememberAnswer(key, { kind: 'event', name });
      const { status, body } = await send(question);
      assert.deepEqual([status, body.criteria, body.total, calls], [200, null, 1, 0]);
      assert.deepEqual(body.events.map(row => row.id), [event.id]);
      assert.ok(!('description' in body.events[0]));
      assert.ok(body.reply.endsWith(`tại ${location}.\n• Thường: miễn phí, hết vé\n• VIP: 500.000 đ, còn 12 vé`));
    });
    await check('tên gõ sai thì hỏi lại, sự kiện đã kết thúc thì nói rõ, hỏi về trợ lý thì tự giới thiệu', async () => {
      const word = `Zyx${stamp.replace(/[^a-z0-9]/gi, '')}qwv`;
      const make = (title, days) => prisma.event.create({ data: {
        slug: `chat-${randomUUID()}`, title, location: 'Nơi thử', organizerId: user.id, organizationId,
        startTime: new Date(Date.now() + days * 86400000), endTime: new Date(Date.now() + days * 86400000 + 3600000),
      } });
      const answer = async (message, understood) => {
        const key = answerKey(message, null);
        await rememberAnswer(key, understood);
        const { body } = await send(message);
        await cacheClient.del(key);
        return body;
      };
      await make(`${word} sắp`, 5);
      const typo = await answer(`gõ sai ${stamp}`, { kind: 'event', name: word.slice(0, -1) });
      assert.ok(typo.reply.startsWith(`Không có sự kiện nào tên đúng “${word.slice(0, -1)}”. Có phải bạn hỏi sự kiện này?\n${word} sắp:`), typo.reply);
      const famous = `Mota${stamp.replace(/[^a-z0-9]/gi, '')}`;
      await prisma.event.update({ where: { id: (await make(famous, 6)).id }, data: { description: 'Vui lắm.\nTrẻ em dưới 6 tuổi miễn vé.' } });
      const kids = await answer(`trẻ em ${stamp}`, { kind: 'event', name: famous, details: ['trẻ em'] });
      assert.ok(kids.reply.startsWith(`Mô tả của ban tổ chức có nhắc tới việc này:\n“Trẻ em dưới 6 tuổi miễn vé.”\n\n${famous}:`), kids.reply);
      const parking = await answer(`gửi xe ${stamp}`, { kind: 'event', name: famous, details: ['gửi xe', 'đỗ xe'] });
      assert.ok(parking.reply.startsWith(`Mình không tìm thấy “gửi xe” trong mô tả của ${famous}, bạn xem kỹ hơn`), parking.reply);
      const old = `Cũ${stamp.replace(/[^a-z0-9]/gi, '')}`;
      await make(old, -40);
      const recent = await make(old, -5);
      const ended = await answer(`đã xong ${stamp}`, { kind: 'event', name: old });
      assert.match(ended.reply, /đã kết thúc lúc/);
      assert.deepEqual(ended.events.map(row => row.id), [recent.id]);
      assert.match((await answer(`giới thiệu ${stamp}`, { kind: 'about' })).reply, /^Mình là trợ lý tự động/);
      assert.equal(calls, 0);
    });
    await check('tiếc sự kiện đã qua thì gợi ý lần mở lại, không có thì cùng loại', async () => {
      const title = `Kịch lỡ ${stamp}`;
      const make = (days, extra = {}) => prisma.event.create({ data: {
        slug: `chat-${randomUUID()}`, title, location: `Rạp ${stamp}, Vinh`, category: 'THEATER', organizerId: user.id, organizationId,
        startTime: new Date(Date.now() + days * 86400000), endTime: new Date(Date.now() + days * 86400000 + 3600000), ...extra,
      } });
      await make(-3);
      await make(5, { title: `Kịch khác ${stamp}` });
      const previous = criteriaSchema.parse({ location: `Rạp ${stamp}`, past: true });
      const say = async message => {
        const key = answerKey(message, previous);
        await rememberAnswer(key, { kind: 'again' });
        const { body } = await send(message, previous);
        await cacheClient.del(key);
        return body;
      };
      const none = await say('ôi tiếc quá');
      assert.equal(none.reply, 'Tiếc quá! Các sự kiện đó chưa có lịch mở lại. Sắp tới có sự kiện cùng loại:');
      assert.ok(none.total >= 1 && none.events.every(event => event.category === 'THEATER'));
      await make(6, { isSandbox: true });
      await make(6, { cancelledAt: new Date() });
      assert.match((await say('bao giờ tổ chức lại')).reply, /^Các sự kiện đó chưa có lịch/);
      const back = await make(8);
      const again = await say('bao giờ tổ chức lại');
      assert.deepEqual([again.reply, again.events.map(event => event.id), again.criteria], ['Có 1 sự kiện đã qua sắp mở lại:', [back.id], null]);
      assert.equal(calls, 0);
    });
    await resetMinute();
    await check('hỏi tiếp về sự kiện vừa xem thì tra đúng mã đó, không tốn lượt, không lộ sự kiện ẩn', async () => {
      const title = `Nhớ ${stamp}`;
      const make = (days, extra = {}) => prisma.event.create({ data: {
        slug: `chat-${randomUUID()}`, title, location: 'Nơi thử', category: 'OTHER', organizerId: user.id, organizationId, description: 'Có bãi giữ xe máy.',
        startTime: new Date(Date.now() + days * 86400000), endTime: new Date(Date.now() + days * 86400000 + 3600000), ...extra,
      } });
      const [first, second, sandbox, cancelled] = [await make(4), await make(9), await make(4, { isSandbox: true }), await make(4, { cancelledAt: new Date() })];
      const parking = await send('thế có gửi xe không', null, second.id);
      assert.deepEqual(parking.body.events.map(row => row.id), [second.id]);
      assert.ok(parking.body.reply.startsWith(`Mô tả của ban tổ chức có nhắc tới việc này:\n“Có bãi giữ xe máy.”\n\n${title}:`), parking.body.reply);
      assert.deepEqual((await send('còn vé không', null, first.id)).body.events.map(row => row.id), [first.id]);
      assert.equal(calls, 0);
      const ended = await make(-5);
      assert.match((await send('còn vé không', null, ended.id)).body.reply, /đã kết thúc lúc/);
      const again = await send('bao giờ tổ chức lại', null, ended.id);
      assert.deepEqual([again.body.reply, again.body.events.map(row => row.id)], ['Có 1 sự kiện đã qua sắp mở lại:', [first.id]]);
      const lonely = await make(-5, { title: `Lẻ ${stamp}` });
      assert.ok((await send('tiếc quá', null, lonely.id)).body.reply.startsWith(`Tiếc quá! Lẻ ${stamp} chưa có lịch mở lại.`));
      assert.equal(calls, 0);
      // Mã lạ, sự kiện thử hoặc đã huỷ: coi như chưa xem sự kiện nào.
      for (const id of [sandbox.id, cancelled.id, randomUUID(), 'khong-phai-ma']) {
        const known = answerKey('còn vé không', null);
        await rememberAnswer(known, { kind: 'about' });
        const { body } = await send('còn vé không', null, id);
        assert.match(body.reply, /^Mình là trợ lý tự động/, id);
        await cacheClient.del(known);
      }
      assert.equal(calls, 0);
    });
    await resetMinute();
    await check('tên không có thì gợi ý sự kiện cùng loại', async () => {
      const missing = `concert Vắng${stamp.replace('-', '')}`;
      const missingKey = answerKey(missing, null);
      await prisma.event.create({ data: {
        slug: `chat-${randomUUID()}`, title: 'Hoà nhạc thử', location: 'Nơi thử', category: 'MUSIC', organizerId: user.id, organizationId,
        startTime: new Date(Date.now() + 3600000), endTime: new Date(Date.now() + 7200000),
      } });
      await rememberAnswer(missingKey, { kind: 'event', name: missing });
      const { body } = await send(missing);
      // AI hiểu là câu tìm kiếm nhưng quên ghi loại: vẫn gợi ý âm nhạc vì câu hỏi có chữ "concert".
      await rememberAnswer(missingKey, { kind: 'search', criteria: criteriaSchema.parse({ keywords: ['Vắng'] }) });
      const searched = (await send(missing)).body;
      await cacheClient.del(missingKey);
      assert.equal(searched.reply, 'Không có sự kiện nào nhắc tới “Vắng”. Các sự kiện khác thuộc loại Âm nhạc:');
      assert.equal(body.reply, `Không có sự kiện sắp tới nào tên “${missing}”. Các sự kiện khác thuộc loại Âm nhạc:`);
      assert.deepEqual(body.criteria.categories, ['MUSIC']);
      assert.ok(body.total >= 1 && body.events.every(row => row.category === 'MUSIC'));
      assert.equal(calls, 0);
    });
    await resetMinute();
    await check('câu trùng dùng lại kết quả, không gọi AI và không tốn lượt', async () => {
      gemini = async () => new Response(JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(found) }] }] }));
      const first = await send(`Kịch miền Tây ${stamp}?`);
      assert.equal(first.status, 200);
      for (let i = 0; i < 2; i++) assert.deepEqual(await send(`kịch  miền tây ${stamp}`), first);
      assert.equal(calls, 1);
      const ttl = await cacheClient.ttl(answerKey(`kịch miền tây ${stamp}`, null));
      assert.ok(ttl > 0 && ttl <= 86400);
    });
    await check('câu chào và bỏ điều kiện không gọi AI, không tốn lượt', async () => {
      const hello = await send('Chào bạn');
      assert.match(hello.body.reply, /^Chào bạn!/);
      const res = await saved.fetch(`http://127.0.0.1:${server.address().port}/chat/filters`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ criteria: { location: 'Huế', maxPrice: 0 }, remove: 'price' }),
      });
      assert.equal(res.status, 200);
      assert.equal((await res.json()).summary, 'Huế');
      assert.equal(calls, 1);
    });
    await check('Google chặn câu hỏi thì tìm theo từ khoá và không nhớ', async () => {
      gemini = async () => new Response(JSON.stringify({ error: { code: 'prohibited_content' } }), { status: 400 });
      const { status, body } = await send(`kịch ở Cần Thơ ${stamp}`);
      assert.equal(status, 200);
      assert.match(body.reply, /^Trợ lý AI không xử lý được câu này/);
      assert.equal(body.summary, 'Sân khấu · Cần Thơ');
      assert.equal(calls, 2);
      assert.equal(await cacheClient.exists(answerKey(`kịch ở Cần Thơ ${stamp}`, null)), 0);
    });
    await check('hết lượt cả web thì tìm theo từ khoá, câu đã nhớ vẫn trả đủ', async () => {
      const { status, body } = await send('kịch ở Cần Thơ dưới 200k');
      assert.equal(status, 200);
      assert.match(body.reply, /^Trợ lý AI đang bận hoặc đã hết lượt hôm nay/);
      assert.equal(body.criteria.maxPrice, 200000);
      const unknown = await send('rẻ hơn thì sao');
      assert.deepEqual([unknown.status, unknown.body.code], [503, 'ASSISTANT_UNAVAILABLE']);
      assert.ok(!(await send(`Kịch miền Tây ${stamp}`)).body.reply.includes('Trợ lý AI'));
      assert.equal(calls, 2);
    });
  } finally {
    global.fetch = saved.fetch;
    for (const [name, value] of [['AI_PROVIDER', saved.provider], ['GEMINI_API_KEY', saved.key]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    await cacheClient.del(key, answerKey(`Kịch miền Tây ${stamp}`, null));
    await new Promise(resolve => server.close(resolve));
  }
}

async function apiTests() {
  const status = await fetch(`${API}/chat/status`).then(res => res.json());
  assert.deepEqual(status, { enabled: true, mock: true }, 'Server phải chạy AI_PROVIDER=mock');

  // Kịch ở Cần Thơ: dữ liệu demo không có, nên kết quả chỉ gồm sự kiện của test.
  const create = (title, price, extra = {}) => prisma.event.create({ data: {
    slug: `chat-${randomUUID()}`, title: `${title} ${stamp}`, category: 'THEATER', location: 'Nhà hát, Cần Thơ',
    startTime: new Date(Date.now() + 40 * 86400000), endTime: new Date(Date.now() + 41 * 86400000),
    organizerId: user.id, organizationId,
    ticketTypes: { create: [{ name: 'Vé', price, totalQuantity: 5, availableQuantity: extra.soldOut ? 0 : 5 }] },
    ...extra.data,
  } });
  await create('Đắt', 900000);
  await create('Rẻ', 100000, { soldOut: true });
  await create('Đã huỷ', 1000, { data: { cancelledAt: new Date() } });
  await create('Sandbox', 1000, { data: { isSandbox: true } });
  await create('Đã qua', 1000, { data: { startTime: new Date(Date.now() - 2 * 86400000), endTime: new Date(Date.now() - 86400000) } });
  const titles = body => body.events.map(event => event.title.replace(` ${stamp}`, ''));

  await check('chỉ trả sự kiện công khai còn diễn ra, giá lấy từ database', async () => {
    const { status: code, body } = await ask({ message: 'kịch ở Cần Thơ rẻ nhất' });
    assert.equal(code, 200);
    assert.deepEqual(titles(body), ['Rẻ', 'Đắt']);
    assert.equal(body.reply, 'Có 2 sự kiện phù hợp, rẻ nhất từ 100.000 đ.');
    assert.deepEqual(body.events.map(event => [event.minPrice, event.soldOut]), [[100000, true], [900000, false]]);
    assert.equal(body.summary, 'Sân khấu · Cần Thơ');
    assert.deepEqual(Object.keys(body.events[0]).sort(), ['bannerUrl', 'category', 'endTime', 'id', 'location', 'minPrice', 'slug', 'soldOut', 'startTime', 'title']);
  });
  await check('lọc theo giá', async () => {
    assert.deepEqual(titles((await ask({ message: 'kịch ở Cần Thơ dưới 200k' })).body), ['Rẻ']);
  });
  await check('không có kết quả thì nới giá và nói rõ', async () => {
    const { body } = await ask({ message: 'kịch ở Cần Thơ dưới 50k' });
    assert.equal(body.reply, 'Không có sự kiện nào thuộc loại Sân khấu giá tối đa 50.000 đ ở Cần Thơ. Các sự kiện ở mức giá khác:');
    assert.equal(body.total, 2);
    assert.deepEqual(body.filters.map(item => item.key), ['topic', 'location', 'price']);
    const removed = await removeFilter({ criteria: body.criteria, remove: 'price' });
    assert.deepEqual([removed.status, removed.body.reply, removed.body.total], [200, 'Có 2 sự kiện phù hợp.', 2]);
    assert.deepEqual(removed.body.filters.map(item => item.key), ['topic', 'location']);
  });
  await check('sự kiện đã kết thúc chỉ hiện khi khách hỏi, bán chạy xếp theo số vé đã bán', async () => {
    const past = (await ask({ message: 'kịch ở Cần Thơ đã kết thúc' })).body;
    assert.deepEqual([past.reply, titles(past)], ['Có 1 sự kiện đã kết thúc.', ['Đã qua']]);
    const range = (await removeFilter({ criteria: { location: 'Cần Thơ', categories: ['THEATER'], from: '2020-01-01', to: '2020-01-31' }, remove: 'price' })).body;
    assert.match(range.reply, /^Không có sự kiện nào đã kết thúc thuộc loại Sân khấu ở Cần Thơ từ/);
    assert.deepEqual(titles(range), ['Đã qua']);
    const hot = (await ask({ message: 'kịch ở Cần Thơ hot nhất' })).body;
    assert.deepEqual([hot.reply, titles(hot)], ['Có 2 sự kiện phù hợp, bán chạy nhất đứng đầu.', ['Rẻ', 'Đắt']]);
    assert.ok(!('ticketTypes' in hot.events[0]));
  });
  await check('câu không hiểu hết thì nói thật, không ghi là phù hợp', async () => {
    const { body } = await ask({ message: 'sự kiện có máy lạnh' });
    assert.equal(body.reply, 'Mình chưa hiểu hết câu này. Đây là các sự kiện sắp diễn ra:');
    assert.ok(body.events.length > 0);
    assert.match((await ask({ message: 'có sự kiện nào không' })).body.reply, /^Có \d+ sự kiện phù hợp/);
  });
  await check('nơi gõ không dấu vẫn tìm được chữ Đ', async () => {
    await create('Đại ngàn', 100000, { data: { location: `Đắk Lắk ${stamp}` } });
    const { body } = await removeFilter({ criteria: { location: `Dak Lak ${stamp}`, maxPrice: 1 }, remove: 'price' });
    assert.deepEqual(titles(body), ['Đại ngàn']);
  });
  await check('tên vùng đổi về tên chuẩn và tìm theo tỉnh thành ở cuối địa chỉ', async () => {
    const place = location => criteriaSchema.parse({ location }).location;
    assert.deepEqual(['Miền Trung', 'mien trung', 'Bắc Bộ', 'Tây Nam Bộ', 'miền Nam', 'Tây Nguyên'].map(place),
      ['miền Trung', 'miền Trung', 'miền Bắc', 'miền Tây', 'miền Nam', 'Tây Nguyên']);
    assert.equal(keywordCriteria('lễ hội ở miền Trung', '2026-12-28').location, 'miền Trung');
    const title = `Vùng ${stamp}`;
    for (const [name, location] of [['Huế', 'Phố đi bộ, Huế'], ['Đà Nẵng', 'Nhà hát, Đà Nẵng, Việt Nam'], ['HCM', '12 Điện Biên Phủ, Quận 3, TP.HCM'], ['Hà Nội', 'Đường Huế, Hà Nội'], ['Cần Thơ', 'Bến Ninh Kiều, Cần Thơ']])
      await create(`${title} ${name}`, 100000, { data: { location } });
    const inRegion = async region => {
      const { body } = await removeFilter({ criteria: { location: region, keywords: [title], maxPrice: 1 }, remove: 'price' });
      return body.events.map(event => event.title.slice(title.length + 1).split(' 1')[0]).sort();
    };
    assert.deepEqual(await inRegion('miền Trung'), ['Huế', 'Đà Nẵng'].sort());
    assert.deepEqual(await inRegion('miền Bắc'), ['Hà Nội']);
    assert.deepEqual(await inRegion('miền Nam'), ['Cần Thơ', 'HCM'].sort());
    assert.deepEqual(await inRegion('miền Tây'), ['Cần Thơ']);
    const list = await (await fetch(`${API}/events?${new URLSearchParams({ location: 'mien trung', search: title, limit: '50' })}`)).json();
    assert.equal(list.data.length, 2);
  });
  await check('bỏ điều kiện với dữ liệu sai trả 400', async () => {
    for (const body of [{}, { criteria: {}, remove: 'x' }, { criteria: { from: 'x' }, remove: 'price' }]) assert.equal((await removeFilter(body)).status, 400);
  });
  await check('hỏi quy định trả nguyên văn tài liệu', async () => {
    const { status: code, body } = await ask({ message: 'Có được hoàn tiền không?' });
    const item = FAQ_GROUPS.flatMap(group => group.questions).find(({ id }) => id === 'hoan-tien');
    assert.equal(code, 200);
    assert.deepEqual(body.answers, [{ id: item.id, question: item.question, answer: item.answer }]);
    assert.deepEqual([body.reply, body.criteria, body.events], ['', null, []]);
  });
  await check('câu lạc đề không trả sự kiện; previous sai không làm lỗi', async () => {
    const { status: code, body } = await ask({ message: 'viết hộ tôi bài thơ', previous: { from: 'x' } });
    assert.equal(code, 200);
    assert.equal(body.criteria, null);
    assert.deepEqual(body.events, []);
  });
  await check('câu rỗng, quá dài hoặc sai kiểu trả 400', async () => {
    for (const message of ['', ' a ', 'x'.repeat(301), 5, undefined]) assert.equal((await ask({ message })).status, 400);
  });
  await check('quá 10 câu mỗi phút trả 429', async () => {
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await ask({ message: 'viết hộ tôi bài thơ' })).status);
    assert.equal(codes.at(-1), 429);
  });
}

async function main() {
  await unitTests();
  await geminiTests();
  user = await prisma.user.create({ data: { email: `chat-${stamp}@test.local`, fullName: 'Trợ lý', role: 'ORGANIZER', password: 'x' } });
  organizationId = await groups.idFor(user.id);
  await quotaTests();
  await apiTests();
  console.log(`\n✅ ${passed} kiểm tra trợ lý tìm sự kiện thành công.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  try {
    if (user) {
      await prisma.event.deleteMany({ where: { organizerId: user.id } });
      await groups.cleanup();
      await prisma.user.delete({ where: { id: user.id } });
    }
  } finally {
    await prisma.$disconnect();
    redisClient.disconnect();
    cacheClient.disconnect();
  }
});
