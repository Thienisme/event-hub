<script setup lang="ts">
import { ChevronLeft, ChevronRight } from '@lucide/vue';
import { Button } from '@/components/ui/button';

withDefaults(defineProps<{
  page: number;
  totalPages: number;
  total?: number | null;
  totalLabel?: string;
  loading?: boolean;
  ariaLabel?: string;
}>(), {
  total: null,
  totalLabel: '',
  loading: false,
  ariaLabel: 'Phân trang',
});

const emit = defineEmits<{ change: [page: number] }>();
</script>

<template>
  <nav
    v-if="totalPages > 1"
    :aria-label="ariaLabel"
    class="flex flex-col items-center gap-3 pt-2 sm:flex-row"
    :class="total !== null && totalLabel ? 'sm:justify-between' : 'justify-center'"
  >
    <p v-if="total !== null && totalLabel" class="text-sm text-muted-foreground">
      Tổng <strong class="font-mono font-semibold text-foreground tabular-nums">{{ total.toLocaleString('vi-VN') }}</strong> {{ totalLabel }}
    </p>
    <div class="flex flex-wrap items-center justify-center gap-2 sm:gap-3">
      <Button
        type="button"
        variant="outline"
        size="sm"
        class="min-h-10 px-3"
        :disabled="page <= 1 || loading"
        @click="emit('change', page - 1)"
      >
        <ChevronLeft class="size-4" aria-hidden="true" />Trang trước
      </Button>
      <span class="px-1 font-mono text-xs text-muted-foreground tabular-nums sm:text-sm">
        Trang <strong class="font-semibold text-foreground">{{ page }}</strong> / {{ totalPages }}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        class="min-h-10 px-3"
        :disabled="page >= totalPages || loading"
        @click="emit('change', page + 1)"
      >
        Trang sau<ChevronRight class="size-4" aria-hidden="true" />
      </Button>
    </div>
  </nav>
</template>
