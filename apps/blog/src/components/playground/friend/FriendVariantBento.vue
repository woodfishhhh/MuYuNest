<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef } from "vue";
import FriendAvatar from "./FriendAvatar.vue";
import {
  filterFriendItems,
  SITE_EXCHANGE_FIELDS,
  type FriendStatusFilter,
  type NormalizedFriendItem,
} from "./friend-playground-model";

const props = defineProps<{
  items: readonly NormalizedFriendItem[];
  allItems: readonly NormalizedFriendItem[];
  searchQuery: string;
  modalOpen?: boolean;
}>();

const emit = defineEmits<{
  openApply: [];
}>();

const statusFilter = shallowRef<FriendStatusFilter>("all");
const classFilter = shallowRef<string>("all");
const copiedKey = shallowRef<string>("");
let copyTimer: ReturnType<typeof setTimeout> | null = null;

const distinctClasses = computed(() => {
  const set = new Set(props.allItems.map((item) => item.className).filter(Boolean));
  return Array.from(set);
});

const visibleItems = computed(() =>
  filterFriendItems(props.allItems, props.searchQuery, statusFilter.value, classFilter.value),
);

const onlineCount = computed(() => props.allItems.filter((item) => !item.offline).length);
const offlineCount = computed(() => props.allItems.filter((item) => item.offline).length);

const showFeaturedPair = computed(
  () =>
    statusFilter.value !== "offline" &&
    props.searchQuery.trim().length === 0 &&
    visibleItems.value.length >= 4,
);

const featuredItems = computed(() =>
  showFeaturedPair.value ? visibleItems.value.slice(0, 2) : [],
);
const regularItems = computed(() =>
  showFeaturedPair.value ? visibleItems.value.slice(2) : visibleItems.value,
);

function onCardPointerMove(event: PointerEvent) {
  if (event.pointerType === "touch") return;
  const el = event.currentTarget as HTMLElement | null;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / Math.max(rect.width, 1)) * 100;
  const y = ((event.clientY - rect.top) / Math.max(rect.height, 1)) * 100;
  el.style.setProperty("--mx", `${x.toFixed(1)}%`);
  el.style.setProperty("--my", `${y.toFixed(1)}%`);
}

function onCardPointerLeave(event: PointerEvent) {
  const el = event.currentTarget as HTMLElement | null;
  if (!el) return;
  el.style.removeProperty("--mx");
  el.style.removeProperty("--my");
}

function visitRandom() {
  const pool = visibleItems.value.filter((item) => !item.offline && item.safeHref);
  const target = pool[Math.floor(Math.random() * pool.length)];
  if (target?.safeHref) {
    window.open(target.safeHref, "_blank", "noopener,noreferrer");
  }
}

async function copyField(key: string, value: string) {
  try {
    await navigator.clipboard.writeText(value);
    copiedKey.value = key;
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copiedKey.value = "";
    }, 1600);
  } catch {
    copiedKey.value = "";
  }
}

onBeforeUnmount(() => {
  if (copyTimer) clearTimeout(copyTimer);
});
</script>

<template>
  <section class="bento" aria-label="触感毛玻璃名片 Bento 友链视图">
    <header class="bento__head">
      <div>
        <p class="bento__eyebrow">03 · TACTILE GLASS BENTO</p>
        <h1 class="bento__title">玻璃名片</h1>
      </div>

      <div class="bento__bar">
        <div class="bento__pills" role="group" aria-label="状态筛选">
          <button
            type="button"
            :class="{ 'is-active': statusFilter === 'all' }"
            @click="statusFilter = 'all'"
          >
            全部 <span>{{ props.allItems.length }}</span>
          </button>
          <button
            type="button"
            :class="{ 'is-active': statusFilter === 'online' }"
            @click="statusFilter = 'online'"
          >
            正常连通 <span>{{ onlineCount }}</span>
          </button>
          <button
            type="button"
            :class="{ 'is-active': statusFilter === 'offline' }"
            @click="statusFilter = 'offline'"
          >
            失联坐标 <span>{{ offlineCount }}</span>
          </button>
        </div>

        <div v-if="distinctClasses.length > 1" class="bento__pills" role="group" aria-label="分组筛选">
          <button
            type="button"
            :class="{ 'is-active': classFilter === 'all' }"
            @click="classFilter = 'all'"
          >
            全部分组
          </button>
          <button
            v-for="cls in distinctClasses"
            :key="cls"
            type="button"
            :class="{ 'is-active': classFilter === cls }"
            @click="classFilter = cls"
          >
            {{ cls }}
          </button>
        </div>

        <button type="button" class="bento__random" @click="visitRandom">随机前往 ↗</button>
      </div>
    </header>

    <div v-if="visibleItems.length > 0" class="bento__grid">
      <!-- First row: 2 Featured Bento Cards -->
      <template v-for="item in featuredItems" :key="`feat-${item.id}`">
        <a
          v-if="item.safeHref"
          :href="item.safeHref"
          target="_blank"
          rel="noopener noreferrer"
          class="bento__card bento__card--feature"
          @pointermove="onCardPointerMove"
          @pointerleave="onCardPointerLeave"
        >
          <div class="bento__card-top">
            <span class="bento__badge">FEATURED · {{ item.indexLabel }}</span>
            <span class="bento__arrow" aria-hidden="true">↗</span>
          </div>

          <div class="bento__feature-body">
            <FriendAvatar
              :src="item.avatar"
              :name="item.name"
              :initials="item.initials"
              size="lg"
              shape="squircle"
              :offline="item.offline"
            />
            <div class="bento__meta">
              <h2 class="bento__name bento__name--lg">{{ item.name }}</h2>
              <p class="bento__domain">{{ item.domain }}</p>
              <p class="bento__descr bento__descr--lg">{{ item.descr }}</p>
            </div>
          </div>
        </a>
      </template>

      <!-- Regular 3-column Bento Cards -->
      <template v-for="item in regularItems" :key="item.id">
        <a
          v-if="item.safeHref"
          :href="item.safeHref"
          target="_blank"
          rel="noopener noreferrer"
          class="bento__card"
          :class="{ 'is-offline': item.offline }"
          @pointermove="onCardPointerMove"
          @pointerleave="onCardPointerLeave"
        >
          <div class="bento__row-head">
            <FriendAvatar
              :src="item.avatar"
              :name="item.name"
              :initials="item.initials"
              size="md"
              shape="squircle"
              :offline="item.offline"
            />
            <div class="bento__meta">
              <div class="bento__name-row">
                <h2 class="bento__name">{{ item.name }}</h2>
                <span v-if="item.offline" class="bento__offline-tag">失联</span>
              </div>
              <p class="bento__domain">{{ item.domain }}</p>
            </div>
            <span class="bento__arrow" aria-hidden="true">↗</span>
          </div>
          <p class="bento__descr">{{ item.descr }}</p>
        </a>
      </template>

      <!-- Matching Site Exchange Info Card -->
      <article
        class="bento__card bento__card--exchange"
        @pointermove="onCardPointerMove"
        @pointerleave="onCardPointerLeave"
      >
        <div class="bento__exchange-head">
          <div>
            <span class="bento__badge">THIS SITE · 本站信息卡</span>
            <h2 class="bento__name bento__name--lg">与木鱼交换友链</h2>
          </div>
          <button type="button" class="bento__apply-btn" @click="emit('openApply')">
            提交站点 ↗
          </button>
        </div>

        <div class="bento__exchange-grid">
          <button
            v-for="field in SITE_EXCHANGE_FIELDS"
            :key="field.key"
            type="button"
            class="bento__copy-tile"
            @click="copyField(field.key, field.value)"
          >
            <span class="bento__copy-label">
              {{ field.label }}
              <em>{{ copiedKey === field.key ? "已复制" : "点击复制" }}</em>
            </span>
            <span class="bento__copy-val">{{ field.value }}</span>
          </button>
        </div>
      </article>
    </div>

    <div v-else class="bento__empty">
      <p>当前筛选条件下暂无匹配友链。</p>
      <button
        type="button"
        @click="
          statusFilter = 'all';
          classFilter = 'all';
        "
      >
        显示全部友链
      </button>
    </div>
  </section>
</template>

<style scoped>
.bento {
  width: 100%;
  max-width: 1320px;
  margin: 0 auto;
}

.bento__head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
  margin-bottom: 28px;
}

.bento__eyebrow {
  margin: 0;
  font-size: 11px;
  letter-spacing: 0.22em;
  color: var(--accent);
}

.bento__title {
  margin: 8px 0 0;
  font-size: clamp(32px, 4vw, 48px);
  font-weight: 300;
  letter-spacing: -0.03em;
  line-height: 1.06;
  color: var(--stage-fg);
}

.bento__bar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.bento__pills {
  display: inline-flex;
  padding: 3px;
  border: 1px solid var(--fp-border);
  border-radius: 999px;
  background: var(--fp-surface-subtle);
}

.bento__pills button {
  height: 32px;
  padding: 0 13px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--stage-hint);
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  transition:
    background 160ms ease,
    color 160ms ease;
}

.bento__pills button span {
  font-size: 11px;
  opacity: 0.72;
  font-variant-numeric: tabular-nums;
}

.bento__pills button.is-active {
  background: var(--fp-pill-active-bg);
  color: var(--fp-pill-active-fg);
}

.bento__random {
  height: 38px;
  padding: 0 15px;
  border: 1px solid var(--fp-border);
  border-radius: 999px;
  background: var(--fp-surface-subtle);
  color: var(--stage-hint-strong);
  font-size: 12px;
  cursor: pointer;
  transition:
    border-color 160ms ease,
    color 160ms ease;
}

.bento__random:hover {
  border-color: var(--fp-border-strong);
  color: var(--stage-fg);
}

.bento__grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 16px;
}

.bento__card {
  position: relative;
  grid-column: span 2;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 16px;
  padding: 20px;
  border: 1px solid var(--fp-border);
  border-radius: 20px;
  background: var(--fp-glass);
  backdrop-filter: blur(22px);
  box-shadow: var(--fp-shadow);
  overflow: hidden;
  isolation: isolate;
  transition:
    border-color 220ms ease,
    transform 240ms cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 240ms ease;
}

/* Pointer-tracking subtle specular highlight (pure CSS vars, zero reflow) */
.bento__card::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 0;
  border-radius: inherit;
  background: radial-gradient(
    260px circle at var(--mx, 50%) var(--my, 0%),
    var(--fp-specular),
    transparent 70%
  );
  opacity: 0;
  pointer-events: none;
  transition: opacity 220ms ease;
}

.bento__card::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 0;
  border-radius: inherit;
  box-shadow: inset 0 1px 0 var(--fp-edge-highlight);
  pointer-events: none;
}

.bento__card > * {
  position: relative;
  z-index: 1;
}

.bento__card:hover,
.bento__card:focus-visible {
  border-color: var(--fp-border-strong);
  transform: translateY(-2px);
  box-shadow: var(--fp-shadow-hover);
  outline: none;
}

.bento__card:hover::before {
  opacity: 1;
}

.bento__card.is-offline {
  opacity: 0.78;
}

.bento__card--feature {
  grid-column: span 3;
  padding: 24px 26px;
  gap: 20px;
  border-radius: 24px;
}

.bento__card--exchange {
  grid-column: span 6;
  padding: 24px 26px;
  border-radius: 24px;
}

.bento__card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.bento__badge {
  font-size: 10.5px;
  letter-spacing: 0.16em;
  color: var(--accent);
}

.bento__feature-body {
  display: flex;
  align-items: flex-start;
  gap: 18px;
}

.bento__row-head {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.bento__meta {
  min-width: 0;
  flex: 1;
}

.bento__name-row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.bento__name {
  margin: 0;
  font-size: 16px;
  font-weight: 500;
  line-height: 1.3;
  color: var(--stage-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bento__name--lg {
  font-size: 20px;
  margin-top: 4px;
}

.bento__offline-tag {
  flex-shrink: 0;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--fp-amber) 45%, transparent);
  font-size: 10px;
  color: var(--fp-amber);
}

.bento__domain {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--stage-hint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bento__arrow {
  flex-shrink: 0;
  align-self: flex-start;
  font-size: 14px;
  color: var(--stage-hint);
  transition:
    transform 200ms cubic-bezier(0.22, 1, 0.36, 1),
    color 180ms ease;
}

.bento__card:hover .bento__arrow {
  transform: translate(3px, -3px);
  color: var(--accent);
}

.bento__descr {
  margin: 0;
  font-size: 13px;
  line-height: 1.65;
  color: var(--stage-hint-strong);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.bento__descr--lg {
  margin-top: 10px;
  font-size: 14px;
  -webkit-line-clamp: 3;
}

/* Exchange Info Card */
.bento__exchange-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.bento__apply-btn {
  height: 38px;
  padding: 0 18px;
  border: 1px solid var(--fp-pill-active-bg);
  border-radius: 999px;
  background: var(--fp-pill-active-bg);
  color: var(--fp-pill-active-fg);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: opacity 180ms ease;
}

.bento__apply-btn:hover {
  opacity: 0.9;
}

.bento__exchange-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.bento__copy-tile {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border: 1px solid var(--fp-border);
  border-radius: 14px;
  background: var(--fp-surface-subtle);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 160ms ease,
    background 160ms ease;
}

.bento__copy-tile:hover {
  border-color: var(--accent);
  background: var(--fp-surface);
}

.bento__copy-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: var(--stage-hint);
}

.bento__copy-label em {
  font-style: normal;
  color: var(--accent);
}

.bento__copy-val {
  font-size: 12.5px;
  color: var(--stage-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bento__empty {
  padding: 64px 16px;
  text-align: center;
  color: var(--stage-hint);
}

.bento__empty button {
  margin-top: 14px;
  padding: 8px 18px;
  border: 1px solid var(--fp-border-strong);
  border-radius: 999px;
  background: transparent;
  color: var(--stage-fg);
  cursor: pointer;
}

@media (max-width: 1024px) {
  .bento__card {
    grid-column: span 3;
  }

  .bento__card--feature,
  .bento__card--exchange {
    grid-column: span 6;
  }

  .bento__exchange-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .bento__grid {
    grid-template-columns: 1fr;
  }

  .bento__card,
  .bento__card--feature,
  .bento__card--exchange {
    grid-column: span 1;
    padding: 18px;
    border-radius: 18px;
  }

  .bento__feature-body {
    flex-direction: column;
    gap: 14px;
  }

  .bento__exchange-grid {
    grid-template-columns: 1fr;
  }
}

@media (pointer: coarse), (prefers-reduced-motion: reduce) {
  .bento__card,
  .bento__card::before,
  .bento__arrow {
    transition: none;
    transform: none;
  }

  .bento__card::before {
    display: none;
  }
}
</style>
