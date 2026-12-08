<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from "vue";

const props = withDefaults(
  defineProps<{
    src?: string;
    name: string;
    initials: string;
    size?: "xs" | "sm" | "md" | "lg" | "xl";
    shape?: "circle" | "squircle";
    offline?: boolean;
  }>(),
  {
    src: "",
    size: "md",
    shape: "squircle",
    offline: false,
  },
);

const failed = shallowRef(false);
const imgEl = ref<HTMLImageElement | null>(null);
const shouldLoadImage = computed(
  () =>
    Boolean(props.src) &&
    !failed.value &&
    !(props.offline && /^https?:\/\//i.test(props.src)),
);

watch(
  () => props.src,
  () => {
    failed.value = false;
  },
);

onMounted(() => {
  const el = imgEl.value;
  if (el && el.complete && el.naturalWidth === 0) {
    failed.value = true;
  }
});
</script>

<template>
  <span
    class="fp-avatar"
    :class="[
      `fp-avatar--${props.size}`,
      `fp-avatar--${props.shape}`,
      { 'fp-avatar--offline': props.offline },
    ]"
  >
    <img
      v-if="shouldLoadImage"
      ref="imgEl"
      :src="props.src"
      :alt="props.name"
      class="fp-avatar__img"
      decoding="async"
      referrerpolicy="no-referrer"
      @error="failed = true"
    />
    <span
      v-else
      role="img"
      :aria-label="`${props.name} 的文字头像`"
      class="fp-avatar__fallback"
    >
      {{ props.initials }}
    </span>
  </span>
</template>

<style scoped>
.fp-avatar {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: 1px solid var(--fp-border, var(--border-subtle));
  background: var(--fp-avatar-bg, rgba(138, 178, 255, 0.08));
  user-select: none;
}

.fp-avatar--xs {
  width: 28px;
  height: 28px;
  font-size: 10px;
}

.fp-avatar--sm {
  width: 36px;
  height: 36px;
  font-size: 12px;
}

.fp-avatar--md {
  width: 48px;
  height: 48px;
  font-size: 14px;
}

.fp-avatar--lg {
  width: 64px;
  height: 64px;
  font-size: 18px;
}

.fp-avatar--xl {
  width: 84px;
  height: 84px;
  font-size: 22px;
}

.fp-avatar--circle {
  border-radius: 9999px;
}

.fp-avatar--squircle {
  border-radius: 26%;
}

.fp-avatar--offline {
  filter: saturate(0.55);
}

.fp-avatar__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.fp-avatar__fallback {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  color: var(--accent);
  font-weight: 600;
  letter-spacing: 0.04em;
  background: radial-gradient(
    circle at 30% 25%,
    color-mix(in srgb, var(--accent) 22%, transparent),
    color-mix(in srgb, var(--accent) 7%, transparent) 72%
  );
}
</style>
