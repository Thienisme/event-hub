<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Timer } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { useAuthStore } from '@/stores/auth';
import { useOrderStore } from '@/stores/order';

/** Nhắc đơn đang giữ vé ở mọi trang. Dữ liệu nằm trong trình duyệt nên không tốn thêm request. */
const route = useRoute();
const authStore = useAuthStore();
const orderStore = useOrderStore();
// Hai trang này đã tự hiện đồng hồ của đơn.
const HIDDEN_ON = new Set(['Checkout', 'MyOrders', 'PaymentResult']);

const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined;
watch(() => orderStore.heldOrder, (order) => {
  clearInterval(timer);
  now.value = Date.now();
  if (order) timer = setInterval(() => { now.value = Date.now(); }, 1000);
}, { immediate: true });
onUnmounted(() => clearInterval(timer));

// Đăng xuất thì quên đơn, để người dùng sau trên cùng máy không thấy.
watch(() => authStore.isAuthenticated, (signedIn) => { if (!signedIn) orderStore.forgetHeldOrder(); }, { immediate: true });

const remaining = computed(() => orderStore.heldOrder
  ? Math.ceil((Date.parse(orderStore.heldOrder.expiresAt) - now.value) / 1000) : 0);
watch(remaining, (seconds) => { if (orderStore.heldOrder && seconds <= 0) orderStore.forgetHeldOrder(); }, { immediate: true });
const countdown = computed(() => `${String(Math.floor(remaining.value / 60)).padStart(2, '0')}:${String(remaining.value % 60).padStart(2, '0')}`);
</script>

<template>
  <aside v-if="orderStore.heldOrder && remaining > 0 && !HIDDEN_ON.has(String(route.name))" aria-label="Đơn chờ thanh toán" class="border-b border-border bg-brand-soft px-4 py-2 text-sm text-foreground sm:px-6 lg:px-8">
    <div class="mx-auto flex max-w-6xl items-center justify-between gap-3">
      <p class="flex min-w-0 items-center gap-2">
        <Timer class="size-4 shrink-0 text-brand" aria-hidden="true" />
        <span class="min-w-0"><span v-if="orderStore.heldOrder.title" class="line-clamp-1 font-medium">{{ orderStore.heldOrder.title }}</span>Vé còn được giữ <strong class="tabular-nums">{{ countdown }}</strong></span>
      </p>
      <Button as-child class="min-h-10 shrink-0 bg-brand text-brand-foreground hover:bg-brand/90">
        <router-link :to="{ name: 'Checkout', params: { orderId: orderStore.heldOrder.id } }">Thanh toán ngay</router-link>
      </Button>
    </div>
  </aside>
</template>
