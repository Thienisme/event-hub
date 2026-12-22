<script setup lang="ts">
import TicketDate from '@/components/TicketDate.vue';
import { categoryLabel } from '@/utils/categories';
import { mediaSrcset, resolveMediaUrl } from '@/utils/media';
import OrderStatusBadge from '@/components/OrderStatusBadge.vue';
import { ref, computed, nextTick, watch, onMounted, onUnmounted } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useOrderStore } from '../stores/order';
import type { Order, OrderStatus, OrderTab, OrderTicket, ReceivedTicket } from '../stores/order';
import { useAuthStore } from '../stores/auth';
import { useToastStore } from '../stores/toast';
import { formatPrice, formatDateTime } from '../utils/format';
import { CalendarDays, MapPin, Copy, Ticket, Timer, AlertCircle, QrCode, ChevronDown, Send, Gift } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import AppPagination from '@/components/AppPagination.vue';
import DynamicTicketQr from '../components/DynamicTicketQr.vue';
import TransferTicketDialog from '../components/TransferTicketDialog.vue';

const route = useRoute();
const router = useRouter();
const orderStore = useOrderStore();
const authStore = useAuthStore();
const toastStore = useToastStore();

const errorMessage = ref('');
const activeTab = ref<OrderTab>('all');

// Xem ghi chú ở HomeView: thiếu cờ này thì lần render đầu (trước onMounted)
// sẽ nháy lên "Bạn chưa có vé nào" dù user đang có đơn.
const loaded = ref(false);

const loadOrders = async (page?: number, limit?: number) => {
  errorMessage.value = '';
  try {
    await orderStore.fetchMyOrders(page, limit, activeTab.value);
  } catch (error: any) {
    const status = error.response?.status;

    // BE trả 403 khi token hết hạn/không hợp lệ, 401 khi thiếu token.
    // Token nằm ở localStorage nên store vẫn "tưởng" đã đăng nhập -> phải dọn tay.
    if (status === 401 || status === 403) {
      authStore.logout();
      router.push({ name: 'Login', query: { redirect: route.fullPath } });
      return;
    }

    errorMessage.value =
      error.response?.data?.message || 'Không tải được danh sách đơn hàng!';
  } finally {
    loaded.value = true;
  }
};

const changePage = (page: number) => {
  if (page < 1 || page > orderStore.pagination.totalPages || orderStore.loading) return;
  loadOrders(page, orderStore.pagination.limit);
  window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
};

/**
 * Đồng hồ đếm ngược dùng chung cho mọi đơn PENDING: một interval cập nhật
 * `now`, mỗi đơn tự tính phần còn lại. Nhờ vậy không phải tạo/thu dọn timer
 * cho từng đơn khi danh sách đổi.
 */
const now = ref(Date.now());
let countdownTimer: ReturnType<typeof setInterval> | undefined;

onMounted(() => {
  // Luôn về trang 1: đơn mới nhất nằm ở đó, người vừa đặt vé phải thấy ngay.
  void loadOrders().then(revealPaidOrder);
  countdownTimer = setInterval(() => {
    now.value = Date.now();
  }, 1000);
});

onUnmounted(() => {
  if (countdownTimer) clearInterval(countdownTimer);
});

const remainingMs = (order: Order): number => {
  if (!order.expiresAt) return 0;
  return new Date(order.expiresAt).getTime() - now.value;
};

/**
 * Quá giờ giữ chỗ nhưng job nền có thể chưa kịp chuyển EXPIRED. Server đã coi
 * đơn PENDING quá hạn là hết hạn (confirm trả 409), nên UI ẩn nút thao tác luôn.
 */
const isHoldExpired = (order: Order): boolean =>
  order.status === 'PENDING' && remainingMs(order) <= 0;

/** Nhãn hiển thị: đơn PENDING quá hạn trông giống EXPIRED dù DB chưa đổi. */
const displayStatus = (order: Order): OrderStatus =>
  eventOf(order)?.cancelledAt ? 'CANCELLED' : isHoldExpired(order) ? 'EXPIRED' : order.status;

const formatCountdown = (ms: number): string => {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
};

/** Đơn có giảm giá: subtotalAmount/discountAmount là Decimal (chuỗi) -> ép Number. */
const hasDiscount = (order: Order): boolean => Number(order.discountAmount) > 0;

/** Id đơn đang gửi request thanh toán/huỷ -> disable nút để tránh bấm hai lần. */
const actionOrderId = ref<string | null>(null);

const cancelTarget = ref<Order | null>(null);
const cancelLoading = ref(false);

const cancelMessage = computed(() => {
  if (!cancelTarget.value) return '';
  return `Đơn #${cancelTarget.value.id.slice(0, 8).toUpperCase()} sẽ bị huỷ và vé được trả lại cho sự kiện. Bạn không thể thanh toán đơn này nữa.`;
});

/**
 * 409 nghĩa là đơn đã bị tab/thiết bị khác huỷ, đã thanh toán, hoặc job hết hạn
 * vừa chạy. KHÔNG đăng xuất người dùng vì phiên vẫn hợp lệ; chỉ báo lỗi và tải
 * lại danh sách để giao diện phản ánh trạng thái thật.
 */
const handleActionError = async (error: any, fallback: string) => {
  const status = error.response?.status;

  if (status === 401 || (status === 403 && error.response?.data?.code !== 'DEMO_RESTRICTED')) {
    authStore.logout();
    router.push({ name: 'Login', query: { redirect: route.fullPath } });
    return;
  }

  toastStore.error(error.response?.data?.message || fallback);

  if (status === 409) {
    try {
      const currentPage = orderStore.pagination.page;
      const totalPages = orderStore.pagination.totalPages;
      await orderStore.fetchMyOrders(currentPage, orderStore.pagination.limit);
      // Nếu trang hiện tại không còn đơn nào và page > 1 thì lùi về trang trước
      if (orderStore.orders.length === 0 && currentPage > 1 && currentPage <= totalPages) {
        await loadOrders(currentPage - 1, orderStore.pagination.limit);
      }
    } catch {
      // Đây chỉ là lần tải lại để đồng bộ UI; lỗi chính đã hiện ở toast.
    }
  }
};

const askCancel = (order: Order) => {
  if (actionOrderId.value) return;
  cancelTarget.value = order;
};

const handleCancel = async () => {
  const order = cancelTarget.value;
  if (!order || cancelLoading.value) return;

  cancelLoading.value = true;
  actionOrderId.value = order.id;
  try {
    const response = await orderStore.cancelOrder(order.id);
    cancelTarget.value = null;
    toastStore.success(response.message || 'Đã huỷ đơn hàng!');
    // Số đếm mỗi mục đổi theo; ở mục "Chờ thanh toán" đơn vừa huỷ cũng rời danh sách.
    const { page, limit } = orderStore.pagination;
    await loadOrders(page, limit);
    if (!orderStore.orders.length && page > 1) await loadOrders(page - 1, limit);
  } catch (error: any) {
    cancelTarget.value = null;
    await handleActionError(error, 'Huỷ đơn thất bại, vui lòng thử lại!');
  } finally {
    cancelLoading.value = false;
    actionOrderId.value = null;
  }
};

/** Mã QR đang xem lớn trong hộp thoại. */
const selectedQr = ref<{ ticketId: string; qrCode: string; label: string; dynamicQrOnly: boolean } | null>(null);

const openQr = (order: Order, ticket: OrderTicket) => {
  if (displayStatus(order) !== 'CONFIRMED' || !ticket.qrCode) return;

  const position = order.tickets.findIndex((item) => item.id === ticket.id) + 1;
  selectedQr.value = {
    ticketId: ticket.id,
    qrCode: ticket.qrCode,
    label: `${ticket.ticketType?.name ?? 'Vé'} · Vé ${position}/${order.tickets.length}`,
    dynamicQrOnly: ticket.ticketType?.event?.dynamicQrOnly ?? false,
  };
};

const openReceivedQr = (ticket: ReceivedTicket) => {
  if (ticket.ticketType.event.cancelledAt || !ticket.qrCode) return;
  selectedQr.value = {
    ticketId: ticket.id,
    qrCode: ticket.qrCode,
    label: `${ticket.ticketType.name} · ${ticket.ticketType.event.title}`,
    dynamicQrOnly: ticket.ticketType.event.dynamicQrOnly ?? false,
  };
};

/** Vé đang mở hộp thoại chuyển nhượng. */
const transferTarget = ref<{ id: string; label: string } | null>(null);

/** Server cũng kiểm lại; ở đây chỉ để ẩn nút khi chắc chắn không chuyển được. */
const canTransfer = (ticket: { qrCode?: string | null; checkedInAt?: string | null; transferred?: boolean }, startTime?: string) =>
  !!ticket.qrCode && !ticket.checkedInAt && !ticket.transferred && !!startTime && new Date(startTime).getTime() > Date.now();

const openTransfer = (id: string, label: string) => {
  transferTarget.value = { id, label };
};

/**
 * BE tạo mỗi vé là 1 record riêng (quantity vé = quantity record),
 * nên gom lại theo ticketTypeId để hiển thị thành dòng "VIP x 2".
 */
interface TicketLine {
  id: string;
  name: string;
  price: number | string;
  quantity: number;
  event?: { title: string; startTime: string; location: string };
}

const groupTickets = (order: Order): TicketLine[] => {
  const grouped = new Map<string, TicketLine>();

  for (const ticket of order.tickets) {
    const current = grouped.get(ticket.ticketTypeId);
    if (current) {
      current.quantity += 1;
    } else {
      grouped.set(ticket.ticketTypeId, {
        id: ticket.ticketTypeId,
        name: ticket.ticketType?.name ?? 'Loại vé',
        price: ticket.ticketType?.price ?? 0,
        quantity: 1,
        event: ticket.ticketType?.event,
      });
    }
  }

  return Array.from(grouped.values());
};
const eventOf = (order: Order) => order.tickets[0]?.ticketType?.event;
const failedImages = ref(new Set<string>());
const imageOf = (order: Order) => failedImages.value.has(order.id) ? null : resolveMediaUrl(eventOf(order)?.bannerUrl);
const isClosed = (order: Order) => ['CANCELLED', 'EXPIRED'].includes(displayStatus(order));
const upcomingOrders = computed(() => orderStore.orders
  // Đơn đã chuyển hết vé cho người khác không còn là "vé sắp tới" của mình.
  .filter(order => displayStatus(order) === 'CONFIRMED' && order.tickets.some(ticket => !ticket.transferred)
    && new Date(eventOf(order)?.startTime ?? '').getTime() > now.value)
  .sort((a, b) => new Date(eventOf(a)!.startTime).getTime() - new Date(eventOf(b)!.startTime).getTime()));
const nextOrder = computed(() => upcomingOrders.value[0]);
const summary = computed(() => {
  const upcoming = orderStore.upcomingEvents;
  const pending = orderStore.counts.PENDING;
  return [upcoming ? `${upcoming} sự kiện sắp tới` : '', pending ? `${pending} đơn chờ thanh toán` : ''].filter(Boolean).join(' · ');
});
const nextCountdown = computed(() => {
  if (!nextOrder.value) return '';
  const start = new Date(eventOf(nextOrder.value)!.startTime);
  const today = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  if (today.format(start) === today.format(now.value)) return 'Hôm nay';
  const hours = (start.getTime() - now.value) / 3600000;
  if (hours < 24) return `còn ${Math.ceil(hours)} giờ`;
  // Đếm theo ngày trên lịch Việt Nam (UTC+7, không đổi giờ mùa), không làm tròn số giờ.
  const dayIndex = (time: number) => Math.floor((time + 7 * 3600000) / 86400000);
  return `còn ${dayIndex(start.getTime()) - dayIndex(now.value)} ngày`;
});
const revealQr = async (id: string, smooth = true) => {
  expandedOrders.value[id] = true;
  await nextTick();
  document.getElementById(`order-${id}`)?.scrollIntoView({ block: 'start', behavior: !smooth || window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
};
const revealNextQr = () => { if (nextOrder.value) void revealQr(nextOrder.value.id); };
/** Vừa thanh toán xong (?order=<id>): mở sẵn mã QR của đúng đơn đó. */
async function revealPaidOrder() {
  const id = route.query.order;
  if (typeof id !== 'string' || errorMessage.value) return;
  try {
    // Đơn đặt từ lâu mới trả tiền có thể không nằm ở trang 1.
    if (!orderStore.orders.some(order => order.id === id)) await orderStore.fetchOrder(id);
  } catch { return; }
  if (orderStore.orders.some(order => order.id === id && displayStatus(order) === 'CONFIRMED')) await revealQr(id, false);
}
const expandedOrders = ref<Record<string, boolean>>({});
const defaultExpandedId = computed(() => nextOrder.value?.id);
const isQrExpanded = (id: string) => expandedOrders.value[id] ?? id === defaultExpandedId.value;
const toggleQr = (id: string) => { expandedOrders.value[id] = !isQrExpanded(id); };
// Lọc và đếm ở server để đúng trên mọi trang, không chỉ trang đang xem.
watch(activeTab, () => loadOrders(1, orderStore.pagination.limit));
const statusTabs = computed(() => ([
  { value: 'all', label: 'Tất cả' },
  { value: 'PENDING', label: 'Chờ thanh toán' },
  { value: 'CONFIRMED', label: 'Đã xác nhận' },
  { value: 'closed', label: 'Đã huỷ/Hết hạn' },
] as const).map(tab => ({ ...tab, count: orderStore.counts[tab.value] })));
const copyOrderId = async (id: string) => {
  try {
    await navigator.clipboard.writeText(id);
    toastStore.success('Đã sao chép mã đơn');
  } catch {
    toastStore.error('Không thể sao chép mã đơn. Vui lòng thử lại.');
  }
};
</script>

<template>
  <div class="min-h-screen bg-surface px-4 py-8 text-foreground sm:px-6 sm:py-12">
    <div class="mx-auto max-w-6xl space-y-8">
      <header>
        <h1 class="text-3xl sm:text-4xl font-extrabold tracking-tight">Vé của tôi</h1>
        <p v-if="loaded && !orderStore.loading && !errorMessage && summary" class="mt-2 text-sm text-muted-foreground">{{ summary }}</p>
      </header>

      <section v-if="orderStore.receivedTickets.length" aria-labelledby="received-title" class="space-y-4">
        <div>
          <h2 id="received-title" class="flex items-center gap-2 text-xl font-bold tracking-tight"><Gift class="size-5 text-primary" aria-hidden="true" />Vé được chuyển cho bạn</h2>
          <p class="mt-1 text-sm text-muted-foreground">Vé người khác đã chuyển sang tài khoản của bạn.</p>
        </div>
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <article v-for="ticket in orderStore.receivedTickets" :key="ticket.id" :data-tone="ticket.ticketType.event.category" class="paper flex min-w-0 flex-col gap-4 rounded-sm p-4">
            <div class="flex min-w-0 gap-3">
              <TicketDate :value="ticket.ticketType.event.startTime" :category="ticket.ticketType.event.category" class="shrink-0" />
              <div class="min-w-0 space-y-1">
                <h3 class="line-clamp-2 font-semibold">{{ ticket.ticketType.event.title }}</h3>
                <p class="flex items-center gap-1.5 text-xs text-muted-foreground"><CalendarDays class="size-3.5 shrink-0" aria-hidden="true" />{{ formatDateTime(ticket.ticketType.event.startTime) }}</p>
                <p class="flex items-center gap-1.5 text-xs text-muted-foreground"><MapPin class="size-3.5 shrink-0" aria-hidden="true" /><span class="line-clamp-1">{{ ticket.ticketType.event.location }}</span></p>
                <p class="text-xs">{{ ticket.ticketType.name }} · <span class="text-muted-foreground">Từ {{ ticket.fromUser.fullName }}</span></p>
              </div>
            </div>
            <Badge variant="outline" class="h-auto max-w-full self-center whitespace-normal py-1 text-center leading-snug" :class="ticket.checkedInAt ? 'border-success/30 bg-success/10 text-success' : 'text-muted-foreground'">
              {{ ticket.checkedInAt ? `Đã check-in lúc ${formatDateTime(ticket.checkedInAt)}` : 'Chưa check-in' }}
            </Badge>
            <Badge v-if="ticket.ticketType.event.cancelledAt" variant="destructive">Sự kiện đã huỷ</Badge>
            <DynamicTicketQr v-if="!ticket.ticketType.event.cancelledAt && ticket.qrCode" :ticket-id="ticket.id" :qr-code="ticket.qrCode" :size="132" :offset-ms="orderStore.clockOffsetMs" />
            <div class="mt-auto flex flex-wrap justify-center gap-2">
              <Button v-if="!ticket.ticketType.event.cancelledAt && ticket.qrCode" variant="ghost" size="sm" class="text-primary" @click="openReceivedQr(ticket)">Xem lớn</Button>
              <Button v-if="!ticket.ticketType.event.cancelledAt && canTransfer(ticket, ticket.ticketType.event.startTime)" variant="outline" size="sm" @click="openTransfer(ticket.id, `${ticket.ticketType.name} · ${ticket.ticketType.event.title}`)"><Send class="size-4" aria-hidden="true" />Chuyển vé</Button>
            </div>
          </article>
        </div>
      </section>

      <Tabs v-model="activeTab" class="min-w-0 gap-5">
        <TabsList aria-label="Lọc đơn theo trạng thái" class="grid h-auto! w-full grid-cols-2 gap-1 rounded-lg p-1 sm:grid-cols-4">
          <TabsTrigger v-for="tab in statusTabs" :key="tab.value" :value="tab.value" class="min-w-0 gap-1.5 px-2 py-2.5 text-xs sm:text-sm">
            {{ tab.label }} <span class="text-muted-foreground tabular-nums">{{ tab.count }}</span>
          </TabsTrigger>
        </TabsList>
        <TabsContent :value="activeTab" class="min-w-0 space-y-5">
          <div v-if="orderStore.loading || !loaded" role="status" aria-label="Đang tải vé" class="space-y-5">
            <div v-for="n in 3" :key="n" class="grid rounded-lg border bg-background sm:grid-cols-[176px_minmax(0,1fr)_200px]">
              <Skeleton class="aspect-[16/9] w-full rounded-t-lg sm:aspect-auto sm:min-h-40 sm:rounded-l-lg sm:rounded-tr-none" />
              <div class="space-y-4 p-5"><Skeleton class="h-3 w-20" /><Skeleton class="h-6 w-4/5" /><Skeleton class="h-4 w-3/5" /><Skeleton class="h-4 w-2/5" /></div>
              <div class="space-y-4 border-t border-dashed p-5 sm:border-t-0 sm:border-l"><Skeleton class="h-5 w-24" /><Skeleton class="h-8 w-32" /><Skeleton class="h-10 w-full" /></div>
            </div>
          </div>
          <Card v-else-if="errorMessage" role="alert" class="shadow-none ring-0 border border-border bg-background items-center rounded-lg p-8 text-center">
            <AlertCircle class="size-10 text-danger" aria-hidden="true" />
            <div><h2 class="font-semibold">Không tải được danh sách vé</h2><p class="mt-2 break-words text-sm text-muted-foreground">{{ errorMessage }}</p></div>
            <Button @click="loadOrders(orderStore.pagination.page, orderStore.pagination.limit)">Thử lại</Button>
          </Card>
          <Card v-else-if="orderStore.orders.length === 0" class="shadow-none ring-0 border border-border bg-background items-center rounded-lg px-5 py-12 text-center">
            <div><h2 class="text-lg font-semibold tracking-tight">{{ orderStore.counts.all === 0 ? (orderStore.receivedTickets.length ? 'Bạn chưa mua vé nào' : 'Bạn chưa có vé nào') : 'Không có đơn nào ở mục này' }}</h2>
              <p class="mt-2 text-sm text-muted-foreground">{{ orderStore.counts.all === 0 ? 'Vé đã đặt sẽ xuất hiện ở đây.' : 'Chọn mục khác để xem các đơn đã đặt.' }}</p></div>
            <Button @click="router.push({ name: 'Home' })">Khám phá sự kiện</Button>
          </Card>
          <div v-else class="space-y-5">
            <section v-if="activeTab === 'all' && nextOrder" :data-tone="eventOf(nextOrder)?.category" class="paper flex min-w-0 flex-wrap items-center gap-3 rounded-sm p-4 sm:flex-nowrap" aria-label="Sự kiện sắp tới">
              <TicketDate :value="eventOf(nextOrder)?.startTime" :category="eventOf(nextOrder)?.category" class="shrink-0" />
              <div class="min-w-0 flex-1 space-y-1">
                <p class="text-xs font-semibold uppercase tracking-widest text-tone-ink">Sắp tới · {{ nextCountdown }}</p>
                <h2 class="line-clamp-1 font-semibold">{{ eventOf(nextOrder)?.title }}</h2>
                <p class="line-clamp-1 text-sm text-muted-foreground">{{ formatDateTime(eventOf(nextOrder)?.startTime) }} · {{ eventOf(nextOrder)?.location }}</p>
              </div>
              <Button class="w-full shrink-0 sm:w-auto" @click="revealNextQr"><QrCode class="size-4" aria-hidden="true" />Mở mã QR</Button>
            </section>
            <article v-for="order in orderStore.orders" :data-tone="isClosed(order) ? undefined : eventOf(order)?.category" :id="`order-${order.id}`" :key="order.id" class="paper group relative min-w-0 scroll-mt-20 rounded-sm">
              <div class="grid min-w-0 sm:grid-cols-[176px_minmax(0,1fr)_200px]">
                <div class="relative aspect-[2/1] min-h-40 overflow-hidden rounded-t-sm bg-muted sm:aspect-auto sm:rounded-l-sm sm:rounded-tr-none">
                  <img v-if="imageOf(order)" :srcset="mediaSrcset(eventOf(order)?.bannerUrl)" sizes="(min-width: 640px) 176px, 100vw" :src="imageOf(order)!" alt="" loading="lazy" class="absolute inset-0 h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02] motion-reduce:transform-none" :class="{ 'grayscale opacity-60': isClosed(order) }" @error="failedImages.add(order.id)" />
                  <div v-else class="absolute inset-0 flex items-center justify-center" :class="{ 'grayscale opacity-60': isClosed(order) }"><Ticket class="size-6 text-muted-foreground" aria-hidden="true" /></div>
                  <TicketDate :value="eventOf(order)?.startTime" :category="isClosed(order) ? undefined : eventOf(order)?.category" class="absolute left-3 top-3" />
                </div>
                <div class="flex min-w-0 flex-col gap-3 p-5">
                  <p class="font-mono text-xs font-semibold uppercase tracking-widest text-tone-ink">{{ categoryLabel(eventOf(order)?.category ?? 'OTHER') }}</p>
                  <h2 class="break-words text-2xl font-extrabold leading-tight">
                    <RouterLink v-if="eventOf(order)?.slug" :to="`/events/${eventOf(order)?.slug}`" class="underline-offset-4 hover:underline">{{ eventOf(order)?.title }}</RouterLink>
                    <template v-else>{{ eventOf(order)?.title || 'Sự kiện' }}</template>
                  </h2>
                  <p v-if="eventOf(order)?.startTime" class="flex items-start gap-2 text-sm text-muted-foreground"><CalendarDays class="mt-0.5 size-4 shrink-0" aria-hidden="true" />{{ formatDateTime(eventOf(order)?.startTime) }}</p>
                  <p v-if="eventOf(order)?.location" class="flex min-w-0 items-start gap-2 text-sm text-muted-foreground"><MapPin class="mt-0.5 size-4 shrink-0" aria-hidden="true" /><span class="min-w-0 break-words">{{ eventOf(order)?.location }}</span></p>
                  <p class="break-words text-sm">{{ groupTickets(order).map(line => `${line.name} × ${line.quantity}`).join(' · ') }}</p>
                  <div class="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <span class="tabular-nums">#{{ order.id.slice(0, 8).toUpperCase() }}</span>
                    <Button variant="ghost" size="icon" class="size-7" :aria-label="`Sao chép mã đơn ${order.id.slice(0, 8).toUpperCase()}`" title="Sao chép mã đơn" @click="copyOrderId(order.id)"><Copy class="size-3.5" aria-hidden="true" /></Button>
                    <span>Đặt lúc {{ formatDateTime(order.createdAt) }}</span>
                  </div>
                </div>
                <div class="relative flex min-w-0 flex-col gap-4 rounded-b-sm border-t-2 border-dashed border-paper-foreground/25 bg-tone-soft p-5 sm:rounded-bl-none sm:rounded-r-sm sm:border-t-0 sm:border-l-2">
                  <span aria-hidden="true" class="absolute -left-2.5 -top-2.5 size-5 rounded-full bg-surface" />
                  <span aria-hidden="true" class="absolute -right-2.5 -top-2.5 size-5 rounded-full bg-surface sm:-bottom-2.5 sm:-left-2.5 sm:top-auto sm:right-auto" :class="{ 'sm:hidden': displayStatus(order) === 'CONFIRMED' && isQrExpanded(order.id) }" />
                  <div class="flex flex-wrap items-center gap-2"><Badge v-if="eventOf(order)?.cancelledAt" variant="destructive">Sự kiện đã huỷ</Badge><OrderStatusBadge v-else :status="displayStatus(order)" /><Badge v-if="route.query.order === order.id" variant="outline">Vừa mua</Badge></div>
                  <div>
                    <p v-if="hasDiscount(order)" class="flex flex-wrap gap-x-2 text-xs tabular-nums"><span class="text-muted-foreground line-through">{{ formatPrice(order.subtotalAmount) }}</span><span class="text-success">Giảm {{ formatPrice(order.discountAmount) }}</span></p>
                    <p class="break-words font-mono text-2xl font-bold tabular-nums" :class="{ 'text-muted-foreground': isClosed(order) }">{{ formatPrice(order.totalAmount) }}</p>
                  </div>
                  <div v-if="eventOf(order)?.cancelledAt" class="space-y-1 text-sm">
                    <p v-if="eventOf(order)?.cancelReason" class="line-clamp-2 break-words text-muted-foreground">{{ eventOf(order)?.cancelReason }}</p>
                    <p v-if="order.refundStatus === 'PENDING'" class="font-medium text-warning">Đang chờ hoàn tiền</p>
                    <p v-else-if="order.refundStatus === 'REFUNDED'" class="font-medium text-success">Đã hoàn tiền {{ formatDateTime(order.refundedAt) }}</p>
                  </div>
                  <div v-if="order.status === 'PENDING' && !eventOf(order)?.cancelledAt" class="mt-auto space-y-2">
                    <p v-if="isHoldExpired(order)" class="text-sm text-muted-foreground">Đã hết thời gian giữ vé</p>
                    <template v-else>
                      <p class="flex items-start gap-2 text-sm"><Timer class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" /><span>Giữ vé còn <span class="font-semibold tabular-nums">{{ formatCountdown(remainingMs(order)) }}</span></span></p>
                      <Button class="min-h-10 w-full bg-brand text-brand-foreground hover:bg-brand/90" :disabled="!!actionOrderId" @click="router.push({ name: 'Checkout', params: { orderId: order.id } })">Thanh toán</Button>
                      <Button variant="ghost" size="sm" class="min-h-10 w-full text-danger hover:text-danger" :disabled="!!actionOrderId" @click="askCancel(order)">Huỷ đơn</Button>
                    </template>
                  </div>
                  <Button v-else-if="displayStatus(order) === 'CONFIRMED'" variant="outline" class="mt-auto min-h-10 w-full" :aria-expanded="isQrExpanded(order.id)" :aria-controls="`order-tickets-${order.id}`" @click="toggleQr(order.id)"><QrCode class="size-4" aria-hidden="true" />Xem {{ order.tickets.length }} vé<ChevronDown class="size-4 transition-transform duration-200 motion-reduce:transition-none" :class="{ 'rotate-180': isQrExpanded(order.id) }" aria-hidden="true" /></Button>
                  <Button v-else-if="eventOf(order)?.slug" variant="ghost" as-child class="mt-auto min-h-10 w-full"><RouterLink :to="`/events/${eventOf(order)?.slug}`">Xem sự kiện</RouterLink></Button>
                </div>
              </div>
              <section v-if="displayStatus(order) === 'CONFIRMED'" v-show="isQrExpanded(order.id)" :id="`order-tickets-${order.id}`" class="relative rounded-b-sm border-t-2 border-dashed border-paper-foreground/25 bg-muted/60 p-5 sm:p-6">
                <span aria-hidden="true" class="absolute -left-2.5 -top-2.5 size-5 rounded-full bg-surface" />
                <span aria-hidden="true" class="absolute -right-2.5 -top-2.5 size-5 rounded-full bg-surface" />
                <h3 class="font-semibold">Mã QR vào cổng</h3>
                <p class="mt-1 text-xs leading-relaxed text-muted-foreground">Xuất trình mã này khi soát vé. Mỗi vé có một mã riêng.</p>
                <div class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  <div v-for="(ticket, index) in order.tickets" :key="ticket.id" class="flex min-w-0 flex-col items-center rounded-lg border bg-background p-3">
                    <p class="mb-2 text-xs font-medium">Vé {{ index + 1 }}</p>
                    <Badge variant="outline" class="mb-3 h-auto max-w-full whitespace-normal py-1 text-center leading-snug" :class="ticket.checkedInAt ? 'border-success/30 bg-success/10 text-success' : 'text-muted-foreground'">
                      {{ ticket.checkedInAt ? `Đã check-in lúc ${formatDateTime(ticket.checkedInAt)}` : 'Chưa check-in' }}
                    </Badge>
                    <p v-if="ticket.transferred" class="flex flex-1 items-center py-6 text-center text-xs text-muted-foreground">Đã chuyển cho {{ ticket.transferredTo?.fullName }}</p>
                    <DynamicTicketQr v-else-if="ticket.qrCode" :ticket-id="ticket.id" :qr-code="ticket.qrCode" :size="132" :offset-ms="orderStore.clockOffsetMs" />
                    <p v-else class="py-6 text-center text-xs text-muted-foreground">Chưa có mã QR</p>
                    <Button v-if="ticket.qrCode && !ticket.transferred" variant="ghost" size="sm" class="mt-2 text-primary" :aria-label="`Xem lớn mã QR vé ${index + 1}`" @click="openQr(order, ticket)">Xem lớn</Button>
                    <Button v-if="canTransfer(ticket, ticket.ticketType?.event?.startTime ?? eventOf(order)?.startTime)" variant="outline" size="sm" class="mt-1" :aria-label="`Chuyển vé ${index + 1}`" @click="openTransfer(ticket.id, `${ticket.ticketType?.name ?? 'Vé'} · Vé ${index + 1}/${order.tickets.length}`)"><Send class="size-4" aria-hidden="true" />Chuyển vé</Button>
                  </div>
                </div>
              </section>
            </article>
          </div>
        </TabsContent>
      </Tabs>

      <AppPagination
        v-if="orderStore.orders.length > 0"
        :page="orderStore.pagination.page"
        :total-pages="orderStore.pagination.totalPages"
        :total="orderStore.pagination.total"
        total-label="đơn"
        :loading="orderStore.loading"
        aria-label="Phân trang đơn vé"
        @change="changePage"
      />
    </div>

    <ConfirmDialog :open="cancelTarget !== null" title="Huỷ đơn hàng?" :message="cancelMessage" confirm-label="Huỷ đơn" cancel-label="Giữ lại" danger :loading="cancelLoading" @cancel="cancelTarget = null" @confirm="handleCancel" />
    <TransferTicketDialog :ticket="transferTarget" @close="transferTarget = null" />
    <Dialog :open="selectedQr !== null" @update:open="(open) => { if (!open) selectedQr = null; }">
      <DialogContent class="max-w-sm rounded-lg">
        <template v-if="selectedQr">
          <DialogHeader><DialogTitle class="break-words pr-6">{{ selectedQr.label }}</DialogTitle><DialogDescription>Mở màn hình này tại cổng, mã tự đổi mỗi 30 giây. Ảnh chụp màn hình sẽ không dùng được.</DialogDescription></DialogHeader>
          <DynamicTicketQr :ticket-id="selectedQr.ticketId" :qr-code="selectedQr.qrCode" :size="288" :offset-ms="orderStore.clockOffsetMs" />
          <div v-if="!selectedQr.dynamicQrOnly" class="space-y-1 text-center">
            <p class="text-xs font-medium">Mã dự phòng (nhập tay tại cổng)</p>
            <p class="break-all text-xs text-muted-foreground">{{ selectedQr.qrCode }}</p>
          </div>
          <Button variant="outline" class="w-full" @click="selectedQr = null">Đóng</Button>
        </template>
      </DialogContent>
    </Dialog>
  </div>
</template>
