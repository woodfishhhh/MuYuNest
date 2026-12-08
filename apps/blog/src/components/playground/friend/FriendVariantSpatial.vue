<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from "vue";
import FriendAvatar from "./FriendAvatar.vue";
import type { NormalizedFriendItem } from "./friend-playground-model";

const props = defineProps<{
  items: readonly NormalizedFriendItem[];
  allItems: readonly NormalizedFriendItem[];
  searchQuery: string;
  modalOpen?: boolean;
}>();

const emit = defineEmits<{
  openApply: [];
  "update:overlayOpen": [open: boolean];
}>();

const activeIndex = shallowRef(0);
const overviewOpen = shallowRef(false);
const copiedUrl = shallowRef(false);
const isCompact = shallowRef(false);

let copyTimer: ReturnType<typeof setTimeout> | null = null;
let suppressClickTimer: ReturnType<typeof setTimeout> | null = null;
let lastWheelTime = 0;
let activePointerId: number | null = null;
let dragStartX: number | null = null;
let dragCaptured = false;
let dragConsumed = false;
let suppressNextClick = false;
let stageCaptureEl: HTMLElement | null = null;
let windowDragCleanupAttached = false;

const DRAG_CAPTURE_DEADZONE_PX = 8;
const DRAG_STEP_THRESHOLD_PX = 48;

watch(
  overviewOpen,
  (open) => {
    emit("update:overlayOpen", open);
  },
  { immediate: true },
);

watch(
  () => props.items,
  (list) => {
    if (list.length === 0) {
      activeIndex.value = 0;
    } else if (activeIndex.value >= list.length) {
      activeIndex.value = 0;
    }
  },
  { immediate: true },
);

const total = computed(() => props.items.length);
const activeItem = computed(() => props.items[activeIndex.value] ?? null);

function step(delta: number) {
  if (total.value <= 1) return;
  activeIndex.value = (activeIndex.value + delta + total.value) % total.value;
  copiedUrl.value = false;
}

function jumpTo(index: number) {
  if (index < 0 || index >= total.value) return;
  activeIndex.value = index;
  copiedUrl.value = false;
}

function jumpRandom() {
  if (total.value <= 1) return;
  let next = activeIndex.value;
  while (next === activeIndex.value) {
    next = Math.floor(Math.random() * total.value);
  }
  jumpTo(next);
}

function signedOffset(index: number): number {
  const n = total.value;
  if (n <= 1) return 0;
  let diff = index - activeIndex.value;
  if (n >= 5) {
    const half = Math.floor(n / 2);
    if (diff > half) diff -= n;
    if (diff < -half) diff += n;
  }
  return diff;
}

const deckCards = computed(() => {
  return props.items
    .map((item, idx) => ({ item, idx, offset: signedOffset(idx) }))
    .filter((entry) => Math.abs(entry.offset) <= 3);
});

function cardTransformStyle(offset: number): Record<string, string> {
  const abs = Math.abs(offset);
  const sign = Math.sign(offset);
  const compact = isCompact.value;

  const txMap = compact ? [0, 178, 304, 390] : [0, 292, 502, 650];
  const tzMap = compact ? [0, -90, -180, -250] : [0, -118, -238, -340];
  const rotMap = compact ? [0, 22, 34, 42] : [0, 24, 38, 46];
  const scaleMap = [1, 0.88, 0.76, 0.66];
  const opacityMap = [1, 0.72, 0.36, 0.12];

  const tx = sign * (txMap[abs] ?? 680);
  const tz = tzMap[abs] ?? -360;
  const ry = -sign * (rotMap[abs] ?? 48);
  const sc = scaleMap[abs] ?? 0.62;
  const op = opacityMap[abs] ?? 0;

  return {
    transform: `translate3d(${tx}px, 0, ${tz}px) rotateY(${ry}deg) scale(${sc})`,
    opacity: String(op),
    zIndex: String(20 - abs * 4),
  };
}

function onWheel(event: WheelEvent) {
  if (overviewOpen.value || props.modalOpen || total.value <= 1) return;
  const primaryDelta =
    Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  if (Math.abs(primaryDelta) < 12) return;
  event.preventDefault();
  const now = Date.now();
  if (now - lastWheelTime < 240) return;
  lastWheelTime = now;
  step(primaryDelta > 0 ? 1 : -1);
}

function clearSuppressClickTimer() {
  if (suppressClickTimer) {
    clearTimeout(suppressClickTimer);
    suppressClickTimer = null;
  }
}

function onWindowPointerEnd(event: PointerEvent) {
  resetDragState(event);
}

function attachWindowDragCleanup() {
  if (windowDragCleanupAttached || typeof window === "undefined") return;
  windowDragCleanupAttached = true;
  window.addEventListener("pointerup", onWindowPointerEnd);
  window.addEventListener("pointercancel", onWindowPointerEnd);
}

function detachWindowDragCleanup() {
  if (!windowDragCleanupAttached || typeof window === "undefined") return;
  windowDragCleanupAttached = false;
  window.removeEventListener("pointerup", onWindowPointerEnd);
  window.removeEventListener("pointercancel", onWindowPointerEnd);
}

function onPointerDown(event: PointerEvent) {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  if ((event.target as HTMLElement | null)?.closest("a, button")) return;
  clearSuppressClickTimer();
  activePointerId = event.pointerId;
  dragStartX = event.clientX;
  dragCaptured = false;
  dragConsumed = false;
  suppressNextClick = false;
  stageCaptureEl = event.currentTarget as HTMLElement | null;
  attachWindowDragCleanup();
}

function onPointerMove(event: PointerEvent) {
  if (activePointerId !== event.pointerId || dragStartX === null || dragConsumed) return;
  const dx = event.clientX - dragStartX;
  if (!dragCaptured && Math.abs(dx) >= DRAG_CAPTURE_DEADZONE_PX) {
    dragCaptured = true;
    const stage = (event.currentTarget as HTMLElement | null) ?? stageCaptureEl;
    if (stage?.setPointerCapture) {
      try {
        stage.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture may be unavailable in synthetic environments
      }
    }
  }
  if (Math.abs(dx) >= DRAG_STEP_THRESHOLD_PX) {
    dragConsumed = true;
    suppressNextClick = true;
    step(dx < 0 ? 1 : -1);
  }
}

function resetDragState(event?: PointerEvent) {
  if (event && activePointerId !== null && event.pointerId !== activePointerId) return;
  detachWindowDragCleanup();
  if (dragCaptured && activePointerId !== null) {
    const stage = stageCaptureEl ?? (event?.currentTarget as HTMLElement | null);
    if (stage?.releasePointerCapture) {
      try {
        if (stage.hasPointerCapture?.(activePointerId)) {
          stage.releasePointerCapture(activePointerId);
        }
      } catch {
        // Ignore release errors when capture was already lost
      }
    }
  }
  const hadConsumed = dragConsumed;
  activePointerId = null;
  dragStartX = null;
  dragCaptured = false;
  dragConsumed = false;
  stageCaptureEl = null;
  if (hadConsumed) {
    clearSuppressClickTimer();
    suppressClickTimer = setTimeout(() => {
      suppressNextClick = false;
      suppressClickTimer = null;
    }, 80);
  }
}

function onStageClickCapture(event: MouseEvent) {
  if (!suppressNextClick) return;
  suppressNextClick = false;
  clearSuppressClickTimer();
  event.preventDefault();
  event.stopPropagation();
}

function onSideCardClick(offset: number, idx: number) {
  if (offset === 0 || suppressNextClick) return;
  jumpTo(idx);
}

async function copyActiveLink() {
  if (!activeItem.value?.safeHref) return;
  try {
    await navigator.clipboard.writeText(activeItem.value.safeHref);
    copiedUrl.value = true;
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copiedUrl.value = false;
    }, 1600);
  } catch {
    copiedUrl.value = false;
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

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (overviewOpen.value) {
    if (event.key === "Escape") {
      event.preventDefault();
      overviewOpen.value = false;
    }
    return;
  }
  if (props.modalOpen || event.metaKey || event.ctrlKey || event.altKey || isEditable(event.target)) {
    return;
  }
  if (event.key === "ArrowRight") {
    event.preventDefault();
    step(1);
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    step(-1);
  }
}

function updateViewport() {
  isCompact.value = typeof window !== "undefined" && window.innerWidth < 760;
}

onMounted(() => {
  updateViewport();
  window.addEventListener("resize", updateViewport);
  window.addEventListener("keydown", onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener("resize", updateViewport);
  window.removeEventListener("keydown", onKeydown);
  detachWindowDragCleanup();
  if (copyTimer) clearTimeout(copyTimer);
  clearSuppressClickTimer();
  activePointerId = null;
  dragStartX = null;
  dragCaptured = false;
  dragConsumed = false;
  suppressNextClick = false;
  stageCaptureEl = null;
  emit("update:overlayOpen", false);
});
</script>

<template>
  <section class="deck" aria-label="3D 空间透视画廊友链视图">
    <header class="deck__head">
      <div>
        <p class="deck__eyebrow">04 · SPATIAL HORIZON DECK</p>
        <h1 class="deck__title">空间画廊</h1>
      </div>

      <div class="deck__toolbar">
        <span v-if="total > 0" class="deck__counter">
          <strong>{{ String(activeIndex + 1).padStart(2, "0") }}</strong> /
          {{ String(total).padStart(2, "0") }}
        </span>
        <button type="button" class="deck__tool-btn" @click="jumpRandom">随机聚焦</button>
        <button
          type="button"
          class="deck__tool-btn is-accent"
          @click="overviewOpen = true"
        >
          展开全览 ({{ total }})
        </button>
      </div>
    </header>

    <div
      v-if="total > 0"
      class="deck__stage"
      @wheel="onWheel"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="resetDragState"
      @pointercancel="resetDragState"
      @lostpointercapture="resetDragState"
      @click.capture="onStageClickCapture"
    >
      <div class="deck__horizon-glow" aria-hidden="true" />

      <button
        type="button"
        class="deck__nav deck__nav--prev"
        aria-label="上一张友链卡片"
        @click="step(-1)"
      >
        ←
      </button>

      <div class="deck__viewport">
        <article
          v-for="entry in deckCards"
          :key="entry.item.id"
          class="deck__card"
          :class="{
            'is-center': entry.offset === 0,
            'is-offline': entry.item.offline,
          }"
          :style="cardTransformStyle(entry.offset)"
          @click="onSideCardClick(entry.offset, entry.idx)"
        >
          <div class="deck__card-top">
            <span class="deck__card-idx">{{ entry.item.indexLabel }}</span>
            <span class="deck__card-status" :class="{ 'is-offline': entry.item.offline }">
              <i aria-hidden="true" />
              {{ entry.item.offline ? "失联坐标" : "在线" }}
            </span>
          </div>

          <div class="deck__card-avatar">
            <FriendAvatar
              :src="entry.item.avatar"
              :name="entry.item.name"
              :initials="entry.item.initials"
              size="xl"
              shape="squircle"
              :offline="entry.item.offline"
            />
          </div>

          <h2 class="deck__card-name">{{ entry.item.name }}</h2>
          <p class="deck__card-domain">{{ entry.item.domain }}</p>
          <p class="deck__card-descr">{{ entry.item.descr }}</p>

          <div class="deck__card-actions">
            <a
              v-if="entry.offset === 0 && entry.item.safeHref"
              :href="entry.item.safeHref"
              target="_blank"
              rel="noopener noreferrer"
              class="deck__visit"
            >
              访问站点 ↗
            </a>
            <button
              v-else-if="entry.offset !== 0"
              type="button"
              class="deck__visit is-ghost"
              @click.stop="jumpTo(entry.idx)"
            >
              切换至此卡片
            </button>
            <button
              v-if="entry.offset === 0"
              type="button"
              class="deck__copy"
              @click.stop="copyActiveLink"
            >
              {{ copiedUrl ? "已复制" : "复制" }}
            </button>
          </div>
        </article>
      </div>

      <button
        type="button"
        class="deck__nav deck__nav--next"
        aria-label="下一张友链卡片"
        @click="step(1)"
      >
        →
      </button>

      <p class="deck__gesture-hint">滚轮滑动 · 拖拽切换 · 点击两侧切焦 · 键盘 ← / →</p>
    </div>

    <div v-else class="deck__empty">
      <p>未检索到匹配的友链卡片。</p>
    </div>

    <!-- Minimalist Avatar Dot-Matrix Navigation Strip -->
    <nav v-if="total > 0" class="deck__matrix" aria-label="友链缩略导航点阵">
      <button
        v-for="(item, idx) in props.items"
        :key="item.id"
        type="button"
        class="deck__dot"
        :class="{
          'is-active': idx === activeIndex,
          'is-offline': item.offline,
        }"
        :title="`${item.indexLabel} · ${item.name}`"
        :aria-label="`跳转到 ${item.name}`"
        :aria-current="idx === activeIndex ? 'true' : undefined"
        @click="jumpTo(idx)"
      >
        <FriendAvatar
          :src="item.avatar"
          :name="item.name"
          :initials="item.initials"
          size="xs"
          shape="circle"
          :offline="item.offline"
        />
      </button>
      <button
        type="button"
        class="deck__dot-add"
        title="申请加入友链"
        aria-label="申请加入友链"
        @click="emit('openApply')"
      >
        +
      </button>
    </nav>

    <!-- Full Overview Drawer Modal -->
    <Transition name="deck-modal">
      <div
        v-if="overviewOpen"
        class="deck__modal"
        role="dialog"
        aria-modal="true"
        aria-label="全部友链全览"
      >
        <button
          type="button"
          class="deck__modal-backdrop"
          aria-label="关闭全览"
          @click="overviewOpen = false"
        />
        <div class="deck__modal-sheet">
          <header class="deck__modal-head">
            <div>
              <p class="deck__eyebrow">OVERVIEW · 全览矩阵</p>
              <h2>共 {{ total }} 个友链坐标</h2>
            </div>
            <button type="button" class="deck__tool-btn" @click="overviewOpen = false">
              关闭
            </button>
          </header>

          <div class="deck__modal-grid">
            <div
              v-for="(item, idx) in props.items"
              :key="`ov-${item.id}`"
              class="deck__modal-card"
              :class="{ 'is-active': idx === activeIndex, 'is-offline': item.offline }"
            >
              <button
                type="button"
                class="deck__modal-pick"
                @click="
                  jumpTo(idx);
                  overviewOpen = false;
                "
              >
                <FriendAvatar
                  :src="item.avatar"
                  :name="item.name"
                  :initials="item.initials"
                  size="sm"
                  shape="squircle"
                  :offline="item.offline"
                />
                <span class="deck__modal-meta">
                  <strong>{{ item.name }}</strong>
                  <small>{{ item.domain }}</small>
                </span>
              </button>
              <a
                v-if="item.safeHref"
                :href="item.safeHref"
                target="_blank"
                rel="noopener noreferrer"
                class="deck__modal-go"
                :aria-label="`访问 ${item.name}`"
              >
                ↗
              </a>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.deck {
  width: 100%;
  max-width: 1320px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.deck__head {
  width: 100%;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  flex-wrap: wrap;
}

.deck__eyebrow {
  margin: 0;
  font-size: 11px;
  letter-spacing: 0.22em;
  color: var(--accent);
}

.deck__title {
  margin: 8px 0 0;
  font-size: clamp(32px, 4vw, 48px);
  font-weight: 300;
  letter-spacing: -0.03em;
  line-height: 1.06;
  color: var(--stage-fg);
}

.deck__toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.deck__counter {
  padding-right: 6px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--stage-hint);
}

.deck__counter strong {
  font-size: 18px;
  font-weight: 500;
  color: var(--stage-fg);
}

.deck__tool-btn {
  height: 36px;
  padding: 0 15px;
  border: 1px solid var(--fp-border);
  border-radius: 999px;
  background: var(--fp-surface-subtle);
  color: var(--stage-hint-strong);
  font-size: 12px;
  cursor: pointer;
  transition:
    border-color 160ms ease,
    color 160ms ease,
    background 160ms ease;
}

.deck__tool-btn:hover {
  border-color: var(--fp-border-strong);
  color: var(--stage-fg);
}

.deck__tool-btn.is-accent {
  border-color: color-mix(in srgb, var(--accent) 42%, var(--fp-border));
  color: var(--accent);
}

.deck__stage {
  position: relative;
  width: 100%;
  height: 496px;
  margin-top: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  user-select: none;
  touch-action: pan-y;
}

.deck__horizon-glow {
  position: absolute;
  left: 50%;
  top: 52%;
  width: 560px;
  height: 320px;
  transform: translate(-50%, -50%);
  border-radius: 999px;
  background: radial-gradient(
    ellipse at center,
    color-mix(in srgb, var(--accent) 14%, transparent),
    transparent 68%
  );
  pointer-events: none;
}

.deck__viewport {
  position: relative;
  width: 100%;
  height: 100%;
  perspective: 1400px;
  transform-style: preserve-3d;
  pointer-events: none;
  display: flex;
  align-items: center;
  justify-content: center;
}

.deck__card {
  position: absolute;
  pointer-events: auto;
  width: min(376px, calc(100vw - 56px));
  min-height: 394px;
  padding: 26px 26px 24px;
  border: 1px solid var(--fp-border);
  border-radius: 26px;
  background: var(--fp-glass-strong);
  backdrop-filter: blur(26px);
  box-shadow: var(--fp-shadow-hover);
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  cursor: pointer;
  transition:
    transform 460ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 360ms ease,
    border-color 220ms ease;
  will-change: transform, opacity;
}

.deck__card::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow: inset 0 1px 0 var(--fp-edge-highlight);
  pointer-events: none;
}

.deck__card.is-center {
  cursor: default;
  border-color: var(--fp-border-strong);
}

.deck__card-top {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  letter-spacing: 0.16em;
  color: var(--stage-hint);
}

.deck__card-idx {
  font-variant-numeric: tabular-nums;
}

.deck__card-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.deck__card-status i {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--fp-online);
}

.deck__card-status.is-offline i {
  background: var(--fp-amber);
}

.deck__card-avatar {
  margin-top: 22px;
}

.deck__card-name {
  margin: 18px 0 0;
  font-size: 23px;
  font-weight: 500;
  line-height: 1.25;
  color: var(--stage-fg);
  max-width: 100%;
  overflow-wrap: anywhere;
}

.deck__card-domain {
  margin: 8px 0 0;
  padding: 3px 11px;
  border-radius: 999px;
  border: 1px solid var(--fp-border);
  background: var(--fp-surface-subtle);
  font-size: 12px;
  color: var(--accent);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.deck__card-descr {
  margin: 18px 0 0;
  font-size: 13.5px;
  line-height: 1.72;
  color: var(--stage-hint-strong);
  flex: 1;
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.deck__card-actions {
  width: 100%;
  margin-top: 20px;
  display: flex;
  align-items: center;
  gap: 8px;
}

.deck__visit {
  flex: 1;
  height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  border: 1px solid var(--fp-pill-active-bg);
  background: var(--fp-pill-active-bg);
  color: var(--fp-pill-active-fg);
  font-size: 13.5px;
  font-weight: 500;
  cursor: pointer;
  transition: opacity 180ms ease;
}

.deck__visit:hover {
  opacity: 0.9;
}

.deck__visit.is-ghost {
  border-color: var(--fp-border);
  background: var(--fp-surface-subtle);
  color: var(--stage-hint-strong);
}

.deck__copy {
  height: 44px;
  padding: 0 16px;
  border: 1px solid var(--fp-border);
  border-radius: 999px;
  background: var(--fp-surface-subtle);
  color: var(--stage-hint-strong);
  font-size: 12.5px;
  cursor: pointer;
}

.deck__copy:hover {
  border-color: var(--fp-border-strong);
  color: var(--stage-fg);
}

.deck__nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  z-index: 30;
  width: 44px;
  height: 44px;
  border-radius: 999px;
  border: 1px solid var(--fp-border-strong);
  background: var(--fp-surface-elevated);
  backdrop-filter: blur(14px);
  color: var(--stage-fg);
  font-size: 16px;
  cursor: pointer;
  transition:
    border-color 160ms ease,
    transform 180ms ease;
}

.deck__nav:hover {
  border-color: var(--accent);
}

.deck__nav--prev {
  left: 14px;
}

.deck__nav--next {
  right: 14px;
}

.deck__gesture-hint {
  position: absolute;
  bottom: 4px;
  left: 50%;
  transform: translateX(-50%);
  margin: 0;
  font-size: 11px;
  letter-spacing: 0.1em;
  color: var(--stage-hint);
  white-space: nowrap;
}

/* Avatar Dot-Matrix Strip */
.deck__matrix {
  margin-top: 16px;
  max-width: 100%;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 12px 16px;
  border: 1px solid var(--fp-border);
  border-radius: 22px;
  background: var(--fp-glass);
  backdrop-filter: blur(18px);
}

.deck__dot {
  padding: 2px;
  border: 1.5px solid transparent;
  border-radius: 999px;
  background: transparent;
  cursor: pointer;
  opacity: 0.62;
  transition:
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 160ms ease,
    border-color 160ms ease;
}

.deck__dot:hover {
  opacity: 0.95;
  transform: translateY(-2px);
}

.deck__dot.is-active {
  opacity: 1;
  border-color: var(--accent);
  transform: scale(1.16);
}

.deck__dot.is-offline {
  opacity: 0.42;
}

.deck__dot.is-offline.is-active {
  opacity: 0.95;
  border-color: var(--fp-amber);
}

.deck__dot-add {
  width: 32px;
  height: 32px;
  border-radius: 999px;
  border: 1px dashed var(--fp-border-strong);
  background: var(--fp-surface-subtle);
  color: var(--stage-hint-strong);
  font-size: 15px;
  cursor: pointer;
}

.deck__dot-add:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.deck__empty {
  padding: 72px 16px;
  color: var(--stage-hint);
}

/* Overview Modal */
.deck__modal {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.deck__modal-backdrop {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(4, 6, 14, 0.58);
  backdrop-filter: blur(10px);
  cursor: pointer;
}

.deck__modal-sheet {
  position: relative;
  z-index: 1;
  width: min(960px, 100%);
  max-height: 82vh;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--fp-border-strong);
  border-radius: 24px;
  background: var(--fp-drawer-bg);
  backdrop-filter: blur(28px);
  box-shadow: 0 32px 100px rgba(0, 0, 0, 0.42);
  overflow: hidden;
}

.deck__modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 22px 24px;
  border-bottom: 1px solid var(--fp-border);
}

.deck__modal-head h2 {
  margin: 6px 0 0;
  font-size: 20px;
  font-weight: 500;
  color: var(--stage-fg);
}

.deck__modal-grid {
  padding: 20px 24px 24px;
  overflow-y: auto;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.deck__modal-card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--fp-border);
  border-radius: 14px;
  background: var(--fp-surface-subtle);
}

.deck__modal-card.is-active {
  border-color: var(--accent);
}

.deck__modal-pick {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  border: 0;
  padding: 0;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.deck__modal-meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.deck__modal-meta strong {
  font-size: 13px;
  font-weight: 500;
  color: var(--stage-fg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.deck__modal-meta small {
  font-size: 11px;
  color: var(--stage-hint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.deck__modal-go {
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  border-radius: 999px;
  border: 1px solid var(--fp-border);
  display: grid;
  place-items: center;
  font-size: 12px;
  color: var(--stage-hint-strong);
}

.deck__modal-go:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.deck-modal-enter-active,
.deck-modal-leave-active {
  transition: opacity 200ms ease;
}

.deck-modal-enter-from,
.deck-modal-leave-to {
  opacity: 0;
}

@media (max-width: 760px) {
  .deck__stage {
    height: 452px;
  }

  .deck__card {
    min-height: 368px;
    padding: 20px 18px 18px;
    border-radius: 22px;
  }

  .deck__nav {
    width: 36px;
    height: 36px;
    font-size: 14px;
  }

  .deck__nav--prev {
    left: 4px;
  }

  .deck__nav--next {
    right: 4px;
  }

  .deck__gesture-hint {
    font-size: 10px;
  }

  .deck__modal-grid {
    grid-template-columns: 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .deck__card,
  .deck__dot,
  .deck-modal-enter-active,
  .deck-modal-leave-active {
    transition: none;
  }
}
</style>
