<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { isAxiosError } from 'axios';
import {
  AlertCircle,
  ArrowLeft,
  Download,
  Mail,
  ScanLine,
  Search,
  Send,
  Ticket,
  Users,
} from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import StatTile from '@/components/StatTile.vue';
import DataState from '@/components/DataState.vue';
import AppPagination from '@/components/AppPagination.vue';
import apiClient from '@/api/axios';
import { useToastStore } from '@/stores/toast';
import { APP_TIMEZONE, formatDateTime } from '@/utils/format';

/**
 * Trang "Khách tham dự" của một sự kiện (ORGANIZER / ADMIN):
 * xem danh sách vé đã bán, lọc/tìm kiếm phía client, xuất CSV và gửi email
 * thông báo tới người đang giữ vé.
 */

interface AttendeeEvent {
  id: string;
  title: string;
  slug: string | null;
  startTime: string;
  cancelledAt: string | null;
  cancelReason: string | null;
}

interface AttendeeItem {
  ticketId: string;
  ticketType: string;
  holderName: string;
  holderEmail: string;
  buyerName: string;
  buyerEmail: string;
  orderId: string;
  purchasedAt: string;
  checkedInAt: string | null;
  transferred: boolean;
}

interface AttendeesResponse {
  event: AttendeeEvent;
  total: number;
  checkedIn: number;
  attendees: AttendeeItem[];
}

interface BroadcastItem {
  id: string;
  subject: string;
  recipientCount: number;
  createdAt: string;
  sentByName: string;
}

interface BroadcastsResponse {
  broadcasts: BroadcastItem[];
  canSend: boolean;
  limit: number;
  remainingToday: number;
}

interface BroadcastCreateResponse {
  id: string;
  recipientCount: number;
}

type StatusFilter = 'all' | 'checked_in' | 'not_checked_in';

const PAGE_SIZE = 20;
const SUBJECT_MIN = 3;
const SUBJECT_MAX = 150;
const MESSAGE_MIN = 10;
const MESSAGE_MAX = 5000;

const route = useRoute();
const toast = useToastStore();

const eventId = computed(() => String(route.params.id));

const eventInfo = ref<AttendeeEvent | null>(null);
const totalCount = ref(0);
const checkedInCount = ref(0);
const attendees = ref<AttendeeItem[]>([]);
const attendeesLoading = ref(false);
const attendeesLoaded = ref(false);
const attendeesError = ref('');

const searchQuery = ref('');
const statusFilter = ref<StatusFilter>('all');
const currentPage = ref(1);
const exporting = ref(false);

const broadcasts = ref<BroadcastItem[]>([]);
// Kế toán xem được khách và lịch sử nhưng không được gửi email.
const canSendBroadcast = ref(false);
const broadcastLimit = ref(3);
const broadcastRemaining = ref(3);
const broadcastsLoading = ref(false);
const broadcastsLoaded = ref(false);
const broadcastsError = ref('');

const broadcastForm = reactive({
  subject: '',
  message: '',
});
const broadcastErrors = reactive({
  subject: '',
  message: '',
});
const broadcastServerError = ref('');
const confirmBroadcastOpen = ref(false);
const sendingBroadcast = ref(false);

let activeController: AbortController | null = null;

/** Server có thể trả payload trực tiếp hoặc bọc trong `{ data }`. */
function unwrapData<T>(payload: T | { data: T }): T {
  if (payload && typeof payload === 'object' && 'data' in payload && (payload as { data?: T }).data !== undefined) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

function errorMessageOf(error: unknown, fallback: string): string {
  if (isAxiosError<{ message?: string }>(error)) {
    return error.response?.data?.message || fallback;
  }
  return fallback;
}

/** Chuẩn hoá chuỗi tiếng Việt để tìm kiếm không phân biệt hoa/thường và dấu. */
function normalizeText(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

const checkInBadgeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: APP_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  day: '2-digit',
  month: '2-digit',
  hourCycle: 'h23',
});

function formatCheckedInBadge(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Đã vào cổng';
  const parts = Object.fromEntries(
    checkInBadgeFormatter.formatToParts(date).map((part) => [part.type, part.value])
  );
  return `Đã vào cổng ${parts.hour}:${parts.minute} ${parts.day}/${parts.month}`;
}

function extractFilename(header: unknown, fallback: string): string {
  if (typeof header !== 'string' || !header) return fallback;
  const utf8Match = header.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
    } catch {
      // Bỏ qua nếu chuỗi percent-encoding không hợp lệ, thử tách theo filename=.
    }
  }
  const plainMatch = header.match(/filename\s*=\s*(?:"([^"]+)"|'([^']+)'|([^;\s]+))/i);
  const raw = plainMatch?.[1] ?? plainMatch?.[2] ?? plainMatch?.[3];
  return raw ? raw.trim() : fallback;
}

async function readBlobError(error: unknown, fallback: string): Promise<string> {
  if (!isAxiosError(error)) return fallback;
  const data = error.response?.data;
  if (data instanceof Blob) {
    try {
      const text = await data.text();
      const parsed = JSON.parse(text) as { message?: string };
      if (parsed?.message) return parsed.message;
    } catch {
      return fallback;
    }
  }
  if (data && typeof data === 'object' && 'message' in data && typeof data.message === 'string') {
    return data.message;
  }
  return fallback;
}

const checkedInPercent = computed(() => {
  if (totalCount.value <= 0) return 0;
  return Math.min(100, Math.round((checkedInCount.value / totalCount.value) * 100));
});

const uniqueRecipientCount = computed(() => {
  const emails = new Set(
    attendees.value
      .map((item) => item.holderEmail.trim().toLowerCase())
      .filter(Boolean)
  );
  return emails.size;
});

const filteredAttendees = computed(() => {
  const query = normalizeText(searchQuery.value);
  return attendees.value.filter((item) => {
    if (statusFilter.value === 'checked_in' && !item.checkedInAt) return false;
    if (statusFilter.value === 'not_checked_in' && item.checkedInAt) return false;
    if (!query) return true;
    const haystack = [
      item.holderName,
      item.holderEmail,
      item.buyerName,
      item.buyerEmail,
      item.ticketId,
      item.ticketType,
    ]
      .map(normalizeText)
      .join(' ');
    return haystack.includes(query);
  });
});

const totalPages = computed(() => Math.max(1, Math.ceil(filteredAttendees.value.length / PAGE_SIZE)));

const paginatedAttendees = computed(() => {
  const start = (currentPage.value - 1) * PAGE_SIZE;
  return filteredAttendees.value.slice(start, start + PAGE_SIZE);
});

const isFiltering = computed(() => searchQuery.value.trim() !== '' || statusFilter.value !== 'all');

const emptyTitle = computed(() =>
  attendees.value.length === 0 ? 'Chưa có khách nào' : 'Không tìm thấy khách phù hợp'
);

const emptyDescription = computed(() =>
  attendees.value.length === 0
    ? 'Khi có đơn vé đã thanh toán, danh sách khách tham dự sẽ hiển thị tại đây.'
    : 'Thử thay đổi từ khoá tìm kiếm hoặc bộ lọc trạng thái.'
);

const broadcastQuotaExhausted = computed(
  () => broadcastsLoaded.value && !broadcastsError.value && broadcastRemaining.value <= 0
);

watch([searchQuery, statusFilter], () => {
  currentPage.value = 1;
});

function changePage(page: number) {
  if (page < 1 || page > totalPages.value) return;
  currentPage.value = page;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function clearFilters() {
  searchQuery.value = '';
  statusFilter.value = 'all';
  currentPage.value = 1;
}

async function fetchAttendees(id: string, signal?: AbortSignal) {
  attendeesLoading.value = true;
  attendeesError.value = '';
  try {
    const { data } = await apiClient.get<AttendeesResponse | { data: AttendeesResponse }>(
      `/events/${encodeURIComponent(id)}/attendees`,
      { signal }
    );
    if (signal?.aborted) return;
    const payload = unwrapData(data);
    eventInfo.value = payload.event;
    totalCount.value = payload.total;
    checkedInCount.value = payload.checkedIn;
    attendees.value = payload.attendees;
  } catch (error) {
    if (signal?.aborted) return;
    attendeesError.value = errorMessageOf(error, 'Không tải được danh sách khách tham dự.');
  } finally {
    if (!signal?.aborted) {
      attendeesLoading.value = false;
      attendeesLoaded.value = true;
    }
  }
}

async function fetchBroadcasts(id: string, signal?: AbortSignal) {
  broadcastsLoading.value = true;
  broadcastsError.value = '';
  try {
    const { data } = await apiClient.get<BroadcastsResponse | { data: BroadcastsResponse }>(
      `/events/${encodeURIComponent(id)}/broadcasts`,
      { signal }
    );
    if (signal?.aborted) return;
    const payload = unwrapData(data);
    broadcasts.value = payload.broadcasts;
    canSendBroadcast.value = payload.canSend;
    broadcastLimit.value = payload.limit;
    broadcastRemaining.value = payload.remainingToday;
  } catch (error) {
    if (signal?.aborted) return;
    broadcastsError.value = errorMessageOf(error, 'Không tải được lịch sử gửi email.');
  } finally {
    if (!signal?.aborted) {
      broadcastsLoading.value = false;
      broadcastsLoaded.value = true;
    }
  }
}

function resetState() {
  eventInfo.value = null;
  totalCount.value = 0;
  checkedInCount.value = 0;
  attendees.value = [];
  attendeesLoaded.value = false;
  attendeesError.value = '';

  searchQuery.value = '';
  statusFilter.value = 'all';
  currentPage.value = 1;

  broadcasts.value = [];
  canSendBroadcast.value = false;
  broadcastLimit.value = 3;
  broadcastRemaining.value = 3;
  broadcastsLoaded.value = false;
  broadcastsError.value = '';

  broadcastForm.subject = '';
  broadcastForm.message = '';
  broadcastErrors.subject = '';
  broadcastErrors.message = '';
  broadcastServerError.value = '';
  confirmBroadcastOpen.value = false;
}

watch(
  eventId,
  (id, _, onCleanup) => {
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    resetState();
    void fetchAttendees(id, controller.signal);
    void fetchBroadcasts(id, controller.signal);
    onCleanup(() => controller.abort());
  },
  { immediate: true }
);

// Mã ngắn như trang Vé của tôi; mã đầy đủ nằm trong title và file CSV.
function shortCode(id: string) {
  return id.slice(0, 8).toUpperCase();
}

onUnmounted(() => {
  activeController?.abort();
});

// Thử lại dùng signal của lượt tải hiện tại (template không suy được kiểu biến không reactive).
function retryAttendees() {
  void fetchAttendees(eventId.value, activeController?.signal);
}

function retryBroadcasts() {
  void fetchBroadcasts(eventId.value, activeController?.signal);
}

async function exportCsv() {
  if (exporting.value) return;
  exporting.value = true;
  const id = eventId.value;
  try {
    const response = await apiClient.get(`/events/${encodeURIComponent(id)}/attendees/export`, {
      responseType: 'blob',
      timeout: 30000,
    });
    const filename = extractFilename(response.headers['content-disposition'], `khach-${id}.csv`);
    const blob = response.data instanceof Blob
      ? response.data
      : new Blob([response.data], { type: 'text/csv;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  } catch (error) {
    toast.error(await readBlobError(error, 'Không tải được file CSV. Vui lòng thử lại.'));
  } finally {
    exporting.value = false;
  }
}

function validateBroadcast(): boolean {
  broadcastErrors.subject = '';
  broadcastErrors.message = '';
  broadcastServerError.value = '';

  const subject = broadcastForm.subject.trim();
  const message = broadcastForm.message.trim();

  if (subject.length < SUBJECT_MIN || subject.length > SUBJECT_MAX) {
    broadcastErrors.subject = `Tiêu đề phải từ ${SUBJECT_MIN} đến ${SUBJECT_MAX} ký tự.`;
  }
  if (message.length < MESSAGE_MIN || message.length > MESSAGE_MAX) {
    broadcastErrors.message = `Nội dung phải từ ${MESSAGE_MIN} đến ${MESSAGE_MAX} ký tự.`;
  }

  return !broadcastErrors.subject && !broadcastErrors.message;
}

function openConfirmBroadcast() {
  if (sendingBroadcast.value || broadcastQuotaExhausted.value) return;
  if (!validateBroadcast()) return;
  confirmBroadcastOpen.value = true;
}

function handleDialogOpenChange(open: boolean) {
  if (!sendingBroadcast.value) {
    confirmBroadcastOpen.value = open;
  }
}

async function submitBroadcast() {
  if (sendingBroadcast.value) return;
  sendingBroadcast.value = true;
  broadcastServerError.value = '';
  const id = eventId.value;
  try {
    const { data } = await apiClient.post<BroadcastCreateResponse | { data: BroadcastCreateResponse }>(
      `/events/${encodeURIComponent(id)}/broadcasts`,
      {
        subject: broadcastForm.subject.trim(),
        message: broadcastForm.message.trim(),
      }
    );
    const result = unwrapData(data);
    toast.success(`Đã gửi tới ${result.recipientCount} người`);
    broadcastForm.subject = '';
    broadcastForm.message = '';
    broadcastErrors.subject = '';
    broadcastErrors.message = '';
    confirmBroadcastOpen.value = false;
    await fetchBroadcasts(id, activeController?.signal);
  } catch (error) {
    confirmBroadcastOpen.value = false;
    const message = errorMessageOf(error, 'Không gửi được email. Vui lòng thử lại.');
    broadcastServerError.value = message;
    if (isAxiosError(error) && error.response?.status === 409) {
      void fetchBroadcasts(id, activeController?.signal);
    }
  } finally {
    sendingBroadcast.value = false;
  }
}
</script>

<template>
  <div class="min-h-screen bg-surface px-4 py-8 sm:px-6 lg:px-8">
    <div class="mx-auto max-w-6xl space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <Button as-child variant="outline" size="sm">
          <router-link :to="{ name: 'MyEvents' }">
            <ArrowLeft class="size-4" aria-hidden="true" />Sự kiện của tôi
          </router-link>
        </Button>
        <Button as-child variant="outline" size="sm">
          <router-link :to="{ name: 'CheckIn', params: { id: eventId } }">
            <ScanLine class="size-4" aria-hidden="true" />Mở trang soát vé
          </router-link>
        </Button>
      </div>

      <header class="space-y-2">
        <p class="flex items-center gap-2 text-sm font-medium text-primary">
          <Users class="size-4" aria-hidden="true" />Ban tổ chức
        </p>
        <h1 class="text-3xl font-extrabold tracking-tight sm:text-4xl">Khách tham dự</h1>
        <p v-if="eventInfo" class="break-words text-sm text-muted-foreground">
          {{ eventInfo.title }} · {{ formatDateTime(eventInfo.startTime) }}
        </p>
      </header>

      <!-- Hai ô chỉ số -->
      <div v-if="attendeesLoaded && !attendeesError" class="grid gap-3 sm:grid-cols-2">
        <StatTile
          label="Tổng vé đã bán"
          :value="totalCount.toLocaleString('vi-VN')"
          :icon="Ticket"
          :caption="`${uniqueRecipientCount.toLocaleString('vi-VN')} email đang giữ vé`"
        />
        <StatTile
          label="Đã vào cổng"
          :value="`${checkedInCount.toLocaleString('vi-VN')} (${checkedInPercent}%)`"
          :icon="ScanLine"
          :caption="totalCount > 0 ? `${checkedInCount.toLocaleString('vi-VN')}/${totalCount.toLocaleString('vi-VN')} vé đã soát` : 'Chưa có vé nào'"
        >
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div
              class="h-full rounded-full bg-success transition-[width] duration-200"
              :style="{ width: `${checkedInPercent}%` }"
            />
          </div>
        </StatTile>
      </div>

      <!-- Thanh công cụ -->
      <Card
        v-if="attendeesLoaded && !attendeesError"
        class="gap-3 rounded-lg border border-border bg-background p-4 shadow-none ring-0"
      >
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div class="relative flex-1">
            <Label for="attendee-search" class="sr-only">Tìm kiếm khách tham dự</Label>
            <Input
              id="attendee-search"
              v-model="searchQuery"
              type="search"
              placeholder="Tìm theo tên, email, mã vé, loại vé..."
              class="w-full pl-9"
            />
            <div class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
              <Search class="size-4 text-muted-foreground" aria-hidden="true" />
            </div>
          </div>

          <div class="w-full sm:w-48">
            <Label for="attendee-status-filter" class="sr-only">Lọc trạng thái vào cổng</Label>
            <NativeSelect id="attendee-status-filter" v-model="statusFilter" class="w-full">
              <NativeSelectOption value="all">Tất cả</NativeSelectOption>
              <NativeSelectOption value="checked_in">Đã vào cổng</NativeSelectOption>
              <NativeSelectOption value="not_checked_in">Chưa vào cổng</NativeSelectOption>
            </NativeSelect>
          </div>

          <Button
            type="button"
            variant="outline"
            class="min-h-9 shrink-0"
            :disabled="exporting || attendeesLoading"
            @click="exportCsv"
          >
            <Download class="size-4" aria-hidden="true" />
            {{ exporting ? 'Đang tải CSV...' : 'Tải CSV' }}
          </Button>
        </div>
      </Card>

      <!-- Danh sách khách tham dự -->
      <section aria-labelledby="attendees-list-title" class="space-y-4">
        <h2 id="attendees-list-title" class="sr-only">Danh sách khách tham dự</h2>
        <DataState
          :loading="attendeesLoading"
          :loaded="attendeesLoaded"
          :error="attendeesError"
          :empty="filteredAttendees.length === 0"
          :empty-title="emptyTitle"
          :empty-description="emptyDescription"
          :empty-action-label="isFiltering && attendees.length > 0 ? 'Xoá bộ lọc' : ''"
          @retry="retryAttendees"
          @empty-action="clearFilters"
        >
          <template #skeleton>
            <div class="divide-y divide-border rounded-lg border border-border bg-background">
              <div v-for="n in 4" :key="n" class="flex items-center justify-between gap-4 px-4 py-4">
                <div class="w-1/3 space-y-2">
                  <div class="h-4 w-28 animate-pulse rounded bg-muted" />
                  <div class="h-3 w-40 animate-pulse rounded bg-muted" />
                </div>
                <div class="h-5 w-24 animate-pulse rounded-md bg-muted" />
              </div>
            </div>
          </template>

          <!-- Bảng: từ sm trở lên -->
          <div class="hidden sm:block">
            <Card class="overflow-hidden rounded-lg border border-border bg-background py-0 shadow-none ring-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead class="px-4 py-3">Mã vé</TableHead>
                    <TableHead class="px-4 py-3">Người giữ vé</TableHead>
                    <TableHead class="px-4 py-3">Loại vé</TableHead>
                    <TableHead class="px-4 py-3">Ngày mua</TableHead>
                    <TableHead class="px-4 py-3">Trạng thái</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow v-for="attendee in paginatedAttendees" :key="attendee.ticketId">
                    <TableCell class="max-w-40 whitespace-normal px-4 py-3 font-mono text-xs tabular-nums break-all">
                      <span :title="attendee.ticketId">#{{ shortCode(attendee.ticketId) }}</span>
                    </TableCell>
                    <TableCell class="whitespace-normal px-4 py-3">
                      <div class="space-y-0.5">
                        <div class="flex flex-wrap items-center gap-1.5">
                          <span class="break-words font-medium text-foreground">{{ attendee.holderName }}</span>
                          <Badge v-if="attendee.transferred" variant="info">Được chuyển</Badge>
                        </div>
                        <p class="break-all text-xs text-muted-foreground">{{ attendee.holderEmail }}</p>
                        <p v-if="attendee.transferred" class="break-words text-xs text-muted-foreground">
                          Người mua: {{ attendee.buyerName }} ({{ attendee.buyerEmail }})
                        </p>
                      </div>
                    </TableCell>
                    <TableCell class="whitespace-normal px-4 py-3 text-sm">
                      {{ attendee.ticketType }}
                    </TableCell>
                    <TableCell class="px-4 py-3 text-sm tabular-nums text-muted-foreground">
                      {{ formatDateTime(attendee.purchasedAt) }}
                    </TableCell>
                    <TableCell class="px-4 py-3">
                      <Badge v-if="attendee.checkedInAt" variant="success">
                        {{ formatCheckedInBadge(attendee.checkedInAt) }}
                      </Badge>
                      <Badge v-else variant="muted">Chưa vào</Badge>
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </Card>
          </div>

          <!-- Thẻ xếp dọc: dưới sm (mobile) -->
          <div class="space-y-3 sm:hidden">
            <Card
              v-for="attendee in paginatedAttendees"
              :key="attendee.ticketId"
              class="gap-3 rounded-lg border border-border bg-background p-4 shadow-none ring-0"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0 space-y-0.5">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <p class="break-words font-medium text-foreground">{{ attendee.holderName }}</p>
                    <Badge v-if="attendee.transferred" variant="info">Được chuyển</Badge>
                  </div>
                  <p class="break-all text-xs text-muted-foreground">{{ attendee.holderEmail }}</p>
                  <p v-if="attendee.transferred" class="break-words text-xs text-muted-foreground">
                    Người mua: {{ attendee.buyerName }} ({{ attendee.buyerEmail }})
                  </p>
                </div>
                <Badge v-if="attendee.checkedInAt" variant="success" class="shrink-0">
                  {{ formatCheckedInBadge(attendee.checkedInAt) }}
                </Badge>
                <Badge v-else variant="muted" class="shrink-0">Chưa vào</Badge>
              </div>

              <dl class="space-y-1 border-t border-border pt-2.5 text-xs">
                <div class="flex justify-between gap-3">
                  <dt class="shrink-0 text-muted-foreground">Mã vé</dt>
                  <dd class="min-w-0 text-right font-mono tabular-nums text-foreground"><span :title="attendee.ticketId">#{{ shortCode(attendee.ticketId) }}</span></dd>
                </div>
                <div class="flex justify-between gap-3">
                  <dt class="shrink-0 text-muted-foreground">Loại vé</dt>
                  <dd class="min-w-0 break-words text-right text-foreground">{{ attendee.ticketType }}</dd>
                </div>
                <div class="flex justify-between gap-3">
                  <dt class="shrink-0 text-muted-foreground">Ngày mua</dt>
                  <dd class="text-right tabular-nums text-muted-foreground">{{ formatDateTime(attendee.purchasedAt) }}</dd>
                </div>
              </dl>
            </Card>
          </div>

          <AppPagination
            v-if="filteredAttendees.length > 0"
            :page="currentPage"
            :total-pages="totalPages"
            :total="filteredAttendees.length"
            total-label="khách"
            aria-label="Phân trang danh sách khách tham dự"
            @change="changePage"
          />
        </DataState>
      </section>

      <!-- Khối gửi email cho khách -->
      <Card v-if="canSendBroadcast" class="gap-4 rounded-lg border border-border bg-background p-5 shadow-none ring-0 sm:p-6">
        <div class="space-y-1">
          <h2 class="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <Mail class="size-4 text-muted-foreground" aria-hidden="true" />Gửi email cho khách
          </h2>
          <p class="text-xs text-muted-foreground">
            Gửi tới người đang giữ vé, mỗi người một email riêng.
            <template v-if="broadcastsLoaded && !broadcastsError">
              Còn <span class="font-mono font-semibold tabular-nums text-foreground">{{ broadcastRemaining }}/{{ broadcastLimit }}</span> lượt trong 24 giờ.
            </template>
          </p>
        </div>

        <form class="space-y-4" novalidate @submit.prevent="openConfirmBroadcast">
          <div class="space-y-2">
            <div class="flex items-baseline justify-between gap-2">
              <Label for="broadcast-subject">Tiêu đề</Label>
              <span class="font-mono text-xs tabular-nums text-muted-foreground">
                {{ broadcastForm.subject.length }} / {{ SUBJECT_MAX }}
              </span>
            </div>
            <Input
              id="broadcast-subject"
              v-model="broadcastForm.subject"
              type="text"
              :maxlength="SUBJECT_MAX"
              autocomplete="off"
              placeholder="VD: Thông tin check-in và giờ mở cổng"
              :disabled="sendingBroadcast || broadcastQuotaExhausted"
              :aria-invalid="broadcastErrors.subject ? true : undefined"
            />
            <p v-if="broadcastErrors.subject" class="text-xs text-danger">{{ broadcastErrors.subject }}</p>
            <p v-else class="text-xs text-muted-foreground">Từ {{ SUBJECT_MIN }} đến {{ SUBJECT_MAX }} ký tự.</p>
          </div>

          <div class="space-y-2">
            <div class="flex items-baseline justify-between gap-2">
              <Label for="broadcast-message">Nội dung</Label>
              <span class="font-mono text-xs tabular-nums text-muted-foreground">
                {{ broadcastForm.message.length }} / {{ MESSAGE_MAX }}
              </span>
            </div>
            <Textarea
              id="broadcast-message"
              v-model="broadcastForm.message"
              rows="5"
              :maxlength="MESSAGE_MAX"
              placeholder="Nhập thông báo gửi tới người tham dự..."
              :disabled="sendingBroadcast || broadcastQuotaExhausted"
              :aria-invalid="broadcastErrors.message ? true : undefined"
            />
            <p v-if="broadcastErrors.message" class="text-xs text-danger">{{ broadcastErrors.message }}</p>
            <p v-else class="text-xs text-muted-foreground">Từ {{ MESSAGE_MIN }} đến {{ MESSAGE_MAX }} ký tự.</p>
          </div>

          <p v-if="broadcastQuotaExhausted" class="text-sm text-danger">
            Bạn đã dùng hết {{ broadcastLimit }} lượt gửi email trong 24 giờ qua. Vui lòng thử lại sau.
          </p>

          <div
            v-if="broadcastServerError"
            role="alert"
            class="flex items-start gap-2 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger"
          >
            <AlertCircle class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span class="break-words">{{ broadcastServerError }}</span>
          </div>

          <div class="flex justify-end">
            <Button
              type="submit"
              class="min-h-9"
              :disabled="sendingBroadcast || broadcastQuotaExhausted"
            >
              <Send class="size-4" aria-hidden="true" />
              {{ sendingBroadcast ? 'Đang gửi...' : 'Gửi email' }}
            </Button>
          </div>
        </form>
      </Card>

      <!-- Lịch sử gửi -->
      <Card class="gap-4 rounded-lg border border-border bg-background p-5 shadow-none ring-0 sm:p-6">
        <h2 class="text-lg font-semibold tracking-tight">Lịch sử gửi</h2>

        <p v-if="broadcastsLoading && !broadcastsLoaded" class="text-sm text-muted-foreground">
          Đang tải lịch sử gửi...
        </p>
        <div v-else-if="broadcastsError" role="alert" class="space-y-2">
          <p class="text-sm text-danger">{{ broadcastsError }}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            @click="retryBroadcasts"
          >
            Thử lại
          </Button>
        </div>
        <p v-else-if="broadcasts.length === 0" class="text-sm text-muted-foreground">
          Chưa gửi email nào.
        </p>
        <ul v-else class="divide-y divide-border">
          <li
            v-for="item in broadcasts"
            :key="item.id"
            class="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
          >
            <div class="min-w-0 space-y-0.5">
              <p class="break-words font-medium text-foreground">{{ item.subject }}</p>
              <p class="text-xs text-muted-foreground">
                Người gửi: {{ item.sentByName }} · {{ formatDateTime(item.createdAt) }}
              </p>
            </div>
            <span class="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
              {{ item.recipientCount.toLocaleString('vi-VN') }} người nhận
            </span>
          </li>
        </ul>
      </Card>
    </div>

    <!-- Hộp thoại xác nhận gửi email -->
    <Dialog :open="confirmBroadcastOpen" @update:open="handleDialogOpenChange">
      <DialogContent :show-close-button="!sendingBroadcast">
        <DialogHeader>
          <DialogTitle>Gửi tới khoảng {{ uniqueRecipientCount }} người?</DialogTitle>
          <DialogDescription>
            Email với tiêu đề “{{ broadcastForm.subject.trim() }}” sẽ được gửi riêng tới từng người đang giữ vé của sự kiện này.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            class="min-h-9"
            :disabled="sendingBroadcast"
            @click="confirmBroadcastOpen = false"
          >
            Huỷ
          </Button>
          <Button
            type="button"
            class="min-h-9"
            :disabled="sendingBroadcast"
            @click="submitBroadcast"
          >
            {{ sendingBroadcast ? 'Đang gửi...' : 'Xác nhận gửi' }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
