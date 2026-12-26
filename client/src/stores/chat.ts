import { defineStore } from 'pinia';
import { ref } from 'vue';
import apiClient from '../api/axios';
import type { EventCategory } from '../utils/categories';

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
export interface ChatFaq { id: string; question: string; answer: string }
interface ChatAnswer {
  /** Rỗng khi `answers` đã đủ trả lời. */
  reply: string;
  answers?: ChatFaq[];
  /** Tiêu chí server đã hiểu; client chỉ giữ để gửi lại cho câu hỏi nối tiếp. */
  criteria: unknown;
  summary: string;
  events: ChatEvent[];
  total: number;
}
export interface ChatMessage {
  id: number;
  from: 'user' | 'assistant';
  text: string;
  summary?: string;
  answers?: ChatFaq[];
  events?: ChatEvent[];
}

// Hội thoại chỉ nằm trong RAM: tải lại trang là mất, không lưu câu hỏi của khách ở đâu cả.
export const useChatStore = defineStore('chat', () => {
  const enabled = ref(false);
  const mock = ref(false);
  const messages = ref<ChatMessage[]>([]);
  const busy = ref(false);
  let criteria: unknown = null;
  let nextId = 1;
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

  async function ask(text: string) {
    if (busy.value) return;
    messages.value.push({ id: nextId++, from: 'user', text });
    busy.value = true;
    try {
      const { data } = await apiClient.post<ChatAnswer>('/chat', { message: text, previous: criteria });
      // Câu lạc đề không xoá ngữ cảnh đang tìm.
      if (data.criteria) criteria = data.criteria;
      messages.value.push({ id: nextId++, from: 'assistant', text: data.reply, answers: data.answers, summary: data.summary, events: data.events });
    } catch (error: any) {
      messages.value.push({
        id: nextId++, from: 'assistant',
        text: error.response?.data?.message || 'Không kết nối được trợ lý. Vui lòng thử lại.',
      });
    } finally {
      busy.value = false;
    }
  }

  function reset() {
    messages.value = [];
    criteria = null;
  }

  return { enabled, mock, messages, busy, loadStatus, ask, reset };
});
