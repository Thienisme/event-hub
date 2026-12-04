<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { isAxiosError } from 'axios';
import { ArrowLeft } from '@lucide/vue';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import DataState from '@/components/DataState.vue';
import apiClient from '@/api/axios';
import type { PaymentProvider, RefundStatus } from '@/stores/order';
import { useToastStore } from '@/stores/toast';
import { formatDateTime, formatPrice } from '@/utils/format';

type RefundOrderStatus = Exclude<RefundStatus, 'NONE'>;

interface RefundOrder {
  orderId: string;
  buyerName: string;
  buyerEmail: string;
  ticketCount: number;
  amount: number;
  paymentMethod: PaymentProvider;
  txnRef: string | null;
  providerTransactionId: string | null;
  refundStatus: RefundOrderStatus;
  refundedAt: string | null;
  createdAt: string;
}

interface RefundsResponse {
  event: {
    id: string;
    title: string;
    slug: string;
    startTime: string;
    cancelledAt: string | null;
    cancelReason: string | null;
  };
  summary: {
    pending: number;
    refunded: number;
    pendingAmount: number;
    refundedAmount: number;
  };
  orders: RefundOrder[];
}

interface ConfirmRefundResponse {
  orderId: string;
  refundStatus: 'REFUNDED';
  refundedAt: string;
}

const route = useRoute();
const toast = useToastStore();
const eventId = computed(() => String(route.params.id));
const refunds = ref<RefundsResponse | null>(null);
const loading = ref(true);
const loadError = ref('');
const search = ref('');
const filter = ref<RefundOrderStatus | 'ALL'>('ALL');
const selectedOrder = ref<RefundOrder | null>(null);
const saving = ref(false);

const filters = [
  { value: 'ALL', label: 'Tất cả' },
  { value: 'PENDING', label: 'Cần hoàn' },
  { value: 'REFUNDED', label: 'Đã hoàn' },
] as const;
const paymentLabel: Record<PaymentProvider, string> = {
  VNPAY: 'VNPay',
  MOMO: 'MoMo',
  MOCK: 'Giả lập',
};

const visibleOrders = computed(() => {
  const query = search.value.trim().toLocaleLowerCase('vi-VN');
  return (refunds.value?.orders ?? []).filter(order => {
    if (filter.value !== 'ALL' && order.refundStatus !== filter.value) return false;
    return [order.buyerName, order.buyerEmail, order.orderId, shortOrderId(order.orderId)]
      .some(value => value.toLocaleLowerCase('vi-VN').includes(query));
  });
});

function shortOrderId(id: string) {
  return `#${id.slice(0, 8).toUpperCase()}`;
}

function errorMessageOf(error: unknown, fallback: string) {
  return (isAxiosError<{ message?: string }>(error) && error.response?.data?.message) || fallback;
}

let activeRequest: AbortController | undefined;
async function loadRefunds() {
  activeRequest?.abort();
  const request = new AbortController();
  activeRequest = request;
  loading.value = true;
  loadError.value = '';
  try {
    const { data } = await apiClient.get<RefundsResponse>(`/events/${eventId.value}/refunds`, { signal: request.signal });
    if (!request.signal.aborted) refunds.value = data;
  } catch (error) {
    if (!request.signal.aborted) loadError.value = errorMessageOf(error, 'Không tải được danh sách hoàn tiền.');
  } finally {
    if (!request.signal.aborted) loading.value = false;
  }
}

watch(eventId, () => {
  refunds.value = null;
  selectedOrder.value = null;
  search.value = '';
  filter.value = 'ALL';
  void loadRefunds();
}, { immediate: true });
onUnmounted(() => activeRequest?.abort());

async function confirmRefund() {
  const order = selectedOrder.value;
  const current = refunds.value;
  const id = eventId.value;
  if (!order || !current || saving.value || order.refundStatus !== 'PENDING') return;
  saving.value = true;
  try {
    const { data } = await apiClient.post<ConfirmRefundResponse>(`/events/${id}/refunds/${order.orderId}`);
    if (eventId.value !== id || refunds.value !== current) return;
    order.refundStatus = data.refundStatus;
    order.refundedAt = data.refundedAt;
    current.summary.pending -= 1;
    current.summary.refunded += 1;
    current.summary.pendingAmount -= order.amount;
    current.summary.refundedAmount += order.amount;
    toast.success('Đã ghi nhận hoàn tiền.');
  } catch (error) {
    if (eventId.value !== id || refunds.value !== current) return;
    toast.error(errorMessageOf(error, 'Không ghi nhận được hoàn tiền, vui lòng thử lại.'));
    if (isAxiosError(error) && error.response?.status === 409) {
      selectedOrder.value = null;
      await loadRefunds();
    }
  } finally {
    if (selectedOrder.value === order) selectedOrder.value = null;
    saving.value = false;
  }
}
</script>

<template>
  <div class="min-h-screen bg-surface py-8 text-foreground">
    <main class="mx-auto max-w-6xl space-y-6 px-4 sm:px-6">
      <Button as-child variant="outline" size="sm">
        <router-link :to="{ name: 'MyEvents' }">
          <ArrowLeft class="size-4" aria-hidden="true" />Sự kiện của tôi
        </router-link>
      </Button>

      <header class="space-y-2">
        <h1 class="text-3xl font-extrabold tracking-tight sm:text-4xl">Hoàn tiền</h1>
        <p v-if="refunds" class="break-words text-sm text-muted-foreground">
          {{ refunds.event.title }} · {{ formatDateTime(refunds.event.startTime) }}
        </p>
      </header>

      <section v-if="refunds?.event.cancelledAt" class="rounded-sm bg-destructive/10 p-4 text-sm">
        <span class="font-semibold text-destructive">Sự kiện đã huỷ lúc {{ formatDateTime(refunds.event.cancelledAt) }}</span>
        <span v-if="refunds.event.cancelReason" class="whitespace-pre-wrap break-words"> · Lý do: {{ refunds.event.cancelReason }}</span>
      </section>

      <div v-if="refunds && !loadError" class="grid grid-cols-2 gap-3">
        <section class="min-w-0 rounded-sm border border-border bg-background p-4">
          <h2 class="text-sm font-medium text-muted-foreground">Cần hoàn</h2>
          <p class="mt-1 break-words font-mono text-xl font-semibold tabular-nums">{{ formatPrice(refunds.summary.pendingAmount) }}</p>
          <p class="mt-1 text-sm text-muted-foreground">{{ refunds.summary.pending }} đơn</p>
        </section>
        <section class="min-w-0 rounded-sm border border-border bg-background p-4">
          <h2 class="text-sm font-medium text-muted-foreground">Đã hoàn</h2>
          <p class="mt-1 break-words font-mono text-xl font-semibold tabular-nums">{{ formatPrice(refunds.summary.refundedAmount) }}</p>
          <p class="mt-1 text-sm text-muted-foreground">{{ refunds.summary.refunded }} đơn</p>
        </section>
      </div>

      <div v-if="refunds && !loadError && refunds.orders.length" class="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Lọc trạng thái hoàn tiền" class="flex flex-wrap gap-2">
          <Button v-for="option in filters" :key="option.value" type="button" size="sm"
            :variant="filter === option.value ? 'default' : 'outline'" :aria-pressed="filter === option.value"
            @click="filter = option.value">
            {{ option.label }}
          </Button>
        </div>
        <Input v-model="search" type="search" class="w-full sm:max-w-xs"
          aria-label="Tìm đơn hoàn tiền" placeholder="Tìm theo tên, email, mã đơn" />
      </div>

      <DataState :loading="loading" :error="loadError" :empty="visibleOrders.length === 0"
        empty-title="Không có đơn nào cần hoàn tiền." @retry="loadRefunds">
        <div class="hidden overflow-x-auto rounded-sm border border-border bg-background lg:block">
          <table class="w-full text-left text-sm" aria-label="Đơn hoàn tiền">
            <thead class="border-b border-border bg-muted text-muted-foreground">
              <tr>
                <th v-for="column in ['Mã đơn', 'Người mua', 'Số vé', 'Số tiền', 'Thanh toán', 'Trạng thái', 'Thao tác']"
                  :key="column" scope="col" class="px-4 py-3 font-medium">{{ column }}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border">
              <tr v-for="order in visibleOrders" :key="order.orderId" class="align-top">
                <td class="whitespace-nowrap px-4 py-3 font-mono text-xs" :title="order.orderId">{{ shortOrderId(order.orderId) }}</td>
                <td class="max-w-52 px-4 py-3">
                  <p class="break-words font-medium">{{ order.buyerName }}</p>
                  <p class="break-all text-xs text-muted-foreground">{{ order.buyerEmail }}</p>
                </td>
                <td class="px-4 py-3 tabular-nums">{{ order.ticketCount }}</td>
                <td class="whitespace-nowrap px-4 py-3 font-mono tabular-nums">{{ formatPrice(order.amount) }}</td>
                <td class="max-w-40 px-4 py-3">
                  {{ paymentLabel[order.paymentMethod] }}
                  <p v-if="order.txnRef" class="break-all font-mono text-xs text-muted-foreground">{{ order.txnRef }}</p>
                </td>
                <td class="px-4 py-3">
                  <Badge :variant="order.refundStatus === 'REFUNDED' ? 'success' : 'warning'">
                    {{ order.refundStatus === 'REFUNDED' ? 'Đã hoàn' : 'Cần hoàn' }}
                  </Badge>
                  <p v-if="order.refundedAt" class="mt-1 text-xs text-muted-foreground">{{ formatDateTime(order.refundedAt) }}</p>
                </td>
                <td class="px-4 py-3">
                  <Button v-if="order.refundStatus === 'PENDING'" type="button" variant="outline" size="sm"
                    :disabled="saving" @click="selectedOrder = order">Đã hoàn tiền</Button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="space-y-3 lg:hidden">
          <article v-for="order in visibleOrders" :key="order.orderId" class="space-y-3 rounded-sm border border-border bg-background p-4">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <p class="font-mono text-xs text-muted-foreground" :title="order.orderId">{{ shortOrderId(order.orderId) }}</p>
              <Badge :variant="order.refundStatus === 'REFUNDED' ? 'success' : 'warning'">
                {{ order.refundStatus === 'REFUNDED' ? 'Đã hoàn' : 'Cần hoàn' }}
              </Badge>
            </div>
            <div>
              <h2 class="break-words font-semibold">{{ order.buyerName }}</h2>
              <p class="break-all text-sm text-muted-foreground">{{ order.buyerEmail }}</p>
            </div>
            <div class="text-sm">
              <p><span class="font-mono font-semibold tabular-nums">{{ formatPrice(order.amount) }}</span> · {{ order.ticketCount }} vé</p>
              <p class="text-muted-foreground">{{ paymentLabel[order.paymentMethod] }}</p>
              <p v-if="order.txnRef" class="break-all font-mono text-xs text-muted-foreground">{{ order.txnRef }}</p>
              <p v-if="order.refundedAt" class="mt-1 text-xs text-muted-foreground">{{ formatDateTime(order.refundedAt) }}</p>
            </div>
            <Button v-if="order.refundStatus === 'PENDING'" type="button" variant="outline" size="sm"
              :disabled="saving" @click="selectedOrder = order">Đã hoàn tiền</Button>
          </article>
        </div>
      </DataState>

      <p class="text-sm text-muted-foreground">
        Hệ thống không tự chuyển tiền. Hãy hoàn tiền qua cổng thanh toán hoặc chuyển khoản, rồi bấm Đã hoàn tiền để ghi nhận.
      </p>
    </main>

    <ConfirmDialog
      :open="selectedOrder !== null"
      title="Xác nhận hoàn tiền"
      :message="selectedOrder ? `Xác nhận đã chuyển trả ${formatPrice(selectedOrder.amount)} cho ${selectedOrder.buyerName}?` : ''"
      confirm-label="Xác nhận"
      cancel-label="Quay lại"
      :loading="saving"
      @confirm="confirmRefund"
      @cancel="selectedOrder = null"
    />
  </div>
</template>
