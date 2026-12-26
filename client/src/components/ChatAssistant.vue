<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { MessageCircle, SendHorizontal, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import TicketDate from './TicketDate.vue';
import { useChatStore } from '@/stores/chat';
import { formatEventDateShort, formatPrice } from '@/utils/format';

const SUGGESTIONS = ['Cuối tuần này có gì?', 'Lễ hội sắp tới', 'Sự kiện miễn phí ở Sài Gòn', 'Có được hoàn tiền không?'];
// Chỉ hiện ở trang tìm hiểu sự kiện, không chen vào lúc thanh toán, soát vé hay quản trị.
const PAGES = new Set(['Home', 'EventDetail', 'Faq', 'NotFound']);

const chat = useChatStore();
const route = useRoute();
const open = ref(false);
const draft = ref('');
const log = ref<HTMLElement | null>(null);
const form = ref<HTMLFormElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);

const visible = computed(() => chat.enabled && PAGES.has(String(route.name)));
onMounted(chat.loadStatus);

const focusInput = () => form.value?.querySelector('input')?.focus();
async function openPanel() {
  open.value = true;
  await nextTick();
  focusInput();
  scrollToLatest();
}
async function closePanel() {
  open.value = false;
  await nextTick();
  trigger.value?.focus();
}
// Mở một sự kiện trên điện thoại thì khung chat che hết trang, nên tự thu lại.
watch(() => route.fullPath, () => {
  if (window.matchMedia('(max-width: 639px)').matches) open.value = false;
});

// Cuộn tới đầu câu trả lời mới để đọc từ trên xuống, không nhảy xuống cuối danh sách.
function scrollToLatest() {
  const last = log.value?.querySelector<HTMLElement>('[data-message]:last-of-type');
  if (last && log.value) log.value.scrollTop = last.offsetTop - log.value.offsetTop - 12;
}
watch(() => [chat.messages.length, chat.busy], async () => { await nextTick(); scrollToLatest(); });

async function send(text: string) {
  const question = text.trim();
  if (question.length < 2 || chat.busy) return;
  draft.value = '';
  await chat.ask(question);
  await nextTick();
  if (open.value) focusInput();
}
function restart() {
  chat.reset();
  focusInput();
}
</script>

<template>
  <template v-if="visible">
    <!-- Trang sự kiện có thanh "Chọn vé" dính đáy trên màn hình nhỏ: đẩy nút lên để không che. -->
    <Button
      v-if="!open"
      as-child
      size="lg"
      :variant="route.name === 'EventDetail' ? 'secondary' : 'default'"
      class="fixed right-4 z-30 h-12 border-border px-4"
      :class="route.name === 'EventDetail' ? 'bottom-24 lg:bottom-4' : 'bottom-4'"
    >
      <button ref="trigger" type="button" aria-haspopup="dialog" @click="openPanel">
        <MessageCircle aria-hidden="true" />Hỏi trợ lý
      </button>
    </Button>

    <section
      v-else
      role="dialog"
      aria-labelledby="chat-title"
      class="fixed inset-x-0 bottom-0 z-40 flex h-[min(36rem,85dvh)] flex-col rounded-t-lg border border-border bg-background text-foreground sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-96 sm:rounded-lg"
      @keydown.esc.stop="closePanel"
    >
      <header class="flex items-center justify-between gap-2 border-b border-border py-2 pl-4 pr-2">
        <h2 id="chat-title" class="text-lg font-bold">Trợ lý EventHub</h2>
        <div class="flex items-center">
          <Button v-if="chat.messages.length" variant="ghost" size="sm" :disabled="chat.busy" @click="restart">Hỏi lại từ đầu</Button>
          <Button variant="ghost" size="icon-lg" aria-label="Đóng trợ lý" @click="closePanel"><X aria-hidden="true" /></Button>
        </div>
      </header>

      <div ref="log" role="log" aria-label="Hội thoại" tabindex="0" class="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 text-sm leading-6 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
        <div v-if="!chat.messages.length" class="space-y-4">
          <p>Tìm sự kiện theo loại, nơi, ngày, giá, hoặc hỏi cách mua vé, thanh toán, vào cổng.</p>
          <ul class="flex flex-wrap gap-2">
            <li v-for="suggestion in SUGGESTIONS" :key="suggestion">
              <Button variant="outline" class="rounded-full px-3" @click="send(suggestion)">{{ suggestion }}</Button>
            </li>
          </ul>
        </div>

        <div v-for="message in chat.messages" :key="message.id" data-message :class="message.from === 'user' ? 'flex justify-end' : 'space-y-2'">
          <p v-if="message.from === 'user'" class="max-w-[85%] break-words rounded-lg bg-primary px-3 py-2 text-primary-foreground">
            <span class="sr-only">Bạn: </span>{{ message.text }}
          </p>
          <template v-else>
            <p v-if="message.summary" class="break-words text-xs text-muted-foreground">Đang tìm: {{ message.summary }}</p>
            <p v-if="message.text" class="break-words"><span class="sr-only">Trợ lý: </span>{{ message.text }}</p>
            <div v-for="answer in message.answers" :key="answer.id" class="space-y-1">
              <p class="break-words font-bold">{{ answer.question }}</p>
              <p class="break-words">{{ answer.answer }}</p>
              <router-link :to="`/faq#${answer.id}`" class="inline-block py-1 text-xs underline underline-offset-2">Xem trong Câu hỏi thường gặp</router-link>
            </div>
            <ul v-if="message.events?.length" class="space-y-2">
              <li v-for="event in message.events" :key="event.id">
                <router-link :to="`/events/${event.slug ?? event.id}`" class="paper group flex items-stretch overflow-hidden rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                  <TicketDate :value="event.startTime" :category="event.category" class="w-20 shrink-0 justify-center rounded-none" />
                  <span class="min-w-0 flex-1 border-l border-dashed border-border px-3 py-2">
                    <span class="line-clamp-2 break-words font-bold leading-5 underline-offset-4 group-hover:underline">{{ event.title }}</span>
                    <span class="mt-1 block truncate text-xs text-muted-foreground">{{ formatEventDateShort(event.startTime, event.endTime) }}</span>
                    <span class="block truncate text-xs text-muted-foreground">{{ event.location }}</span>
                    <span class="mt-1 block font-mono text-xs font-bold tabular-nums">
                      <span v-if="event.soldOut" class="text-stamp">Hết vé</span>
                      <span v-else-if="event.minPrice === null" class="text-muted-foreground">Chưa mở bán</span>
                      <span v-else-if="event.minPrice === 0">Miễn phí</span>
                      <span v-else class="text-brand">Từ {{ formatPrice(event.minPrice) }}</span>
                    </span>
                  </span>
                </router-link>
              </li>
            </ul>
          </template>
        </div>
        <p v-if="chat.busy" data-message class="text-muted-foreground">Đang tìm…</p>
      </div>

      <form ref="form" class="border-t border-border px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3" @submit.prevent="send(draft)">
        <div class="flex gap-2">
          <Input v-model="draft" maxlength="300" autocomplete="off" aria-label="Câu hỏi cho trợ lý" placeholder="Ví dụ: workshop ở Hà Nội" class="h-10 min-w-0 flex-1" />
          <Button type="submit" size="icon-lg" aria-label="Gửi câu hỏi" :disabled="chat.busy || draft.trim().length < 2"><SendHorizontal aria-hidden="true" /></Button>
        </div>
        <p class="mt-2 text-xs leading-5 text-muted-foreground">
          <template v-if="chat.mock">Bản thử không dùng AI, chỉ hiểu câu đơn giản.</template>
          <template v-else>Câu hỏi được gửi tới Google AI. Đừng nhập thông tin cá nhân. <router-link to="/privacy#tro-ly" class="underline underline-offset-2">Chi tiết</router-link></template>
        </p>
      </form>
    </section>
  </template>
</template>
