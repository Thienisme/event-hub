import { createHash } from 'crypto';
import { cacheClient } from '../config/redis';
import { geminiModel } from '../config/ai';
import { criteriaSchema, INSTRUCTIONS, vietnamToday, type SearchCriteria } from './eventAssistant';

/**
 * Nhớ cách AI đã hiểu một câu hỏi, để câu trùng không tốn thêm lượt gọi.
 *
 * Chỉ nhớ tiêu chí tìm kiếm, không nhớ danh sách sự kiện: giá và số vé vẫn đọc từ
 * database ở mỗi câu hỏi. Số khoá mới mỗi ngày không vượt quá AI_DAILY_LIMIT.
 */
const TTL_SECONDS = 24 * 60 * 60;

/** Hoa thường, khoảng trắng và dấu câu cuối không đổi nghĩa câu hỏi. */
const normalize = (message: string) =>
  message.normalize('NFC').toLocaleLowerCase('vi').replace(/\s+/g, ' ').replace(/[\s?!.…]+$/, '').trim();

/**
 * Khoá là mã băm nên Redis không chứa nguyên văn câu hỏi. Có ngày hôm nay vì "cuối tuần
 * này" đổi nghĩa theo ngày; có model và lời dẫn để sửa chúng thì kết quả cũ tự mất hiệu lực.
 */
export const answerKey = (message: string, previous: SearchCriteria | null, today = vietnamToday()) =>
  `chat:answer:${createHash('sha256')
    .update(JSON.stringify([today, geminiModel(), INSTRUCTIONS, normalize(message), previous])).digest('hex')}`;

/** undefined = chưa có; `criteria: null` = AI đã xác định đây là câu lạc đề. */
export async function recallAnswer(key: string): Promise<{ criteria: SearchCriteria | null } | undefined> {
  try {
    const saved = await cacheClient.get(key);
    if (!saved) return undefined;
    const parsed = criteriaSchema.nullable().safeParse(JSON.parse(saved));
    return parsed.success ? { criteria: parsed.data } : undefined;
  } catch {
    // Redis lỗi thì hỏi AI như bình thường.
    return undefined;
  }
}

export async function rememberAnswer(key: string, criteria: SearchCriteria | null): Promise<void> {
  try {
    await cacheClient.set(key, JSON.stringify(criteria), 'EX', TTL_SECONDS);
  } catch {
    // Không nhớ được thì lần sau hỏi lại AI, câu trả lời hiện tại không bị ảnh hưởng.
  }
}
