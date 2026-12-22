<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { Ticket, Crown, CalendarDays, Calculator, ScanLine, ShieldCheck, LoaderCircle } from '@lucide/vue';
import apiClient from '@/api/axios';

defineProps<{ busy: boolean; pending: string }>();
defineEmits<{ select: [account: string, destination: string] }>();

const roles = [
  { key: 'customer', icon: Ticket, title: 'Khách hàng', detail: 'Đặt vé, xem vé QR', path: '/' },
  { key: 'owner', icon: Crown, title: 'Chủ nhóm', detail: 'Toàn bộ phần ban tổ chức', path: '/my-events' },
  { key: 'manager', icon: CalendarDays, title: 'Quản lý', detail: 'Sự kiện, mã giảm giá, thống kê', path: '/my-events' },
  { key: 'finance', icon: Calculator, title: 'Kế toán', detail: 'Thống kê, hoàn tiền', path: '/my-events/dashboard' },
  { key: 'checkin', icon: ScanLine, title: 'Soát vé', detail: 'Quét vé vào cổng', path: '/check-in' },
  { key: 'admin', icon: ShieldCheck, title: 'Quản trị', detail: 'Chỉ xem', path: '/admin' },
];
const available = ref<typeof roles>([]);
onMounted(async () => {
  try {
    const { data } = await apiClient.get<{ data: { key: string }[] }>('/auth/demo-accounts');
    available.value = roles.filter(role => data.data.some(a => a.key === role.key));
  } catch {
    // Đăng nhập bằng mật khẩu vẫn dùng được khi không tải được danh sách.
  }
});
</script>

<template>
  <section v-if="available.length" class="mt-6" aria-labelledby="demo-title">
    <h2 id="demo-title" class="text-lg font-bold">Dùng thử nhanh</h2>
    <p class="text-sm text-muted-foreground">Bấm một vai trò để vào ngay, không cần mật khẩu.</p>
    <div class="mt-3 grid grid-cols-2 gap-2">
      <button v-for="role in available" :key="role.key" type="button" :disabled="busy"
        :aria-busy="pending === role.key"
        class="flex min-h-11 flex-col gap-1 rounded-sm border border-border bg-background p-2.5 text-left text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
        @click="$emit('select', role.key, role.path)">
        <span class="flex items-center gap-2 text-sm font-semibold">
          <LoaderCircle v-if="pending === role.key" class="size-4 motion-safe:animate-spin" aria-hidden="true" />
          <component :is="role.icon" v-else class="size-4" aria-hidden="true" />
          {{ role.title }}
        </span>
        <span class="text-xs text-muted-foreground">{{ pending === role.key ? 'Đang đăng nhập…' : role.detail }}</span>
      </button>
    </div>
    <div class="mt-6 flex items-center gap-2 text-center text-xs text-muted-foreground">
      <span class="flex-1 border-t border-border"></span>hoặc đăng nhập bằng tài khoản của bạn<span class="flex-1 border-t border-border"></span>
    </div>
  </section>
</template>
