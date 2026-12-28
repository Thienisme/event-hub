<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ArrowRight, ArrowUp, ArrowUpRight, ChevronDown, MessageCircle, RotateCcw, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import ChatEventTicket from './ChatEventTicket.vue';
import { useChatStore, type ChatFilter } from '@/stores/chat';

const TOPICS = [
  { category: 'MUSIC', label: 'Âm nhạc', question: 'Sự kiện âm nhạc sắp tới' },
  { category: 'FESTIVAL', label: 'Lễ hội', question: 'Lễ hội sắp tới' },
  { category: 'EXHIBITION', label: 'Triển lãm', question: 'Triển lãm sắp tới' },
  { category: 'SPORTS', label: 'Thể thao', question: 'Sự kiện thể thao sắp tới' },
];
const SUGGESTIONS = ['Cuối tuần này có gì?', 'Sự kiện miễn phí ở Sài Gòn', 'Có được hoàn tiền không?'];
// Câu nối tiếp cần AI hiểu ngữ cảnh, nên bản giả lập không gợi ý.
const FOLLOW_UPS = [
  { text: 'Rẻ nhất trước', filter: 'sort', needsMany: true },
  { text: 'Chỉ cuối tuần này', filter: 'dates' },
  { text: 'Chỉ sự kiện miễn phí', filter: 'price' },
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
const panel = ref<HTMLElement | null>(null);

const followUps = computed(() => {
  const answer = chat.messages.at(-1);
  if (chat.busy || answer?.from !== 'assistant') return [];
  const count = answer.events?.length ?? 0;
  // Vừa chào hoặc hỏi lạc đề: gợi ý lại các câu mẫu chưa hỏi.
  if (!count && !answer.filters?.length && !answer.answers?.length) {
    return SUGGESTIONS.filter(text => !chat.messages.some(message => message.text === text));
  }
  // Vừa xem chi tiết một sự kiện thì không có danh sách nào để lọc tiếp.
  if (chat.mock || !count || (count === 1 && !answer.filters?.length)) return [];
  // Các câu gợi ý đều nói về mua vé, không hợp với sự kiện đã kết thúc.
  if (answer.filters?.some(filter => filter.key === 'past')) return [];
  // Điều kiện nào đang lọc rồi thì gợi ý lại không đổi gì.
  return FOLLOW_UPS.filter(item => !answer.filters?.some(filter => filter.key === item.filter) && (!item.needsMany || count > 1))
    .map(item => item.text);
});
/** Chỉ câu tìm kiếm mới nhất còn bỏ được điều kiện; các câu cũ giữ dạng chữ. */
const currentSearch = computed(() => chat.messages.filter(message => message.summary || message.filters?.length).at(-1)?.id);
const savedTime = computed(() => chat.restored && new Date(chat.restored.savedAt).toLocaleString('vi-VN', {
  hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'numeric',
}));
const visible = computed(() => chat.enabled && PAGES.has(String(route.name)));
// Tin mới hiện dần, tin đã có lúc mở khung thì hiện luôn.
const seenId = ref(0);
const isFresh = (id: number) => id > seenId.value;
const revealAfter = (index: number) => ({ animationDelay: `${80 + index * 50}ms`, animationFillMode: 'backwards' });
const REVEAL = 'duration-200 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2';

// Gemini có lúc mất vài giây: báo vẫn đang chạy để khách không tưởng bị treo.
const slow = ref(false);
let slowTimer: ReturnType<typeof setTimeout> | undefined;
watch(() => chat.busy, busy => {
  clearTimeout(slowTimer);
  slow.value = false;
  if (busy) slowTimer = setTimeout(() => { slow.value = true; }, 2_000);
});
onBeforeUnmount(() => clearTimeout(slowTimer));

const canSend = computed(() => !chat.busy && draft.value.trim().length >= 2);

// Điện thoại: khung phủ kín màn hình, nên khoá cuộn trang phía sau.
const phoneQuery = window.matchMedia('(max-width: 639px)');
const phone = ref(phoneQuery.matches);
const updatePhone = () => { phone.value = phoneQuery.matches; };
const lockScroll = (locked: boolean) => { document.documentElement.style.overflow = locked ? 'hidden' : ''; };
watch(() => phone.value && open.value && visible.value, lockScroll);
onMounted(() => { phoneQuery.addEventListener('change', updatePhone); chat.loadStatus(); });
onBeforeUnmount(() => { phoneQuery.removeEventListener('change', updatePhone); lockScroll(false); });

// Trên điện thoại, đặt con trỏ vào ô nhập sẽ bật bàn phím che nội dung: chỉ khi khách tự chạm vào.
function focusPanel() {
  if (phone.value) panel.value?.focus({ preventScroll: true });
  else form.value?.querySelector('input')?.focus();
}
/** Khung phủ kín thì phím Tab không được chạy ra trang bị che phía sau. */
function keepFocus(event: KeyboardEvent) {
  if (!phone.value) return;
  const items = [...panel.value?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input, [tabindex="0"]') ?? []];
  const active = document.activeElement;
  if (active !== (event.shiftKey ? items[0] : items.at(-1)) && !(event.shiftKey && active === panel.value)) return;
  event.preventDefault();
  (event.shiftKey ? items.at(-1) : items[0])?.focus();
}
async function openPanel() {
  seenId.value = chat.messages.at(-1)?.id ?? 0;
  open.value = true;
  await nextTick();
  focusPanel();
  scrollToLatest();
}
async function closePanel() {
  open.value = false;
  await nextTick();
  trigger.value?.focus();
}
// Mở một sự kiện trên điện thoại thì khung che hết trang, nên tự thu lại.
watch(() => route.fullPath, () => {
  if (phone.value) open.value = false;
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
  if (open.value) focusPanel();
}
async function removeFilter(filter: ChatFilter) {
  if (chat.busy) return;
  await chat.removeFilter(filter);
  await nextTick();
  // Nút vừa bấm đã mất, đưa focus về khung chat.
  if (open.value) panel.value?.focus({ preventScroll: true });
}
function restart() {
  chat.reset();
  focusPanel();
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
      ref="panel"
      role="dialog"
      tabindex="-1"
      :aria-modal="phone || undefined"
      aria-labelledby="chat-title"
      class="fixed inset-0 z-50 flex h-dvh flex-col overflow-hidden border-border bg-background text-foreground outline-none duration-200 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-4 sm:inset-auto sm:bottom-4 sm:right-4 sm:z-40 sm:h-[min(40rem,calc(100dvh-2rem))] sm:w-[25rem] sm:rounded-lg sm:border sm:shadow-xl"
      @keydown.esc.stop="closePanel"
      @keydown.tab="keepFocus"
    >
      <header class="flex shrink-0 items-center justify-between gap-2 border-b border-border py-2 pl-5 pr-3 sm:pl-4 sm:pr-2">
        <div class="min-w-0">
          <h2 id="chat-title" class="text-lg font-extrabold leading-tight">Trợ lý EventHub</h2>
          <p v-if="chat.mock" class="text-xs text-muted-foreground">Bản thử, chỉ hiểu câu đơn giản</p>
        </div>
        <div class="flex shrink-0 items-center">
          <Button v-if="chat.messages.length" variant="ghost" size="icon-lg" aria-label="Hỏi lại từ đầu" title="Hỏi lại từ đầu" :disabled="chat.busy" @click="restart"><RotateCcw aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon-lg" aria-label="Thu nhỏ trợ lý" title="Thu nhỏ" @click="closePanel"><ChevronDown class="size-5" aria-hidden="true" /></Button>
        </div>
      </header>

      <div ref="log" role="log" aria-label="Hội thoại" :aria-busy="chat.busy" tabindex="0" class="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-5 text-[0.9375rem] leading-6 [scrollbar-width:thin] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
        <div v-if="!chat.messages.length">
          <p class="text-3xl font-extrabold leading-tight tracking-tight [font-stretch:80%]">Bạn muốn đi đâu chơi?</p>
          <p class="mt-2 text-muted-foreground">Nói nơi, ngày hoặc mức giá. Hỏi về vé và thanh toán cũng được.</p>
          <ul class="mt-5 grid grid-cols-2 gap-2" aria-label="Tìm theo loại sự kiện">
            <li v-for="topic in TOPICS" :key="topic.category" :data-tone="topic.category">
              <Button variant="outline" class="h-11 w-full justify-start gap-2.5 rounded-full px-4" @click="send(topic.question)">
                <span class="size-2.5 rounded-full bg-tone" aria-hidden="true" />{{ topic.label }}
              </Button>
            </li>
          </ul>
          <p id="chat-suggestions" class="mt-7 text-sm text-muted-foreground">Thử hỏi</p>
          <ul class="mt-2 divide-y divide-border border-y border-border" aria-labelledby="chat-suggestions">
            <li v-for="suggestion in SUGGESTIONS" :key="suggestion">
              <button type="button" class="group flex min-h-12 w-full items-center justify-between gap-3 text-left font-medium focus-visible:outline-2 focus-visible:outline-ring" @click="send(suggestion)">
                <span class="underline-offset-4 group-hover:underline">{{ suggestion }}</span>
                <ArrowRight class="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" aria-hidden="true" />
              </button>
            </li>
          </ul>
        </div>

        <template v-for="message in chat.messages" :key="message.id">
          <div
            data-message
            :class="[message.from === 'user' ? 'flex justify-end' : 'space-y-3', isFresh(message.id) && REVEAL]"
          >
            <p v-if="message.from === 'user'" class="max-w-[85%] break-words rounded-xl rounded-br-none bg-primary px-3.5 py-2 text-primary-foreground">
              <span class="sr-only">Bạn: </span>{{ message.text }}
            </p>
            <template v-else>
              <div v-if="message.text || message.summary">
                <p v-if="message.text" class="whitespace-pre-line break-words"><span class="sr-only">Trợ lý: </span>{{ message.text }}</p>
                <p v-if="message.summary && !(message.id === currentSearch && message.filters?.length)" class="break-words text-xs leading-5 text-muted-foreground">Đang tìm: {{ message.summary }}</p>
              </div>
              <ul v-if="message.id === currentSearch && message.filters?.length" class="flex flex-wrap gap-2" aria-label="Điều kiện đang lọc">
                <li v-for="filter in message.filters" :key="filter.key" class="max-w-full">
                  <Button variant="secondary" class="h-auto min-h-9 max-w-full gap-1.5 whitespace-normal rounded-full py-1.5 pl-3.5 pr-2.5 text-left" :disabled="chat.busy" :aria-label="`Bỏ điều kiện ${filter.label}`" @click="removeFilter(filter)">
                    <span class="min-w-0 break-words first-letter:uppercase">{{ filter.label }}</span><X class="size-4 shrink-0" aria-hidden="true" />
                  </Button>
                </li>
              </ul>
              <div v-for="answer in message.answers" :key="answer.id">
                <p class="break-words font-bold leading-5">{{ answer.question }}</p>
                <p class="mt-1.5 break-words">{{ answer.answer }}</p>
                <router-link :to="`/faq#${answer.id}`" class="mt-1.5 inline-flex items-center gap-1 py-1 text-sm font-medium underline underline-offset-4">Xem trong Câu hỏi thường gặp<ArrowUpRight class="size-4" aria-hidden="true" /></router-link>
              </div>
              <ul v-if="message.events?.length" class="space-y-3">
                <li v-for="(event, index) in message.events" :key="event.id" :class="isFresh(message.id) && REVEAL" :style="revealAfter(index)"><ChatEventTicket :event="event" :featured="message.events.length === 1" /></li>
              </ul>
            </template>
          </div>
          <p v-if="message.id === chat.restored?.lastId" class="border-t border-dashed border-border pt-2 text-center text-xs leading-5 text-muted-foreground">
            Đoạn chat lưu lúc {{ savedTime }}.<template v-if="chat.messages.some(item => item.events?.length)"> Giá và số vé có thể đã đổi.</template>
          </p>
        </template>

        <ul v-if="followUps.length" class="flex flex-wrap gap-2" :class="isFresh(chat.messages.at(-1)?.id ?? 0) && REVEAL" :style="revealAfter(chat.messages.at(-1)?.events?.length ?? 0)" aria-label="Hỏi tiếp">
          <li v-for="question in followUps" :key="question">
            <Button variant="outline" class="h-9 rounded-full px-3.5" @click="send(question)">{{ question }}</Button>
          </li>
        </ul>

        <div v-if="chat.busy" data-message class="flex w-fit items-center gap-1.5 py-2">
          <span v-for="dot in 3" :key="dot" class="size-2 rounded-full bg-muted-foreground motion-safe:animate-bounce" :style="{ animationDelay: `${(dot - 1) * 150}ms` }" aria-hidden="true" />
          <span class="ml-1.5 text-sm text-muted-foreground">{{ slow ? 'Vẫn đang tìm, chờ chút nhé…' : 'Đang tìm…' }}</span>
        </div>
      </div>

      <form ref="form" class="shrink-0 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2" @submit.prevent="send(draft)">
        <div class="flex items-center gap-2 rounded-lg border border-transparent bg-muted p-1 pl-3.5 transition-colors focus-within:border-muted-foreground">
          <!-- text-base: iOS tự phóng to trang khi ô nhập có chữ dưới 16px. -->
          <input v-model="draft" maxlength="300" autocomplete="off" enterkeyhint="send" aria-label="Câu hỏi cho trợ lý" placeholder="Hỏi về sự kiện, vé…" class="h-10 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground" />
          <Button type="submit" size="icon-lg" :variant="canSend ? 'default' : 'ghost'" aria-label="Gửi câu hỏi" :disabled="!canSend"><ArrowUp class="size-5" aria-hidden="true" /></Button>
        </div>
        <p v-if="!chat.mock" class="mt-2 text-center text-xs leading-5 text-muted-foreground">
          Google AI xử lý. Đừng nhập thông tin cá nhân. <router-link to="/privacy#tro-ly" class="underline underline-offset-2">Chi tiết</router-link>
        </p>
      </form>
    </section>
  </template>
</template>
