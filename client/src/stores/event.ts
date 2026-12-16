import { defineStore } from 'pinia';
import { ref } from 'vue';
import apiClient from '../api/axios';
import type { EventCategory } from '../utils/categories';

export interface EventOrganizer {
  id: string;
  fullName: string;
  email: string;
}

export interface TicketType {
  id: string;
  eventId: string;
  name: string;
  /**
   * Prisma dùng kiểu Decimal -> khi serialize sang JSON sẽ thành CHUỖI (vd "150000"),
   * không phải number. Luôn bọc Number() trước khi tính toán / format.
   */
  price: number | string;
  totalQuantity: number;
  availableQuantity: number;
  saleStart?: string | null;
  saleEnd?: string | null;
}

export interface EventItem {
  queueEnabled?: boolean;
  queueActiveLimit?: number;
  /** true = cổng soát vé chỉ nhận mã QR động, từ chối mã tĩnh */
  dynamicQrOnly?: boolean;
  id: string;
  slug?: string;
  title: string;
  description?: string | null;
  location: string;
  bannerUrl?: string | null;
  category?: EventCategory;
  startTime: string;
  endTime: string;
  cancelledAt: string | null;
  cancelReason: string | null;
  organizerId: string;
  organizationId?: string;
  organization?: { id: string; name: string };
  organizer?: EventOrganizer;
  ticketTypes?: TicketType[];
}

export interface CategoryCount {
  category: EventCategory;
  count: number;
}
export interface EventHighlights {
  thisWeek: EventItem[];
  almostSoldOut: EventItem[];
  newlyOnSale: EventItem[];
}

export interface EventListResponse {
  source?: string;
  data: EventItem[];
  pagination?: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

/** BE trả về: { source, data: event } */
interface EventDetailResponse {
  source?: string;
  data: EventItem;
}

export const useEventStore = defineStore('event', () => {
  const events = ref<EventItem[]>([]);
  const currentEvent = ref<EventItem | null>(null);
  const loading = ref(false);

  // Đếm số request đang bay. Nếu chỉ bật/tắt loading theo từng request,
  // khi request cũ bị huỷ (abort) nó sẽ tắt loading trong khi request mới
  // vẫn đang chạy -> skeleton biến mất sớm, UI nháy "không có dữ liệu".
  let activeRequests = 0;
  const beginRequest = () => {
    activeRequests += 1;
    loading.value = true;
  };
  const endRequest = () => {
    activeRequests = Math.max(0, activeRequests - 1);
    if (activeRequests === 0) loading.value = false;
  };

  // Lấy danh sách sự kiện.
  // `signal` (tuỳ chọn) cho phép view huỷ request cũ khi user gõ tiếp / đổi trang,
  // tránh response về muộn ghi đè kết quả mới (race condition).
  async function fetchEvents(
    params: { page: number; limit: number; search?: string; status?: 'upcoming' | 'ended'; category?: string; location?: string; from?: string; to?: string; minPrice?: string | number; maxPrice?: string | number } = { page: 1, limit: 10, search: '' },
    signal?: AbortSignal
  ): Promise<EventListResponse> {
    beginRequest();
    try {
      const query = Object.fromEntries(Object.entries({ ...params, status: params.status ?? 'upcoming' })
        .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== ''));
      const response = await apiClient.get<EventListResponse>('/events', { params: query, signal });
      events.value = response.data.data;
      return response.data;
    } finally {
      endRequest();
    }
  }

  // Lấy chi tiết 1 sự kiện (kèm `signal` để huỷ khi đổi route nhanh)
  async function fetchEventById(id: string, signal?: AbortSignal): Promise<EventItem | null> {
    beginRequest();
    // Xoá sự kiện cũ ngay khi bắt đầu fetch: nếu giữ lại, người dùng sẽ thấy
    // nội dung của sự kiện trước đó trong lúc sự kiện mới đang tải.
    currentEvent.value = null;
    try {
      const response = await apiClient.get<EventDetailResponse>(`/events/${id}`, { signal });
      currentEvent.value = response.data.data;
      return currentEvent.value;
    } finally {
      endRequest();
    }
  }

  async function fetchCategories(signal?: AbortSignal): Promise<CategoryCount[]> {
    const response = await apiClient.get<{ data: CategoryCount[] }>('/events/categories', { signal });
    return response.data.data;
  }
  async function fetchHighlights(signal?: AbortSignal): Promise<EventHighlights> {
    const response = await apiClient.get<{ data: EventHighlights }>('/events/highlights', { signal });
    return response.data.data;
  }

  return {
    fetchCategories,
    fetchHighlights,
    events,
    currentEvent,
    loading,
    fetchEvents,
    fetchEventById,
  };
});
