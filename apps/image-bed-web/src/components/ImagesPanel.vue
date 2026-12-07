<script setup lang="ts">
import { computed, reactive, shallowRef } from "vue";
import type { ImageRecord, UpdateImageRequest } from "@woodfish-nest/shared";
import {
  buildHtmlSnippet,
  buildMarkdownSnippet,
  formatBytes,
  formatDate,
  formatSavings,
  getImageDisplayUrl,
  getImageThumbUrl,
  getImageWebpSize,
} from "../utils/imageBed";

type FilterMode = "all" | "public" | "private" | "referenced" | "unreferenced";

const props = defineProps<{
  deletingIds: Set<string>;
  images: ImageRecord[];
  isAdmin: boolean;
  loading: boolean;
  nextCursor: string | null;
}>();

const emit = defineEmits<{
  copy: [text: string];
  delete: [id: string, hard: boolean];
  loadMore: [];
  reload: [];
  update: [id: string, patch: UpdateImageRequest];
}>();

const filterMode = shallowRef<FilterMode>("all");
const search = shallowRef("");
const lightboxImage = shallowRef<ImageRecord | null>(null);
const deleteTarget = shallowRef<ImageRecord | null>(null);
const hardDelete = shallowRef(false);
const editingImage = shallowRef<ImageRecord | null>(null);
const editForm = reactive({ tagsText: "", blogRefCount: 0, altText: "" });

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase();
  return props.images.filter((img) => {
    if (filterMode.value === "public" && !img.isPublic) return false;
    if (filterMode.value === "private" && img.isPublic) return false;
    if (filterMode.value === "referenced" && (img.blogRefCount ?? 0) <= 0) return false;
    if (filterMode.value === "unreferenced" && (img.blogRefCount ?? 0) > 0) return false;
    if (!q) return true;
    return (
      img.displayName.toLowerCase().includes(q) ||
      (img.tags ?? []).some((t) => t.toLowerCase().includes(q))
    );
  });
});

function openEdit(img: ImageRecord) {
  editingImage.value = img;
  editForm.tagsText = (img.tags ?? []).join(", ");
  editForm.blogRefCount = img.blogRefCount ?? 0;
  editForm.altText = img.altText ?? "";
}

function submitEdit() {
  if (!editingImage.value) return;
  const tags = editForm.tagsText
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const patch: UpdateImageRequest = {
    altText: editForm.altText.trim() || null,
    tags,
  };
  if (props.isAdmin) {
    patch.blogRefCount = Math.max(0, Math.trunc(Number(editForm.blogRefCount) || 0));
  }
  emit("update", editingImage.value.id, patch);
  editingImage.value = null;
}

function openDeleteDialog(img: ImageRecord) {
  hardDelete.value = false;
  deleteTarget.value = img;
}

function closeDeleteDialog() {
  deleteTarget.value = null;
  hardDelete.value = false;
}

function confirmDelete() {
  if (!deleteTarget.value) return;
  emit("delete", deleteTarget.value.id, hardDelete.value);
  closeDeleteDialog();
}
</script>

<template>
  <section class="panel" aria-labelledby="images-title">
    <div class="panel__head">
      <div>
        <h2 id="images-title">图库管理</h2>
        <p class="panel__sub">共加载 {{ images.length }} 张 · 筛选后 {{ filtered.length }} 张</p>
      </div>
      <div class="toolbar">
        <button type="button" @click="emit('reload')">刷新</button>
        <button :disabled="!nextCursor || loading" type="button" @click="emit('loadMore')">
          {{ loading ? "加载中..." : "加载更多" }}
        </button>
      </div>
    </div>

    <div class="toolbar">
      <input
        v-model="search"
        type="search"
        placeholder="按文件名或标签搜索..."
        style="max-width: 260px"
      />
      <button
        v-for="[id, label] in [
          ['all', '全部'],
          ['public', '公开画廊'],
          ['private', '仅私密'],
          ['referenced', '博客已引用'],
          ['unreferenced', '未引用'],
        ] as Array<[FilterMode, string]>"
        :key="id"
        class="chip"
        :class="{ active: filterMode === id }"
        type="button"
        @click="filterMode = id"
      >
        {{ label }}
      </button>
    </div>

    <div v-if="loading && images.length === 0" class="empty">正在加载图库...</div>
    <div v-else-if="filtered.length === 0" class="empty">当前筛选条件下暂无图片</div>

    <div v-else class="masonry">
      <article v-for="img in filtered" :key="img.id" class="photo-card">
        <button class="photo-card__media" type="button" @click="lightboxImage = img">
          <img :src="getImageThumbUrl(img)" :alt="img.altText || img.displayName" loading="lazy" />
        </button>
        <div class="photo-card__body">
          <h3 class="photo-card__title">{{ img.displayName }}</h3>
          <div class="photo-card__meta">
            <span>{{ img.width }} × {{ img.height }}</span>
            <span>{{ formatBytes(img.sizeBytes) }}</span>
            <span
              v-if="formatSavings(img.sizeBytes, getImageWebpSize(img))"
              class="badge badge--success"
            >
              WebP {{ formatSavings(img.sizeBytes, getImageWebpSize(img)) }}
            </span>
          </div>
          <div class="toolbar">
            <span class="badge" :class="img.isPublic ? 'badge--accent' : ''">
              {{ img.isPublic ? "公开画廊" : "私密" }}
            </span>
            <span
              class="badge"
              :class="(img.blogRefCount ?? 0) > 0 ? 'badge--success' : 'badge--warn'"
            >
              {{ (img.blogRefCount ?? 0) > 0 ? `博客引用 ${img.blogRefCount}` : "未标记引用" }}
            </span>
            <span v-for="tag in img.tags ?? []" :key="tag" class="badge">#{{ tag }}</span>
          </div>
          <div class="photo-card__actions">
            <button type="button" @click="emit('copy', getImageDisplayUrl(img))">直链</button>
            <button
              type="button"
              @click="
                emit(
                  'copy',
                  buildMarkdownSnippet(img.altText || img.displayName, getImageDisplayUrl(img)),
                )
              "
            >
              MD
            </button>
            <button
              type="button"
              @click="
                emit(
                  'copy',
                  buildHtmlSnippet(img.altText || img.displayName, getImageDisplayUrl(img)),
                )
              "
            >
              HTML
            </button>
            <button type="button" @click="emit('update', img.id, { isPublic: !img.isPublic })">
              {{ img.isPublic ? "设为私密" : "公开" }}
            </button>
            <button type="button" @click="openEdit(img)">标签</button>
            <button
              class="danger"
              :disabled="deletingIds.has(img.id)"
              type="button"
              @click="openDeleteDialog(img)"
            >
              删除
            </button>
          </div>
        </div>
      </article>
    </div>

    <div
      v-if="lightboxImage"
      class="modal-backdrop"
      role="dialog"
      aria-modal="true"
      @click.self="lightboxImage = null"
    >
      <div class="lightbox-card">
        <div class="panel__head">
          <div>
            <strong>{{ lightboxImage.displayName }}</strong>
            <p class="panel__sub">
              {{ lightboxImage.width }} × {{ lightboxImage.height }} ·
              {{ formatBytes(lightboxImage.sizeBytes) }} · {{ formatDate(lightboxImage.createdAt) }}
            </p>
          </div>
          <button type="button" @click="lightboxImage = null">关闭</button>
        </div>
        <img
          :src="getImageDisplayUrl(lightboxImage)"
          :alt="lightboxImage.altText || lightboxImage.displayName"
        />
      </div>
    </div>

    <div
      v-if="editingImage"
      class="modal-backdrop"
      role="dialog"
      aria-modal="true"
      @click.self="editingImage = null"
    >
      <form class="modal-card" @submit.prevent="submitEdit">
        <h3 style="margin: 0">编辑标签与引用健康度</h3>
        <label>
          标签（逗号分隔）
          <input v-model="editForm.tagsText" type="text" placeholder="works, blog, cover" />
        </label>
        <label v-if="isAdmin">
          博客引用计数
          <input v-model.number="editForm.blogRefCount" type="number" min="0" />
        </label>
        <label>
          替代说明（Alt）
          <input v-model="editForm.altText" type="text" placeholder="图片描述" />
        </label>
        <div class="toolbar">
          <button class="primary" type="submit">保存</button>
          <button type="button" @click="editingImage = null">取消</button>
        </div>
      </form>
    </div>

    <div
      v-if="deleteTarget"
      class="modal-backdrop"
      role="dialog"
      aria-modal="true"
      @click.self="closeDeleteDialog"
    >
      <div class="modal-card">
        <h3 style="margin: 0">确认删除图片</h3>
        <p class="panel__sub">{{ deleteTarget.displayName }}</p>
        <label class="toolbar" style="cursor: pointer">
          <input v-model="hardDelete" type="checkbox" />
          <span>彻底硬删（引用数归零时同步回收磁盘文件，不影响其他共享哈希记录）</span>
        </label>
        <div class="toolbar">
          <button class="danger" type="button" @click="confirmDelete">
            {{ hardDelete ? "永久删除" : "软删除" }}
          </button>
          <button type="button" @click="closeDeleteDialog">取消</button>
        </div>
      </div>
    </div>
  </section>
</template>
