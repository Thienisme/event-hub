import { defineStore } from 'pinia';
import { ref } from 'vue';
import apiClient from '../api/axios';
import type { EventCategory } from '../utils/categories';
import { CHAT_HISTORY_KEY, clearChatHistory, loadChatHistory, saveChatHistory } from '../utils/chatHistory';

export interface ChatEvent {
  id: string;
  slug: string | null;
  title: string;
  location: string;
  bannerUrl: string | null;
  category: EventCategory;
  startTime: string;
  endTime: string;
  minPrice: number | null;
  soldOut: boolean;
}
export interface ChatFilter { key: string; label: string }
export interface ChatFaq { id: string; question: string; answer: string }
interface ChatAnswer {
  /** Rỗng khi `answers` đã đủ trả lời. */
  reply: string;
  answers?: ChatFaq[];
  /** Tiêu chí server đã hiểu; client chỉ giữ để gửi lại cho câu hỏi nối tiếp. */
  criteria: unknown;
  summary: string;
  /** Các điều kiện đang lọc, bỏ được từng cái. */
  filters: ChatFilter[];
  events: ChatEvent[];
  total: number;
}
export interface ChatMessage {
  id: number;
  from: 'user' | 'assistant';
  text: string;
  summary?: string;
  filters?: ChatFilter[];
  answers?: ChatFaq[];
  events?: ChatEvent[];
}

// Hội thoại chỉ lưu trên trình duyệt của khách (utils/chatHistory.ts), server không lưu câu hỏi.
export const useChatStore = defineStore('chat', () => {
  const enabled = ref(false);
  const mock = ref(false);
  const history = loadChatHistory();
  const messages = ref<ChatMessage[]>((history?.messages ?? []).map((message, index) => ({ ...message, id: index + 1 })));
  /** Phần đoạn chat lấy lại từ lần trước: tin cuối cùng và lúc lưu, để nhắc giá có thể đã đổi. */
  const restored = ref(history ? { lastId: messages.value.length, savedAt: history.savedAt } : null);
  const busy = ref(false);
  let criteria: unknown = history?.criteria ?? null;
  /** Sự kiện duy nhất vừa hiện, để hiểu "thế có gửi xe không". */
  let eventId: string | null = history?.eventId ?? null;
  let nextId = messages.value.length + 1;
  // Tăng mỗi lần xoá đoạn chat, để câu trả lời về muộn không ghi lại vào đoạn chat mới.
  let conversation = 0;
  let statusLoaded = false;

  async function loadStatus() {
    if (statusLoaded) return;
    statusLoaded = true;
    try {
      const { data } = await apiClient.get<{ enabled: boolean; mock: boolean }>('/chat/status');
      enabled.value = data.enabled;
      mock.value = data.mock;
    } catch {
      // Không hỏi được trạng thái thì ẩn trợ lý, trang vẫn dùng bình thường.
      statusLoaded = false;
    }
  }

  const ask = (text: string) => exchange(text, '/chat', { message: text, previous: criteria, eventId });
  /** Bấm × ở một điều kiện: tìm lại với phần còn lại, server không gọi AI. */
  const removeFilter = (filter: ChatFilter) =>
    exchange(`Bỏ điều kiện: ${filter.label}`, '/chat/filters', { criteria, remove: filter.key });

  async function exchange(text: string, url: string, body: object) {
    if (busy.value) return;
    const current = conversation;
    messages.value.push({ id: nextId++, from: 'user', text });
    busy.value = true;
    try {
      const { data } = await apiClient.post<ChatAnswer>(url, body);
      if (current !== conversation) return;
      // Câu lạc đề không xoá ngữ cảnh đang tìm.
      if (data.criteria) criteria = data.criteria;
      // Có danh sách mới thì không còn nói về một sự kiện; câu hỏi đáp, chào hỏi thì vẫn giữ.
      if (data.criteria || data.total) eventId = data.total === 1 ? data.events[0].id : null;
      messages.value.push({
        id: nextId++, from: 'assistant', text: data.reply, answers: data.answers,
        summary: data.summary, filters: data.filters, events: data.events,
      });
      saveChatHistory(messages.value, criteria, eventId);
    } catch (error: any) {
      if (current !== conversation) return;
      messages.value.push({
        id: nextId++, from: 'assistant',
        text: error.response?.data?.message || 'Không kết nối được trợ lý. Vui lòng thử lại.',
      });
    } finally {
      if (current === conversation) busy.value = false;
    }
  }

  function clearMessages() {
    conversation++;
    messages.value = [];
    restored.value = null;
    busy.value = false;
    criteria = null;
    eventId = null;
  }

  /** Xoá đoạn chat cả trên màn hình lẫn trong trình duyệt (hỏi lại từ đầu, đăng xuất). */
  function reset() {
    clearMessages();
    clearChatHistory();
  }

  // Tab khác vừa xoá (vd đăng xuất trên máy dùng chung) thì tab này cũng xoá theo.
  window.addEventListener('storage', event => {
    if (event.key === CHAT_HISTORY_KEY && event.newValue === null) clearMessages();
  });

  return { enabled, mock, messages, restored, busy, loadStatus, ask, removeFilter, reset };
});
