<script setup lang="ts">
import { onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch, nextTick } from "vue";

import { enhanceCodeBlocks } from "@/utils/code-blocks";

import type { PostArticle } from "@/types/content";

const props = defineProps<{
  article: PostArticle;
}>();

const containerRef = useTemplateRef<HTMLElement>("proseContainer");
const lightboxDialog = useTemplateRef<HTMLDialogElement>("lightboxDialog");
const lightboxImage = shallowRef<{ src: string; alt: string } | null>(null);

function handleProseClick(event: MouseEvent) {
  const target = event.target;
  if (!(target instanceof HTMLImageElement) || !target.src) return;
  if (target.closest("a[href]")) return;
  lightboxImage.value = { src: target.currentSrc || target.src, alt: target.alt || "" };
  void nextTick(() => {
    const dialog = lightboxDialog.value;
    if (dialog && !dialog.open && typeof dialog.showModal === "function") {
      dialog.showModal();
    }
  });
}

function closeLightbox() {
  const dialog = lightboxDialog.value;
  if (dialog?.open) dialog.close();
  lightboxImage.value = null;
}

let cleanup: (() => void) | undefined;
watch(
  () => props.article.html,
  async () => {
    cleanup?.();
    closeLightbox();
    await nextTick();
    if (containerRef.value) cleanup = enhanceCodeBlocks(containerRef.value);
  },
  { immediate: true, flush: "post" },
);
onBeforeUnmount(() => {
  cleanup?.();
  closeLightbox();
});

onMounted(() => {
  const el = containerRef.value;
  if (!el) return;

  const scrollRoot = el.closest<HTMLElement>("[style*='overflow'], .article-page");
  if (!scrollRoot || scrollRoot === document.documentElement) return;

  for (const img of el.querySelectorAll<HTMLImageElement>("img[loading='lazy']")) {
    img.removeAttribute("loading");
  }
});
</script>

<template>
  <section class="article-prose-shell">
    <div
      id="article-container"
      ref="proseContainer"
      class="article-markdown article-prose"
      data-testid="article-prose"
      role="region"
      tabindex="-1"
      @click="handleProseClick"
      v-html="article.html"
    />
    <dialog
      ref="lightboxDialog"
      class="article-lightbox"
      data-testid="article-image-lightbox"
      aria-label="图片放大预览"
      @close="lightboxImage = null"
      @click="$event.target === lightboxDialog && closeLightbox()"
    >
      <figure v-if="lightboxImage" class="article-lightbox__figure">
        <button
          type="button"
          class="article-lightbox__close"
          aria-label="关闭图片预览"
          @click="closeLightbox"
        >
          ✕
        </button>
        <img :src="lightboxImage.src" :alt="lightboxImage.alt" />
        <figcaption v-if="lightboxImage.alt">{{ lightboxImage.alt }}</figcaption>
      </figure>
    </dialog>
  </section>
</template>

<style scoped>
:deep(#article-container img) {
  cursor: zoom-in;
}

.article-lightbox {
  max-width: min(94vw, 1280px);
  max-height: 92dvh;
  margin: auto;
  padding: 0;
  border: 0;
  background: transparent;
  overflow: visible;
}

.article-lightbox::backdrop {
  background: rgba(5, 7, 16, 0.82);
  backdrop-filter: blur(8px);
}

.article-lightbox__figure {
  position: relative;
  margin: 0;
  display: grid;
  justify-items: center;
  gap: 0.65rem;
}

.article-lightbox__figure img {
  max-width: min(92vw, 1240px);
  max-height: 82dvh;
  border-radius: 10px;
  object-fit: contain;
  box-shadow: 0 24px 80px rgba(0, 0, 0, 0.55);
}

.article-lightbox__figure figcaption {
  font-size: 0.82rem;
  color: rgba(240, 244, 255, 0.85);
}

.article-lightbox__close {
  position: absolute;
  top: -2.6rem;
  right: 0;
  width: 2rem;
  height: 2rem;
  border: 1px solid rgba(255, 255, 255, 0.24);
  border-radius: 999px;
  background: rgba(12, 16, 30, 0.85);
  color: #f6f8ff;
  cursor: pointer;
}
</style>
