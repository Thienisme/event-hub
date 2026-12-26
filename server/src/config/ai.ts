/**
 * Nhà cung cấp AI cho trợ lý tìm sự kiện.
 *
 * - `gemini`: gọi Google Gemini, cần GEMINI_API_KEY.
 * - `mock`: đoán bộ lọc bằng từ khoá, không gọi mạng (dev và test).
 * - `off`: tắt hẳn, giao diện ẩn nút trợ lý.
 *
 * Không đặt AI_PROVIDER: có khoá thì dùng gemini, không có khoá thì mock ở dev và
 * off ở production, để web thật không vô tình chạy bản giả lập.
 */
export type AiProvider = 'gemini' | 'mock' | 'off';

export const geminiApiKey = () => process.env.GEMINI_API_KEY?.trim() || '';
export const geminiModel = () => process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';

export const aiProvider = (): AiProvider => {
  const configured = process.env.AI_PROVIDER?.trim();
  if (configured === 'mock' || configured === 'off') return configured;
  if (geminiApiKey()) return 'gemini';
  if (configured === 'gemini') return 'off';
  return process.env.NODE_ENV === 'production' ? 'off' : 'mock';
};

/** Trần lượt gọi AI mỗi 24 giờ của cả web, giữ dưới hạn mức miễn phí của nhà cung cấp. */
export const aiDailyLimit = (): number => {
  const value = Number(process.env.AI_DAILY_LIMIT);
  return Number.isSafeInteger(value) && value > 0 ? value : 400;
};
