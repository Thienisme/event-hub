<script setup lang="ts">
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { fetchOrganizations, type Organization } from '@/api/organizations';
import { useAuthStore } from '@/stores/auth';
import { ORG_ROLE_LABELS } from '@/utils/orgRoles';
import { Badge } from '@/components/ui/badge';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { isAxiosError } from 'axios';
import EventBanner from '@/components/EventBanner.vue';
import { Plus, Search, CalendarDays, Eye, Pencil, Trash2, ScanLine, Percent, MoreHorizontal, Users, BarChart3, ClipboardList, Ban, Undo2 } from '@lucide/vue';

import { ref, computed, onMounted, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { useManageStore } from '../stores/manage';
import type { ManagedEvent } from '../stores/manage';
import { useToastStore } from '../stores/toast';
import apiClient from '../api/axios';
import DataState from '../components/DataState.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import AppPagination from '@/components/AppPagination.vue';
import { APP_TIMEZONE, formatDateTime, formatPrice, getEventPhase } from '../utils/format';

const router = useRouter();
const manageStore = useManageStore();
const toastStore = useToastStore();
const auth = useAuthStore();
const organizations = ref<Organization[]>([]);
const organizationsRequest = new AbortController();
const canCreate = computed(() => auth.isOrganizer || organizations.value.some(org => org.permissions.includes('event.create')));
const canViewDashboard = computed(() => auth.isAdmin || organizations.value.some(org => org.permissions.includes('dashboard.view')));
const hasPermission = (event: ManagedEvent, permission: string) => event.permissions?.includes(permission) ?? false;

const organizationFilter = computed({
  get: () => manageStore.organizationId,
  set: (id: string) => {
    clearTimeout(searchTimer);
    manageStore.search = searchInput.value;
    manageStore.organizationId = id;
    manageStore.page = 1;
    void manageStore.reload();
  },
});

/** Sự kiện đang chờ xác nhận xoá. */
const pendingDelete = ref<ManagedEvent | null>(null);
const deleteBusy = ref(false);
const pendingCancel = ref<ManagedEvent | null>(null);
const cancelReason = ref('');
const cancelError = ref('');
const cancelBusy = ref(false);
const canSubmitCancel = computed(() => {
  const length = cancelReason.value.trim().length;
  return length >= 10 && length <= 500 && !cancelBusy.value;
});

interface CancelEventResponse {
  message: string;
  data: {
    cancelledAt: string;
    cancelledOrders: number;
    refundOrders: number;
    refundAmount: number;
    notifiedEmails: number;
  };
}

function openCancel(event: ManagedEvent) {
  cancelReason.value = '';
  cancelError.value = '';
  pendingCancel.value = event;
}

function closeCancel() {
  if (!cancelBusy.value) pendingCancel.value = null;
}

async function confirmCancel() {
  if (!pendingCancel.value || !canSubmitCancel.value) return;
  cancelBusy.value = true;
  cancelError.value = '';
  try {
    const { data: { data } } = await apiClient.post<CancelEventResponse>(
      `/events/${pendingCancel.value.id}/cancel`,
      { reason: cancelReason.value.trim() },
    );
    toastStore.success(`Đã huỷ ${data.cancelledOrders} đơn, ${data.refundOrders} đơn cần hoàn tiền, đã gửi email cho ${data.notifiedEmails} người.`);
    pendingCancel.value = null;
    await manageStore.reload();
  } catch (error) {
    cancelError.value = (isAxiosError<{ message?: string }>(error) && error.response?.data?.message)
      || 'Không huỷ được sự kiện, vui lòng thử lại.';
  } finally {
    cancelBusy.value = false;
  }
}

const searchInput = ref(manageStore.search);
let searchTimer: ReturnType<typeof setTimeout> | undefined;

const handleSearchInput = () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    manageStore.search = searchInput.value;
    manageStore.page = 1;
    manageStore.reload();
  }, 400);
};

const changePage = (page: number) => {
  if (page < 1 || page > manageStore.totalPages) return;
  manageStore.page = page;
  manageStore.reload();
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

/** Tổng số vé đã bán của một sự kiện = tổng số vé trừ số còn lại. */
const soldTickets = (event: ManagedEvent) =>
  event.ticketTypes.reduce((sum, type) => sum + (type.totalQuantity - type.availableQuantity), 0);

const totalTickets = (event: ManagedEvent) =>
  event.ticketTypes.reduce((sum, type) => sum + type.totalQuantity, 0);

/** Giai đoạn sự kiện: sắp diễn ra / đang diễn ra / đã kết thúc. */
const PHASE_META = {
  upcoming: { label: 'Sắp diễn ra', variant: 'info' as const },
  ongoing: { label: 'Đang diễn ra', variant: 'success' as const },
  ended: { label: 'Đã kết thúc', variant: 'muted' as const },
};

const phaseOf = (event: ManagedEvent) => getEventPhase(event.startTime, event.endTime);

/** Ô ngày kiểu tờ lịch (ngày + tháng) theo giờ Việt Nam. */
const calendarOf = (event: ManagedEvent) => {
  const date = new Date(event.startTime);
  if (Number.isNaN(date.getTime())) return { day: '—', month: '—' };
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: APP_TIMEZONE, day: '2-digit', month: '2-digit' }).formatToParts(date);
  return {
    day: parts.find((part) => part.type === 'day')?.value ?? '—',
    month: parts.find((part) => part.type === 'month')?.value ?? '—',
  };
};

/** Phần trăm vé đã bán, để tô đậm thanh tiến độ khi sắp cháy hàng. */
const soldPercent = (event: ManagedEvent) => {
  const total = totalTickets(event);
  if (total <= 0) return 0;
  return Math.min(100, Math.round((soldTickets(event) / total) * 100));
};

const confirmDelete = async () => {
  if (!pendingDelete.value) return;

  deleteBusy.value = true;
  const event = pendingDelete.value;

  try {
    await apiClient.delete(`/events/${event.id}`);
    manageStore.removeEvent(event.id);
    toastStore.success('Đã xoá sự kiện!');
    pendingDelete.value = null;
  } catch (error: any) {
    toastStore.error(error.response?.data?.message || 'Xoá sự kiện thất bại!');
  } finally {
    deleteBusy.value = false;
  }
};

const deleteConfirmMessage = computed(() =>
  pendingDelete.value
    ? `Sự kiện "${pendingDelete.value.title}" sẽ bị xoá vĩnh viễn. Các vé đã bán sẽ không thể hoàn tiền tự động.`
    : ''
);

onMounted(async () => {
  manageStore.organizationId = '';
  void manageStore.reload();
  try {
    organizations.value = await fetchOrganizations(organizationsRequest.signal);
  } catch (error) {
    if (!organizationsRequest.signal.aborted) toastStore.error('Không tải được danh sách nhóm.');
  }
});

onUnmounted(() => {
  organizationsRequest.abort();
  clearTimeout(searchTimer);
  manageStore.cancelPending();
});
</script>

<template>
  <div class="min-h-screen bg-surface py-8 px-4 sm:px-6 lg:px-8">
    <div class="max-w-6xl mx-auto space-y-6">
      <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 class="text-3xl sm:text-4xl font-extrabold text-foreground tracking-tight">Sự kiện của tôi</h1>
        </div>

        <div class="flex flex-wrap gap-2">
          <Button v-if="canViewDashboard" as-child variant="outline" size="sm">
            <router-link :to="{ name: 'SalesDashboard' }"><BarChart3 class="size-4" aria-hidden="true" />Bảng điều khiển</router-link>
          </Button>
          <Button v-if="canCreate" type="button" size="sm" @click="router.push({ name: 'CreateEvent' })">
            <Plus class="size-4" aria-hidden="true" /> Tạo sự kiện
          </Button>
        </div>
      </div>

      <!-- Thẻ thống kê -->
      <p v-if="organizationFilter" class="text-sm text-muted-foreground">Thống kê của tất cả nhóm</p>
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card class="gap-0 p-4">
          <p class="text-xs text-muted-foreground">Sự kiện</p>
          <p class="mt-1 break-words font-mono text-xl sm:text-2xl font-semibold tabular-nums text-foreground">{{ manageStore.stats?.events ?? '—' }}</p>
        </Card>
        <Card class="gap-0 p-4">
          <p class="text-xs text-muted-foreground">Sắp diễn ra</p>
          <p class="mt-1 break-words font-mono text-xl sm:text-2xl font-semibold tabular-nums text-primary">
            {{ manageStore.stats?.upcomingEvents ?? '—' }}
          </p>
        </Card>
        <Card class="gap-0 p-4">
          <p class="text-xs text-muted-foreground">Vé đã bán</p>
          <p class="mt-1 break-words font-mono text-xl sm:text-2xl font-semibold tabular-nums text-foreground">
            {{ manageStore.stats?.soldTickets ?? '—' }}
          </p>
        </Card>
        <Card class="gap-0 p-4">
          <p class="text-xs text-muted-foreground">Doanh thu</p>
          <p class="mt-1 break-words font-mono text-base leading-7 sm:text-2xl font-semibold tabular-nums text-foreground">
            {{ formatPrice(manageStore.stats?.revenue ?? 0) }}
          </p>
        </Card>
      </div>

      <!-- Tìm kiếm -->
      <Card class="shadow-none ring-0 border border-border bg-background rounded-lg gap-3 p-4 sm:flex-row sm:items-end">
        <div v-if="organizations.length >= 2" class="space-y-2 sm:w-60">
          <Label for="manage-events-organization">Nhóm tổ chức</Label>
          <NativeSelect id="manage-events-organization" v-model="organizationFilter" class="w-full">
            <NativeSelectOption value="">Tất cả nhóm</NativeSelectOption>
            <NativeSelectOption v-for="org in organizations" :key="org.id" :value="org.id">{{ org.name }}</NativeSelectOption>
          </NativeSelect>
        </div>
        <div class="relative min-w-0 flex-1">
          <Input
            v-model="searchInput"
            type="text"
            placeholder="Tìm theo tên sự kiện, địa điểm..."
            class="w-full pl-10" aria-label="Tìm kiếm"
            @input="handleSearchInput"
          />
          <div class="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
            <Search class="size-4 text-muted-foreground" aria-hidden="true" />
          </div>
        </div>
      </Card>

      <!-- Danh sách -->
      <div>
        <DataState
          :loading="manageStore.loading"
          :loaded="manageStore.loaded"
          :error="manageStore.errorMessage"
          :empty="manageStore.events.length === 0"
          :empty-title="organizationFilter || manageStore.search ? 'Không tìm thấy sự kiện phù hợp' : 'Bạn chưa có sự kiện nào'"
          :empty-action-label="canCreate && !organizationFilter && !manageStore.search ? 'Tạo sự kiện' : ''"
          @retry="manageStore.reload()"
          @empty-action="router.push({ name: 'CreateEvent' })"
        >
          <template #skeleton>
            <div class="divide-y divide-border">
              <div v-for="n in 4" :key="n" class="px-5 py-5 flex items-center gap-4">
                <div class="flex-1 space-y-2">
                  <Skeleton class="h-4 w-1/2 bg-muted rounded animate-pulse" />
                  <Skeleton class="h-3 w-1/4 bg-muted rounded animate-pulse" />
                </div>
                <Skeleton class="h-8 w-24 bg-muted rounded-lg animate-pulse" />
              </div>
            </div>
          </template>

          <div class="space-y-4">
            <Card
              v-for="event in manageStore.events"
              role="article"
              :key="event.id"
              :data-tone="event.category || undefined"
              class="shadow-none ring-0 border border-border bg-background group gap-0 rounded-lg p-4 transition-colors"
            >
              <div class="flex flex-col gap-4 sm:grid sm:grid-cols-[160px_minmax(0,1fr)] lg:grid-cols-[160px_minmax(0,1fr)_auto] lg:items-center">
                <div class="aspect-video w-full overflow-hidden rounded-lg">
                  <EventBanner :src="event.bannerUrl" :alt="event.title" sizes="(min-width: 640px) 160px, 100vw">
                    <template #placeholder>
                      <div class="flex h-full w-full items-center justify-center bg-tone-soft">
                        <div class="rounded-md bg-tone px-2 py-1 text-center text-tone-foreground">
                          <div class="text-[10px] font-semibold uppercase tracking-widest">Tháng {{ calendarOf(event).month }}</div>
                          <div class="text-xl font-extrabold tabular-nums leading-tight">{{ calendarOf(event).day }}</div>
                        </div>
                      </div>
                    </template>
                  </EventBanner>
                </div>

                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <h3 class="min-w-0 text-base font-semibold tracking-tight text-foreground break-words">
                      <router-link
                        :to="{ name: 'EventDetail', params: { id: event.slug ?? event.id } }"
                        class="hover:text-primary transition-colors"
                      >
                        {{ event.title }}
                      </router-link>
                    </h3>
                    <Badge v-if="event.isSandbox" variant="outline">Sự kiện thử</Badge>
                    <Badge v-if="event.cancelledAt" variant="destructive">Đã huỷ</Badge>
                    <Badge v-else :variant="PHASE_META[phaseOf(event)].variant">{{ PHASE_META[phaseOf(event)].label }}</Badge>
                  </div>

                  <p class="mt-1 flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
                    <CalendarDays class="size-4 shrink-0" aria-hidden="true" />
                    <span class="line-clamp-1">{{ formatDateTime(event.startTime) }} · {{ event.location }}</span>
                  </p>

                  <div v-if="event.organization" class="mt-2 flex flex-wrap items-center gap-2">
                    <Badge variant="outline" class="h-auto max-w-full whitespace-normal break-all">{{ event.organization.name }}</Badge>
                    <span v-if="event.myRole" class="text-xs text-muted-foreground">{{ ORG_ROLE_LABELS[event.myRole] }}</span>
                  </div>

                  <div class="mt-3 flex items-center gap-3">
                    <p class="shrink-0 text-sm tabular-nums text-muted-foreground">
                      <span class="font-medium text-foreground">{{ soldTickets(event) }}</span>
                      /
                      {{ totalTickets(event) }} vé
                    </p>
                    <div
                      v-if="totalTickets(event) > 0"
                      class="h-1.5 w-40 overflow-hidden rounded-full bg-muted"
                      role="img"
                      :aria-label="`Đã bán ${soldPercent(event)}% số vé`"
                    >
                      <div
                        class="h-full rounded-full transition-[width] duration-200"
                        :class="soldPercent(event) >= 90 ? 'bg-brand' : 'bg-tone'"
                        :style="{ width: `${soldPercent(event)}%` }"
                      ></div>
                    </div>
                    <span v-else class="text-xs text-muted-foreground">Chưa mở bán loại vé nào</span>
                  </div>
                </div>

                <div class="flex flex-wrap items-center gap-2 border-t border-border pt-3 sm:col-span-2 lg:col-span-1 lg:flex-nowrap lg:border-t-0 lg:pt-0">
                  <Button v-if="!event.cancelledAt && hasPermission(event, 'checkin.scan')" as-child variant="outline" size="sm"><router-link
                    :to="{ name: 'CheckIn', params: { id: event.id } }"
                    ><ScanLine class="size-4" aria-hidden="true" />Soát vé</router-link></Button>

                  <Button v-if="!event.cancelledAt && hasPermission(event, 'promo.manage')" as-child size="sm" variant="outline"><router-link
                    :to="{ name: 'PromoCodes', params: { id: event.id } }"
                    ><Percent class="size-4" aria-hidden="true" />Mã giảm giá</router-link></Button>

                  <Button v-if="!event.cancelledAt && hasPermission(event, 'staff.manage')" as-child size="sm" variant="outline"><router-link
                    :to="{ name: 'EventStaff', params: { id: event.id } }"
                    :aria-label="`Nhân viên soát vé ${event.title}`"
                    ><Users class="size-4" aria-hidden="true" />Nhân viên</router-link></Button>

                  <Button v-if="hasPermission(event, 'attendee.view')" as-child size="sm" variant="outline" class="hidden sm:inline-flex"><router-link
                    :to="{ name: 'EventAttendees', params: { id: event.id } }"
                    :aria-label="`Khách tham dự ${event.title}`"
                    ><ClipboardList class="size-4" aria-hidden="true" />Khách tham dự</router-link></Button>

                  <Button v-if="event.cancelledAt && hasPermission(event, 'refund.manage')" as-child size="sm" variant="outline">
                    <router-link :to="{ name: 'EventRefunds', params: { id: event.id } }">
                      <Undo2 class="size-4" aria-hidden="true" />Hoàn tiền<span v-if="event.pendingRefunds > 0" class="text-xs tabular-nums text-muted-foreground"> · {{ event.pendingRefunds }}</span>
                    </router-link>
                  </Button>

                  <DropdownMenu>
                    <DropdownMenuTrigger as-child>
                      <Button type="button" variant="outline" size="icon-sm" aria-label="Thêm thao tác"><MoreHorizontal class="size-4" aria-hidden="true" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" class="shadow-none">
                      <DropdownMenuItem as-child>
                        <router-link :to="{ name: 'EventDetail', params: { id: event.slug ?? event.id } }"><Eye class="size-4" aria-hidden="true" />Xem</router-link>
                      </DropdownMenuItem>
                      <DropdownMenuItem v-if="hasPermission(event, 'attendee.view')" as-child class="sm:hidden">
                        <router-link :to="{ name: 'EventAttendees', params: { id: event.id } }"><ClipboardList class="size-4" aria-hidden="true" />Khách tham dự</router-link>
                      </DropdownMenuItem>
                      <DropdownMenuItem v-if="!event.cancelledAt && hasPermission(event, 'event.edit') && (event.isSandbox || !auth.user?.isDemo)" as-child>
                        <router-link :to="{ name: 'EditEvent', params: { id: event.id } }"><Pencil class="size-4" aria-hidden="true" />Sửa</router-link>
                      </DropdownMenuItem>
                      <DropdownMenuItem v-if="hasPermission(event, 'dashboard.view')" as-child>
                        <router-link :to="{ name: 'SalesDashboard', query: { eventId: event.id } }"><BarChart3 class="size-4" aria-hidden="true" />Thống kê bán vé</router-link>
                      </DropdownMenuItem>
                      <DropdownMenuItem v-if="!event.cancelledAt && phaseOf(event) !== 'ended' && hasPermission(event, 'event.cancel')" variant="destructive" class="text-destructive" @select="openCancel(event)">
                        <Ban class="size-4" aria-hidden="true" />Huỷ sự kiện
                      </DropdownMenuItem>
                      <DropdownMenuItem v-if="hasPermission(event, 'event.delete')" variant="destructive" class="text-destructive" @select="pendingDelete = event"><Trash2 class="size-4" aria-hidden="true" />Xoá</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            </Card>
          </div>
        </DataState>
      </div>

      <!-- Phân trang -->
      <AppPagination
        v-if="manageStore.events.length > 0"
        :page="manageStore.page"
        :total-pages="manageStore.totalPages"
        :total="manageStore.total"
        total-label="sự kiện"
        :loading="manageStore.loading"
        aria-label="Phân trang sự kiện của tôi"
        @change="changePage"
      />
    </div>

    <Dialog :open="pendingCancel !== null" @update:open="open => { if (!open) closeCancel() }">
      <DialogContent :show-close-button="false" class="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-sm">
        <DialogHeader>
          <DialogTitle class="break-words">Huỷ sự kiện {{ pendingCancel?.title }}</DialogTitle>
          <DialogDescription>
            Sự kiện sẽ ngừng bán vé, mọi đơn sẽ bị huỷ và vé sẽ hết hiệu lực. Hệ thống sẽ gửi email cho khách.
            Thao tác này không thể hoàn tác.
            <span v-if="pendingCancel" class="mt-2 block font-medium text-foreground">Đã bán {{ soldTickets(pendingCancel) }} vé.</span>
          </DialogDescription>
        </DialogHeader>

        <form class="space-y-4" @submit.prevent="confirmCancel">
          <div class="space-y-2">
            <label for="event-cancel-reason" class="font-medium">Lý do huỷ</label>
            <Textarea id="event-cancel-reason" v-model="cancelReason" :maxlength="500" :disabled="cancelBusy" aria-describedby="event-cancel-hint" />
            <div class="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
              <p id="event-cancel-hint">Lý do sẽ gửi kèm email cho khách (ít nhất 10 ký tự).</p>
              <span class="font-mono tabular-nums">{{ cancelReason.length }}/500</span>
            </div>
          </div>
          <p v-if="cancelError" role="alert" class="text-sm text-destructive">{{ cancelError }}</p>
          <DialogFooter>
            <Button type="button" variant="outline" :disabled="cancelBusy" @click="closeCancel">Quay lại</Button>
            <Button type="submit" variant="destructive" :disabled="!canSubmitCancel">
              {{ cancelBusy ? 'Đang huỷ…' : 'Huỷ sự kiện' }}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>

    <!-- Xác nhận xoá -->
    <ConfirmDialog
      :open="pendingDelete !== null"
      title="Xoá sự kiện?"
      :message="deleteConfirmMessage"
      confirm-label="Xoá sự kiện"
      danger
      :loading="deleteBusy"
      @confirm="confirmDelete"
      @cancel="pendingDelete = null"
    />
  </div>
</template>
