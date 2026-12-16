<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { fetchOrganizations, type Organization } from '@/api/organizations';
import { useAuthStore } from '@/stores/auth';
import { useToastStore } from '@/stores/toast';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft, BarChart3, CalendarClock, ChevronDown, ScanLine, ShoppingBag, Ticket, Wallet } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import CategoryDonut from '@/components/CategoryDonut.vue';
import DataState from '@/components/DataState.vue';
import RevenueChart from '@/components/RevenueChart.vue';
import StatTile from '@/components/StatTile.vue';
import { DASHBOARD_RANGES, useDashboardStore } from '@/stores/dashboard';
import type { DashboardRange } from '@/stores/dashboard';
import { formatDateTime, formatPrice } from '@/utils/format';

/**
 * Bảng điều khiển bán vé: chỉ số theo khoảng ngày kèm so sánh kỳ trước,
 * doanh thu theo ngày, doanh thu theo danh mục, loại vé bán chạy và tỉ lệ vào cổng.
 * Bộ lọc (nhóm, sự kiện, khoảng ngày) nằm trên URL để F5 hay gửi link vẫn giữ nguyên lựa chọn.
 */
const route = useRoute();
const router = useRouter();
const store = useDashboardStore();
const auth = useAuthStore();
const toast = useToastStore();
const organizations = ref<Organization[]>([]);
const request = new AbortController();
const dashboardGroups = computed(() => organizations.value.filter(org => org.permissions.includes('dashboard.view')));
const canCreate = computed(() => auth.isOrganizer || organizations.value.some(org => org.permissions.includes('event.create')));
const organizationId = computed(() => typeof route.query.organizationId === 'string' ? route.query.organizationId : null);

onMounted(async () => {
  try {
    organizations.value = await fetchOrganizations(request.signal);
  } catch {
    if (!request.signal.aborted) toast.error('Không tải được danh sách nhóm.');
  }
});
onUnmounted(() => request.abort());

const eventId = computed(() => (typeof route.query.eventId === 'string' && route.query.eventId ? route.query.eventId : null));
const days = computed<DashboardRange>(() => {
  const value = Number(route.query.days);
  return (DASHBOARD_RANGES as number[]).includes(value) ? (value as DashboardRange) : 30;
});

const loadDashboard = () => store.fetchDashboard({ eventId: eventId.value, days: days.value, organizationId: organizationId.value });
watch([eventId, days, organizationId], loadDashboard, { immediate: true });

const setQuery = (patch: Record<string, string | undefined>) => {
  void router.replace({ query: { ...route.query, ...patch } });
};
const selectedOrganization = computed({
  get: () => organizationId.value ?? '',
  set: (value: string) => setQuery({ organizationId: value || undefined, eventId: undefined }),
});
// v-model của ô chọn sự kiện: '' = tất cả sự kiện.
const selectedEvent = computed({
  get: () => eventId.value ?? '',
  set: (value: string) => setQuery({ eventId: value || undefined }),
});
const setDays = (value: DashboardRange) => setQuery({ days: value === 30 ? undefined : String(value) });

const data = computed(() => store.data);
const summary = computed(() => data.value?.summary);
const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const calcDelta = (current: number, previous: number): number | null => {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
};
const deltaCaption = computed(() => `so với ${data.value?.range.days ?? days.value} ngày trước`);
const rangeRevenue = computed(() => data.value?.period.current.revenue ?? 0);
// Danh sách dài chỉ hiện 5 dòng đầu, bấm "Xem tất cả" để mở rộng.
const LIST_PREVIEW = 5;
const showAllTypes = ref(false);
const showAllCheckIn = ref(false);
// Chỉ xếp hạng loại vé đã bán được; loại chưa bán không có gì để so.
const soldTypes = computed(() => data.value?.ticketTypes.filter((t) => t.sold > 0) ?? []);
const visibleTypes = computed(() => (showAllTypes.value ? soldTypes.value : soldTypes.value.slice(0, LIST_PREVIEW)));
// Thanh của bảng xếp hạng vẽ theo đúng số dùng để xếp (số vé bán), so với loại bán chạy nhất.
const maxTypeSold = computed(() => Math.max(1, ...soldTypes.value.map((t) => t.sold)));
const visibleCheckIn = computed(() => {
  const list = data.value?.eventsCheckIn ?? [];
  return showAllCheckIn.value ? list : list.slice(0, LIST_PREVIEW);
});
const showEventTitle = computed(() => !data.value?.eventId);
const noEvents = computed(() => store.loaded && !store.errorMessage && (data.value?.events.length ?? 0) === 0);

const SPARK_W = 200;
const SPARK_H = 36;
const sparkline = computed(() => {
  const series = data.value?.daily ?? [];
  if (series.length === 0) return null;
  const topPad = 3;
  const bottomPad = 2;
  const usableH = SPARK_H - topPad - bottomPad;
  const maxRev = Math.max(0, ...series.map((d) => d.revenue));
  const coords: Array<[number, number]> = series.length === 1
    ? [
        [0, maxRev > 0 ? topPad : SPARK_H - bottomPad],
        [SPARK_W, maxRev > 0 ? topPad : SPARK_H - bottomPad],
      ]
    : series.map((d, i) => [
        (i / (series.length - 1)) * SPARK_W,
        maxRev > 0 ? SPARK_H - bottomPad - (d.revenue / maxRev) * usableH : SPARK_H - bottomPad,
      ]);
  const line = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `0,${SPARK_H} ${line} ${SPARK_W},${SPARK_H}`;
  return { line, area };
});
</script>

<template>
  <div class="min-h-screen bg-surface px-4 py-8 sm:px-6 lg:px-8">
    <div class="mx-auto max-w-6xl space-y-6">
      <Button as-child variant="outline" size="sm">
        <router-link :to="{ name: 'MyEvents' }"><ArrowLeft class="size-4" aria-hidden="true" />Sự kiện của tôi</router-link>
      </Button>

      <header class="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div class="space-y-2">
          <p class="flex items-center gap-2 text-sm font-medium text-primary"><BarChart3 class="size-4" aria-hidden="true" />Nhà tổ chức</p>
          <h1 class="text-3xl font-extrabold tracking-tight sm:text-4xl">Bảng điều khiển bán vé</h1>
          <p class="text-sm text-muted-foreground">Chỉ tính đơn đã thanh toán; doanh thu đã trừ giảm giá.</p>
        </div>

        <div class="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <div v-if="dashboardGroups.length >= 2" class="space-y-1.5 sm:w-48">
            <Label for="dashboard-organization">Nhóm tổ chức</Label>
            <NativeSelect id="dashboard-organization" v-model="selectedOrganization" class="w-full">
              <NativeSelectOption value="">Tất cả nhóm</NativeSelectOption>
              <NativeSelectOption v-for="org in dashboardGroups" :key="org.id" :value="org.id">{{ org.name }}</NativeSelectOption>
            </NativeSelect>
          </div>
          <div class="space-y-1.5 sm:w-72">
            <Label for="dashboard-event">Sự kiện</Label>
            <NativeSelect id="dashboard-event" v-model="selectedEvent" class="w-full" :disabled="store.loading">
              <NativeSelectOption value="">Tất cả sự kiện</NativeSelectOption>
              <NativeSelectOption v-for="event in data?.events ?? []" :key="event.id" :value="event.id">{{ event.title }}</NativeSelectOption>
            </NativeSelect>
          </div>
          <div role="group" aria-label="Khoảng thời gian" class="inline-flex rounded-sm border border-border bg-background p-0.5">
            <Button
              v-for="range in DASHBOARD_RANGES"
              :key="range"
              type="button"
              size="sm"
              :variant="days === range ? 'default' : 'ghost'"
              :aria-pressed="days === range"
              @click="setDays(range)"
            >{{ range }} ngày</Button>
          </div>
        </div>
      </header>

      <DataState
        :loading="store.loading && !data"
        :loaded="store.loaded"
        :error="store.errorMessage"
        :empty="noEvents"
        empty-title="Bạn chưa có sự kiện nào"
        :empty-action-label="canCreate ? 'Tạo sự kiện' : ''"
        @empty-action="router.push({ name: 'CreateEvent' })"
        @retry="loadDashboard"
      >
        <div v-if="data && summary" class="space-y-6" :aria-busy="store.loading">
          <!-- Hàng 4 chỉ số chính theo khoảng ngày đang chọn, kèm số liệu toàn thời gian -->
          <section aria-labelledby="summary-title">
            <h2 id="summary-title" class="sr-only">Toàn thời gian</h2>
            <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatTile
                :label="`Doanh thu ${data.range.days} ngày`"
                :value="formatPrice(data.period.current.revenue)"
                :icon="Wallet"
                :delta="calcDelta(data.period.current.revenue, data.period.previous.revenue)"
                :delta-caption="deltaCaption"
              >
                <template #caption>
                  Toàn thời gian:
                  <span v-if="data.period.current.revenue !== summary.revenue">{{ formatPrice(summary.revenue) }}</span>
                  <template v-else>{{ formatPrice(summary.revenue) }}</template>
                </template>
                <svg
                  v-if="sparkline"
                  :viewBox="`0 0 ${SPARK_W} ${SPARK_H}`"
                  preserveAspectRatio="none"
                  class="block h-9 w-full"
                  aria-hidden="true"
                >
                  <polygon :points="sparkline.area" class="fill-chart-1" fill-opacity="0.12" />
                  <polyline
                    :points="sparkline.line"
                    fill="none"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    vector-effect="non-scaling-stroke"
                    class="stroke-chart-1"
                  />
                </svg>
              </StatTile>

              <StatTile
                :label="`Vé bán ${data.range.days} ngày`"
                :value="data.period.current.tickets.toLocaleString('vi-VN')"
                :icon="Ticket"
                :delta="calcDelta(data.period.current.tickets, data.period.previous.tickets)"
                :delta-caption="deltaCaption"
              >
                <template #caption>
                  Đã bán <span>{{ summary.ticketsSold.toLocaleString('vi-VN') }}</span>/{{ summary.capacity.toLocaleString('vi-VN') }} vé · {{ percent(summary.ticketsSold, summary.capacity) }}%
                </template>
                <div class="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div
                    class="h-full rounded-full bg-chart-1"
                    :style="{ width: `${Math.min(100, percent(summary.ticketsSold, summary.capacity))}%` }"
                  />
                </div>
              </StatTile>

              <StatTile
                :label="`Đơn đã thanh toán ${data.range.days} ngày`"
                :value="data.period.current.orders.toLocaleString('vi-VN')"
                :icon="ShoppingBag"
                :delta="calcDelta(data.period.current.orders, data.period.previous.orders)"
                :delta-caption="deltaCaption"
                :caption="summary.orders > 0 ? `Trung bình ${formatPrice(Math.round(summary.revenue / summary.orders))} / đơn` : 'Chưa có đơn'"
              />

              <StatTile
                label="Tỉ lệ vào cổng"
                :value="summary.startedSold > 0 ? `${percent(summary.startedCheckedIn, summary.startedSold)}%` : '—'"
                :icon="ScanLine"
                :caption="summary.startedSold > 0
                  ? `${summary.startedCheckedIn.toLocaleString('vi-VN')}/${summary.startedSold.toLocaleString('vi-VN')} vé của sự kiện đã diễn ra`
                  : 'Chưa có sự kiện nào diễn ra'"
              >
                <div class="h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div
                    class="h-full rounded-full bg-success"
                    :style="{ width: `${Math.min(100, percent(summary.startedCheckedIn, summary.startedSold))}%` }"
                  />
                </div>
              </StatTile>
            </div>
          </section>

          <div class="grid items-start gap-6 lg:grid-cols-3">
            <Card class="gap-4 rounded-sm border border-border bg-background p-5 shadow-none ring-0 sm:p-6 lg:col-span-2">
              <section aria-labelledby="daily-title" class="space-y-4">
                <div class="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id="daily-title" class="text-lg font-semibold tracking-tight">Doanh thu theo ngày</h2>
                  <p class="text-sm text-muted-foreground">{{ data.range.days }} ngày gần nhất · <span class="font-mono font-semibold tabular-nums text-foreground">{{ formatPrice(rangeRevenue) }}</span></p>
                </div>
                <RevenueChart :daily="data.daily" />
                <p class="text-xs text-muted-foreground">Theo ngày đặt đơn, giờ Việt Nam.</p>
              </section>
            </Card>

            <Card class="gap-4 rounded-sm border border-border bg-background p-5 shadow-none ring-0 sm:p-6">
              <section aria-labelledby="category-title" class="space-y-4">
                <h2 id="category-title" class="text-lg font-semibold tracking-tight">Doanh thu theo danh mục</h2>
                <CategoryDonut :items="data.byCategory" />
              </section>
            </Card>
          </div>

          <div class="grid items-start gap-6 lg:grid-cols-2">
            <Card class="gap-4 rounded-sm border border-border bg-background p-5 shadow-none ring-0 sm:p-6">
              <section aria-labelledby="types-title" class="space-y-4">
                <div class="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id="types-title" class="flex items-center gap-2 text-lg font-semibold tracking-tight"><Ticket class="size-4 text-muted-foreground" aria-hidden="true" />Loại vé bán chạy</h2>
                  <p class="text-xs text-muted-foreground">Xếp theo số vé đã bán</p>
                </div>
                <p v-if="soldTypes.length === 0" class="text-sm text-muted-foreground">Chưa bán được vé nào.</p>
                <template v-else>
                  <ol class="space-y-4">
                    <li v-for="(type, index) in visibleTypes" :key="type.id" :data-tone="type.category" class="flex gap-3">
                      <span class="w-5 shrink-0 pt-0.5 text-right font-mono text-sm tabular-nums text-muted-foreground">{{ index + 1 }}</span>
                      <div class="min-w-0 flex-1 space-y-1.5">
                        <div class="flex items-baseline justify-between gap-3">
                          <div class="min-w-0">
                            <p class="break-words font-medium">{{ type.name }}</p>
                            <p v-if="showEventTitle" class="break-words text-xs text-muted-foreground">{{ type.eventTitle }}</p>
                          </div>
                          <p class="shrink-0 text-right font-mono text-sm font-semibold tabular-nums">{{ type.sold.toLocaleString('vi-VN') }} vé</p>
                        </div>
                        <div class="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                          <div class="h-full rounded-full bg-tone" :style="{ width: `${Math.max(2, percent(type.sold, maxTypeSold))}%` }" />
                        </div>
                        <p class="flex flex-wrap justify-between gap-x-3 font-mono text-xs text-muted-foreground tabular-nums">
                          <span>{{ formatPrice(type.revenue) }}</span>
                          <span>{{ percent(type.sold, type.total) }}% của {{ type.total.toLocaleString('vi-VN') }} vé</span>
                        </p>
                      </div>
                    </li>
                  </ol>
                  <Button
                    v-if="soldTypes.length > LIST_PREVIEW"
                    type="button"
                    variant="ghost"
                    size="sm"
                    class="w-full"
                    :aria-expanded="showAllTypes"
                    @click="showAllTypes = !showAllTypes"
                  >
                    {{ showAllTypes ? 'Thu gọn' : `Xem tất cả ${soldTypes.length} loại vé` }}
                    <ChevronDown class="size-4 transition-transform" :class="showAllTypes ? 'rotate-180' : ''" aria-hidden="true" />
                  </Button>
                </template>
              </section>
            </Card>

            <Card class="gap-4 rounded-sm border border-border bg-background p-5 shadow-none ring-0 sm:p-6">
              <section aria-labelledby="checkin-title" class="space-y-4">
                <div class="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id="checkin-title" class="flex items-center gap-2 text-lg font-semibold tracking-tight"><ScanLine class="size-4 text-muted-foreground" aria-hidden="true" />Tỉ lệ vào cổng</h2>
                  <p class="text-xs text-muted-foreground">Sự kiện đã diễn ra</p>
                </div>
                <p v-if="data.eventsCheckIn.length === 0" class="text-sm text-muted-foreground">Chưa có sự kiện nào diễn ra.</p>
                <template v-else>
                  <ol class="space-y-4">
                    <li v-for="event in visibleCheckIn" :key="event.id" class="space-y-1.5">
                      <div class="flex items-baseline justify-between gap-3">
                        <div class="min-w-0">
                          <router-link :to="{ name: 'CheckIn', params: { id: event.id } }" class="break-words font-medium hover:underline">{{ event.title }}</router-link>
                          <p class="text-xs text-muted-foreground">{{ formatDateTime(event.startTime) }}</p>
                        </div>
                        <p class="shrink-0 text-right font-mono text-sm font-semibold tabular-nums">{{ percent(event.checkedIn, event.sold) }}%</p>
                      </div>
                      <div class="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                        <div class="h-full rounded-full bg-success" :style="{ width: `${Math.min(100, percent(event.checkedIn, event.sold))}%` }" />
                      </div>
                      <p class="font-mono text-xs text-muted-foreground tabular-nums">{{ event.checkedIn.toLocaleString('vi-VN') }} / {{ event.sold.toLocaleString('vi-VN') }} vé đã vào cổng</p>
                    </li>
                  </ol>
                  <Button
                    v-if="data.eventsCheckIn.length > LIST_PREVIEW"
                    type="button"
                    variant="ghost"
                    size="sm"
                    class="w-full"
                    :aria-expanded="showAllCheckIn"
                    @click="showAllCheckIn = !showAllCheckIn"
                  >
                    {{ showAllCheckIn ? 'Thu gọn' : `Xem tất cả ${data.eventsCheckIn.length} sự kiện` }}
                    <ChevronDown class="size-4 transition-transform" :class="showAllCheckIn ? 'rotate-180' : ''" aria-hidden="true" />
                  </Button>
                </template>
                <!-- Sự kiện sắp diễn ra: một dòng tóm tắt thay vì hàng loạt 0% -->
                <div v-if="data.upcomingCheckIn.count > 0" class="flex gap-3 rounded-sm border border-dashed border-border p-3 text-sm">
                  <CalendarClock class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <div class="min-w-0">
                    <p class="font-medium">{{ data.upcomingCheckIn.count }} sự kiện sắp diễn ra · {{ data.upcomingCheckIn.sold.toLocaleString('vi-VN') }} vé đã bán</p>
                    <p v-if="data.upcomingCheckIn.next" class="break-words text-xs text-muted-foreground">
                      Gần nhất: {{ data.upcomingCheckIn.next.title }} · {{ formatDateTime(data.upcomingCheckIn.next.startTime) }}
                    </p>
                  </div>
                </div>
              </section>
            </Card>
          </div>
        </div>
      </DataState>
    </div>
  </div>
</template>
