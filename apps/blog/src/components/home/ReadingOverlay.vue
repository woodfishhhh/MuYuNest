<script setup lang="ts">
import "@/assets/article-rendering.css";
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from "vue";

import ArticleContent from "@/components/article/ArticleContent.vue";
import { loadPostArticle } from "@/content/posts";
import { useSiteStore } from "@/stores/site";
import type { PostArticle } from "@/types/content";

const siteStore = useSiteStore();
const article = shallowRef<PostArticle | null>(null);
const isLoading = shallowRef(false);
const loadFailed = shallowRef(false);
const scrollContainerRef = shallowRef<HTMLElement | null>(null);
const closeButtonRef = useTemplateRef<HTMLButtonElement>("closeButtonRef");

const activeSlug = computed(() => siteStore.activePostSlug);
const isOpen = computed(() => siteStore.mode === "reading" && !!activeSlug.value);
const dialogLabel = computed(() =>
  article.value?.title ? `阅读文章：${article.value.title}` : "文章阅读浮层",
);

let loadToken = 0;
let previouslyFocusedElement: HTMLElement | null = null;

async function fetchArticle(slug: string) {
  const token = ++loadToken;
  isLoading.value = true;
  loadFailed.value = false;
  article.value = null;

  try {
    const loaded = await loadPostArticle(slug);
    if (token !== loadToken) return;
    article.value = loaded;
  } catch {
    if (token !== loadToken) return;
    loadFailed.value = true;
  } finally {
    if (token === loadToken) {
      isLoading.value = false;
    }
  }
}

watch(
  activeSlug,
  (slug) => {
    if (!slug) {
      loadToken++;
      article.value = null;
      isLoading.value = false;
      loadFailed.value = false;
      return;
    }

    void fetchArticle(slug);
  },
  { immediate: true },
);

watch(isOpen, async (open, wasOpen) => {
  if (open && !wasOpen) {
    previouslyFocusedElement =
      typeof document !== "undefined" && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    await nextTick();
    if (isOpen.value) {
      closeButtonRef.value?.focus();
    }
    return;
  }

  if (!open && wasOpen) {
    const target = previouslyFocusedElement;
    previouslyFocusedElement = null;
    if (target?.isConnected) {
      await nextTick();
      if (!isOpen.value && target.isConnected) {
        target.focus();
      }
    }
  }
});

function retryLoad() {
  if (activeSlug.value) {
    void fetchArticle(activeSlug.value);
  }
}

function handleClose() {
  siteStore.closeReading();
}

function handleEsc(event: KeyboardEvent) {
  if (event.key === "Escape" && isOpen.value) {
    handleClose();
  }
}

onMounted(() => window.addEventListener("keydown", handleEsc));
onBeforeUnmount(() => {
  loadToken++;
  previouslyFocusedElement = null;
  window.removeEventListener("keydown", handleEsc);
});
</script>

<template>
  <div
    v-if="isOpen"
    data-reading-overlay
    ref="scrollContainerRef"
    role="dialog"
    aria-modal="true"
    :aria-label="dialogLabel"
    class="article-overlay-scroll-root pointer-events-auto fixed inset-0 z-50 overflow-y-auto bg-[rgba(5,5,16,0.34)] p-6 backdrop-blur-sm md:p-20"
  >
    <button
      ref="closeButtonRef"
      aria-label="关闭阅读浮层"
      class="fixed right-8 top-8 z-[60] flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border-strong)] bg-[var(--surface-1)] text-[var(--stage-hint)] transition-all hover:border-[var(--border-strong)] hover:text-[var(--stage-fg)]"
      type="button"
      @click="handleClose"
    >
      <svg aria-hidden="true" class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
      </svg>
    </button>

    <div data-reading-surface class="min-h-full">
      <div v-if="isLoading" class="article-page__status mt-20" role="status">Loading article…</div>
      <div v-else-if="loadFailed" class="article-page__status article-page__status--empty mt-20" role="alert">
        <p class="article-page__status-label">Failed to load article</p>
        <p class="article-page__status-text">请检查网络连接后重试。</p>
        <button
          class="mt-4 rounded-full border border-[var(--border-strong)] bg-[var(--surface-1)] px-4 py-2 text-sm text-[var(--stage-fg)] transition-colors hover:border-[var(--accent)]"
          type="button"
          @click="retryLoad"
        >
          重新加载
        </button>
      </div>
      <ArticleContent
        v-else-if="article"
        :article="article"
        :overlay="true"
        :scroll-container="scrollContainerRef"
        class="mx-auto mt-20 max-w-5xl pb-20"
      />
      <div v-else class="article-page__status article-page__status--empty mt-20">
        <p class="article-page__status-label">Article not found</p>
        <p class="article-page__status-text">The requested post is unavailable in generated content.</p>
      </div>
    </div>
  </div>
</template>
