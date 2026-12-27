<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ArrowUp, ArrowUpRight, MessageCircle, RotateCcw, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import ChatEventTicket from './ChatEventTicket.vue';
import { useChatStore } from '@/stores/chat';

const TOPICS = [
  { category: 'MUSIC', label: 'Âm nhạc', question: 'Sự kiện âm nhạc sắp tới' },
  { category: 'FESTIVAL', label: 'Lễ hội', question: 'Lễ hội sắp tới' },
  { category: 'EXHIBITION', label: 'Triển lãm', question: 'Triển lãm sắp tới' },
  { category: 'SPORTS', label: 'Thể thao', question: 'Sự kiện thể thao sắp tới' },
];
const SUGGESTIONS = ['Cuối tuần này có gì?', 'Sự kiện miễn phí ở Sài Gòn', 'Có được hoàn tiền không?'];
// Câu nối tiếp cần AI hiểu ngữ cảnh, nên bản giả lập không gợi ý.
const FOLLOW_UPS = [
  { text: 'Rẻ nhất trước', skip: /rẻ nhất/i, needsMany: true },
  { text: 'Chỉ cuối tuần này', skip: /cuối tuần/i },
  { text: 'Chỉ sự kiện miễn phí', skip: /miễn phí/i },
];
// Chỉ hiện ở trang tìm hiểu sự kiện, không chen vào lúc thanh toán, soát vé hay quản trị.
const PAGES = new Set(['Home', 'EventDetail', 'Faq', 'NotFound']);

const chat = useChatStore();
const route = useRoute();
const open = ref(false);
const draft = ref('');
const log = ref<HTMLElement | null>(null);
const form = ref<HTMLFormElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);

const followUps = computed(() => {
  const [question, answer] = chat.messages.slice(-2);
  const count = answer?.events?.length ?? 0;
  if (chat.mock || chat.busy || !count) return [];
  return FOLLOW_UPS.filter(item => !item.skip.test(question.text) && (!item.needsMany || count > 1)).map(item => item.text);
});
const savedTime = computed(() => chat.restored && new Date(chat.restored.savedAt).toLocaleString('vi-VN', {
  hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'numeric',
}));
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
      class="fixed right-4 z-30 h-12 gap-2 border-border px-4 text-base font-bold"
      :class="route.name === 'EventDetail' ? 'bottom-24 lg:bottom-4' : 'bottom-4'"
    >
      <button ref="trigger" type="button" aria-haspopup="dialog" @click="openPanel">
        <MessageCircle class="size-5" aria-hidden="true" />Hỏi trợ lý
      </button>
    </Button>

    <section
      v-else
      role="dialog"
      aria-labelledby="chat-title"
      class="fixed inset-x-0 bottom-0 z-40 flex h-[min(42rem,92dvh)] flex-col overflow-hidden rounded-t-lg border border-border bg-background text-foreground shadow-xl duration-200 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-4 sm:inset-x-auto sm:bottom-4 sm:right-4 sm:h-[min(42rem,calc(100dvh-2rem))] sm:w-[26rem] sm:rounded-lg"
      @keydown.esc.stop="closePanel"
    >
      <!-- Đầu khung là cuống vé: đường xé đứt nét và hai khấc ở mép. -->
      <header class="relative flex items-center justify-between gap-2 border-b-2 border-dashed border-border bg-surface py-3 pl-5 pr-3">
        <div class="min-w-0">
          <h2 id="chat-title" class="text-xl font-extrabold leading-tight">Trợ lý EventHub</h2>
          <p class="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span class="size-2 shrink-0 rounded-full" :class="chat.mock ? 'bg-warning' : 'bg-success'" aria-hidden="true" />
            {{ chat.mock ? 'Bản thử, chỉ hiểu câu đơn giản' : 'Tìm sự kiện và giải đáp về vé' }}
          </p>
        </div>
        <div class="flex shrink-0 items-center">
          <Button v-if="chat.messages.length" variant="ghost" size="icon-lg" aria-label="Hỏi lại từ đầu" title="Hỏi lại từ đầu" :disabled="chat.busy" @click="restart"><RotateCcw aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon-lg" aria-label="Đóng trợ lý" title="Đóng" @click="closePanel"><X aria-hidden="true" /></Button>
        </div>
        <span class="absolute -bottom-2 -left-2 size-4 rounded-full border border-border bg-surface" aria-hidden="true" />
        <span class="absolute -bottom-2 -right-2 size-4 rounded-full border border-border bg-surface" aria-hidden="true" />
      </header>

      <div ref="log" role="log" aria-label="Hội thoại" :aria-busy="chat.busy" tabindex="0" class="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-5 text-[0.9375rem] leading-6 [scrollbar-width:thin] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
        <div v-if="!chat.messages.length" class="flex min-h-full flex-col justify-between gap-6">
          <div>
            <p class="text-4xl font-extrabold leading-[0.95] tracking-tight [font-stretch:75%]">Bạn muốn<br>đi đâu chơi?</p>
            <p class="mt-3 text-muted-foreground">Nói nơi, ngày hoặc mức giá. Hỏi về vé và thanh toán cũng được.</p>
          </div>
          <div class="space-y-5">
            <ul class="grid grid-cols-2 gap-2" aria-label="Tìm theo loại sự kiện">
              <li v-for="topic in TOPICS" :key="topic.category" :data-tone="topic.category">
                <button type="button" class="flex h-14 w-full items-end rounded-sm bg-tone px-3 pb-2 text-left text-lg font-extrabold leading-none text-tone-foreground transition-transform duration-200 [font-stretch:80%] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:hover:-translate-y-0.5" @click="send(topic.question)">{{ topic.label }}</button>
              </li>
            </ul>
            <ul class="divide-y divide-border border-y border-border" aria-label="Câu hỏi gợi ý">
              <li v-for="suggestion in SUGGESTIONS" :key="suggestion">
                <button type="button" class="group flex min-h-11 w-full items-center justify-between gap-3 text-left font-medium focus-visible:outline-2 focus-visible:outline-ring" @click="send(suggestion)">
                  <span class="underline-offset-4 group-hover:underline">{{ suggestion }}</span>
                  <ArrowUpRight class="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" aria-hidden="true" />
                </button>
              </li>
            </ul>
          </div>
        </div>

        <template v-for="message in chat.messages" :key="message.id">
          <div
            data-message
            class="duration-200 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2"
            :class="message.from === 'user' ? 'flex justify-end' : 'space-y-3'"
          >
            <p v-if="message.from === 'user'" class="max-w-[85%] break-words rounded-xl rounded-br-none bg-primary px-3.5 py-2 text-primary-foreground">
              <span class="sr-only">Bạn: </span>{{ message.text }}
            </p>
            <template v-else>
              <div v-if="message.text || message.summary" class="w-fit max-w-[92%] rounded-xl rounded-bl-none bg-muted px-3.5 py-2">
                <p v-if="message.text" class="break-words"><span class="sr-only">Trợ lý: </span>{{ message.text }}</p>
                <p v-if="message.summary" class="break-words text-xs leading-5 text-muted-foreground">Đang tìm: {{ message.summary }}</p>
              </div>
              <div v-for="answer in message.answers" :key="answer.id" class="max-w-[92%] rounded-xl rounded-bl-none bg-muted px-3.5 py-3">
                <p class="break-words font-bold leading-5">{{ answer.question }}</p>
                <p class="mt-1.5 break-words">{{ answer.answer }}</p>
                <router-link :to="`/faq#${answer.id}`" class="mt-1.5 inline-flex items-center gap-1 py-1 text-sm font-medium underline underline-offset-4">Xem trong Câu hỏi thường gặp<ArrowUpRight class="size-4" aria-hidden="true" /></router-link>
              </div>
              <ul v-if="message.events?.length" class="space-y-3">
                <li v-for="event in message.events" :key="event.id"><ChatEventTicket :event="event" :featured="message.events.length === 1" /></li>
              </ul>
            </template>
          </div>
          <p v-if="message.id === chat.restored?.lastId" class="border-t border-dashed border-border pt-2 text-center text-xs leading-5 text-muted-foreground">
            Đoạn chat lưu lúc {{ savedTime }}.<template v-if="chat.messages.some(item => item.events?.length)"> Giá và số vé có thể đã đổi.</template>
          </p>
        </template>

        <ul v-if="followUps.length" class="flex flex-wrap gap-2" aria-label="Hỏi tiếp">
          <li v-for="question in followUps" :key="question">
            <Button variant="outline" class="h-9 rounded-full px-3.5" @click="send(question)">{{ question }}</Button>
          </li>
        </ul>

        <div v-if="chat.busy" data-message class="flex w-fit items-center gap-1.5 rounded-xl rounded-bl-none bg-muted px-4 py-3.5">
          <span class="sr-only">Đang tìm…</span>
          <span v-for="dot in 3" :key="dot" class="size-2 rounded-full bg-muted-foreground motion-safe:animate-bounce" :style="{ animationDelay: `${(dot - 1) * 150}ms` }" aria-hidden="true" />
        </div>
      </div>

      <form ref="form" class="px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2" @submit.prevent="send(draft)">
        <div class="flex items-center gap-2 rounded-lg border border-input bg-surface p-1.5 pl-3.5 transition-colors focus-within:border-ring">
          <!-- text-base: iOS tự phóng to trang khi ô nhập có chữ dưới 16px. -->
          <input v-model="draft" maxlength="300" autocomplete="off" enterkeyhint="send" aria-label="Câu hỏi cho trợ lý" placeholder="Workshop ở Hà Nội tháng sau…" class="h-10 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground" />
          <Button type="submit" size="icon-lg" class="size-10" aria-label="Gửi câu hỏi" :disabled="chat.busy || draft.trim().length < 2"><ArrowUp class="size-5" aria-hidden="true" /></Button>
        </div>
        <p v-if="!chat.mock" class="mt-2 text-center text-xs leading-5 text-muted-foreground">
          Câu hỏi được gửi tới Google AI, đừng nhập thông tin cá nhân. <router-link to="/privacy#tro-ly" class="underline underline-offset-2">Chi tiết</router-link>
        </p>
      </form>
    </section>
  </template>
</template>
