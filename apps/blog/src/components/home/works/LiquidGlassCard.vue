<script lang="ts">
const registeredDynamicSelectors = new Set<string>();

interface LiquidGlRenderer {
  _rafId: number | null;
  useExternalTicker: boolean;
  render: () => void;
}

// Take over liquid-gl's global ticker so it renders only while a lens is visible.
const visibleLenses = new Set<symbol>();
let lensFrameId: number | null = null;
let clearFrameId: number | null = null;
let pendingClearRender = false;
let mountedCardCount = 0;
let visibilityListening = false;

const getLiquidRenderer = () =>
  (window as Window & { __liquidGLRenderer__?: LiquidGlRenderer }).__liquidGLRenderer__ ?? null;

function cancelFrame(id: number | null) {
  if (id !== null) cancelAnimationFrame(id);
  return null;
}

function syncVisibilityListener() {
  if (typeof document === "undefined") return;
  const shouldListen = mountedCardCount > 0 || pendingClearRender;
  if (shouldListen === visibilityListening) return;
  visibilityListening = shouldListen;
  document[shouldListen ? "addEventListener" : "removeEventListener"](
    "visibilitychange",
    syncLensTicker,
  );
}

function renderLensFrame() {
  lensFrameId = null;
  if (document.hidden || visibleLenses.size === 0) return;
  getLiquidRenderer()?.render();
  lensFrameId = requestAnimationFrame(renderLensFrame);
}

function syncLensTicker() {
  const renderer = getLiquidRenderer();
  if (!renderer) {
    pendingClearRender = false;
    syncVisibilityListener();
    return;
  }
  if (!renderer.useExternalTicker) {
    renderer._rafId = cancelFrame(renderer._rafId);
    renderer.useExternalTicker = true;
  }

  if (document.hidden) {
    if (lensFrameId !== null && visibleLenses.size === 0) pendingClearRender = true;
    lensFrameId = cancelFrame(lensFrameId);
    clearFrameId = cancelFrame(clearFrameId);
    syncVisibilityListener();
    return;
  }

  if (visibleLenses.size > 0) {
    pendingClearRender = false;
    clearFrameId = cancelFrame(clearFrameId);
    lensFrameId ??= requestAnimationFrame(renderLensFrame);
  } else if (lensFrameId !== null || pendingClearRender) {
    lensFrameId = cancelFrame(lensFrameId);
    pendingClearRender = true;
    clearFrameId ??= requestAnimationFrame(() => {
      clearFrameId = null;
      if (!document.hidden && visibleLenses.size === 0) {
        pendingClearRender = false;
        getLiquidRenderer()?.render();
        syncVisibilityListener();
      }
    });
  }
  syncVisibilityListener();
}
</script>

<script setup lang="ts">
import type { CSSProperties } from "vue";
import { computed, onMounted, onUnmounted, ref, useId, useTemplateRef, watch } from "vue";

import { supportsContentLayout } from "@/utils/responsive";

import { WORKS_WEBGL_GLASS_PROFILE } from "./works-card-preset";

const props = withDefaults(
  defineProps<{
    active?: boolean;
    cornerRadius?: number;
    dynamicSelector?: string;
    padding?: string;
    snapshotSelector?: string;
    variant?: "card" | "action" | "case";
    webglEnabled?: boolean;
  }>(),
  {
    active: true,
    cornerRadius: 8,
    dynamicSelector: "[data-liquid-gl-snapshot]",
    padding: "24px 32px",
    snapshotSelector: "[data-liquid-gl-snapshot]",
    variant: "card",
    webglEnabled: true,
  },
);

const root = useTemplateRef<HTMLElement>("root");
const targetId = `liquid-gl-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
const webglReady = ref(false);

let initializationPending = false;
let initializationTimer: number | null = null;
let webglInitialized = false;
let resizeObserver: ResizeObserver | null = null;
let unmounted = false;
const lensTicket = Symbol(targetId);

const rootStyle = computed<CSSProperties>(() => ({
  "--glass-padding": props.padding,
  "--glass-radius": `${props.cornerRadius}px`,
}));

async function waitForSnapshotTarget(selector: string) {
  const deadline = performance.now() + 3000;
  while (!unmounted && performance.now() < deadline) {
    if (document.querySelector(selector)) return true;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
  return false;
}

async function initializeWebGL() {
  const bounds = root.value?.getBoundingClientRect();
  if (
    unmounted ||
    initializationPending ||
    webglInitialized ||
    webglReady.value ||
    !props.webglEnabled ||
    !bounds ||
    bounds.width <= 0 ||
    bounds.height <= 0 ||
    typeof WebGLRenderingContext === "undefined"
  )
    return;

  initializationPending = true;
  try {
    if (!(await waitForSnapshotTarget(props.snapshotSelector)) || unmounted) return;
    const { default: liquidGL } = await import("liquid-gl");
    if (unmounted) return;

    const p = WORKS_WEBGL_GLASS_PROFILE;
    liquidGL({
      target: `#${targetId}`,
      snapshot: props.snapshotSelector,
      resolution: supportsContentLayout(window.innerWidth) ? p.resolution : p.mobileResolution,
      refraction: p.refraction,
      aberration: p.aberration,
      bevelDepth: p.bevelDepth,
      bevelWidth: p.bevelWidth,
      frost: p.frost,
      shadow: p.shadow,
      specular: p.specular,
      reveal: "none",
      tilt: p.tilt,
      magnify: p.magnify,
      on: {
        init: () => {
          webglReady.value = true;
        },
      },
    });
    webglInitialized = true;

    if (props.dynamicSelector && !registeredDynamicSelectors.has(props.dynamicSelector)) {
      liquidGL.registerDynamic(props.dynamicSelector);
      registeredDynamicSelectors.add(props.dynamicSelector);
    }
    syncLensActivity();
  } catch {
    webglInitialized = false;
    webglReady.value = false;
  } finally {
    initializationPending = false;
  }
}

function syncLensActivity() {
  const hadVisibleLenses = visibleLenses.size > 0;
  if (webglInitialized && props.active && !unmounted) visibleLenses.add(lensTicket);
  else visibleLenses.delete(lensTicket);
  if (hadVisibleLenses && visibleLenses.size === 0) pendingClearRender = true;
  syncLensTicker();
}

watch(() => props.active, syncLensActivity, { flush: "post" });

function scheduleInitialization() {
  if (webglInitialized || webglReady.value || unmounted || !props.webglEnabled) return;
  if (initializationTimer !== null) window.clearTimeout(initializationTimer);
  initializationTimer = window.setTimeout(() => void initializeWebGL(), 80);
}

onMounted(() => {
  mountedCardCount += 1;
  syncVisibilityListener();
  scheduleInitialization();
  if (typeof ResizeObserver !== "undefined" && root.value) {
    resizeObserver = new ResizeObserver(scheduleInitialization);
    resizeObserver.observe(root.value);
  }
});

onUnmounted(() => {
  unmounted = true;
  if (initializationTimer !== null) window.clearTimeout(initializationTimer);
  resizeObserver?.disconnect();
  syncLensActivity();
  if (mountedCardCount > 0) mountedCardCount -= 1;
  syncVisibilityListener();
});
</script>

<template>
  <div
    ref="root"
    class="webgl-liquid-glass"
    :class="`webgl-liquid-glass--${props.variant}`"
    data-glass-preset="webgl-liquid-gl"
    :data-glass-variant="props.variant"
    :data-liquid-gl-state="props.webglEnabled && webglReady ? 'ready' : 'fallback'"
    :style="rootStyle"
  >
    <div
      :id="targetId"
      aria-hidden="true"
      class="webgl-liquid-glass__lens"
      data-liquid-gl-target
    ></div>
    <div class="webgl-liquid-glass__content" data-liquid-ignore>
      <slot />
    </div>
  </div>
</template>

<style scoped>
.webgl-liquid-glass {
  --glass-border: rgba(232, 240, 255, 0.5);
  --glass-ready-tint: rgba(255, 255, 255, 0.075);
  --glass-shadow: 0 18px 44px rgba(0, 0, 0, 0.28);
  --glass-tint: rgba(255, 255, 255, 0.1);
  position: relative;
  display: block;
  min-height: 14.75rem;
  overflow: hidden;
  border: 1px solid var(--glass-border);
  border-radius: var(--glass-radius);
  background: var(--glass-tint);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.28),
    var(--glass-shadow);
  backdrop-filter: blur(8px) saturate(140%);
  -webkit-backdrop-filter: blur(8px) saturate(140%);
}

:root[data-theme="day"] .webgl-liquid-glass {
  --glass-border: rgba(17, 24, 39, 0.2);
  --glass-ready-tint: rgba(255, 255, 255, 0.18);
  --glass-shadow: 0 12px 30px rgba(35, 43, 58, 0.16);
  --glass-tint: rgba(255, 255, 255, 0.3);
}

.webgl-liquid-glass[data-liquid-gl-state="ready"] {
  background: var(--glass-ready-tint);
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}

.webgl-liquid-glass--case {
  --glass-border: rgba(248, 250, 255, 0.14);
  --glass-ready-tint: rgba(255, 255, 255, 0.048);
  --glass-shadow: none;
  --glass-tint: rgba(255, 255, 255, 0.075);
}

:root[data-theme="day"] .webgl-liquid-glass--case {
  --glass-border: rgba(17, 24, 39, 0.12);
  --glass-ready-tint: rgba(255, 255, 255, 0.1);
  --glass-shadow: none;
  --glass-tint: rgba(255, 255, 255, 0.18);
}

.webgl-liquid-glass__lens {
  position: absolute;
  z-index: 2;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
}
.webgl-liquid-glass__content {
  position: relative;
  z-index: 3;
  min-height: inherit;
  box-sizing: border-box;
  padding: var(--glass-padding);
}

.webgl-liquid-glass--action {
  display: inline-flex;
  min-height: 0;
  flex: 0 0 auto;
  vertical-align: middle;
}
.webgl-liquid-glass--action .webgl-liquid-glass__content {
  display: flex;
  min-height: 0;
  width: 100%;
  align-items: stretch;
}

@media (prefers-reduced-motion: reduce) {
  .webgl-liquid-glass,
  .webgl-liquid-glass__lens {
    transition: none !important;
  }
}
</style>
