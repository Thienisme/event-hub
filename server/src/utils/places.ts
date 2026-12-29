import type { Prisma } from '@prisma/client';

/** Tên nơi chốn khách gõ: không dấu, viết liền, nhiều cách viết. Dùng chung cho danh sách sự kiện và trợ lý. */

/** Chữ thường, bỏ dấu. */
export const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');

// Gồm cả tên tỉnh trước và sau đợt sáp nhập 2025, vì địa chỉ sự kiện ghi theo cả hai cách.
const MEKONG = ['Cần Thơ', 'An Giang', 'Bạc Liêu', 'Bến Tre', 'Cà Mau', 'Đồng Tháp', 'Hậu Giang', 'Kiên Giang', 'Phú Quốc',
  'Long An', 'Sóc Trăng', 'Tiền Giang', 'Trà Vinh', 'Vĩnh Long'];
const HCM_NAMES = ['TP.HCM', 'TP. HCM', 'TP HCM', 'TPHCM', 'Hồ Chí Minh', 'Sài Gòn'];

/** Vùng miền: cách gọi, tên chuẩn và các tỉnh thành. */
const REGIONS: Array<[RegExp, string, string[]]> = [
  [/\b(mien bac|bac bo)\b/, 'miền Bắc', ['Hà Nội', 'Hải Phòng', 'Quảng Ninh', 'Hạ Long', 'Bắc Giang', 'Bắc Kạn', 'Bắc Ninh', 'Cao Bằng',
    'Điện Biên', 'Hà Giang', 'Hà Nam', 'Hải Dương', 'Hoà Bình', 'Hòa Bình', 'Hưng Yên', 'Lai Châu', 'Lạng Sơn', 'Lào Cai', 'Sa Pa', 'Nam Định',
    'Ninh Bình', 'Phú Thọ', 'Sơn La', 'Thái Bình', 'Thái Nguyên', 'Tuyên Quang', 'Vĩnh Phúc', 'Yên Bái']],
  [/\b(mien trung|trung bo)\b/, 'miền Trung', ['Đà Nẵng', 'Huế', 'Nha Trang', 'Khánh Hoà', 'Khánh Hòa', 'Hội An', 'Quảng Nam', 'Quảng Ngãi',
    'Quảng Bình', 'Quảng Trị', 'Thanh Hoá', 'Thanh Hóa', 'Nghệ An', 'Hà Tĩnh', 'Bình Định', 'Quy Nhơn', 'Phú Yên', 'Ninh Thuận', 'Bình Thuận', 'Phan Thiết']],
  [/\btay nguyen\b/, 'Tây Nguyên', ['Đà Lạt', 'Lâm Đồng', 'Đắk Lắk', 'Đắk Nông', 'Buôn Ma Thuột', 'Gia Lai', 'Kon Tum', 'Pleiku']],
  [/\b(mien tay|tay nam bo|dong bang song cuu long)\b/, 'miền Tây', MEKONG],
  [/\bmien nam\b|(?<!tay )\bnam bo\b/, 'miền Nam', [...HCM_NAMES, 'Bà Rịa - Vũng Tàu', 'Vũng Tàu', 'Bình Dương', 'Bình Phước', 'Đồng Nai', 'Biên Hoà', 'Biên Hòa', 'Tây Ninh', ...MEKONG]],
];
const regionsOf = (text: string) => REGIONS.filter(([pattern]) => pattern.test(plain(text)));

export const CITIES: Array<[RegExp, string]> = [
  [/\bha ?noi\b/, 'Hà Nội'], [/\bda ?nang\b/, 'Đà Nẵng'], [/\bhue\b/, 'Huế'], [/\bnha ?trang\b/, 'Nha Trang'],
  [/\bda ?lat\b/, 'Đà Lạt'], [/\bcan ?tho\b/, 'Cần Thơ'], [/\bhai ?phong\b/, 'Hải Phòng'],
  [/\b(sai ?gon|ho ?chi ?minh|hcm|tphcm)\b/, 'TP.HCM'],
  [/\bvung ?tau\b/, 'Vũng Tàu'], [/\bquy ?nhon\b/, 'Quy Nhơn'], [/\bphu ?quoc\b/, 'Phú Quốc'],
  // "cho hỏi ăn uống" bỏ dấu cũng thành "hoi an".
  [/\bhoi ?an\b(?! (uong|gi|o|mac|chay|trua|toi)\b)/, 'Hội An'],
  ...REGIONS.map(([pattern, name]): [RegExp, string] => [pattern, name]),
];

/** Tên thành phố gõ không dấu hoặc viết liền ("Da Nang", "Danang city") và tên vùng thành tên chuẩn; nơi khác giữ nguyên. */
export function cityName(location: string): string {
  const regions = regionsOf(location);
  if (regions.length) return regions.map(([, name]) => name).join(', ');
  if (location.toLowerCase() !== plain(location)) return location;
  const name = plain(location).replace(/\b(city|thanh pho|tp)\b/g, '').trim();
  return (name && CITIES.find(([pattern]) => name.replace(pattern, '') === '')?.[1]) || location;
}

/**
 * Mọi cách viết cần tìm của một nơi. TP.HCM được ghi nhiều kiểu trong địa chỉ sự kiện.
 * MySQL bỏ qua dấu nhưng coi "đ" khác "d", nên "Dak Lak" phải tìm thêm "Đak Lak".
 */
export const locationNames = (location: string): string[] =>
  /^(tp|thanhpho)?(hcm|hochiminh|saigon)$/.test(plain(location).replace(/[^a-z]/g, '')) ? HCM_NAMES
    : location.toLowerCase() === plain(location) && /\bd/i.test(location) ? [location, location.replace(/\bd/gi, 'đ')]
    : [location];

/**
 * Điều kiện tìm theo nơi. Vùng miền so với cuối địa chỉ (phần tỉnh thành), để
 * "Điện Biên Phủ, TP.HCM" không thành miền Bắc; nơi khác tìm ở mọi chỗ trong địa chỉ.
 */
export function locationWhere(location: string): Prisma.EventWhereInput {
  const regions = regionsOf(location);
  return { OR: regions.length
    ? regions.flatMap(([, , names]) => names).flatMap(name => [{ location: { endsWith: name } }, { location: { endsWith: `${name}, Việt Nam` } }])
    : locationNames(location).map(name => ({ location: { contains: name } })) };
}

/** Các cách viết cần tìm của ô tìm kiếm: nguyên văn, và tên nơi nếu khách gõ tên thành phố. */
export const searchSpellings = (search: string): string[] => [...new Set([search, ...locationNames(cityName(search))])];
