<script setup lang="ts">
import { computed, getCurrentInstance, onMounted, onUnmounted, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";

import WorkDetailSheet from "@/components/home/works/WorkDetailSheet.vue";
import WorksCaseView from "@/components/home/works/WorksCaseView.vue";
import WorksViewToggle from "@/components/home/works/WorksViewToggle.vue";
import { useSiteStore } from "@/stores/site";
import type { WorkProjectData } from "@/types/content";
import { WIDE_LAYOUT_MEDIA_QUERY } from "@/utils/responsive";

const props = defineProps<{ works: WorkProjectData[] }>();

const store = useSiteStore();
const hasRouter = Boolean(getCurrentInstance()?.appContext.config.globalProperties.$router);
const route = hasRouter ? useRoute() : null;
const router = hasRouter ? useRouter() : null;

let mediaQueryList: MediaQueryList | null = null;
const isWideLayout = shallowRef(
  typeof window === "undefined" || typeof window.matchMedia !== "function"
    ? true
    : window.matchMedia(WIDE_LAYOUT_MEDIA_QUERY).matches,
);

const isDesktopOrbit = computed(() => isWideLayout.value && store.worksViewMode === "orbit");
const showCaseView = computed(() => !isWideLayout.value);
const handleMediaChange = (event: MediaQueryListEvent) => {
  isWideLayout.value = event.matches;
};

function shortLabel(name: string) {
  const paren = name.indexOf("（");
  return paren > 0 ? name.slice(0, paren) : name;
}

function syncWorkQuery(slug: string | null) {
  if (!route || !router || route.name !== "works") return;
  const current = typeof route.query.work === "string" ? route.query.work : null;
  if (current === slug) return;
  const nextQuery = { ...route.query };
  if (slug) nextQuery.work = slug;
  else delete nextQuery.work;
  void router.replace({ query: nextQuery });
}

function openWork(slug: string) {
  store.inspectWork(slug);
  syncWorkQuery(slug);
}

function closeWork() {
  store.inspectWork(null);
  syncWorkQuery(null);
}

function handleWorksHotkeys(event: KeyboardEvent) {
  if (
    store.mode !== "works" ||
    store.commandPaletteOpen ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.isComposing ||
    event.keyCode === 229
  )
    return;
  const target = event.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable)
  )
    return;
  if (isWideLayout.value && (event.key === "v" || event.key === "V")) {
    store.setWorksViewMode(store.worksViewMode === "orbit" ? "case" : "orbit");
    return;
  }
  const digit = Number(event.key);
  if (Number.isInteger(digit) && digit >= 1 && digit <= props.works.length) {
    openWork(props.works[digit - 1]!.slug);
  }
}

if (route) {
  watch(
    () => [route.name, route.query.work] as const,
    ([name, work]) => {
      if (name !== "works") return;
      const slug = typeof work === "string" ? work : null;
      if (slug && props.works.some((item) => item.slug === slug)) {
        store.inspectWork(slug);
      } else if (store.inspectedWorkSlug) {
        store.inspectWork(null);
      }
    },
    { immediate: true },
  );

  watch(
    () => store.inspectedWorkSlug,
    (slug) => {
      syncWorkQuery(slug);
    },
  );
}

onMounted(() => {
  if (typeof window !== "undefined") window.addEventListener("keydown", handleWorksHotkeys);
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
  mediaQueryList = window.matchMedia(WIDE_LAYOUT_MEDIA_QUERY);
  isWideLayout.value = mediaQueryList.matches;
  if (typeof mediaQueryList.addEventListener === "function")
    mediaQueryList.addEventListener("change", handleMediaChange);
  else mediaQueryList.addListener(handleMediaChange);
});

onUnmounted(() => {
  if (typeof window !== "undefined") window.removeEventListener("keydown", handleWorksHotkeys);
  if (!mediaQueryList) return;
  if (typeof mediaQueryList.removeEventListener === "function")
    mediaQueryList.removeEventListener("change", handleMediaChange);
  else mediaQueryList.removeListener(handleMediaChange);
});
</script>

<template>
  <div class="works-panel">
    <div class="works-panel__header px-4 sm:px-6 pt-20 sm:pt-24 lg:px-10 lg:pt-24 pb-0">
      <div class="works-panel__title">
        <p v-if="isDesktopOrbit">把卡片拖向屏幕中心进入项目</p>
      </div>
      <WorksViewToggle
        v-if="isWideLayout"
        :model-value="store.worksViewMode"
        class="works-panel__toggle"
        @update:model-value="store.setWorksViewMode"
      />
    </div>

    <ul v-if="isWideLayout" class="works-panel__a11y-links" aria-label="作品链接">
      <li v-for="work in works" :key="work.slug">
        <a :href="work.liveUrl" rel="noreferrer noopener" target="_blank">{{ work.name }}</a>
        <a :href="work.githubUrl" rel="noreferrer noopener" target="_blank"
          >{{ work.name }} GitHub</a
        >
      </li>
    </ul>

    <nav
      v-if="isWideLayout"
      class="works-panel__dock"
      :class="{ 'works-panel__dock--case': store.worksViewMode === 'case' }"
      data-testid="works-index-dock"
      aria-label="作品索引"
    >
      <button
        v-for="(work, index) in works"
        :key="work.slug"
        type="button"
        class="works-panel__dock-item"
        :class="{
          'is-active':
            store.inspectedWorkSlug === work.slug || store.focusedWorkSlug === work.slug,
        }"
        :data-work-slug="work.slug"
        @mouseenter="store.setFocusedWork(work.slug)"
        @mouseleave="store.setFocusedWork(null)"
        @focus="store.setFocusedWork(work.slug)"
        @blur="store.setFocusedWork(null)"
        @click="openWork(work.slug)"
      >
        <span class="works-panel__dock-num">{{ String(index + 1).padStart(2, "0") }}</span>
        <span>{{ shortLabel(work.name) }}</span>
      </button>
    </nav>

    <Transition name="works-case-view">
      <div v-if="showCaseView" class="works-panel__body">
        <WorksCaseView :works="works" :active="store.mode === 'works'" @inspect="openWork" />
      </div>
    </Transition>

    <WorkDetailSheet
      :works="works"
      :slug="store.inspectedWorkSlug"
      @select="openWork"
      @close="closeWork"
    />
  </div>
</template>

<style scoped>
.works-panel {
  display: flex;
  width: 100%;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  text-align: left;
  pointer-events: none;
}

.works-panel__header {
  display: flex;
  flex: none;
  align-items: end;
  justify-content: space-between;
  gap: 1.5rem;
  pointer-events: none;
}

.works-panel__title {
  min-width: 0;
}
.works-panel__toggle {
  pointer-events: auto;
}
.works-panel__title p {
  max-width: 40rem;
  margin: 0;
  color: var(--stage-hint);
  font-size: 0.92rem;
  line-height: 1.8;
}
.works-panel__body {
  min-height: 0;
  flex: 1;
  overflow: auto;
  pointer-events: auto;
}

.works-panel__dock {
  position: fixed;
  bottom: 1.2rem;
  left: 50%;
  z-index: 24;
  display: inline-flex;
  width: max-content;
  max-width: calc(100vw - 2.5rem);
  transform: translateX(-50%);
  align-items: center;
  gap: 0.16rem;
  overflow-x: auto;
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  padding: 0.24rem 0.32rem;
  background: color-mix(in srgb, var(--stage-bg) 78%, var(--surface-soft));
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  pointer-events: auto;
}

.works-panel__dock--case {
  bottom: auto;
  top: 5.5rem;
  left: 2.5rem;
  transform: none;
  max-width: calc(100vw - 14.5rem);
}

.works-panel__dock-item {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 0.36rem;
  border: 0;
  border-radius: 999px;
  padding: 0.38rem 0.68rem;
  background: transparent;
  color: var(--stage-hint);
  font-size: 0.72rem;
  letter-spacing: 0.04em;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 160ms ease,
    color 160ms ease;
}

.works-panel__dock-item:hover,
.works-panel__dock-item.is-active {
  background: var(--surface-soft);
  color: var(--stage-fg);
}

.works-panel__dock-num {
  font-size: 0.66rem;
  letter-spacing: 0.12em;
  color: var(--accent);
}

.works-case-view-enter-active,
.works-case-view-leave-active {
  transition:
    opacity 260ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
  will-change: opacity, transform;
}
.works-case-view-enter-from,
.works-case-view-leave-to {
  opacity: 0;
  transform: translateY(0.5rem) scale(0.985);
}
.works-case-view-leave-active {
  pointer-events: none;
}

.works-panel__a11y-links {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
}

.works-panel__a11y-links:focus-within {
  top: 6.6rem;
  left: clamp(1.5rem, 4vw, 4rem);
  z-index: 30;
  display: flex;
  width: min(calc(100% - 3rem), 54rem);
  height: auto;
  margin: 0;
  gap: 0.5rem;
  overflow-x: auto;
  clip: auto;
  clip-path: none;
  padding: 0.6rem;
  border: 1px solid var(--border-subtle);
  border-radius: 0.5rem;
  background: color-mix(in srgb, var(--stage-bg) 86%, transparent);
  backdrop-filter: blur(14px);
  list-style: none;
  pointer-events: auto;
}

.works-panel__a11y-links:focus-within li {
  display: contents;
}
.works-panel__a11y-links:focus-within a {
  flex: none;
  padding: 0.6rem 0.75rem;
  color: var(--stage-fg);
  font-size: 0.76rem;
  text-decoration: none;
}
.works-panel__a11y-links:focus-within a:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

@media (max-width: 1023px) {
  .works-panel {
    overflow-y: auto;
    pointer-events: auto;
  }
  .works-panel__header {
    display: block;
    pointer-events: auto;
    padding: 5rem 1.25rem 0;
  }
  .works-panel__title p {
    font-size: 0.88rem;
  }
  .works-panel__body {
    overflow-y: visible;
    padding: 1rem 1.25rem 4rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  .works-case-view-enter-active,
  .works-case-view-leave-active {
    transition: none;
  }
}
</style>
