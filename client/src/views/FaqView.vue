<script setup lang="ts">
import { RouterLink, useRoute } from 'vue-router'
import { ChevronDown } from '@lucide/vue'
import { FAQ_GROUPS } from '@/content/faq'

// Trợ lý dẫn tới đúng câu qua /faq#<id>: mở sẵn câu đó.
const route = useRoute()
</script>

<template>
  <div class="max-w-3xl mx-auto px-4 sm:px-6 py-10 sm:py-14 text-foreground">
    <header class="space-y-3">
      <p class="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Hỗ trợ sử dụng</p>
      <h1 class="text-3xl sm:text-4xl font-extrabold tracking-tight">Câu hỏi thường gặp</h1>
      <p class="text-sm text-muted-foreground">Cập nhật lần cuối: 26/12/2026</p>
      <p class="text-sm sm:text-base leading-7 text-muted-foreground">Những điều cần biết khi trải nghiệm EventHub, bản demo/đồ án với thanh toán thử nghiệm, không thu tiền thật.</p>
    </header>

    <section v-for="group in FAQ_GROUPS" :id="group.id" :key="group.id" class="mt-10 scroll-mt-24">
      <h2 class="text-xl font-bold tracking-tight mb-4">{{ group.title }}</h2>
      <div class="divide-y divide-border border-y border-border">
        <details v-for="item in group.questions" :id="item.id" :key="item.id" :open="route.hash === `#${item.id}`" class="group scroll-mt-24">
          <summary class="flex justify-between items-center gap-4 py-4 font-medium cursor-pointer list-none [&::-webkit-details-marker]:hidden focus-visible:outline-primary focus-visible:outline-offset-4">
            <span>{{ item.question }}</span>
            <ChevronDown class="size-4 shrink-0 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
          </summary>
          <p class="pb-4 text-sm leading-6 text-muted-foreground">{{ item.answer }}</p>
        </details>
      </div>
    </section>
    <aside class="mt-10 border border-border rounded-lg p-5 sm:p-6">
      <h2 class="font-semibold">Chưa tìm thấy câu trả lời?</h2>
      <p class="mt-2 text-sm leading-6 text-muted-foreground">Xem thêm
        <RouterLink to="/terms" class="text-foreground underline underline-offset-4">Điều khoản sử dụng</RouterLink> và
        <RouterLink to="/privacy" class="text-foreground underline underline-offset-4">Chính sách bảo mật</RouterLink>.
      </p>
    </aside>
  </div>
</template>
