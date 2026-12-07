<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef } from "vue";
import type { PublicGalleryItem } from "@woodfish-nest/shared";
import {
  buildHtmlSnippet,
  buildMarkdownSnippet,
  formatBytes,
  formatDate,
  formatSavings,
} from "../utils/imageBed";

const props = defineProps<{
  items: PublicGalleryItem[];
  loading: boolean;
  nextCursor: string | null;
  selectedTag: string;
}>();

const emit = defineEmits<{
  copy: [text: string];
  loadMore: [];
  reload: [];
  "update:selectedTag": [tag: string];
}>();

const lightboxIdx = shallowRef<number | null>(null);

const availableTags = computed(() => {
  const tags = new Set<string>();
  for (const item of props.items) {
    for (const tag of item.tags) tags.add(tag);
  }
  return Array.from(tags).sort();
});

const activeItem = computed(() =>
  lightboxIdx.value !== null ? (props.items[lightboxIdx.value] ?? null) : null,
);

function selectTag(tag: string) {
  emit("update:selectedTag", props.selectedTag === tag ? "" : tag);
}

function stepLightbox(delta: number) {
  if (lightboxIdx.value === null || props.items.length === 0) return;
  lightboxIdx.value = (lightboxIdx.value + delta + props.items.length) % props.items.length;
}

function onKeydown(event: KeyboardEvent) {
  if (lightboxIdx.value === null) return;
  if (event.key === "Escape") lightboxIdx.value = null;
  else if (event.key === "ArrowLeft") stepLightbox(-1);
  else if (event.key === "ArrowRight") stepLightbox(1);
}

onMounted(() => window.addEventListener("keydown", onKeydown));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));
</script>

<template>
  <section class="panel" aria-labelledby="gallery-title">
    <div class="panel__head">
      <div>
        <h2 id="gallery-title">精选画廊</h2>
        <p class="panel__sub">只读公开展示视图 · 仅呈现显式公开的图片投影，与后台鉴权完全隔离</p>
      </div>
      <div class="toolbar">
        <span class="badge badge--accent">只读公开模式</span>
        <button type="button" @click="emit('reload')">刷新画廊</button>
      </div>
    </div>

    <div v-if="availableTags.length > 0 || selectedTag" class="toolbar">
      <button
        class="chip"
        :class="{ active: !selectedTag }"
        type="button"
        @click="emit('update:selectedTag', '')"
      >
        全部标签
      </button>
      <button
        v-for="tag in availableTags"
        :key="tag"
        class="chip"
        :class="{ active: selectedTag === tag }"
        type="button"
        @click="selectTag(tag)"
      >
        #{{ tag }}
      </button>
    </div>

    <div v-if="loading && items.length === 0" class="empty">正在加载精选画廊...</div>
    <div v-else-if="items.length === 0" class="empty">暂无已公开的画廊图片</div>

    <div v-else class="masonry">
      <article v-for="(item, idx) in items" :key="item.id" class="photo-card">
        <button class="photo-card__media" type="button" @click="lightboxIdx = idx">
          <img :src="item.thumbnailUrl" :alt="item.altText || item.displayName" loading="lazy" />
        </button>
        <div class="photo-card__body">
          <h3 class="photo-card__title">{{ item.displayName }}</h3>
          <div class="photo-card__meta">
            <span>{{ item.width }} × {{ item.height }}</span>
            <span>{{ formatBytes(item.webpSizeBytes ?? item.sizeBytes) }}</span>
            <span
              v-if="formatSavings(item.sizeBytes, item.webpSizeBytes)"
              class="badge badge--success"
            >
              WebP {{ formatSavings(item.sizeBytes, item.webpSizeBytes) }}
            </span>
            <span v-if="item.blogRefCount > 0" class="badge badge--accent">
              博客引用 {{ item.blogRefCount }} 处
            </span>
          </div>
          <div v-if="item.tags.length > 0" class="toolbar">
            <span v-for="tag in item.tags" :key="tag" class="badge">#{{ tag }}</span>
          </div>
          <div class="photo-card__actions">
            <button type="button" @click="emit('copy', item.url)">直链</button>
            <button
              type="button"
              @click="
                emit('copy', buildMarkdownSnippet(item.altText || item.displayName, item.url))
              "
            >
              Markdown
            </button>
            <button
              type="button"
              @click="emit('copy', buildHtmlSnippet(item.altText || item.displayName, item.url))"
            >
              HTML
            </button>
          </div>
        </div>
      </article>
    </div>

    <div v-if="nextCursor" class="toolbar">
      <button :disabled="loading" type="button" @click="emit('loadMore')">
        {{ loading ? "加载中..." : "加载更多作品" }}
      </button>
    </div>

    <div
      v-if="activeItem"
      class="modal-backdrop"
      role="dialog"
      aria-modal="true"
      @click.self="lightboxIdx = null"
    >
      <div class="lightbox-card">
        <div class="panel__head">
          <div>
            <strong>{{ activeItem.displayName }}</strong>
            <p class="panel__sub">
              {{ activeItem.width }} × {{ activeItem.height }} · 原图
              {{ formatBytes(activeItem.sizeBytes) }}
              <template v-if="activeItem.webpSizeBytes">
                → WebP {{ formatBytes(activeItem.webpSizeBytes) }} ({{
                  formatSavings(activeItem.sizeBytes, activeItem.webpSizeBytes) || "持平"
                }})
              </template>
              · {{ formatDate(activeItem.createdAt) }}
            </p>
          </div>
          <div class="toolbar">
            <button type="button" @click="stepLightbox(-1)">上一张</button>
            <button type="button" @click="stepLightbox(1)">下一张</button>
            <button type="button" @click="lightboxIdx = null">关闭</button>
          </div>
        </div>
        <img :src="activeItem.url" :alt="activeItem.altText || activeItem.displayName" />
        <div class="toolbar">
          <button class="primary" type="button" @click="emit('copy', activeItem.url)">
            复制直链
          </button>
          <button
            type="button"
            @click="
              emit(
                'copy',
                buildMarkdownSnippet(activeItem.altText || activeItem.displayName, activeItem.url),
              )
            "
          >
            复制 Markdown
          </button>
          <button
            type="button"
            @click="
              emit(
                'copy',
                buildHtmlSnippet(activeItem.altText || activeItem.displayName, activeItem.url),
              )
            "
          >
            复制 HTML
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
