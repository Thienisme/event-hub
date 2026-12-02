<script setup lang="ts">
const props = withDefaults(defineProps<{
  id: string;
  modelValue: boolean;
  disabled?: boolean;
  describedBy?: string;
}>(), {
  disabled: false,
  describedBy: undefined,
});

const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();

function onChange(event: Event) {
  emit('update:modelValue', (event.target as HTMLInputElement).checked);
}
</script>

<template>
  <label
    :for="props.id"
    class="relative inline-flex shrink-0 cursor-pointer items-center"
    :class="{ 'cursor-not-allowed opacity-50': props.disabled }"
  >
    <input
      :id="props.id"
      type="checkbox"
      :checked="props.modelValue"
      :disabled="props.disabled"
      :aria-describedby="props.describedBy"
      class="peer sr-only"
      @change="onChange"
    />
    <span
      aria-hidden="true"
      class="h-5 w-9 rounded-full border border-input bg-muted transition-colors duration-200 peer-checked:border-primary peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring"
    />
    <span
      aria-hidden="true"
      class="pointer-events-none absolute left-0.5 top-0.5 size-4 rounded-full bg-background transition-transform duration-200 motion-reduce:transition-none peer-checked:translate-x-4 peer-checked:bg-primary-foreground"
    />
  </label>
</template>
