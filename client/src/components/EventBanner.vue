<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { mediaSrcset, resolveMediaUrl } from '../utils/media';

const props = defineProps<{
  src?: string | null;
  alt: string;
  /** Bề rộng ảnh trên màn hình, để trình duyệt chọn cỡ ảnh vừa đủ. */
  sizes?: string;
  /** Ảnh chính đầu trang: tải ngay thay vì chờ cuộn tới. */
  eager?: boolean;
}>();

/**
 * bannerUrl có thể là đường dẫn tương đối "/uploads/..." -> ghép origin của
 * API để <img> tải được ảnh; URL tuyệt đối thì giữ nguyên.
 */
const resolvedSrc = computed(() => resolveMediaUrl(props.src));

/**
 * Dữ liệu seed đang trỏ tới https://example.com/banner.jpg -> HTTP 404.
 * Nếu render <img> trần thì trình duyệt hiện icon ảnh vỡ (biểu tượng núi gãy)
 * trông rất mất thẩm mỹ. Nên bắt sự kiện error và tự vẽ placeholder.
 *
 * Placeholder cố tình vẽ bằng Tailwind (gradient + chữ) chứ KHÔNG dùng
 * via.placeholder.com: dịch vụ đó đã ngừng hoạt động (curl trả HTTP 000),
 * và phụ thuộc mạng ngoài thì lúc nào cũng có nguy cơ vỡ lại.
 */
const broken = ref(false);

// Đổi sự kiện/URL khác -> cho phép thử lại ảnh mới
watch(
  () => props.src,
  () => {
    broken.value = false;
  }
);
</script>

<template>
  <div class="w-full h-full overflow-hidden">
    <img
      v-if="resolvedSrc && !broken"
      :loading="eager ? 'eager' : 'lazy'"
      :sizes="sizes ?? '100vw'"
      :srcset="mediaSrcset(src)"
      :src="resolvedSrc"
      :alt="alt"
      class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
      @error="broken = true"
    />

    <slot v-else name="placeholder">
    <div
      class="w-full h-full flex items-center justify-center bg-muted transition-transform duration-300 group-hover:scale-105"
    >
      <span class="px-4 text-center text-sm font-semibold text-muted-foreground line-clamp-2">
        {{ alt }}
      </span>
    </div>
    </slot>
  </div>
</template>
