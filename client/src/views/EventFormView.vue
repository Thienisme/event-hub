<script setup lang="ts">
import { ArrowLeft, Plus, Trash2 } from '@lucide/vue';
import DateTimePicker from '@/components/DateTimePicker.vue';
import ToggleSwitch from '@/components/ToggleSwitch.vue';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EVENT_CATEGORIES, type EventCategory } from '@/utils/categories';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { ref, onMounted, onUnmounted, computed, watch } from 'vue';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { fetchOrganizations, type Organization } from '@/api/organizations';
import type { ManagedEvent } from '@/stores/manage';
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import { useAuthStore } from '../stores/auth';
import { useEventStore } from '../stores/event';
import apiClient from '../api/axios';
import AppAlert from '../components/AppAlert.vue';
import BannerUploader from '../components/BannerUploader.vue';
import { toAppDateTimeInput, fromAppDateTimeInput, formatPrice } from '../utils/format';
import type { EventItem, TicketType } from '../stores/event';

interface TicketTypeForm {
  /** Có id = loại vé đã tồn tại (BE update tại chỗ). Không id = loại vé mới. */
  id?: string;
  name: string;
  price: number | string;
  totalQuantity: number;
  saleStart: string;
  saleEnd: string;
}

interface ApiResponse {
  message: string;
  event?: EventItem;
}

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const eventStore = useEventStore();

/**
 * id phải là COMPUTED, không phải giá trị capture một lần.
 *
 * Trước đây `const eventId = route.params.id` chỉ đọc param đúng một lần lúc
 * component được setup. Vue-router tái sử dụng component khi chỉ khác param,
 * nên điều hướng /events/1/edit -> /events/2/edit sẽ vẫn tải và CẬP NHẬT
 * sự kiện 1 trong khi user đang nhìn sự kiện 2.
 */
const eventId = computed(() => (route.params.id as string | undefined) || undefined);
const isEditMode = computed(() => !!eventId.value);
const organizations = ref<Organization[]>([]);
const organizationId = ref('');
const organizationName = ref('');
const groupsLoading = ref(false);
const groupsError = ref('');
const createGroups = computed(() => organizations.value.filter(org => org.permissions.includes('event.create')));
const cannotCreate = computed(() => !createGroups.value.length && (!authStore.isOrganizer || organizations.value.length > 0));
let groupsRequest: AbortController | undefined;

async function loadCreateGroups() {
  groupsRequest?.abort();
  const request = new AbortController();
  groupsRequest = request;
  groupsLoading.value = true;
  groupsError.value = '';
  try {
    const list = await fetchOrganizations(request.signal);
    if (request.signal.aborted) return;
    organizations.value = list;
    organizationId.value = createGroups.value.length === 1 ? (createGroups.value[0]?.id ?? '') : '';
  } catch (error: any) {
    if (!request.signal.aborted) groupsError.value = error.response?.data?.message || 'Không tải được danh sách nhóm.';
  } finally {
    if (!request.signal.aborted) groupsLoading.value = false;
  }
}

// API quản lý trả tên nhóm kể cả khi dữ liệu chi tiết chỉ có ID nhóm.
async function loadOrganizationName(event: EventItem, signal: AbortSignal) {
  const name = event.organization?.name
    ?? authStore.user?.organizations?.find(org => org.id === event.organizationId)?.name;
  if (name) return name;

  let page = 1;
  let totalPages = 1;
  do {
    const { data } = await apiClient.get<{ data: ManagedEvent[]; pagination: { totalPages: number } }>('/organizer/events', {
      params: { page, search: event.title },
      signal,
    });
    const managedEvent = data.data.find(item => item.id === event.id);
    if (managedEvent) return managedEvent.organization?.name ?? '';
    totalPages = data.pagination.totalPages;
    page += 1;
  } while (page <= totalPages);
  return '';
}
const minimumStartTime = computed(() => isEditMode.value ? undefined : toAppDateTimeInput(new Date().toISOString()));

/**
 * Giới hạn nhập liệu — PHẢI khớp với cột DB và với LIMITS ở
 * server/src/utils/validation.ts.
 *
 * Mục đích: chặn lỗi NGAY LÚC GÕ, thay vì để dữ liệu vượt giới hạn bay tới
 * MySQL rồi mới nhận về 500 "Lỗi máy chủ" không rõ nguyên nhân.
 */
const LIMITS = {
  TITLE: 255,
  DESCRIPTION: 5000,
  LOCATION: 255,
  BANNER_URL: 500,
  TICKET_NAME: 100,
  PRICE: 9_999_999_999.99,
  QUANTITY: 2_147_483_647,
  /**
   * Biên trên của `orders.totalAmount` (DECIMAL(12,2)).
   *
   * Giá và số lượng được kiểm tra riêng, nhưng tích của chúng thì phải vừa
   * biên này — nếu không thì tạo sự kiện được nhưng mọi đơn đặt vé đều lỗi.
   */
  MAX_ORDER_AMOUNT: 9_999_999_999.99,
} as const;

const queueEnabled = ref(false);
const queueActiveLimit = ref(100);
const dynamicQrOnly = ref(false);
const category = ref<EventCategory>('OTHER');
const title = ref('');
const description = ref('');
const location = ref('');
const bannerUrl = ref('');
const startTime = ref('');
const endTime = ref('');
const ticketTypes = ref<TicketTypeForm[]>([]);
const isLoading = ref(false);
/** Đang nạp dữ liệu sự kiện để sửa -> chặn submit để không lưu nhầm form rỗng. */
const isLoadingEvent = ref(false);
/** BannerUploader đang tải ảnh lên -> khoá nút submit để không lưu banner dở dang. */
const isUploadingBanner = ref(false);
const errorMessage = ref('');
const successMessage = ref('');

/** Số ký tự mô tả còn lại — để người dùng thấy được giới hạn trước khi gõ quá. */
const descriptionRemaining = computed(() => LIMITS.DESCRIPTION - description.value.length);

/** Timer chuyển hướng sang trang chi tiết sau khi tạo sự kiện (xem handleSubmit). */
let redirectTimer: ReturnType<typeof setTimeout> | undefined;

/** Xoá sạch form trước khi nạp sự kiện khác, tránh để lại dữ liệu cũ. */
const resetForm = () => {
  organizationName.value = '';
  organizationId.value = '';
  queueEnabled.value = false;
  queueActiveLimit.value = 100;
  dynamicQrOnly.value = false;
  category.value = 'OTHER';
  title.value = '';
  description.value = '';
  location.value = '';
  bannerUrl.value = '';
  startTime.value = '';
  endTime.value = '';
  ticketTypes.value = [];
  errorMessage.value = '';
  successMessage.value = '';
};

/**
 * Hỏi trước khi rời trang nếu form có thay đổi chưa lưu. `savedForm` là nội dung lúc
 * mở form hoặc lần lưu gần nhất; nhóm tổ chức được chọn tự động nên không tính.
 */
const formSnapshot = () => JSON.stringify([
  queueEnabled.value, queueActiveLimit.value, dynamicQrOnly.value, category.value, title.value, description.value,
  location.value, bannerUrl.value, startTime.value, endTime.value, ticketTypes.value,
]);
const savedForm = ref('');
const hasUnsavedChanges = () => !isLoadingEvent.value && formSnapshot() !== savedForm.value;
const leaveDialogOpen = ref(false);
let answerLeave: ((leave: boolean) => void) | undefined;
const resolveLeave = (leave: boolean) => {
  leaveDialogOpen.value = false;
  answerLeave?.(leave);
  answerLeave = undefined;
};
const confirmLeave = () => {
  // Hết phiên hoặc đăng xuất thì không giữ lại được nữa.
  if (!authStore.isAuthenticated || !hasUnsavedChanges()) return true;
  answerLeave?.(false);
  leaveDialogOpen.value = true;
  return new Promise<boolean>((resolve) => { answerLeave = resolve; });
};
onBeforeRouteLeave(confirmLeave);
onBeforeRouteUpdate(confirmLeave);
// Đóng tab hoặc tải lại trang: trình duyệt tự hiện hộp thoại của nó.
const warnBeforeUnload = (event: BeforeUnloadEvent) => { if (hasUnsavedChanges()) event.preventDefault(); };
onMounted(() => window.addEventListener('beforeunload', warnBeforeUnload));

const loadEventForEdit = async (id: string, signal: AbortSignal) => {
  isLoadingEvent.value = true;
  try {
    const event = await eventStore.fetchEventById(id);
    if (signal.aborted) return;
    if (event) {
      queueEnabled.value = event.queueEnabled ?? false;
      queueActiveLimit.value = event.queueActiveLimit ?? 100;
      dynamicQrOnly.value = event.dynamicQrOnly ?? false;
      category.value = event.category || 'OTHER';
      title.value = event.title;
      description.value = event.description || '';
      location.value = event.location;
      bannerUrl.value = event.bannerUrl || '';
      // Chuyển từ UTC (BE) sang giờ nghiệp vụ cho ô datetime-local.
      // Cắt chuỗi ISO thẳng sẽ đưa nhầm giờ UTC vào ô nhập -> lệch múi giờ.
      startTime.value = toAppDateTimeInput(event.startTime);
      endTime.value = toAppDateTimeInput(event.endTime);
      // Phải giữ `id`: BE dựa vào id để update tại chỗ và giữ nguyên số vé đã bán.
      // Bỏ id đi thì mỗi lần lưu sẽ tạo loại vé mới và xoá loại chưa bán.
      ticketTypes.value = event.ticketTypes?.map((t: TicketType) => ({
        id: t.id,
        saleStart: t.saleStart ? toAppDateTimeInput(t.saleStart) : '',
        saleEnd: t.saleEnd ? toAppDateTimeInput(t.saleEnd) : '',
        name: t.name,
        price: t.price,
        totalQuantity: t.totalQuantity,
      })) || [];
      savedForm.value = formSnapshot();
      const name = await loadOrganizationName(event, signal);
      if (!signal.aborted) organizationName.value = name;
    } else {
      errorMessage.value = 'Không tìm thấy sự kiện này!';
    }
  } catch (error: any) {
    if (!signal.aborted) errorMessage.value = error.response?.data?.message || 'Không tải được thông tin sự kiện!';
  } finally {
    if (!signal.aborted) isLoadingEvent.value = false;
  }
};

watch(eventId, (id, _oldId, onCleanup) => {
  resetForm();
  savedForm.value = formSnapshot();
  if (id) {
    groupsRequest?.abort();
    const request = new AbortController();
    onCleanup(() => request.abort());
    void loadEventForEdit(id, request.signal);
  } else {
    isLoadingEvent.value = false;
    void loadCreateGroups();
  }
}, { immediate: true });

const addTicketType = () => {
  ticketTypes.value.push({
    name: '',
    price: 0,
    totalQuantity: 0,
    saleStart: '',
    saleEnd: '',
  });
};

const removeTicketType = (index: number) => {
  ticketTypes.value.splice(index, 1);
};

const scrollToTop = () => {
  window.scrollTo({
    top: 0,
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  });
};

const showValidationError = (msg: string) => {
  errorMessage.value = msg;
  scrollToTop();
};

const handleSubmit = async () => {
  if (isLoading.value || isLoadingEvent.value) return;
  if (!isEditMode.value) {
    if (groupsLoading.value || groupsError.value || cannotCreate.value) return;
    if (createGroups.value.length && !createGroups.value.some(org => org.id === organizationId.value)) {
      showValidationError('Vui lòng chọn nhóm tổ chức.');
      return;
    }
  }
  if (!Number.isInteger(queueActiveLimit.value) || queueActiveLimit.value < 1 || queueActiveLimit.value > 10000) {
    showValidationError('Số người được mua cùng lúc phải là số nguyên từ 1 đến 10000!');
    return;
  }
  if (!category.value || !title.value || !location.value || !startTime.value || !endTime.value) {
    showValidationError('Vui lòng nhập đầy đủ các trường bắt buộc!');
    return;
  }

  // Thời gian kết thúc phải SAU thời gian bắt đầu. Server đã chặn (400), nhưng
  // báo lỗi ngay ở form thì nhanh hơn là gửi đi rồi mới nhận lỗi từ server.
  if (new Date(endTime.value).getTime() <= new Date(startTime.value).getTime()) {
    showValidationError('Thời gian kết thúc phải sau thời gian bắt đầu!');
    return;
  }

  if (ticketTypes.value.some(t => t.saleEnd && ((t.saleStart && t.saleEnd <= t.saleStart) || t.saleEnd > endTime.value))) {
    showValidationError('Thời gian ngừng bán phải sau mở bán và không sau khi sự kiện kết thúc!');
    return;
  }

  // Tổng tiền của một đơn = giá × số lượng, phải vừa biên DECIMAL(12,2) của
  // `orders.totalAmount`. Kiểm tra ngay ở form để người dùng biết trước khi
  // gửi, thay vì để tầng DB từ chối lúc đặt vé.
  const oversizedTicket = ticketTypes.value.find(
    t =>
      Math.round(Number(t.price) * Number(t.totalQuantity) * 100) / 100 >
      LIMITS.MAX_ORDER_AMOUNT
  );

  if (oversizedTicket) {
    showValidationError(`Tổng tiền của loại vé "${oversizedTicket.name}" vượt quá giới hạn ${LIMITS.MAX_ORDER_AMOUNT.toLocaleString('vi-VN')} của một đơn hàng!`);
    return;
  }

  isLoading.value = true;
  errorMessage.value = '';
  successMessage.value = '';

  const submitted = formSnapshot();
  const payload = {
    queueEnabled: queueEnabled.value,
    queueActiveLimit: queueActiveLimit.value,
    dynamicQrOnly: dynamicQrOnly.value,
    category: category.value,
    title: title.value,
    description: description.value || null,
    location: location.value,
    bannerUrl: bannerUrl.value || null,
    // Ô datetime-local trả về giờ nghiệp vụ -> quy đổi sang UTC để BE lưu đúng.
    startTime: fromAppDateTimeInput(startTime.value),
    endTime: fromAppDateTimeInput(endTime.value),
    // Luôn gửi mảng (kể cả rỗng) ở chế độ edit: mảng rỗng = người dùng xoá hết loại vé.
    // Ở chế độ create, mảng rỗng cũng vô hại vì createEvent chỉ tạo khi length > 0.
    ticketTypes: ticketTypes.value.map(t => ({
      id: t.id,
      saleStart: t.saleStart ? fromAppDateTimeInput(t.saleStart) : null,
      saleEnd: t.saleEnd ? fromAppDateTimeInput(t.saleEnd) : null,
      name: t.name,
      price: Number(t.price),
      totalQuantity: Number(t.totalQuantity),
    })),
  };

  try {
    // Dùng apiClient thay vì fetch trần: tự gắn Bearer token, tự xử lý 401,
    // message lỗi nằm ở error.response.data.message.
    if (isEditMode.value) {
      const { data } = await apiClient.put<ApiResponse>(`/events/${eventId.value}`, payload);
      savedForm.value = submitted;
      successMessage.value = data.message;
    } else {
      const { data } = await apiClient.post<ApiResponse>('/events', {
        ...payload,
        ...(organizationId.value ? { organizationId: organizationId.value } : {}),
      });
      savedForm.value = submitted;
      successMessage.value = data.message;
      // Chuyển hướng đến trang chi tiết sự kiện vừa tạo
      if (data.event) {
        redirectTimer = setTimeout(() => {
          redirectTimer = undefined;
          router.push({ name: 'EventDetail', params: { id: data.event!.slug ?? data.event!.id } });
        }, 1500);
      }
    }
  } catch (error: any) {
    showValidationError(error.response?.data?.message || 'Thao tác thất bại, vui lòng thử lại!');
  } finally {
    isLoading.value = false;
  }
};

// Rời trang trước khi hết 1.5s thì huỷ chuyển hướng, tránh bị kéo lại sau khi
// user đã chuyển sang trang khác.
onUnmounted(() => {
  window.removeEventListener('beforeunload', warnBeforeUnload);
  groupsRequest?.abort();
  if (redirectTimer) {
    clearTimeout(redirectTimer);
    redirectTimer = undefined;
  }
});
</script>

<template>
  <div class="min-h-screen bg-surface pb-16">
    <div class="mx-auto max-w-3xl px-4 py-8">
      <div class="mb-4 flex justify-start">
        <Button as-child variant="outline" size="sm">
          <router-link :to="{ name: 'MyEvents' }"><ArrowLeft class="size-4" aria-hidden="true" />Sự kiện của tôi</router-link>
        </Button>
      </div>
      <AppAlert :message="errorMessage" type="error" class="mb-4" />
      <AppAlert :message="successMessage" type="success" class="mb-4" />
      <div class="mb-8">
        <h1 class="text-3xl sm:text-4xl font-extrabold tracking-tight">{{ isEditMode ? 'Chỉnh sửa sự kiện' : 'Tạo sự kiện mới' }}</h1>
        <p class="mt-2 text-sm text-muted-foreground">Điền thông tin, thời gian tổ chức và các loại vé cho sự kiện của bạn.</p>
      </div>
      <Card v-if="isLoadingEvent || (!isEditMode && groupsLoading)" role="status" aria-label="Đang tải dữ liệu sự kiện">
        <CardContent class="space-y-6">
          <span class="sr-only">Đang tải dữ liệu sự kiện...</span>
          <div class="space-y-3"><Skeleton class="h-4 w-32" /><Skeleton class="h-10 w-full" /></div>
          <div class="space-y-3"><Skeleton class="h-4 w-28" /><Skeleton class="h-10 w-full" /></div>
          <div class="space-y-3"><Skeleton class="h-4 w-24" /><Skeleton class="h-28 w-full" /></div>
          <div class="grid grid-cols-1 gap-4 md:grid-cols-2"><Skeleton class="h-10 w-full" /><Skeleton class="h-10 w-full" /></div>
        </CardContent>
      </Card>
      <Card v-else>
        <CardContent>
          <div v-if="!isEditMode && groupsError" class="mb-4 space-y-2">
            <AppAlert :message="groupsError" type="error" />
            <Button type="button" variant="outline" size="sm" @click="loadCreateGroups">Thử lại</Button>
          </div>
          <AppAlert v-else-if="!isEditMode && cannotCreate" message="Bạn chưa có quyền tạo sự kiện trong nhóm nào." type="error" class="mb-4" />
          <form v-if="isEditMode || !cannotCreate" @submit.prevent="handleSubmit" class="space-y-6">
            <section class="space-y-4" aria-labelledby="general-heading">
              <h2 id="general-heading" class="text-base font-semibold tracking-tight">Thông tin chung</h2>
              <div v-if="!isEditMode && createGroups.length >= 2" class="space-y-2">
                <Label for="event-organization">Nhóm tổ chức *</Label>
                <NativeSelect id="event-organization" v-model="organizationId" required class="w-full">
                  <NativeSelectOption value="" disabled>Chọn nhóm tổ chức</NativeSelectOption>
                  <NativeSelectOption v-for="org in createGroups" :key="org.id" :value="org.id">{{ org.name }}</NativeSelectOption>
                </NativeSelect>
              </div>
              <div v-else-if="isEditMode || createGroups.length === 1" class="space-y-2">
                <Label for="event-organization-name">Nhóm tổ chức</Label>
                <Input id="event-organization-name" :model-value="isEditMode ? (organizationName || 'Chưa có thông tin nhóm') : createGroups[0]?.name" readonly />
              </div>
              <div class="space-y-2">
                <Label for="event-title">Tiêu đề *</Label>
                <Input id="event-title" v-model="title" required :maxlength="LIMITS.TITLE" placeholder="Nhập tiêu đề sự kiện" />
              </div>
              <div class="space-y-2">
                <Label for="event-category">Danh mục *</Label>
                <Select v-model="category" required>
                  <SelectTrigger id="event-category" class="w-full"><SelectValue placeholder="Chọn danh mục" /></SelectTrigger>
                  <SelectContent><SelectItem v-for="item in EVENT_CATEGORIES" :key="item.value" :value="item.value">{{ item.label }}</SelectItem></SelectContent>
                </Select>
              </div>
              <div class="space-y-2">
                <Label for="event-description">Mô tả</Label>
                <Textarea id="event-description" v-model="description" :rows="4" :maxlength="LIMITS.DESCRIPTION" placeholder="Nhập mô tả chi tiết về sự kiện..." />
                <!-- Bộ đếm ký tự: chỉ hiện khi sắp chạm giới hạn, tránh rối mắt. -->
                <p v-if="descriptionRemaining < 500" class="text-right text-xs" :class="descriptionRemaining < 100 ? 'text-destructive font-medium' : 'text-muted-foreground'">Còn {{ descriptionRemaining }} ký tự</p>
              </div>
              <div class="space-y-2">
                <Label for="event-location">Địa điểm *</Label>
                <Input id="event-location" v-model="location" required :maxlength="LIMITS.LOCATION" placeholder="Nhập địa điểm tổ chức" />
              </div>
            </section>
            <Separator />
            <section class="space-y-4" aria-labelledby="banner-heading">
              <h2 id="banner-heading" class="text-base font-semibold tracking-tight">Ảnh banner</h2>
              <!-- bannerUrl giữ kiểu string; quy đổi chuỗi rỗng sang null cho BannerUploader. -->
              <BannerUploader :model-value="bannerUrl || null" @update:model-value="v => (bannerUrl = v ?? '')" @uploading="v => (isUploadingBanner = v)" />
            </section>
            <Separator />
            <section class="space-y-4" aria-labelledby="time-heading">
              <h2 id="time-heading" class="text-base font-semibold tracking-tight">Thời gian</h2>
              <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div class="space-y-2">
                  <Label for="event-start">Thời gian bắt đầu *</Label>
                  <DateTimePicker id="event-start" v-model="startTime" :min-date="minimumStartTime" placeholder="Chọn thời gian bắt đầu" />
                </div>
                <div class="space-y-2">
                  <Label for="event-end">Thời gian kết thúc *</Label>
                  <DateTimePicker id="event-end" v-model="endTime" :min-date="startTime || undefined" placeholder="Chọn thời gian kết thúc" />
                </div>
              </div>
            </section>
            <Separator />
            <section class="space-y-4" aria-labelledby="tickets-heading">
              <h2 id="tickets-heading" class="text-base font-semibold tracking-tight">Loại vé</h2>
              <div v-if="ticketTypes.length === 0" class="rounded-lg border border-dashed py-6 text-center text-sm text-muted-foreground">Chưa có loại vé nào</div>
              <div v-for="(ticket, index) in ticketTypes" :key="ticket.id ?? index" class="space-y-4 rounded-lg border p-4">
                <div class="flex items-center justify-between gap-2">
                  <p class="min-w-0 truncate text-sm font-semibold text-foreground">{{ ticket.name.trim() || `Loại vé ${index + 1}` }}</p>
                  <Button type="button" variant="ghost" size="icon" class="text-destructive" aria-label="Xoá loại vé" @click="removeTicketType(index)"><Trash2 class="size-4" aria-hidden="true" /></Button>
                </div>
                <div class="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
                  <div class="space-y-2">
                    <Label :for="`ticket-name-${index}`">Tên loại vé</Label>
                    <Input :id="`ticket-name-${index}`" v-model="ticket.name" :maxlength="LIMITS.TICKET_NAME" placeholder="VD: Vé VIP, vé thường" />
                  </div>
                  <div class="space-y-2">
                    <Label :for="`ticket-price-${index}`">Giá (VNĐ)</Label>
                    <Input :id="`ticket-price-${index}`" v-model.number="ticket.price" type="number" min="0" step="0.01" :max="LIMITS.PRICE" class="font-mono tabular-nums" />
                    <p class="font-mono text-xs text-muted-foreground tabular-nums">{{ Number(ticket.price) > 0 ? formatPrice(ticket.price) : 'Miễn phí' }}</p>
                  </div>
                  <div class="space-y-2">
                    <Label :for="`ticket-quantity-${index}`">Số lượng</Label>
                    <Input :id="`ticket-quantity-${index}`" v-model.number="ticket.totalQuantity" type="number" min="1" :max="LIMITS.QUANTITY" class="font-mono tabular-nums" />
                  </div>
                </div>
                <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div class="space-y-2">
                    <Label :for="`ticket-sale-start-${index}`">Mở bán từ (tuỳ chọn)</Label>
                    <DateTimePicker :id="`ticket-sale-start-${index}`" v-model="ticket.saleStart" clearable placeholder="Chọn thời gian mở bán" />
                  </div>
                  <div class="space-y-2">
                    <Label :for="`ticket-sale-end-${index}`">Ngừng bán lúc (tuỳ chọn)</Label>
                    <DateTimePicker :id="`ticket-sale-end-${index}`" v-model="ticket.saleEnd" clearable :min-date="ticket.saleStart || undefined" placeholder="Chọn thời gian ngừng bán" />
                  </div>
                </div>
              </div>
              <Button type="button" variant="outline" @click="addTicketType"><Plus aria-hidden="true" />Thêm loại vé</Button>
            </section>
            <Separator />
            <section class="space-y-4" aria-labelledby="queue-settings-title">
              <h2 id="queue-settings-title" class="text-base font-semibold tracking-tight">Phòng chờ</h2>
              <div class="flex items-start justify-between gap-4">
                <div class="space-y-1">
                  <Label for="queue-enabled" class="leading-6">Bật phòng chờ cho sự kiện đông người mua</Label>
                  <p class="text-xs text-muted-foreground">Xếp hàng công bằng khi mở bán vé hot, tránh nghẽn hệ thống.</p>
                </div>
                <ToggleSwitch id="queue-enabled" v-model="queueEnabled" class="mt-0.5" />
              </div>
              <div v-if="queueEnabled" class="space-y-2">
                <Label for="queue-active-limit">Số người được mua cùng lúc</Label>
                <Input id="queue-active-limit" v-model.number="queueActiveLimit" type="number" min="1" max="10000" step="1" required class="font-mono tabular-nums" />
              </div>
            </section>
            <Separator />
            <section class="space-y-4" aria-labelledby="dynamic-qr-title">
              <h2 id="dynamic-qr-title" class="text-base font-semibold tracking-tight">Soát vé</h2>
              <div class="flex items-start justify-between gap-4">
                <div class="space-y-1">
                  <Label for="dynamic-qr-only" class="leading-6">Chỉ nhận mã QR động</Label>
                  <p class="text-xs text-muted-foreground">Mã tĩnh in trong email sẽ không soát được. Bật khi khách đã quen mở vé trên điện thoại.</p>
                </div>
                <ToggleSwitch id="dynamic-qr-only" v-model="dynamicQrOnly" class="mt-0.5" />
              </div>
            </section>
            <Separator />
            <Button type="submit" size="lg" class="w-full" :disabled="isLoading || isLoadingEvent || isUploadingBanner || (!isEditMode && (groupsLoading || !!groupsError || cannotCreate))">
              <span v-if="isUploadingBanner">Đang tải ảnh banner...</span>
              <span v-else-if="isLoading">{{ isEditMode ? 'Đang cập nhật...' : 'Đang tạo...' }}</span>
              <span v-else-if="isLoadingEvent">Đang tải dữ liệu sự kiện...</span>
              <span v-else>{{ isEditMode ? 'Cập nhật sự kiện' : 'Tạo sự kiện' }}</span>
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
    <ConfirmDialog :open="leaveDialogOpen" title="Bỏ thay đổi?" message="Nội dung bạn vừa nhập chưa được lưu và sẽ mất nếu rời trang này." confirm-label="Bỏ thay đổi" cancel-label="Ở lại" danger @cancel="resolveLeave(false)" @confirm="resolveLeave(true)" />
  </div>
</template>
