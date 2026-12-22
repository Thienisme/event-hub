<script setup lang="ts">
import { Copy, FlaskConical } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { useToastStore } from '@/stores/toast';
import { VNPAY_TEST_CARD } from '@/utils/vnpayTestCard';

/** Thẻ thử của VNPay để người dùng thử chép sang trang VNPay. Chỉ hiện khi server báo cổng là sandbox. */
const toast = useToastStore();
const rows = [
  { label: 'Số thẻ', value: VNPAY_TEST_CARD.number },
  { label: 'Tên chủ thẻ', value: VNPAY_TEST_CARD.holder },
  { label: 'Ngày phát hành', value: VNPAY_TEST_CARD.issued },
  { label: 'Mã OTP', value: VNPAY_TEST_CARD.otp },
];
const copy = async (label: string, value: string) => {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`Đã sao chép: ${label}`);
  } catch {
    toast.error('Không sao chép được, bạn chép tay giúp nhé.');
  }
};
</script>

<template>
  <section aria-labelledby="vnpay-test-title" class="rounded-lg border border-dashed border-border bg-background p-5">
    <h3 id="vnpay-test-title" class="flex items-center gap-2 font-semibold"><FlaskConical class="size-4 shrink-0" aria-hidden="true" />Thẻ thử nghiệm, không trừ tiền thật</h3>
    <p class="mt-1 text-sm leading-6 text-muted-foreground">Trên trang VNPay, chọn Thẻ nội địa, ngân hàng {{ VNPAY_TEST_CARD.bank }} rồi nhập thẻ dưới đây. Khi bấm Thanh toán, số thẻ được chép sẵn để bạn dán.</p>
    <dl class="mt-3 divide-y divide-border">
      <div v-for="row in rows" :key="row.label" class="flex items-center justify-between gap-3 py-1.5">
        <div class="min-w-0">
          <dt class="text-xs text-muted-foreground">{{ row.label }}</dt>
          <dd class="break-all font-mono text-sm font-semibold tabular-nums">{{ row.value }}</dd>
        </div>
        <Button type="button" variant="ghost" size="icon" class="size-11 shrink-0" :aria-label="`Sao chép ${row.label.toLowerCase()}`" @click="copy(row.label, row.value)"><Copy class="size-4" aria-hidden="true" /></Button>
      </div>
    </dl>
  </section>
</template>
