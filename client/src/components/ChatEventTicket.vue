<script setup lang="ts">
import EventBanner from './EventBanner.vue';
import type { ChatEvent } from '@/stores/chat';
import { categoryLabel } from '@/utils/categories';
import { APP_TIMEZONE, formatEventDateShort, formatPrice } from '@/utils/format';

// `featured`: kết quả duy nhất thì ảnh lớn, nhiều kết quả thì vé ngang gọn.
const props = defineProps<{ event: ChatEvent; featured?: boolean }>();

const part = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('vi-VN', { timeZone: APP_TIMEZONE, ...options }).format(new Date(props.event.startTime));
const day = part({ day: '2-digit' });
const month = part({ month: 'numeric' });
const ended = new Date(props.event.endTime).getTime() < Date.now();
const city = props.event.location.split(',').pop()?.trim() ?? '';
</script>

<template>
  <router-link
    :to="`/events/${event.slug ?? event.id}`"
    :data-tone="event.category"
    class="group block rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
  >
    <!-- Không dùng <article>: nó chặn nội dung bên trong thành tên của link cho trình đọc màn hình. -->
    <div
      class="paper flex overflow-hidden rounded-sm transition-transform duration-200 motion-safe:group-hover:-translate-y-0.5"
      :class="featured ? 'flex-col' : 'ticket-notch-x min-h-28'"
      style="--cut-x: 7rem; --notch: 6px"
    >
      <div class="relative shrink-0 overflow-hidden bg-muted" :class="featured ? 'aspect-video' : 'w-28'">
        <!-- Vé ngang: ảnh phủ theo chiều cao phần chữ, không để ảnh dọc kéo giãn thẻ. -->
        <EventBanner :src="event.bannerUrl" alt="" :sizes="featured ? '400px' : '160px'" :class="featured ? '' : 'absolute inset-0'" class="[&>div]:bg-none [&>div]:bg-muted [&>div>span]:sr-only" />
        <span class="absolute bottom-0 left-0 flex items-baseline gap-1.5 bg-tone px-2 py-1 text-tone-foreground">
          <span class="text-xl font-extrabold leading-none tabular-nums [font-stretch:75%]">{{ day }}</span>
          <span class="font-mono text-xs font-bold uppercase">Th{{ month }}</span>
        </span>
      </div>
      <div class="flex min-w-0 flex-1 flex-col gap-1 border-dashed border-border px-3 py-2.5" :class="featured ? 'border-t-2' : 'border-l-2'">
        <p class="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span class="size-2 shrink-0 bg-tone" aria-hidden="true" />
          <span class="truncate">{{ categoryLabel(event.category) }}<template v-if="city"> · {{ city }}</template></span>
        </p>
        <h3 class="line-clamp-2 break-words font-extrabold leading-tight underline-offset-4 group-hover:underline" :class="featured ? 'text-xl' : 'text-base'">{{ event.title }}</h3>
        <p class="truncate text-xs text-muted-foreground">{{ formatEventDateShort(event.startTime, event.endTime) }}</p>
        <p class="mt-auto pt-0.5 font-mono text-sm font-bold tabular-nums">
          <span v-if="ended" class="font-medium text-muted-foreground">Đã kết thúc</span>
          <span v-else-if="event.soldOut" class="text-stamp">Hết vé</span>
          <span v-else-if="event.minPrice === null" class="font-medium text-muted-foreground">Chưa mở bán</span>
          <span v-else-if="event.minPrice === 0">Miễn phí</span>
          <template v-else><span class="font-medium text-muted-foreground">Từ</span>{{ ' ' }}<span class="text-brand">{{ formatPrice(event.minPrice) }}</span></template>
        </p>
      </div>
    </div>
  </router-link>
</template>
