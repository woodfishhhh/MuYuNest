<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from "vue";
import FriendAvatar from "./FriendAvatar.vue";
import {
  computeOrbitalNodes,
  ORBITAL_VIEWBOX,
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

const nodes = computed(() => computeOrbitalNodes(props.allItems));
const matchedIds = computed(() => new Set(props.items.map((item) => item.id)));
const hasSearch = computed(() => props.searchQuery.trim().length > 0);

const selectedId = shallowRef<string>("");
const copiedUrl = shallowRef(false);
let copyTimer: ReturnType<typeof setTimeout> | null = null;

watch(
  () => [props.items, props.allItems] as const,
  ([filtered, all]) => {
    const pool = filtered.length > 0 ? filtered : all;
    if (!pool.some((item) => item.id === selectedId.value)) {
      selectedId.value = pool[0]?.id ?? "";
    }
  },
  { immediate: true },
);

const activeNode = computed(
  () => nodes.value.find((node) => node.item.id === selectedId.value) ?? nodes.value[0] ?? null,
);

const activeItem = computed(() => activeNode.value?.item ?? null);

const activeOrderedIndex = computed(() => {
  const pool = props.items.length > 0 ? props.items : props.allItems;
  const idx = pool.findIndex((item) => item.id === selectedId.value);
  return idx >= 0 ? idx : 0;
});

function selectNode(id: string) {
  selectedId.value = id;
  copiedUrl.value = false;
}

function stepNode(delta: number) {
  const pool = props.items.length > 0 ? props.items : props.allItems;
  if (pool.length === 0) return;
  const current = pool.findIndex((item) => item.id === selectedId.value);
  const next = ((current >= 0 ? current : 0) + delta + pool.length) % pool.length;
  const target = pool[next];
  if (target) selectNode(target.id);
}

function jumpRandom() {
  const pool = props.items.filter((item) => !item.offline);
  const candidates = pool.length > 0 ? pool : props.allItems;
  if (candidates.length <= 1) return;
  const others = candidates.filter((item) => item.id !== selectedId.value);
  const pick = others[Math.floor(Math.random() * others.length)] ?? candidates[0];
  if (pick) selectNode(pick.id);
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
  if (event.key === "ArrowRight") {
    event.preventDefault();
    stepNode(1);
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    stepNode(-1);
  }
}

onMounted(() => window.addEventListener("keydown", onKeydown));
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
  if (copyTimer) clearTimeout(copyTimer);
});

const onlineCount = computed(() => props.allItems.filter((item) => !item.offline).length);
const offlineCount = computed(() => props.allItems.filter((item) => item.offline).length);
</script>

<template>
  <section class="orb" aria-label="星轨索引友链视图">
    <div class="orb__stage">
      <div class="orb__stage-head">
        <div class="orb__title-block">
          <span class="orb__eyebrow">01 · ORBITAL INDEX</span>
          <h1 class="orb__heading">邻站星轨</h1>
        </div>
        <div class="orb__telemetry">
          <span>{{ onlineCount }} 在线</span>
          <i aria-hidden="true" />
          <span>{{ offlineCount }} 失联</span>
          <template v-if="hasSearch">
            <i aria-hidden="true" />
            <span class="orb__telemetry-hit">命中 {{ props.items.length }}</span>
          </template>
        </div>
      </div>

      <div class="orb__canvas" role="region" aria-label="交互式友链星轨图">
        <div class="orb__plane">
          <svg
            class="orb__svg"
            :viewBox="`0 0 ${ORBITAL_VIEWBOX.width} ${ORBITAL_VIEWBOX.height}`"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <radialGradient id="fp-orb-core-glow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.22" />
                <stop offset="55%" stop-color="var(--accent)" stop-opacity="0.04" />
                <stop offset="100%" stop-color="var(--accent)" stop-opacity="0" />
              </radialGradient>
              <linearGradient id="fp-orb-tether" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.18" />
                <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.88" />
              </linearGradient>
            </defs>

            <!-- Subtle atmospheric core glow -->
            <circle
              :cx="ORBITAL_VIEWBOX.cx"
              :cy="ORBITAL_VIEWBOX.cy"
              r="165"
              fill="url(#fp-orb-core-glow)"
            />

            <!-- Precision axes -->
            <line
              x1="42"
              :y1="ORBITAL_VIEWBOX.cy"
              :x2="ORBITAL_VIEWBOX.width - 42"
              :y2="ORBITAL_VIEWBOX.cy"
              class="orb__axis"
            />
            <line
              :x1="ORBITAL_VIEWBOX.cx"
              y1="28"
              :x2="ORBITAL_VIEWBOX.cx"
              :y2="ORBITAL_VIEWBOX.height - 28"
              class="orb__axis"
            />

            <!-- Concentric orbital tracks -->
            <ellipse
              v-for="ring in ORBITAL_VIEWBOX.rings"
              :key="ring.id"
              :cx="ORBITAL_VIEWBOX.cx"
              :cy="ORBITAL_VIEWBOX.cy"
              :rx="ring.rx"
              :ry="ring.ry"
              class="orb__ring"
              :class="{
                'orb__ring--outer': ring.id === 3,
                'orb__ring--active': activeNode?.ring === ring.id,
              }"
            />

            <!-- Active coordinate tether & reticle -->
            <g v-if="activeNode">
              <line
                :x1="ORBITAL_VIEWBOX.cx"
                :y1="ORBITAL_VIEWBOX.cy"
                :x2="activeNode.x"
                :y2="activeNode.y"
                class="orb__tether"
                stroke="url(#fp-orb-tether)"
              />
              <circle :cx="activeNode.x" :cy="activeNode.y" r="30" class="orb__reticle" />
              <circle :cx="activeNode.x" :cy="activeNode.y" r="39" class="orb__reticle-outer" />
            </g>
          </svg>

          <!-- Center Core Emblem -->
          <div class="orb__core" aria-hidden="true">
            <span class="orb__core-code">WOODFISH</span>
            <strong class="orb__core-count">{{ String(props.allItems.length).padStart(2, "0") }}</strong>
          </div>

          <!-- Orbital Friend Nodes -->
          <button
            v-for="node in nodes"
            :key="node.item.id"
            type="button"
            class="orb__node"
            :class="{
              'is-active': activeNode?.item.id === node.item.id,
              'is-offline': node.item.offline,
              'is-dimmed': hasSearch && !matchedIds.has(node.item.id),
              'is-matched': hasSearch && matchedIds.has(node.item.id),
              'label-above': node.yPct > 76,
            }"
            :style="{
              left: `${node.xPct}%`,
              top: `${node.yPct}%`,
              '--float-delay': `${node.floatDelaySec}s`,
              '--float-dur': `${node.floatDurationSec}s`,
            }"
            :aria-label="`检视友链 ${node.item.name}`"
            :aria-pressed="activeNode?.item.id === node.item.id"
            @mouseenter="selectNode(node.item.id)"
            @focus="selectNode(node.item.id)"
            @click="selectNode(node.item.id)"
          >
            <span class="orb__node-body">
              <FriendAvatar
                :src="node.item.avatar"
                :name="node.item.name"
                :initials="node.item.initials"
                :size="node.ring === 3 ? 'xs' : 'sm'"
                shape="circle"
                :offline="node.item.offline"
              />
              <span
                class="orb__node-dot"
                :class="{ 'is-offline': node.item.offline }"
                aria-hidden="true"
              />
            </span>
            <span class="orb__node-tag">{{ node.item.name }}</span>
          </button>
        </div>
      </div>

      <div class="orb__legend">
        <span class="orb__legend-item"><i class="is-ring1" />内轨 · 常驻</span>
        <span class="orb__legend-item"><i class="is-ring2" />中轨 · 活跃</span>
        <span class="orb__legend-item"><i class="is-ring3" />外轨 · 失联</span>
        <span class="orb__legend-hint">← / → 切换星点</span>
      </div>
    </div>

    <!-- Right Precision Inspector -->
    <aside class="orb__inspector" aria-label="精密检视面板">
      <div v-if="activeItem && activeNode" class="orb__panel">
        <div class="orb__panel-top">
          <div class="orb__panel-meta">
            <span class="orb__panel-index">
              NODE {{ String(activeOrderedIndex + 1).padStart(2, "0") }} /
              {{ String(props.items.length || props.allItems.length).padStart(2, "0") }}
            </span>
            <span class="orb__status" :class="{ 'is-offline': activeItem.offline }">
              <i aria-hidden="true" />
              {{ activeItem.offline ? "失联坐标" : "信号正常" }}
            </span>
          </div>
          <div class="orb__stepper">
            <button type="button" aria-label="上一个友链" @click="stepNode(-1)">←</button>
            <button type="button" aria-label="下一个友链" @click="stepNode(1)">→</button>
            <button type="button" title="随机跃迁" @click="jumpRandom">随机</button>
          </div>
        </div>

        <div class="orb__identity">
          <FriendAvatar
            :src="activeItem.avatar"
            :name="activeItem.name"
            :initials="activeItem.initials"
            size="lg"
            shape="squircle"
            :offline="activeItem.offline"
          />
          <div class="orb__identity-text">
            <h2 class="orb__name">{{ activeItem.name }}</h2>
            <p class="orb__domain">{{ activeItem.domain }}</p>
          </div>
        </div>

        <p class="orb__descr">{{ activeItem.descr }}</p>

        <dl class="orb__specs">
          <div>
            <dt>轨道层级</dt>
            <dd>{{ activeNode.ringLabel }}</dd>
          </div>
          <div>
            <dt>所属分组</dt>
            <dd>{{ activeItem.className }}</dd>
          </div>
          <div>
            <dt>方位角</dt>
            <dd>{{ Math.round(((activeNode.angleDeg % 360) + 360) % 360) }}°</dd>
          </div>
        </dl>

        <div class="orb__actions">
          <a
            v-if="activeItem.safeHref"
            :href="activeItem.safeHref"
            target="_blank"
            rel="noopener noreferrer"
            class="orb__cta"
          >
            <span>访问站点</span>
            <span aria-hidden="true">↗</span>
          </a>
          <span v-else class="orb__cta is-disabled">链接不可用</span>
          <button type="button" class="orb__copy" @click="copyActiveLink">
            {{ copiedUrl ? "已复制链接" : "复制地址" }}
          </button>
        </div>

        <div class="orb__rail-wrap">
          <div class="orb__rail-head">
            <span>快速跃迁</span>
            <button type="button" class="orb__apply-link" @click="emit('openApply')">
              申请加入星轨 +
            </button>
          </div>
          <div v-if="props.items.length > 0" class="orb__rail" role="list">
            <button
              v-for="item in props.items"
              :key="item.id"
              type="button"
              role="listitem"
              class="orb__rail-chip"
              :class="{
                'is-active': item.id === activeItem.id,
                'is-offline': item.offline,
              }"
              @click="selectNode(item.id)"
            >
              <FriendAvatar
                :src="item.avatar"
                :name="item.name"
                :initials="item.initials"
                size="xs"
                shape="circle"
                :offline="item.offline"
              />
              <span>{{ item.name }}</span>
            </button>
          </div>
          <p v-else class="orb__empty">未检索到匹配的友链坐标。</p>
        </div>
      </div>
    </aside>
  </section>
</template>

<style scoped>
.orb {
  width: 100%;
  max-width: 1360px;
  margin: 0 auto;
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(336px, 410px);
  gap: 24px;
  align-items: stretch;
}

.orb__stage {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.orb__stage-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  padding-inline: 4px;
}

.orb__eyebrow {
  display: block;
  font-size: 11px;
  letter-spacing: 0.2em;
  color: var(--accent);
}

.orb__heading {
  margin: 6px 0 0;
  font-size: clamp(26px, 3vw, 36px);
  font-weight: 300;
  letter-spacing: -0.02em;
  color: var(--stage-fg);
}

.orb__telemetry {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--stage-hint);
}

.orb__telemetry i {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: var(--fp-border-strong);
}

.orb__telemetry-hit {
  color: var(--accent);
}

.orb__canvas {
  position: relative;
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--fp-border);
  border-radius: 24px;
  background: var(--fp-glass);
  backdrop-filter: blur(22px);
  box-shadow: var(--fp-shadow);
  overflow: hidden;
}

.orb__plane {
  position: relative;
  width: min(100%, 820px);
  aspect-ratio: 920 / 680;
}

.orb__svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.orb__axis {
  stroke: var(--fp-hairline);
  stroke-width: 1;
}

.orb__ring {
  fill: none;
  stroke: var(--fp-ring);
  stroke-width: 1;
  transition: stroke 260ms ease;
}

.orb__ring--outer {
  stroke-dasharray: 4 7;
  stroke: var(--fp-ring-outer);
}

.orb__ring--active {
  stroke: color-mix(in srgb, var(--accent) 44%, transparent);
}

.orb__tether {
  stroke-width: 1.25;
  stroke-dasharray: 3 4;
}

.orb__reticle {
  fill: none;
  stroke: color-mix(in srgb, var(--accent) 62%, transparent);
  stroke-width: 1.2;
}

.orb__reticle-outer {
  fill: none;
  stroke: color-mix(in srgb, var(--accent) 22%, transparent);
  stroke-width: 1;
  stroke-dasharray: 3 5;
}

.orb__core {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 82px;
  height: 82px;
  border-radius: 999px;
  border: 1px solid var(--fp-border-strong);
  background: var(--fp-surface-elevated);
  backdrop-filter: blur(16px);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  pointer-events: none;
  box-shadow: 0 0 36px color-mix(in srgb, var(--accent) 12%, transparent);
}

.orb__core-code {
  font-size: 9px;
  letter-spacing: 0.16em;
  color: var(--stage-hint);
}

.orb__core-count {
  font-size: 18px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--stage-fg);
}

.orb__node {
  position: absolute;
  transform: translate(-50%, -50%);
  z-index: 2;
  border: 0;
  padding: 0;
  background: transparent;
  cursor: pointer;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  transition:
    opacity 220ms ease,
    z-index 0ms;
}

.orb__node:hover,
.orb__node:focus-visible,
.orb__node.is-active {
  z-index: 12;
  outline: none;
}

.orb__node.is-dimmed {
  opacity: 0.2;
}

.orb__node-body {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 3px;
  border-radius: 999px;
  border: 1px solid var(--fp-border);
  background: var(--fp-node-bg);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.16);
  transition:
    transform 240ms cubic-bezier(0.22, 1, 0.36, 1),
    border-color 220ms ease,
    box-shadow 240ms ease;
  animation: orb-breathe var(--float-dur, 5.2s) ease-in-out var(--float-delay, 0s) infinite;
}

.orb__node.is-active .orb__node-body,
.orb__node:hover .orb__node-body {
  transform: scale(1.18);
  border-color: var(--accent);
  box-shadow:
    0 0 0 4px color-mix(in srgb, var(--accent) 18%, transparent),
    0 12px 26px rgba(0, 0, 0, 0.22);
}

.orb__node.is-matched .orb__node-body {
  border-color: var(--accent);
}

.orb__node-dot {
  position: absolute;
  right: 1px;
  bottom: 1px;
  width: 8px;
  height: 8px;
  border-radius: 999px;
  border: 1.5px solid var(--stage-bg);
  background: var(--fp-online);
}

.orb__node-dot.is-offline {
  background: var(--fp-amber);
}

.orb__node-tag {
  position: absolute;
  top: calc(100% + 7px);
  left: 50%;
  transform: translateX(-50%) translateY(3px);
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid var(--fp-border-strong);
  background: var(--fp-surface-elevated);
  backdrop-filter: blur(12px);
  font-size: 11px;
  white-space: nowrap;
  color: var(--stage-fg);
  opacity: 0;
  pointer-events: none;
  transition:
    opacity 180ms ease,
    transform 200ms ease;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.2);
}

.orb__node.label-above .orb__node-tag {
  top: auto;
  bottom: calc(100% + 7px);
  transform: translateX(-50%) translateY(-3px);
}

.orb__node.is-active .orb__node-tag,
.orb__node:hover .orb__node-tag,
.orb__node:focus-visible .orb__node-tag {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}

.orb__legend {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  padding: 2px 6px 0;
  font-size: 11px;
  color: var(--stage-hint);
}

.orb__legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.orb__legend-item i {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  border: 1px solid var(--fp-border-strong);
}

.orb__legend-item i.is-ring1 {
  background: var(--accent);
  border-color: var(--accent);
}

.orb__legend-item i.is-ring2 {
  background: var(--fp-online);
  border-color: var(--fp-online);
}

.orb__legend-item i.is-ring3 {
  background: transparent;
  border-style: dashed;
  border-color: var(--fp-amber);
}

.orb__legend-hint {
  margin-left: auto;
  letter-spacing: 0.08em;
}

/* Right Inspector */
.orb__inspector {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.orb__panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 24px;
  border: 1px solid var(--fp-border);
  border-radius: 24px;
  background: var(--fp-glass);
  backdrop-filter: blur(24px);
  box-shadow: var(--fp-shadow);
}

.orb__panel-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--fp-border);
}

.orb__panel-meta {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.orb__panel-index {
  font-size: 11px;
  letter-spacing: 0.16em;
  font-variant-numeric: tabular-nums;
  color: var(--stage-hint);
}

.orb__status {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  color: var(--stage-hint-strong);
}

.orb__status i {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--fp-online);
}

.orb__status.is-offline i {
  background: var(--fp-amber);
}

.orb__stepper {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.orb__stepper button {
  height: 32px;
  min-width: 32px;
  padding: 0 10px;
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

.orb__stepper button:hover {
  border-color: var(--fp-border-strong);
  color: var(--stage-fg);
  background: var(--fp-surface);
}

.orb__identity {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-top: 22px;
}

.orb__identity-text {
  min-width: 0;
  flex: 1;
}

.orb__name {
  margin: 0;
  font-size: 22px;
  font-weight: 500;
  line-height: 1.25;
  color: var(--stage-fg);
  overflow-wrap: anywhere;
}

.orb__domain {
  margin: 6px 0 0;
  display: inline-block;
  padding: 3px 10px;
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

.orb__descr {
  margin: 20px 0 0;
  font-size: 14px;
  line-height: 1.75;
  color: var(--stage-hint-strong);
  min-height: 54px;
}

.orb__specs {
  margin: 20px 0 0;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  padding: 14px 0;
  border-top: 1px solid var(--fp-border);
  border-bottom: 1px solid var(--fp-border);
}

.orb__specs dt {
  font-size: 11px;
  color: var(--stage-hint);
}

.orb__specs dd {
  margin: 5px 0 0;
  font-size: 12.5px;
  color: var(--stage-fg);
  font-variant-numeric: tabular-nums;
}

.orb__actions {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 10px;
  margin-top: 20px;
}

.orb__cta {
  height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 20px;
  border-radius: 999px;
  border: 1px solid var(--fp-pill-active-bg);
  background: var(--fp-pill-active-bg);
  color: var(--fp-pill-active-fg);
  font-size: 13.5px;
  font-weight: 500;
  transition:
    transform 180ms ease,
    opacity 180ms ease;
}

.orb__cta:hover {
  transform: translateY(-1px);
  opacity: 0.92;
}

.orb__cta.is-disabled {
  opacity: 0.45;
  pointer-events: none;
}

.orb__copy {
  height: 44px;
  padding: 0 16px;
  border: 1px solid var(--fp-border);
  border-radius: 999px;
  background: var(--fp-surface-subtle);
  color: var(--stage-hint-strong);
  font-size: 12.5px;
  cursor: pointer;
  transition:
    border-color 160ms ease,
    color 160ms ease;
}

.orb__copy:hover {
  border-color: var(--fp-border-strong);
  color: var(--stage-fg);
}

.orb__rail-wrap {
  margin-top: auto;
  padding-top: 22px;
}

.orb__rail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
  font-size: 11px;
  letter-spacing: 0.1em;
  color: var(--stage-hint);
}

.orb__apply-link {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--accent);
  font-size: 11.5px;
  cursor: pointer;
}

.orb__apply-link:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}

.orb__rail {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  max-height: 138px;
  overflow-y: auto;
  padding-right: 2px;
}

.orb__rail-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  max-width: 100%;
  padding: 4px 10px 4px 4px;
  border: 1px solid var(--fp-border);
  border-radius: 999px;
  background: var(--fp-surface-subtle);
  color: var(--stage-hint-strong);
  font-size: 12px;
  cursor: pointer;
  transition:
    border-color 160ms ease,
    background 160ms ease,
    color 160ms ease;
}

.orb__rail-chip span:last-child {
  max-width: 112px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.orb__rail-chip:hover {
  border-color: var(--fp-border-strong);
  color: var(--stage-fg);
}

.orb__rail-chip.is-active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 14%, var(--fp-surface-subtle));
  color: var(--stage-fg);
}

.orb__rail-chip.is-offline {
  opacity: 0.72;
}

.orb__empty {
  margin: 8px 0 0;
  font-size: 13px;
  color: var(--stage-hint);
}

@keyframes orb-breathe {
  0%,
  100% {
    translate: 0 0;
  }
  50% {
    translate: 0 -3px;
  }
}

@media (max-width: 1080px) {
  .orb {
    grid-template-columns: 1fr;
  }

  .orb__rail {
    max-height: 168px;
  }
}

@media (max-width: 640px) {
  .orb__stage-head {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }

  .orb__canvas {
    border-radius: 18px;
  }

  .orb__plane {
    width: 100%;
  }

  .orb__core {
    width: 58px;
    height: 58px;
  }

  .orb__core-code {
    font-size: 7px;
  }

  .orb__core-count {
    font-size: 14px;
  }

  .orb__node-body {
    padding: 2px;
    transform: scale(0.84);
  }

  .orb__node.is-active .orb__node-body,
  .orb__node:hover .orb__node-body {
    transform: scale(1.04);
  }

  .orb__legend-hint {
    display: none;
  }

  .orb__panel {
    padding: 18px;
    border-radius: 18px;
  }

  .orb__specs {
    grid-template-columns: 1fr 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .orb__node-body {
    animation: none;
  }
  .orb__node-body,
  .orb__node-tag,
  .orb__cta {
    transition: none;
  }
}
</style>
