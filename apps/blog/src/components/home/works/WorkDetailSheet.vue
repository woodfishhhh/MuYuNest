<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef } from "vue";

import { getWorkDetail } from "@/content/works";
import { useSiteStore } from "@/stores/site";
import type { WorkProjectData } from "@/types/content";
import { trackAnalyticsEvent } from "@/utils/analytics";
import { getBaseUrl } from "@/utils/base-url";

import WorkShowcasePreview from "./WorkShowcasePreview.vue";

const store = useSiteStore();

const props = defineProps<{
  works: WorkProjectData[];
  slug: string | null;
}>();

const emit = defineEmits<{
  close: [];
  select: [slug: string];
}>();

const copied = shallowRef(false);
let copyTimer: ReturnType<typeof setTimeout> | undefined;

const activeIndex = computed(() =>
  props.slug ? props.works.findIndex((item) => item.slug === props.slug) : -1,
);
const activeWork = computed(() =>
  activeIndex.value >= 0 ? props.works[activeIndex.value]! : null,
);
const activeDetail = computed(() =>
  activeWork.value ? getWorkDetail(activeWork.value.slug) : null,
);
const orderLabel = computed(() =>
  activeIndex.value >= 0
    ? `${String(activeIndex.value + 1).padStart(2, "0")} / ${String(props.works.length).padStart(2, "0")}`
    : "",
);

function step(delta: number) {
  if (!props.works.length || activeIndex.value < 0) return;
  const next = (activeIndex.value + delta + props.works.length) % props.works.length;
  emit("select", props.works[next]!.slug);
}

async function copyShareLink() {
  if (!activeWork.value || typeof window === "undefined") return;
  const base = getBaseUrl().replace(/\/?$/, "/");
  const url = new URL(`${base}works`, window.location.origin);
  url.searchParams.set("work", activeWork.value.slug);
  try {
    await navigator.clipboard.writeText(url.toString());
    copied.value = true;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied.value = false;
    }, 2000);
  } catch {
    copied.value = false;
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (!activeWork.value || store.commandPaletteOpen) return;
  if (event.key === "Escape") {
    event.preventDefault();
    emit("close");
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    step(-1);
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    step(1);
  }
}

onMounted(() => window.addEventListener("keydown", handleKeydown));
onBeforeUnmount(() => {
  clearTimeout(copyTimer);
  window.removeEventListener("keydown", handleKeydown);
});
</script>

<template>
  <Transition name="work-sheet">
    <div
      v-if="activeWork"
      class="work-sheet"
      data-testid="work-detail-sheet"
      role="dialog"
      aria-modal="true"
      :aria-label="`${activeWork.name} 项目详情`"
      @click.self="emit('close')"
    >
      <article class="work-sheet__card">
        <header class="work-sheet__bar">
          <span class="work-sheet__index">{{ orderLabel }} · {{ activeWork.kind.toUpperCase() }}</span>
          <div class="work-sheet__controls">
            <button type="button" aria-label="上一个项目" @click="step(-1)">←</button>
            <button type="button" aria-label="下一个项目" @click="step(1)">→</button>
            <button type="button" aria-label="关闭项目详情" @click="emit('close')">✕</button>
          </div>
        </header>

        <div class="work-sheet__hero">
          <span class="work-sheet__avatar">
            <img :src="activeWork.avatarUrl" :alt="activeWork.name" width="56" height="56" />
          </span>
          <div class="work-sheet__heading">
            <h2>{{ activeWork.name }}</h2>
            <p v-if="activeDetail?.subtitle" class="work-sheet__subtitle">
              {{ activeDetail.subtitle }}
            </p>
          </div>
        </div>

        <p class="work-sheet__desc">{{ activeWork.description }}</p>

        <WorkShowcasePreview :slug="activeWork.slug" />

        <ul v-if="activeDetail?.highlights.length" class="work-sheet__highlights">
          <li v-for="item in activeDetail.highlights" :key="item">{{ item }}</li>
        </ul>

        <div v-if="activeDetail?.stack.length" class="work-sheet__stack" aria-label="技术与能力标签">
          <span v-for="tag in activeDetail.stack" :key="tag">{{ tag }}</span>
        </div>

        <footer class="work-sheet__actions">
          <a
            v-if="activeWork.liveUrl !== activeWork.githubUrl"
            :href="activeWork.liveUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="work-sheet__btn work-sheet__btn--primary"
            @click="trackAnalyticsEvent('works-outbound', { action: 'live', project: activeWork.slug })"
          >
            访问官网 ↗
          </a>
          <a
            :href="activeWork.githubUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="work-sheet__btn"
            :class="{ 'work-sheet__btn--primary': activeWork.liveUrl === activeWork.githubUrl }"
            @click="trackAnalyticsEvent('works-outbound', { action: 'github', project: activeWork.slug })"
          >
            GitHub 仓库 ↗
          </a>
          <button type="button" class="work-sheet__btn work-sheet__btn--ghost" @click="copyShareLink">
            {{ copied ? "已复制链接" : "分享链接" }}
          </button>
        </footer>
      </article>
    </div>
  </Transition>
</template>

<style scoped>
.work-sheet {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  padding: clamp(1rem, 3vw, 2.5rem);
  background: color-mix(in srgb, var(--stage-bg) 52%, transparent);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  pointer-events: auto;
}

.work-sheet__card {
  width: min(100%, 40rem);
  max-height: min(90dvh, 48rem);
  overflow-y: auto;
  border: 1px solid var(--border-strong);
  border-radius: 14px;
  padding: clamp(1rem, 2.2vw, 1.45rem);
  background: color-mix(in srgb, var(--stage-bg) 90%, var(--surface-soft));
  box-shadow: 0 28px 90px rgba(0, 0, 0, 0.42);
  color: var(--stage-fg);
}

.work-sheet__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding-bottom: 0.72rem;
  border-bottom: 1px solid var(--border-subtle);
}

.work-sheet__index {
  font-size: 0.72rem;
  letter-spacing: 0.2em;
  color: var(--stage-hint);
}

.work-sheet__controls {
  display: flex;
  gap: 0.35rem;
}

.work-sheet__controls button {
  display: inline-flex;
  width: 2rem;
  height: 2rem;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  background: var(--surface-soft);
  color: var(--stage-hint);
  cursor: pointer;
  transition:
    border-color 150ms ease,
    color 150ms ease;
}

.work-sheet__controls button:hover {
  border-color: var(--accent);
  color: var(--stage-fg);
}

.work-sheet__hero {
  display: flex;
  align-items: center;
  gap: 0.9rem;
  margin-top: 0.9rem;
}

.work-sheet__avatar {
  display: inline-flex;
  width: 3rem;
  height: 3rem;
  flex: none;
  overflow: hidden;
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  background: var(--surface-soft);
}

.work-sheet__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.work-sheet__heading h2 {
  margin: 0;
  font-size: clamp(1.18rem, 2vw, 1.42rem);
  font-weight: 600;
  line-height: 1.25;
}

.work-sheet__subtitle {
  margin: 0.2rem 0 0;
  font-size: 0.78rem;
  letter-spacing: 0.06em;
  color: var(--accent);
}

.work-sheet__desc {
  margin: 0.8rem 0 0;
  font-size: 0.88rem;
  line-height: 1.65;
  color: var(--stage-hint-strong);
}

.work-sheet__highlights {
  margin: 0.85rem 0 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 0.36rem;
}

.work-sheet__highlights li {
  position: relative;
  padding-left: 0.9rem;
  font-size: 0.8rem;
  line-height: 1.55;
  color: var(--stage-hint);
}

.work-sheet__highlights li::before {
  content: "";
  position: absolute;
  left: 0;
  top: 0.58em;
  width: 4px;
  height: 4px;
  border-radius: 999px;
  background: var(--accent);
}

.work-sheet__stack {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-top: 0.85rem;
}

.work-sheet__stack span {
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  padding: 0.22rem 0.65rem;
  font-size: 0.7rem;
  letter-spacing: 0.06em;
  color: var(--stage-hint-strong);
  background: var(--surface-soft);
}

.work-sheet__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.6rem;
  margin-top: 1rem;
  padding-top: 0.9rem;
  border-top: 1px solid var(--border-subtle);
}

.work-sheet__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  padding: 0.55rem 1.05rem;
  font-size: 0.82rem;
  letter-spacing: 0.06em;
  color: var(--stage-fg);
  background: var(--surface-soft);
  cursor: pointer;
  transition:
    border-color 150ms ease,
    background-color 150ms ease,
    color 150ms ease;
}

.work-sheet__btn:hover {
  border-color: var(--accent);
}

.work-sheet__btn--primary {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--stage-bg);
  font-weight: 600;
}

.work-sheet__btn--ghost {
  margin-left: auto;
  border-color: var(--border-subtle);
  color: var(--stage-hint);
}

.work-sheet-enter-active,
.work-sheet-leave-active {
  transition: opacity 200ms ease;
}

.work-sheet-enter-active .work-sheet__card,
.work-sheet-leave-active .work-sheet__card {
  transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.work-sheet-enter-from,
.work-sheet-leave-to {
  opacity: 0;
}

.work-sheet-enter-from .work-sheet__card,
.work-sheet-leave-to .work-sheet__card {
  transform: translateY(10px) scale(0.98);
}

@media (max-width: 599px) {
  .work-sheet__btn--ghost {
    margin-left: 0;
  }
}
</style>
