import { defineStore } from 'pinia';
import { ref } from 'vue';
import apiClient from '../api/axios';
import type { Offer } from '@/utils/offers';
import type { TicketType } from './event';

export interface OrderOffer extends Offer {
  discountAmount: string;
}

export type RefundStatus = 'NONE' | 'PENDING' | 'REFUNDED';

export type OrderStatus = 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED';

/** Vé lẻ bên trong một order (BE include tickets của order) */
export interface OrderTicket {
  id: string;
  orderId: string;
  ticketTypeId: string;
  qrCode?: string | null;
  checkedInAt?: string | null;
  createdAt: string;
  /** true = người mua đã chuyển vé này cho người khác (qrCode bị ẩn) */
  transferred?: boolean;
  transferredTo?: { fullName: string } | null;
  /** Có ở API đọc đơn, kèm luôn event của loại vé đó */
  ticketType?: TicketType & {
    event?: {
      title: string;
      startTime: string;
      cancelledAt: string | null;
      cancelReason: string | null;
      location: string;
      bannerUrl?: string | null;
      slug?: string;
      endTime?: string;
      category?: string;
      /** true = cổng chỉ nhận mã QR động, mã tĩnh bị từ chối */
      dynamicQrOnly?: boolean;
    };
  };
}

export interface Order {
  id: string;
  userId: string;
  /** Decimal -> serialize thành chuỗi, xem ghi chú ở TicketType.price */
  totalAmount: number | string;
  /** Giá trước giảm (Decimal -> chuỗi) */
  subtotalAmount?: number | string;
  /** Mức giảm (Decimal -> chuỗi), mặc định 0 */
  discountAmount?: number | string;
  promoCodeId?: string | null;
  promoCode?: string | null;
  paymentStarted?: boolean;
  status: OrderStatus;
  refundStatus: RefundStatus;
  refundedAt: string | null;
  expiresAt?: string | null;
  createdAt: string;
  tickets: OrderTicket[];
}

/** Các cổng thanh toán BE đang bật (GET /payments/providers) */
export type PaymentProvider = 'MOCK' | 'VNPAY' | 'MOMO';

/** POST /orders/:id/pay trả về */
export interface PayOrderResponse {
  message: string;
  /** Đơn 0đ: BE xác nhận luôn và trả `order` thay vì `paymentUrl` */
  data: {
    paymentUrl?: string;
    order?: Order;
  };
}

/** POST /orders trả về: { message, order } */
export interface CreateOrderResponse {
  message: string;
  order: Order;
}

/** POST /orders/:id/confirm và /orders/:id/cancel trả cùng dạng này */
export type UpdateOrderResponse = CreateOrderResponse;

export interface OrderPagination {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/** Vé người khác mua rồi chuyển cho mình (GET /orders/my-orders -> receivedTickets). */
export interface ReceivedTicket {
  id: string;
  qrCode: string | null;
  checkedInAt: string | null;
  ticketType: {
    name: string;
    price: number | string;
    event: {
      id: string;
      title: string;
      slug: string;
      startTime: string;
      cancelledAt: string | null;
      cancelReason: string | null;
      endTime: string;
      location: string;
      bannerUrl?: string | null;
      category?: string;
      dynamicQrOnly?: boolean;
    };
  };
  fromUser: { fullName: string };
}

/** Mục lọc trong "Vé của tôi"; `closed` = đã huỷ hoặc hết hạn. */
export type OrderTab = 'all' | 'PENDING' | 'CONFIRMED' | 'closed';

/** GET /orders/my-orders: cùng dạng phân trang với danh sách sự kiện của admin */
export interface OrderListResponse {
  message: string;
  data: Order[];
  pagination: OrderPagination;
  /** Số đơn mỗi mục, tính trên mọi trang */
  counts: Record<OrderTab, number>;
  /** Số sự kiện sắp tới còn giữ vé, tính trên mọi trang */
  upcomingEvents: number;
  /** Giờ hiện tại của server (ISO) -> bù lệch đồng hồ cho mã QR động */
  serverTime?: string;
  receivedTickets?: ReceivedTicket[];
}

/** Đơn đang giữ vé gần nhất trên máy này, để nhắc thanh toán mà không phải hỏi server. */
export interface HeldOrder { id: string; title: string; expiresAt: string }
const HELD_ORDER_KEY = 'heldOrder';
function readHeldOrder(): HeldOrder | null {
  try {
    const saved = JSON.parse(localStorage.getItem(HELD_ORDER_KEY) ?? 'null');
    return saved?.id && Date.parse(saved.expiresAt) > Date.now() ? saved : null;
  } catch {
    return null;
  }
}

export const useOrderStore = defineStore('order', () => {
  const heldOrder = ref<HeldOrder | null>(readHeldOrder());
  function forgetHeldOrder() {
    heldOrder.value = null;
    localStorage.removeItem(HELD_ORDER_KEY);
  }
  /** Gọi mỗi khi nhận được trạng thái mới của một đơn. */
  function trackHeldOrder(order: Order) {
    if (order.status === 'PENDING' && order.expiresAt && Date.parse(order.expiresAt) > Date.now()) {
      const title = order.tickets?.[0]?.ticketType?.event?.title ?? (heldOrder.value?.id === order.id ? heldOrder.value.title : '');
      heldOrder.value = { id: order.id, title, expiresAt: order.expiresAt };
      try { localStorage.setItem(HELD_ORDER_KEY, JSON.stringify(heldOrder.value)); } catch { /* chỉ mất lời nhắc sau F5 */ }
    } else if (heldOrder.value?.id === order.id) forgetHeldOrder();
  }

  const orders = ref<Order[]>([]);
  const receivedTickets = ref<ReceivedTicket[]>([]);
  const pagination = ref<OrderPagination>({
    total: 0,
    page: 1,
    limit: 20,
    totalPages: 0,
  });
  const counts = ref<Record<OrderTab, number>>({ all: 0, PENDING: 0, CONFIRMED: 0, closed: 0 });
  const upcomingEvents = ref(0);
  const loading = ref(false);
  let ordersTab: OrderTab = 'all';
  let ordersRequestId = 0;

  /**
   * Lệch đồng hồ server (ms) = Date.parse(serverTime) - Date.now(), lấy từ
   * response my-orders mới nhất. Mã QR động tính step theo giờ server; thiếu
   * bù này đồng hồ lệch có thể gây 409 "Mã QR đã hết hạn".
   */
  const clockOffsetMs = ref(0);

  /** Cổng thanh toán đang bật từ GET /payments/providers */
  const paymentProviders = ref<PaymentProvider[]>([]);
  /** VNPay đang là cổng thử -> hiện thẻ test ở trang thanh toán */
  const vnpaySandbox = ref(false);

  /**
   * Đặt vé. BE dùng distributed lock (Redlock) + transaction, nên có thể trả về:
   * - 201: thành công
   * - 400: hết vé / số lượng không hợp lệ / loại vé không tồn tại / mã giảm giá sai
   * - 401: chưa đăng nhập hoặc token hết hạn
   * - 403: token không hợp lệ
   * - 429: quá tải vì nhiều người cùng mua
   * Tất cả lỗi đều có dạng { message } bằng tiếng Việt -> hiển thị thẳng cho user.
   */
  async function createOrder(items: Array<{ ticketTypeId: string; quantity: number }>): Promise<CreateOrderResponse> {
    const response = await apiClient.post<CreateOrderResponse>('/orders', { items });
    trackHeldOrder(response.data.order);
    return response.data;
  }

  /** Chỉ hiển thị các cổng thực sự được server bật. */
  async function loadPaymentProviders(): Promise<PaymentProvider[]> {
    const response = await apiClient.get<{ data: PaymentProvider[]; vnpaySandbox?: boolean }>('/payments/providers');
    vnpaySandbox.value = response.data.vnpaySandbox === true;
    paymentProviders.value = response.data.data;
    return paymentProviders.value;
  }

  async function fetchOrder(id: string): Promise<Order> {
    const response = await apiClient.get<{ message: string; data: Order }>(`/orders/${id}`);
    replaceOrder(response.data.data);
    return response.data.data;
  }

  async function fetchOrderOffers(id: string): Promise<OrderOffer[]> {
    const { data } = await apiClient.get<{ data: OrderOffer[] }>(`/orders/${encodeURIComponent(id)}/offers`);
    return data.data;
  }

  async function applyPromo(id: string, code: string): Promise<Order> {
    const response = await apiClient.post<{ message: string; data: Order }>(`/orders/${id}/promo`, { code });
    replaceOrder(response.data.data);
    return response.data.data;
  }

  async function removePromo(id: string): Promise<Order> {
    const response = await apiClient.delete<{ message: string; data: Order }>(`/orders/${id}/promo`);
    replaceOrder(response.data.data);
    return response.data.data;
  }

  /** BE trả về { message, data, pagination }, mặc định 20 đơn mỗi trang */
  async function fetchMyOrders(page = 1, limit = 20, tab: OrderTab = ordersTab): Promise<OrderListResponse> {
    // Đổi mục nhanh thì response cũ có thể về sau: chỉ nhận của lượt gọi mới nhất.
    const requestId = ++ordersRequestId;
    ordersTab = tab;
    loading.value = true;
    try {
      const response = await apiClient.get<OrderListResponse>('/orders/my-orders', {
        params: { page, limit, ...(tab === 'all' ? {} : { status: tab }) },
      });
      if (requestId !== ordersRequestId) return response.data;
      orders.value = response.data.data;
      receivedTickets.value = response.data.receivedTickets ?? [];
      pagination.value = response.data.pagination;
      counts.value = response.data.counts;
      upcomingEvents.value = response.data.upcomingEvents;
      // Đơn được nhắc đã trả tiền, huỷ hoặc hết hạn ở nơi khác.
      const held = orders.value.find(order => order.id === heldOrder.value?.id);
      if (held) trackHeldOrder(held);
      else if (counts.value.PENDING === 0) forgetHeldOrder();
      const serverTime = response.data.serverTime;
      clockOffsetMs.value = serverTime ? Date.parse(serverTime) - Date.now() : 0;
      return response.data;
    } finally {
      if (requestId === ordersRequestId) loading.value = false;
    }
  }

  /**
   * Thay một đơn trong state bằng dữ liệu mới, giữ lại thông tin loại vé/sự kiện.
   *
   * /confirm và /cancel chỉ include `tickets` trần, nên mỗi ticket trả về KHÔNG
   * có `ticketType.event` (khác /orders/my-orders). Gán đè nguyên object sẽ làm
   * dòng vé mất tên loại vé và tên sự kiện cho tới khi F5. Ticket id không đổi
   * khi thanh toán/huỷ, nên ghép lại theo id là đủ.
   */
  function replaceOrder(updated: Order): void {
    trackHeldOrder(updated);
    const index = orders.value.findIndex((order) => order.id === updated.id);

    if (index === -1) {
      orders.value = [updated, ...orders.value];
      return;
    }

    const previousTickets = new Map(
      orders.value[index].tickets.map((ticket) => [ticket.id, ticket])
    );

    const merged: Order = {
      ...updated,
      tickets: updated.tickets.map((ticket) => ({
        ...ticket,
        ticketType: ticket.ticketType ?? previousTickets.get(ticket.id)?.ticketType,
      })),
    };

    orders.value = orders.value.map((order, i) => (i === index ? merged : order));
  }

  /**
   * Thanh toán giả lập: BE sinh qrCode cho từng vé và trả đơn đã CONFIRMED.
   * Gọi lại khi đơn đã CONFIRMED vẫn 200, nên bấm lại không phải lỗi.
   */
  async function confirmOrder(id: string): Promise<UpdateOrderResponse> {
    const response = await apiClient.post<UpdateOrderResponse>(`/orders/${id}/confirm`);
    replaceOrder(response.data.order);
    return response.data;
  }

  /** Huỷ đơn PENDING, BE trả vé về kho và trả đơn đã CANCELLED. */
  async function cancelOrder(id: string): Promise<UpdateOrderResponse> {
    const response = await apiClient.post<UpdateOrderResponse>(`/orders/${id}/cancel`);
    replaceOrder(response.data.order);
    return response.data;
  }

  /**
   * Bắt đầu thanh toán qua VNPay/MoMo. BE trả `paymentUrl` -> view chuyển trang
   * bằng window.location.href. Đơn tổng 0đ BE xác nhận luôn và trả `order`,
   * cập nhật tại chỗ như sau khi confirm.
   */
  async function payOrder(id: string, provider: 'VNPAY' | 'MOMO'): Promise<PayOrderResponse> {
    const response = await apiClient.post<PayOrderResponse>(`/orders/${id}/pay`, { provider });

    const order = response.data.data?.order;
    if (order) replaceOrder(order);

    return response.data;
  }

  /**
   * Chuyển một vé cho tài khoản khác. Thành công thì tải lại danh sách: vé đã
   * chuyển mất qrCode, vé được nhận cũng thay đổi.
   */
  async function transferTicket(ticketId: string, email: string) {
    const response = await apiClient.post<{ message: string; transfer: { ticketId: string; toUser: { fullName: string; email: string } } }>(
      `/tickets/${ticketId}/transfer`, { email },
    );
    await fetchMyOrders(pagination.value.page, pagination.value.limit);
    return response.data.transfer;
  }

  return {
    heldOrder,
    forgetHeldOrder,
    orders,
    receivedTickets,
    transferTicket,
    pagination,
    counts,
    upcomingEvents,
    loading,
    clockOffsetMs,
    paymentProviders,
    vnpaySandbox,
    createOrder,
    fetchMyOrders,
    fetchOrder,
    fetchOrderOffers,
    applyPromo,
    removePromo,
    confirmOrder,
    cancelOrder,
    loadPaymentProviders,
    payOrder,
  };
});
