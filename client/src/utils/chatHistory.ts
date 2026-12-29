import type { ChatMessage } from '@/stores/chat';

/**
 * Giữ đoạn chat với trợ lý trên chính trình duyệt này để tải lại trang vẫn hỏi tiếp được.
 * Không gửi lên server. Đổi dạng ChatMessage thì tăng số trong KEY để bỏ dữ liệu cũ.
 */
export const CHAT_HISTORY_KEY = 'chatHistory:v1';
const MAX_AGE_MS = 24 * 60 * 60_000;
const MAX_MESSAGES = 40;

interface ChatHistory { messages: ChatMessage[]; criteria: unknown; eventId?: string | null; savedAt: number }

export function saveChatHistory(messages: ChatMessage[], criteria: unknown, eventId: string | null) {
  try {
    const history: ChatHistory = { messages: messages.slice(-MAX_MESSAGES), criteria, eventId, savedAt: Date.now() };
    localStorage.setItem(CHAT_HISTORY_KEY, JSON.stringify(history));
  } catch { /* trình duyệt chặn lưu trữ: đoạn chat chỉ còn tới khi tải lại trang */ }
}

export function loadChatHistory(): ChatHistory | null {
  try {
    const saved = JSON.parse(localStorage.getItem(CHAT_HISTORY_KEY) ?? 'null');
    if (Array.isArray(saved?.messages) && saved.messages.length && Date.now() - saved.savedAt < MAX_AGE_MS) return saved;
  } catch { /* dữ liệu hỏng: coi như chưa có */ }
  clearChatHistory();
  return null;
}

export function clearChatHistory() {
  try {
    localStorage.removeItem(CHAT_HISTORY_KEY);
  } catch { /* không có gì để xoá */ }
}
