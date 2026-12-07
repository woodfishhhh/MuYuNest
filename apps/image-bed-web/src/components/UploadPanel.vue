<script setup lang="ts">
import { computed, shallowRef, useTemplateRef } from "vue";
import type { UploadQueueItem } from "../composables/useImageBed";
import { formatBytes, formatSavings } from "../utils/imageBed";

const props = defineProps<{
  options: { isPublic: boolean; tagsText: string };
  queue: UploadQueueItem[];
}>();

const emit = defineEmits<{
  copy: [text: string];
  retry: [item: UploadQueueItem];
  uploadFiles: [files: File[]];
}>();

const fileInput = useTemplateRef<HTMLInputElement>("fileInput");
const dragActive = shallowRef(false);

const summary = computed(() => {
  let done = 0;
  let instant = 0;
  let origTotal = 0;
  let webpTotal = 0;
  for (const item of props.queue) {
    if (item.status === "done") {
      done += 1;
      if (item.instant) instant += 1;
      if (item.webpBytes) {
        origTotal += item.originalBytes;
        webpTotal += item.webpBytes;
      }
    }
  }
  return { done, instant, total: props.queue.length, saved: formatSavings(origTotal, webpTotal) };
});

function pickFiles(list: FileList | null | undefined) {
  if (!list || list.length === 0) return;
  emit("uploadFiles", Array.from(list));
  if (fileInput.value) fileInput.value.value = "";
}

function onDrop(event: DragEvent) {
  event.preventDefault();
  dragActive.value = false;
  pickFiles(event.dataTransfer?.files);
}

function statusText(item: UploadQueueItem) {
  if (item.status === "hashing") return "计算 SHA-256 预检中...";
  if (item.status === "uploading") return "WebP 压缩上传中...";
  if (item.status === "done") return item.instant ? "⚡ 0ms 秒传复用" : "上传完成";
  if (item.status === "failed") return "上传失败";
  return "等待入队";
}
</script>

<template>
  <section class="panel" aria-labelledby="upload-title">
    <div class="panel__head">
      <div>
        <h2 id="upload-title">极速上传与压缩队列</h2>
        <p class="panel__sub">
          支持随时按 Ctrl+V 粘贴截图自动并发上传 · 客户端 SHA-256 预检 0ms 秒传去重
        </p>
      </div>
      <div class="toolbar">
        <span class="badge badge--accent">队列 {{ summary.done }}/{{ summary.total }}</span>
        <span v-if="summary.instant > 0" class="badge badge--success"
          >⚡ 秒传 {{ summary.instant }}</span
        >
        <span v-if="summary.saved" class="badge badge--success">WebP 累计 {{ summary.saved }}</span>
      </div>
    </div>

    <div class="toolbar">
      <label class="badge" style="cursor: pointer; padding: 6px 12px">
        <input v-model="options.isPublic" type="checkbox" />
        公开展示到只读精选画廊
      </label>
      <input
        v-model="options.tagsText"
        type="text"
        placeholder="标签（逗号分隔，例如: works, blog, screenshot）"
        style="max-width: 360px"
      />
    </div>

    <div
      class="dropzone"
      :class="{ active: dragActive }"
      @dragenter.prevent="dragActive = true"
      @dragover.prevent="dragActive = true"
      @dragleave="dragActive = false"
      @drop="onDrop"
    >
      <div>
        <strong>拖拽多图到此处，或直接按 Ctrl+V 粘贴剪贴板图片</strong>
        <p class="panel__sub">支持 PNG / JPEG / WebP / GIF · 自动生成 WebP 主图与 640px 缩略图</p>
      </div>
      <label class="primary-picker">
        选择图片
        <input
          ref="fileInput"
          type="file"
          multiple
          accept="image/*"
          @change="pickFiles(fileInput?.files)"
        />
      </label>
    </div>

    <ol v-if="queue.length > 0" class="record-list" aria-label="上传队列">
      <li v-for="item in queue" :key="item.id" class="record-item">
        <div class="queue-info">
          <div class="toolbar">
            <strong>{{ item.name }}</strong>
            <span
              class="badge"
              :class="{
                'badge--success': item.status === 'done',
                'badge--warn': item.status === 'hashing' || item.status === 'uploading',
              }"
            >
              {{ statusText(item) }}
            </span>
          </div>
          <div class="photo-card__meta">
            <span>原图 {{ formatBytes(item.originalBytes) }}</span>
            <template v-if="item.webpBytes">
              <span>→ WebP {{ formatBytes(item.webpBytes) }}</span>
              <span
                v-if="formatSavings(item.originalBytes, item.webpBytes)"
                class="badge badge--success"
              >
                {{ formatSavings(item.originalBytes, item.webpBytes) }}
              </span>
            </template>
            <span v-if="item.error" style="color: var(--danger)">{{ item.error }}</span>
          </div>
        </div>

        <div class="toolbar">
          <button v-if="item.url" class="primary" type="button" @click="emit('copy', item.url)">
            直链
          </button>
          <button v-if="item.markdown" type="button" @click="emit('copy', item.markdown)">
            Markdown
          </button>
          <button v-if="item.html" type="button" @click="emit('copy', item.html)">HTML</button>
          <button v-if="item.originalUrl" type="button" @click="emit('copy', item.originalUrl)">
            原图
          </button>
          <button
            v-if="item.status === 'failed'"
            class="danger"
            type="button"
            @click="emit('retry', item)"
          >
            重试
          </button>
        </div>
      </li>
    </ol>

    <div v-else class="empty">队列为空 — 截图后直接按 Ctrl+V 即可秒传并自动对比 WebP 压缩体积</div>
  </section>
</template>

<style scoped>
.dropzone {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 28px 24px;
  border: 2px dashed var(--line-hover);
  border-radius: var(--radius-md);
  background: rgba(15, 23, 42, 0.56);
  transition:
    border-color 160ms ease,
    background 160ms ease;
}

.dropzone.active {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.primary-picker {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-height: 40px;
  padding: 0 18px;
  border-radius: var(--radius-sm);
  background: linear-gradient(135deg, #0284c7, #38bdf8);
  color: #04131f;
  font-weight: 700;
  font-size: 13px;
  cursor: pointer;
}

.primary-picker input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

.queue-info {
  display: grid;
  gap: 6px;
  min-width: 0;
}
</style>
