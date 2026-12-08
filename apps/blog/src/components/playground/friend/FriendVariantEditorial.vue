<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from "vue";
import FriendAvatar from "./FriendAvatar.vue";
import {
  filterFriendItems,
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
const visibleItems = computed(() =>
  filterFriendItems(props.allItems, props.searchQuery, statusFilter.value),
);

const onlineCount = computed(() => props.allItems.filter((item) => !item.offline).length);
const offlineCount = computed(() => props.allItems.filter((item) => item.offline).length);

const focusedIndex = shallowRef<number>(0);
const hoveringList = shallowRef(false);

watch(
  visibleItems,
  (list) => {
    if (list.length === 0) {
      focusedIndex.value = -1;
    } else if (focusedIndex.value < 0 || focusedIndex.value >= list.length) {
      focusedIndex.value = 0;
    }
  },
  { immediate: true },
);

const activeItem = computed(
  () => visibleItems.value[focusedIndex.value] ?? visibleItems.value[0] ?? null,
);

function setFocus(index: number) {
  focusedIndex.value = index;
}

function visitRandom() {
  const pool = visibleItems.value.filter((item) => !item.offline && item.safeHref);
  const target = pool[Math.floor(Math.random() * pool.length)];
  if (target?.safeHref) {
    window.open(target.safeHref, "_blank", "noopener,noreferrer");
  }
}

function isEditable(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable)
  );
}

function isInteractiveElement(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'a, button, summary, input, textarea, select, [role="button"], [role="tab"], [role="link"]',
    ),
  );
}

function onTableFocusOut(event: FocusEvent) {
  const container = event.currentTarget as HTMLElement | null;
  const nextTarget = event.relatedTarget as Node | null;
  if (!container || !nextTarget || !container.contains(nextTarget)) {
    hoveringList.value = false;
  }
}

function onKeydown(event: KeyboardEvent) {
  if (
    event.isComposing ||
    props.modalOpen ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    isEditable(event.target)
  ) {
    return;
  }
  const count = visibleItems.value.length;
  if (count === 0) return;

  if (event.key === "ArrowDown") {
    event.preventDefault();
    hoveringList.value = true;
    focusedIndex.value = (focusedIndex.value + 1) % count;
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    hoveringList.value = true;
    focusedIndex.value = (focusedIndex.value - 1 + count) % count;
  } else if (event.key === "Enter" && hoveringList.value) {
    if (isInteractiveElement(event.target) || isInteractiveElement(document.activeElement)) {
      return;
    }
    const current = activeItem.value;
    if (current?.safeHref) {
      event.preventDefault();
      window.open(current.safeHref, "_blank", "noopener,noreferrer");
    }
  }
}

onMounted(() => window.addEventListener("keydown", onKeydown));
onBeforeUnmount(() => window.removeEventListener("keydown", onKeydown));
</script>

<template>
  <section class="ed" aria-label="瑞士精密目录友链视图">
    <header class="ed__hero">
      <div class="ed__hero-left">
        <p class="ed__eyebrow">02 · EDITORIAL DIRECTORY</p>
        <h1 class="ed__title">邻站档案</h1>
      </div>

      <div class="ed__hero-right">
        <div class="ed__stats" aria-label="友链统计">
          <span><strong>{{ String(props.allItems.length).padStart(2, "0") }}</strong> TOTAL</span>
          <span><strong>{{ String(onlineCount).padStart(2, "0") }}</strong> ONLINE</span>
          <span><strong>{{ String(offlineCount).padStart(2, "0") }}</strong> OFFLINE</span>
        </div>

        <div class="ed__controls">
          <div class="ed__filters" role="group" aria-label="连通状态筛选">
            <button
              type="button"
              :class="{ 'is-active': statusFilter === 'all' }"
              @click="statusFilter = 'all'"
            >
              全部
            </button>
            <button
              type="button"
              :class="{ 'is-active': statusFilter === 'online' }"
              @click="statusFilter = 'online'"
            >
              正常
            </button>
            <button
              type="button"
              :class="{ 'is-active': statusFilter === 'offline' }"
              @click="statusFilter = 'offline'"
            >
              失联
            </button>
          </div>
          <button type="button" class="ed__random" @click="visitRandom">随机前往 ↗</button>
        </div>
      </div>
    </header>

    <div class="ed__layout">
      <div
        class="ed__table-wrap"
        @mouseleave="hoveringList = false"
        @focusout="onTableFocusOut"
      >
        <div class="ed__col-head" aria-hidden="true">
          <span>NO.</span>
          <span>SITE</span>
          <span>NOTE</span>
          <span>DOMAIN</span>
          <span />
        </div>

        <ul
          v-if="visibleItems.length > 0"
          class="ed__list"
          :class="{ 'is-focusing': hoveringList }"
        >
          <li
            v-for="(item, idx) in visibleItems"
            :key="item.id"
            class="ed__item"
            :class="{
              'is-active': focusedIndex === idx,
              'is-offline': item.offline,
            }"
          >
            <a
              v-if="item.safeHref"
              :href="item.safeHref"
              target="_blank"
              rel="noopener noreferrer"
              class="ed__row"
              @mouseenter="
                hoveringList = true;
                setFocus(idx);
              "
              @focus="
                hoveringList = true;
                setFocus(idx);
              "
            >
              <span class="ed__index">{{ item.indexLabel }}</span>
              <span class="ed__site">
                <FriendAvatar
                  :src="item.avatar"
                  :name="item.name"
                  :initials="item.initials"
                  size="sm"
                  shape="squircle"
                  :offline="item.offline"
                />
                <span class="ed__site-name">
                  {{ item.name }}
                  <em v-if="item.offline" class="ed__offline-pill">失联</em>
                </span>
              </span>
              <span class="ed__note">{{ item.descr }}</span>
              <span class="ed__domain">{{ item.domain }}</span>
              <span class="ed__arrow" aria-hidden="true">↗</span>
            </a>
            <div v-else class="ed__row is-disabled">
              <span class="ed__index">{{ item.indexLabel }}</span>
              <span class="ed__site">
                <FriendAvatar
                  :src="item.avatar"
                  :name="item.name"
                  :initials="item.initials"
                  size="sm"
                  shape="squircle"
                  :offline="item.offline"
                />
                <span class="ed__site-name">{{ item.name }}</span>
              </span>
              <span class="ed__note">{{ item.descr }}</span>
              <span class="ed__domain">{{ item.domain }}</span>
              <span class="ed__arrow" aria-hidden="true">—</span>
            </div>
          </li>
        </ul>

        <div v-else class="ed__empty">
          <p>没有符合筛选条件的友链条目。</p>
          <button type="button" @click="statusFilter = 'all'">重置状态筛选</button>
        </div>
      </div>

      <!-- Pinned Glass Preview Dossier (Desktop) -->
      <aside class="ed__preview-col" aria-label="当前条目悬浮预览">
        <div v-if="activeItem" class="ed__preview-card">
          <div class="ed__preview-top">
            <span class="ed__preview-code">ENTRY {{ activeItem.indexLabel }}</span>
            <span class="ed__preview-status" :class="{ 'is-offline': activeItem.offline }">
              <i aria-hidden="true" />
              {{ activeItem.offline ? "OFFLINE" : "ACTIVE" }}
            </span>
          </div>

          <div class="ed__preview-avatar">
            <FriendAvatar
              :src="activeItem.avatar"
              :name="activeItem.name"
              :initials="activeItem.initials"
              size="xl"
              shape="squircle"
              :offline="activeItem.offline"
            />
          </div>

          <h2 class="ed__preview-name">{{ activeItem.name }}</h2>
          <p class="ed__preview-domain">{{ activeItem.domain }}</p>
          <p class="ed__preview-descr">{{ activeItem.descr }}</p>

          <div class="ed__preview-foot">
            <a
              v-if="activeItem.safeHref"
              :href="activeItem.safeHref"
              target="_blank"
              rel="noopener noreferrer"
              class="ed__preview-visit"
            >
              前往站点 ↗
            </a>
            <span class="ed__preview-kbd">↑ / ↓ 浏览 · Enter 打开</span>
          </div>
        </div>

        <button type="button" class="ed__apply-card" @click="emit('openApply')">
          <span>
            <small>SUBMIT SITE</small>
            <strong>申请收录你的博客</strong>
          </span>
          <span aria-hidden="true">+</span>
        </button>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.ed {
  width: 100%;
  max-width: 1320px;
  margin: 0 auto;
}

.ed__hero {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  padding-bottom: 28px;
  border-bottom: 1px solid var(--fp-border-strong);
}

.ed__eyebrow {
  margin: 0;
  font-size: 11px;
  letter-spacing: 0.22em;
  color: var(--accent);
}

.ed__title {
  margin: 10px 0 0;
  font-size: clamp(34px, 4.4vw, 56px);
  font-weight: 300;
  letter-spacing: -0.04em;
  line-height: 1.04;
  color: var(--stage-fg);
}

.ed__hero-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 14px;
}

.ed__stats {
  display: flex;
  align-items: center;
  gap: 20px;
  font-size: 11px;
  letter-spacing: 0.14em;
  color: var(--stage-hint);
  font-variant-numeric: tabular-nums;
}

.ed__stats strong {
  font-size: 15px;
  font-weight: 500;
  color: var(--stage-fg);
  margin-right: 4px;
}

.ed__controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.ed__filters {
  display: inline-flex;
  padding: 3px;
  border: 1px solid var(--fp-border);
  border-radius: 999px;
  background: var(--fp-surface-subtle);
}

.ed__filters button {
  height: 30px;
  padding: 0 13px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--stage-hint);
  font-size: 12px;
  cursor: pointer;
  transition:
    background 160ms ease,
    color 160ms ease;
}

.ed__filters button.is-active {
  background: var(--fp-pill-active-bg);
  color: var(--fp-pill-active-fg);
}

.ed__random {
  height: 36px;
  padding: 0 14px;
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

.ed__random:hover {
  border-color: var(--fp-border-strong);
  color: var(--stage-fg);
}

.ed__layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 316px;
  gap: 36px;
  align-items: start;
  margin-top: 8px;
}

.ed__table-wrap {
  min-width: 0;
}

.ed__col-head {
  display: grid;
  grid-template-columns: 46px minmax(180px, 1.15fr) minmax(0, 1.55fr) minmax(130px, auto) 24px;
  gap: 16px;
  padding: 14px 14px 12px;
  font-size: 10px;
  letter-spacing: 0.18em;
  color: var(--stage-hint);
  border-bottom: 1px solid var(--fp-border);
}

.ed__list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.ed__item {
  border-bottom: 1px solid var(--fp-border);
  transition: opacity 220ms ease;
}

.ed__list.is-focusing .ed__item {
  opacity: 0.42;
}

.ed__list.is-focusing .ed__item.is-active,
.ed__list.is-focusing .ed__item:hover {
  opacity: 1;
}

.ed__row {
  position: relative;
  display: grid;
  grid-template-columns: 46px minmax(180px, 1.15fr) minmax(0, 1.55fr) minmax(130px, auto) 24px;
  gap: 16px;
  align-items: center;
  padding: 15px 14px;
  border-radius: 10px;
  transition: background 180ms ease;
}

.ed__row::before {
  content: "";
  position: absolute;
  left: 0;
  top: 12px;
  bottom: 12px;
  width: 2px;
  border-radius: 2px;
  background: var(--accent);
  opacity: 0;
  transform: scaleY(0.4);
  transition:
    opacity 180ms ease,
    transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.ed__item.is-active .ed__row,
.ed__row:hover,
.ed__row:focus-visible {
  background: var(--fp-row-hover);
  outline: none;
}

.ed__item.is-active .ed__row::before,
.ed__row:hover::before,
.ed__row:focus-visible::before {
  opacity: 1;
  transform: scaleY(1);
}

.ed__index {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--stage-hint);
}

.ed__site {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.ed__site-name {
  font-size: 15px;
  font-weight: 500;
  color: var(--stage-fg);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ed__offline-pill {
  font-style: normal;
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--fp-amber) 45%, transparent);
  font-size: 10px;
  color: var(--fp-amber);
}

.ed__note {
  font-size: 13px;
  color: var(--stage-hint);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ed__domain {
  justify-self: end;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid var(--fp-border);
  background: var(--fp-surface-subtle);
  font-size: 11.5px;
  color: var(--stage-hint-strong);
  max-width: 185px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ed__arrow {
  justify-self: end;
  font-size: 14px;
  color: var(--stage-hint);
  transition:
    transform 200ms cubic-bezier(0.22, 1, 0.36, 1),
    color 180ms ease;
}

.ed__item.is-active .ed__arrow,
.ed__row:hover .ed__arrow {
  transform: translate(3px, -3px);
  color: var(--accent);
}

.ed__empty {
  padding: 48px 16px;
  text-align: center;
  color: var(--stage-hint);
}

.ed__empty button {
  margin-top: 12px;
  padding: 8px 16px;
  border: 1px solid var(--fp-border-strong);
  border-radius: 999px;
  background: transparent;
  color: var(--stage-fg);
  cursor: pointer;
}

/* Sticky Dossier Preview */
.ed__preview-col {
  position: sticky;
  top: 96px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ed__preview-card {
  padding: 24px;
  border: 1px solid var(--fp-border);
  border-radius: 22px;
  background: var(--fp-glass);
  backdrop-filter: blur(24px);
  box-shadow: var(--fp-shadow);
}

.ed__preview-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10.5px;
  letter-spacing: 0.16em;
  color: var(--stage-hint);
}

.ed__preview-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ed__preview-status i {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--fp-online);
}

.ed__preview-status.is-offline i {
  background: var(--fp-amber);
}

.ed__preview-avatar {
  margin-top: 22px;
}

.ed__preview-name {
  margin: 18px 0 0;
  font-size: 21px;
  font-weight: 500;
  color: var(--stage-fg);
  line-height: 1.25;
  overflow-wrap: anywhere;
}

.ed__preview-domain {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--accent);
  overflow-wrap: anywhere;
}

.ed__preview-descr {
  margin: 16px 0 0;
  padding-top: 16px;
  border-top: 1px solid var(--fp-border);
  font-size: 13.5px;
  line-height: 1.75;
  color: var(--stage-hint-strong);
  min-height: 64px;
}

.ed__preview-foot {
  margin-top: 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ed__preview-visit {
  height: 40px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  background: var(--fp-pill-active-bg);
  color: var(--fp-pill-active-fg);
  font-size: 13px;
  font-weight: 500;
  transition: opacity 180ms ease;
}

.ed__preview-visit:hover {
  opacity: 0.9;
}

.ed__preview-kbd {
  text-align: center;
  font-size: 11px;
  letter-spacing: 0.08em;
  color: var(--stage-hint);
}

.ed__apply-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 20px;
  border: 1px dashed var(--fp-border-strong);
  border-radius: 18px;
  background: var(--fp-surface-subtle);
  color: var(--stage-fg);
  text-align: left;
  cursor: pointer;
  transition:
    border-color 180ms ease,
    background 180ms ease;
}

.ed__apply-card:hover {
  border-style: solid;
  border-color: var(--accent);
  background: var(--fp-surface);
}

.ed__apply-card small {
  display: block;
  font-size: 10px;
  letter-spacing: 0.18em;
  color: var(--stage-hint);
}

.ed__apply-card strong {
  display: block;
  margin-top: 4px;
  font-size: 14px;
  font-weight: 500;
}

.ed__apply-card > span:last-child {
  font-size: 20px;
  color: var(--accent);
}

@media (max-width: 1100px) {
  .ed__layout {
    grid-template-columns: 1fr;
  }

  .ed__preview-col {
    display: none;
  }
}

@media (max-width: 760px) {
  .ed__hero {
    flex-direction: column;
    align-items: flex-start;
    gap: 16px;
  }

  .ed__hero-right {
    align-items: flex-start;
    width: 100%;
  }

  .ed__col-head {
    display: none;
  }

  .ed__row {
    grid-template-columns: 32px minmax(0, 1fr) 20px;
    grid-template-areas:
      "idx site arrow"
      "idx note arrow"
      "idx domain arrow";
    gap: 6px 10px;
    padding: 14px 8px;
  }

  .ed__index {
    grid-area: idx;
    align-self: start;
    padding-top: 8px;
  }

  .ed__site {
    grid-area: site;
  }

  .ed__note {
    grid-area: note;
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    line-height: 1.55;
  }

  .ed__domain {
    grid-area: domain;
    justify-self: start;
    margin-top: 2px;
  }

  .ed__arrow {
    grid-area: arrow;
    align-self: center;
  }

  .ed__list.is-focusing .ed__item {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ed__item,
  .ed__row,
  .ed__row::before,
  .ed__arrow {
    transition: none;
  }
}
</style>
