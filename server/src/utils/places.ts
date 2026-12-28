/** Tên nơi chốn khách gõ: không dấu, viết liền, nhiều cách viết. Dùng chung cho danh sách sự kiện và trợ lý. */

/** Chữ thường, bỏ dấu. */
export const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');

export const CITIES: Array<[RegExp, string]> = [
  [/\bha ?noi\b/, 'Hà Nội'], [/\bda ?nang\b/, 'Đà Nẵng'], [/\bhue\b/, 'Huế'], [/\bnha ?trang\b/, 'Nha Trang'],
  [/\bda ?lat\b/, 'Đà Lạt'], [/\bcan ?tho\b/, 'Cần Thơ'], [/\bhai ?phong\b/, 'Hải Phòng'],
  [/\b(sai ?gon|ho ?chi ?minh|hcm|tphcm)\b/, 'TP.HCM'],
];

/** Tên thành phố gõ không dấu hoặc viết liền ("Da Nang", "Danang city") thành tên chuẩn; nơi khác giữ nguyên. */
export function cityName(location: string): string {
  if (location.toLowerCase() !== plain(location)) return location;
  const name = plain(location).replace(/\b(city|thanh pho|tp)\b/g, '').trim();
  return (name && CITIES.find(([pattern]) => name.replace(pattern, '') === '')?.[1]) || location;
}

const HCM_NAMES = ['TP.HCM', 'TP. HCM', 'TP HCM', 'TPHCM', 'Hồ Chí Minh', 'Sài Gòn'];

/**
 * Mọi cách viết cần tìm của một nơi. TP.HCM được ghi nhiều kiểu trong địa chỉ sự kiện.
 * MySQL bỏ qua dấu nhưng coi "đ" khác "d", nên "Dak Lak" phải tìm thêm "Đak Lak".
 */
export const locationNames = (location: string): string[] =>
  /^(tp|thanhpho)?(hcm|hochiminh|saigon)$/.test(plain(location).replace(/[^a-z]/g, '')) ? HCM_NAMES
    : location.toLowerCase() === plain(location) && /\bd/i.test(location) ? [location, location.replace(/\bd/gi, 'đ')]
    : [location];

/** Các cách viết cần tìm của ô tìm kiếm: nguyên văn, và tên nơi nếu khách gõ tên thành phố. */
export const searchSpellings = (search: string): string[] => [...new Set([search, ...locationNames(cityName(search))])];
