<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { CalendarDays, ChevronLeft, ChevronRight, MapPin } from '@lucide/vue';
import type { EventItem } from '@/stores/event';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { categoryLabel } from '@/utils/categories';
import { formatEventDateShort, formatPrice } from '@/utils/format';
import { mediaSrcset, resolveMediaUrl } from '@/utils/media';

// Trang chủ truyền sẵn các sự kiện sắp diễn ra của trang 1 (cùng dữ liệu với danh sách
// chính), để khối nổi bật không phải gọi thêm một lượt /events trùng nội dung.
const props = defineProps<{ source: EventItem[]; loading: boolean }>();

const events = ref<EventItem[]>([]);
const activeIndex = ref(0);
const failedImages = ref(new Set<string>());
const autoplayDuration = 6000;
const paused = ref(false);
const progressKey = ref(0);
let remaining = autoplayDuration;
let startedAt = 0;
let interval: ReturnType<typeof setTimeout> | undefined;
let motionQuery: MediaQueryList | undefined;
let hovered = false;
let focused = false;

function stopAutoplay() {
  if (interval !== undefined) clearTimeout(interval);
  interval = undefined;
}

function syncAutoplay() {
  if (interval !== undefined) remaining = Math.max(0, remaining - (performance.now() - startedAt));
  stopAutoplay();
  paused.value = hovered || focused || !!motionQuery?.matches;
  if (events.value.length > 1 && !paused.value) {
    startedAt = performance.now();
    interval = setTimeout(() => {
      interval = undefined;
      selectSlide(activeIndex.value + 1);
    }, remaining);
  }
}

function selectSlide(index: number) {
  stopAutoplay();
  remaining = autoplayDuration;
  progressKey.value += 1;
  activeIndex.value = (index + events.value.length) % events.value.length;
  syncAutoplay();
}

function setHovered(value: boolean) {
  hovered = value;
  syncAutoplay();
}

function onFocusIn() {
  focused = true;
  syncAutoplay();
}

function onFocusOut(event: FocusEvent) {
  focused = event.relatedTarget instanceof Node
    && (event.currentTarget as HTMLElement).contains(event.relatedTarget);
  syncAutoplay();
}

function priceLabel(event: EventItem): string {
  const prices = (event.ticketTypes ?? [])
    .map(ticket => Number(ticket.price))
    .filter(price => Number.isFinite(price) && price >= 0);
  if (!prices.length) return `Từ ${formatPrice(undefined)}`;
  const min = Math.min(...prices);
  return min === 0 ? 'Miễn phí' : `Từ ${formatPrice(min)}`;
}

watch(() => props.source, (items) => {
  const withBanners = items.filter(event => event.bannerUrl);
  events.value = (withBanners.length ? withBanners : items).slice(0, 3);
  activeIndex.value = 0;
  syncAutoplay();
}, { immediate: true });

onMounted(() => {
  motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  motionQuery.addEventListener('change', syncAutoplay);
  syncAutoplay();
});

onUnmounted(() => {
  stopAutoplay();
  motionQuery?.removeEventListener('change', syncAutoplay);
});
</script>

<template>
  <section
    v-if="props.loading || events.length"
    aria-roledescription="carousel"
    aria-label="Sự kiện nổi bật"
    :aria-busy="loading"
    class="dark relative isolate aspect-[4/5] overflow-hidden rounded-sm border border-border bg-surface text-foreground sm:aspect-[16/9] lg:aspect-[21/9]"
    @mouseenter="setHovered(true)"
    @mouseleave="setHovered(false)"
    @focusin="onFocusIn"
    @focusout="onFocusOut"
  >
    <Skeleton v-if="loading" class="absolute inset-0 h-full w-full rounded-sm" />
    <template v-else>
      <article
        v-for="(event, index) in events"
        :key="event.id"
        role="group"
        aria-roledescription="slide"
        :aria-label="`${index + 1} / ${events.length}`"
        :aria-hidden="index !== activeIndex"
        :inert="index !== activeIndex"
        :data-tone="event.category || undefined"
        class="absolute inset-0 bg-surface transition-opacity duration-500 motion-reduce:transition-none"
        :class="index === activeIndex ? 'z-10 opacity-100' : 'pointer-events-none opacity-0'"
      >
        <img
          v-if="event.bannerUrl && !failedImages.has(event.id)"
          :fetchpriority="index === 0 ? 'high' : 'low'"
          sizes="100vw"
          :srcset="mediaSrcset(event.bannerUrl)"
          :src="resolveMediaUrl(event.bannerUrl) ?? undefined"
          alt=""
          class="absolute inset-0 h-full w-full object-cover"
          @error="failedImages.add(event.id)"
        />
        <div class="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
        <div class="absolute inset-0 bg-gradient-to-r from-black/75 via-black/35 to-transparent" />
        <div
          class="absolute inset-x-0 bottom-0 max-w-xl space-y-4 p-6 sm:p-10"
          :class="events.length > 1 ? 'pb-24 sm:pb-24' : ''"
        >
          <p class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold uppercase tracking-widest text-white/80">
            <span>Nổi bật ·</span>
            <span class="rounded-sm bg-tone px-2 py-0.5 font-mono text-tone-foreground">{{ categoryLabel(event.category ?? 'OTHER') }}</span>
          </p>
          <h2 class="line-clamp-2 text-3xl font-extrabold leading-none text-white sm:text-6xl [font-stretch:75%]">
            {{ event.title }}
          </h2>
          <div class="flex flex-col gap-2 text-sm text-white/85">
            <p class="flex items-start gap-2">
              <CalendarDays class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{{ formatEventDateShort(event.startTime, event.endTime) }}</span>
            </p>
            <p class="flex items-start gap-2">
              <MapPin class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span class="line-clamp-2">{{ event.location }}</span>
            </p>
          </div>
          <p class="font-mono font-bold tabular-nums text-white">{{ priceLabel(event) }}</p>
          <Button as-child class="bg-brand text-brand-foreground hover:bg-brand/90 motion-reduce:transform-none motion-reduce:transition-none">
            <RouterLink :to="`/events/${event.slug ?? event.id}`">Đặt vé ngay</RouterLink>
          </button>
        </div>
      </article>

      <template v-if="events.length > 1">
        <div class="absolute bottom-6 left-6 z-20 flex items-center gap-2 sm:bottom-10 sm:left-10">
          <button
            v-for="(_, index) in events"
            :key="index"
            type="button"
            :aria-label="`Xem sự kiện ${index + 1}`"
            :aria-current="index === activeIndex ? 'true' : undefined"
            class="flex h-9 items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
            @click="selectSlide(index)"
          >
            <span class="h-1 w-10 overflow-hidden rounded-full bg-white/30">
              <span
                :key="`${progressKey}-${index}`"
                class="block h-full rounded-full bg-white"
                :class="index === activeIndex ? 'slide-progress' : index < activeIndex ? 'w-full' : 'w-0'"
                :style="index === activeIndex ? { animationDuration: `${autoplayDuration}ms`, animationPlayState: paused ? 'paused' : 'running' } : undefined"
              />
            </span>
          </button>
        </div>
        <div class="absolute bottom-6 right-6 z-20 flex h-10 items-center gap-2 sm:bottom-10 sm:right-10">
          <span class="text-sm font-semibold tabular-nums text-white">{{ String(activeIndex + 1).padStart(2, '0') }} / {{ String(events.length).padStart(2, '0') }}</span>
          <button
            type="button"
            aria-label="Sự kiện trước"
            class="hidden size-10 items-center justify-center rounded-full border border-white/25 bg-black/35 text-white transition-colors hover:bg-black/55 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:flex"
            @click="selectSlide(activeIndex - 1)"
          >
            <ChevronLeft class="size-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Sự kiện tiếp theo"
            class="hidden size-10 items-center justify-center rounded-full border border-white/25 bg-black/35 text-white transition-colors hover:bg-black/55 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:flex"
            @click="selectSlide(activeIndex + 1)"
          >
            <ChevronRight class="size-5" aria-hidden="true" />
          </button>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped>
.slide-progress {
  width: 0;
  animation: slide-progress linear forwards;
}

@keyframes slide-progress {
  from { width: 0; }
  to { width: 100%; }
}

@media (prefers-reduced-motion: reduce) {
  .slide-progress {
    width: 100%;
    animation: none;
  }
}
</style>
