<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef } from "vue";

import {
  clearSceneMagneticPointerTarget,
  getSceneMagneticPointerTarget,
  initializeMagneticPointerStyle,
  resolveMagneticPointerFrame,
  type MagneticPointerFrame,
  type MagneticPointerPoint,
  type MagneticPointerTarget,
} from "@/utils/magnetic-pointer";

const pointerElement = useTemplateRef<HTMLElement>("pointerOverlay");
const pointerPosition = { x: 0, y: 0 };
let shapeEl: SVGPolygonElement | null = null;
let cornerEls: SVGPolylineElement[] = [];
let animationFrameId: number | null = null;
let currentFrame: MagneticPointerFrame | null = null;
let domTarget: HTMLElement | null = null;
let enabled = false;
let lastFrameTime = 0;
let magnetic = false;
let pressed = false;
let visible = false;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function supportsMagneticPointer() {
  if (typeof window.matchMedia !== "function") return true;
  return (
    window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function findDomTarget(event: PointerEvent) {
  for (const node of event.composedPath()) {
    if (node instanceof HTMLElement && node.matches("[data-magnetic-pointer]")) return node;
  }
  return null;
}

function readBorderBoxSize(el: HTMLElement, style: CSSStyleDeclaration) {
  const w = Number.parseFloat(style.width);
  const h = Number.parseFloat(style.height);
  const isBorderBox = style.boxSizing === "border-box";
  const px =
    Number.parseFloat(style.paddingLeft) +
    Number.parseFloat(style.paddingRight) +
    Number.parseFloat(style.borderLeftWidth) +
    Number.parseFloat(style.borderRightWidth);
  const py =
    Number.parseFloat(style.paddingTop) +
    Number.parseFloat(style.paddingBottom) +
    Number.parseFloat(style.borderTopWidth) +
    Number.parseFloat(style.borderBottomWidth);
  return {
    width: Number.isFinite(w) && w > 0 ? w + (isBorderBox ? 0 : px) : el.offsetWidth,
    height: Number.isFinite(h) && h > 0 ? h + (isBorderBox ? 0 : py) : el.offsetHeight,
  };
}

function resolveTransformedCorners(
  el: HTMLElement,
  bounds: DOMRect,
  style: CSSStyleDeclaration,
): MagneticPointerTarget["corners"] | undefined {
  if (style.transform === "none" || typeof DOMMatrixReadOnly === "undefined") return undefined;
  try {
    const matrix = new DOMMatrixReadOnly(style.transform);
    const { width, height } = readBorderBoxSize(el, style);
    if (width <= 0 || height <= 0) return undefined;

    const [ox = width / 2, oy = height / 2] = style.transformOrigin
      .split(" ")
      .map((v) => Number.parseFloat(v));
    const transformed = [
      [0, 0],
      [width, 0],
      [width, height],
      [0, height],
    ].map(([x, y]) => {
      const p = matrix.transformPoint({ w: 1, x: x! - ox, y: y! - oy, z: 0 });
      const invW = Math.abs(p.w) > 1e-6 ? 1 / p.w : 1;
      return { x: p.x * invW + ox, y: p.y * invW + oy };
    });
    const minX = Math.min(
      transformed[0]!.x,
      transformed[1]!.x,
      transformed[2]!.x,
      transformed[3]!.x,
    );
    const minY = Math.min(
      transformed[0]!.y,
      transformed[1]!.y,
      transformed[2]!.y,
      transformed[3]!.y,
    );
    return transformed.map((c) => ({
      x: bounds.left + c.x - minX,
      y: bounds.top + c.y - minY,
    })) as unknown as MagneticPointerTarget["corners"];
  } catch {
    return undefined;
  }
}

function resolveDomTarget(): MagneticPointerTarget | null {
  if (!domTarget?.isConnected) {
    domTarget = null;
    return null;
  }
  const bounds = domTarget.getBoundingClientRect();
  if (bounds.width <= 0 || bounds.height <= 0) return null;
  const style = getComputedStyle(domTarget);
  const radius = Number.parseFloat(style.borderRadius);
  return {
    corners: resolveTransformedCorners(domTarget, bounds, style),
    height: bounds.height,
    key: domTarget.dataset.magneticPointer || "dom-card",
    left: bounds.left,
    radius: Number.isFinite(radius) ? radius : 8,
    top: bounds.top,
    width: bounds.width,
  };
}

function setDataState(name: "magnetic" | "pressed" | "visible", value: boolean) {
  if (pointerElement.value) pointerElement.value.dataset[name] = String(value);
}

function getFrameCorners(frame: MagneticPointerFrame): readonly MagneticPointerPoint[] {
  if (frame.corners) return frame.corners;
  const l = frame.x - frame.width / 2;
  const r = frame.x + frame.width / 2;
  const t = frame.y - frame.height / 2;
  const b = frame.y + frame.height / 2;
  return [
    { x: l, y: t },
    { x: r, y: t },
    { x: r, y: b },
    { x: l, y: b },
  ];
}

function setShapePoints(frame: MagneticPointerFrame) {
  if (!shapeEl) return;
  const left = frame.x - frame.width / 2;
  const top = frame.y - frame.height / 2;
  const local = getFrameCorners(frame).map((c) => ({ x: c.x - left, y: c.y - top }));
  shapeEl.setAttribute("points", local.map((c) => `${c.x},${c.y}`).join(" "));

  for (let i = 0; i < cornerEls.length; i++) {
    const cur = local[i]!;
    const prev = local[(i + 3) % 4]!;
    const next = local[(i + 1) % 4]!;
    cornerEls[i]!.setAttribute(
      "points",
      `${cur.x + (prev.x - cur.x) * 0.24},${cur.y + (prev.y - cur.y) * 0.24} ${cur.x},${cur.y} ${cur.x + (next.x - cur.x) * 0.24},${cur.y + (next.y - cur.y) * 0.24}`,
    );
  }
}

function renderFrame(timestamp: number) {
  animationFrameId = null;
  const el = pointerElement.value;
  if (!enabled || !visible || !el) return;

  const target = getSceneMagneticPointerTarget() ?? resolveDomTarget();
  const nextMagnetic = Boolean(target);
  if (magnetic !== nextMagnetic) {
    magnetic = nextMagnetic;
    setDataState("magnetic", magnetic);
  }

  const desired = resolveMagneticPointerFrame(pointerPosition, target);
  const dt = lastFrameTime ? Math.min((timestamp - lastFrameTime) / 1000, 0.05) : 0;
  lastFrameTime = timestamp;

  if (!currentFrame) {
    currentFrame = { ...desired };
  } else {
    const pAlpha = 1 - Math.exp(-24 * dt);
    const sAlpha = 1 - Math.exp(-18 * dt);
    currentFrame.x = lerp(currentFrame.x, desired.x, pAlpha);
    currentFrame.y = lerp(currentFrame.y, desired.y, pAlpha);
    currentFrame.width = lerp(currentFrame.width, desired.width, sAlpha);
    currentFrame.height = lerp(currentFrame.height, desired.height, sAlpha);
    currentFrame.radius = lerp(currentFrame.radius, desired.radius, sAlpha);
    const curC = getFrameCorners(currentFrame);
    const desC = getFrameCorners(desired);
    currentFrame.corners = curC.map((c, i) => ({
      x: lerp(c.x, desC[i]!.x, sAlpha),
      y: lerp(c.y, desC[i]!.y, sAlpha),
    })) as unknown as MagneticPointerFrame["corners"];
  }

  el.style.width = `${currentFrame.width}px`;
  el.style.height = `${currentFrame.height}px`;
  el.style.borderRadius = `${currentFrame.radius}px`;
  el.style.transform = `translate3d(${currentFrame.x - currentFrame.width / 2}px, ${currentFrame.y - currentFrame.height / 2}px, 0)`;
  setShapePoints(currentFrame);

  const settled =
    !target &&
    Math.abs(currentFrame.x - desired.x) < 0.05 &&
    Math.abs(currentFrame.y - desired.y) < 0.05 &&
    Math.abs(currentFrame.width - desired.width) < 0.05 &&
    Math.abs(currentFrame.height - desired.height) < 0.05;
  if (!settled) {
    animationFrameId = requestAnimationFrame(renderFrame);
  }
}

function handlePointerMove(event: PointerEvent) {
  if (!enabled || (event.pointerType && event.pointerType !== "mouse")) return;
  pointerPosition.x = event.clientX;
  pointerPosition.y = event.clientY;
  domTarget = findDomTarget(event);
  if (!visible) {
    visible = true;
    currentFrame = null;
    lastFrameTime = 0;
    setDataState("visible", true);
  }
  animationFrameId ??= requestAnimationFrame(renderFrame);
}

function handlePointerDown(event: PointerEvent) {
  if (!enabled || (event.pointerType && event.pointerType !== "mouse")) return;
  pressed = true;
  setDataState("pressed", true);
}

function handlePointerUp() {
  if (!pressed) return;
  pressed = false;
  setDataState("pressed", false);
}

function hidePointer() {
  visible = false;
  magnetic = false;
  domTarget = null;
  currentFrame = null;
  lastFrameTime = 0;
  setDataState("visible", false);
  setDataState("magnetic", false);
  handlePointerUp();
  if (animationFrameId !== null) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }
}

const handleVisibilityChange = () => {
  if (document.hidden) hidePointer();
};

onMounted(() => {
  initializeMagneticPointerStyle();
  enabled = supportsMagneticPointer();
  if (!enabled) return;
  shapeEl =
    pointerElement.value?.querySelector<SVGPolygonElement>("[data-magnetic-pointer-shape]") ?? null;
  cornerEls = Array.from(
    pointerElement.value?.querySelectorAll<SVGPolylineElement>("[data-magnetic-pointer-corner]") ??
      [],
  );
  window.addEventListener("pointermove", handlePointerMove, { passive: true });
  window.addEventListener("pointerdown", handlePointerDown, { passive: true });
  window.addEventListener("pointerup", handlePointerUp, { passive: true });
  window.addEventListener("pointercancel", handlePointerUp, { passive: true });
  window.addEventListener("blur", hidePointer);
  document.documentElement.addEventListener("mouseleave", hidePointer);
  document.addEventListener("visibilitychange", handleVisibilityChange);
});

onBeforeUnmount(() => {
  hidePointer();
  clearSceneMagneticPointerTarget();
  window.removeEventListener("pointermove", handlePointerMove);
  window.removeEventListener("pointerdown", handlePointerDown);
  window.removeEventListener("pointerup", handlePointerUp);
  window.removeEventListener("pointercancel", handlePointerUp);
  window.removeEventListener("blur", hidePointer);
  document.documentElement.removeEventListener("mouseleave", hidePointer);
  document.removeEventListener("visibilitychange", handleVisibilityChange);
});
</script>

<template>
  <div
    ref="pointerOverlay"
    aria-hidden="true"
    class="magnetic-pointer"
    data-magnetic="false"
    data-magnetic-pointer-overlay
    data-pressed="false"
    data-visible="false"
  >
    <svg aria-hidden="true" class="magnetic-pointer__shape" preserveAspectRatio="none">
      <polygon data-magnetic-pointer-shape points="0,0 7,0 7,7 0,7" />
      <polyline data-magnetic-pointer-corner="0" points="0,2 0,0 2,0" />
      <polyline data-magnetic-pointer-corner="1" points="5,0 7,0 7,2" />
      <polyline data-magnetic-pointer-corner="2" points="7,5 7,7 5,7" />
      <polyline data-magnetic-pointer-corner="3" points="2,7 0,7 0,5" />
    </svg>
    <span class="magnetic-pointer__dot" />
  </div>
</template>

<style>
.magnetic-pointer {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 120;
  box-sizing: border-box;
  width: 7px;
  height: 7px;
  opacity: 0;
  pointer-events: none;
  transform: translate3d(-20px, -20px, 0);
  transition: opacity 120ms ease;
  will-change: width, height, transform;
}
.magnetic-pointer[data-visible="true"] {
  opacity: 1;
}

.magnetic-pointer__shape {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  opacity: 0;
  filter: drop-shadow(0 8px 18px color-mix(in srgb, var(--accent) 14%, transparent));
  transition: opacity 160ms ease;
}
.magnetic-pointer__shape polygon {
  fill: transparent;
  stroke: var(--stage-fg);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
}
.magnetic-pointer__shape polyline {
  fill: none;
  stroke: var(--stage-fg);
  stroke-linecap: square;
  stroke-linejoin: miter;
  stroke-width: 1.5;
  opacity: 0;
  vector-effect: non-scaling-stroke;
}
.magnetic-pointer[data-magnetic="true"] .magnetic-pointer__shape {
  opacity: 1;
}

:root:is(
    [data-magnetic-pointer-style="corners"],
    [data-magnetic-pointer-style="corners-hairline"],
    [data-magnetic-pointer-style="corners-axis"],
    [data-magnetic-pointer-style="corners-contrast"]
  )
  .magnetic-pointer__shape {
  filter: drop-shadow(0 0 8px color-mix(in srgb, var(--accent) 26%, transparent));
}
:root:is(
    [data-magnetic-pointer-style="corners"],
    [data-magnetic-pointer-style="corners-hairline"],
    [data-magnetic-pointer-style="corners-axis"],
    [data-magnetic-pointer-style="corners-contrast"]
  )
  .magnetic-pointer__shape
  polygon {
  opacity: 0;
}
:root:is(
    [data-magnetic-pointer-style="corners"],
    [data-magnetic-pointer-style="corners-hairline"],
    [data-magnetic-pointer-style="corners-axis"],
    [data-magnetic-pointer-style="corners-contrast"]
  )
  .magnetic-pointer__shape
  polyline {
  stroke: color-mix(in srgb, var(--stage-fg) 72%, var(--accent));
  opacity: 0.92;
}

:root[data-magnetic-pointer-style="corners-hairline"] .magnetic-pointer__shape {
  filter: none;
}
:root[data-magnetic-pointer-style="corners-hairline"] .magnetic-pointer__shape polyline {
  stroke: color-mix(in srgb, var(--stage-fg) 76%, transparent);
  stroke-width: 1;
  opacity: 0.72;
}

:root[data-magnetic-pointer-style="corners-axis"] .magnetic-pointer {
  background:
    linear-gradient(var(--accent), var(--accent)) center top / 1px 5px no-repeat,
    linear-gradient(var(--accent), var(--accent)) right center / 5px 1px no-repeat,
    linear-gradient(var(--accent), var(--accent)) center bottom / 1px 5px no-repeat,
    linear-gradient(var(--accent), var(--accent)) left center / 5px 1px no-repeat;
}
:root[data-magnetic-pointer-style="corners-axis"] .magnetic-pointer__shape {
  filter: none;
}
:root[data-magnetic-pointer-style="corners-axis"] .magnetic-pointer__shape polyline {
  stroke: color-mix(in srgb, var(--stage-fg) 48%, var(--accent));
  stroke-width: 1;
  opacity: 0.58;
}

:root[data-magnetic-pointer-style="corners-contrast"] .magnetic-pointer__shape {
  filter: drop-shadow(0 0 6px color-mix(in srgb, var(--accent) 34%, transparent));
}
:root[data-magnetic-pointer-style="corners-contrast"] .magnetic-pointer__shape polyline {
  stroke: var(--accent);
  stroke-width: 2;
  opacity: 1;
}

:root[data-magnetic-pointer-style="glass"] .magnetic-pointer__shape polygon {
  fill: color-mix(in srgb, var(--surface-2) 30%, transparent);
  stroke: color-mix(in srgb, var(--stage-fg) 46%, var(--accent));
  stroke-width: 1;
}
:root[data-magnetic-pointer-style="glass"] .magnetic-pointer__shape {
  filter: drop-shadow(0 8px 20px color-mix(in srgb, var(--accent) 16%, transparent));
}

:root[data-magnetic-pointer-style="precision"] .magnetic-pointer__shape polygon {
  fill: transparent;
  stroke: color-mix(in srgb, var(--accent) 76%, var(--stage-fg));
  stroke-dasharray: 2 2;
  stroke-width: 1;
}
:root[data-magnetic-pointer-style="precision"] .magnetic-pointer__shape {
  filter: none;
}

:root[data-magnetic-pointer-style="inverse"] .magnetic-pointer__shape {
  filter: none;
  mix-blend-mode: difference;
}
:root[data-magnetic-pointer-style="inverse"] .magnetic-pointer__shape polygon {
  fill: rgba(255, 255, 255, 0.92);
  stroke: white;
  stroke-width: 0;
}

.magnetic-pointer__dot {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 7px;
  height: 7px;
  border: 1px solid color-mix(in srgb, var(--surface-2) 35%, transparent);
  border-radius: 50%;
  background: var(--stage-fg);
  box-shadow: 0 0 10px color-mix(in srgb, var(--accent) 46%, transparent);
  transform: translate(-50%, -50%);
  transition:
    width 160ms ease,
    height 160ms ease,
    opacity 160ms ease,
    transform 100ms ease;
}
.magnetic-pointer[data-magnetic="true"] .magnetic-pointer__dot {
  width: 3px;
  height: 3px;
  opacity: 0.72;
}

:root:is(
    [data-magnetic-pointer-style="corners"],
    [data-magnetic-pointer-style="corners-hairline"],
    [data-magnetic-pointer-style="corners-axis"],
    [data-magnetic-pointer-style="corners-contrast"]
  )
  .magnetic-pointer__dot {
  background: color-mix(in srgb, var(--stage-fg) 70%, var(--accent));
  box-shadow: 0 0 8px color-mix(in srgb, var(--accent) 36%, transparent);
}
:root[data-magnetic-pointer-style="corners-hairline"] .magnetic-pointer__dot {
  width: 4px;
  height: 4px;
  background: var(--stage-fg);
  box-shadow: none;
}
:root[data-magnetic-pointer-style="corners-axis"] .magnetic-pointer__dot {
  width: 6px;
  height: 6px;
  border-color: var(--accent);
  background: transparent;
  box-shadow: none;
}
:root[data-magnetic-pointer-style="corners-contrast"] .magnetic-pointer__dot {
  width: 4px;
  height: 4px;
  border-color: transparent;
  background: var(--accent);
  box-shadow: 0 0 10px color-mix(in srgb, var(--accent) 50%, transparent);
}
:root[data-magnetic-pointer-style="glass"] .magnetic-pointer__dot {
  background: var(--accent);
  box-shadow: 0 0 12px color-mix(in srgb, var(--accent) 50%, transparent);
}
:root[data-magnetic-pointer-style="precision"] .magnetic-pointer__dot {
  width: 5px;
  height: 5px;
  background: var(--stage-fg);
  box-shadow: none;
}
:root[data-magnetic-pointer-style="inverse"] .magnetic-pointer__dot {
  border-color: transparent;
  background: white;
  box-shadow: none;
  mix-blend-mode: difference;
}
.magnetic-pointer[data-pressed="true"] .magnetic-pointer__dot {
  transform: translate(-50%, -50%) scale(1.7);
}

@media (hover: none), (pointer: coarse), (prefers-reduced-motion: reduce) {
  .magnetic-pointer {
    display: none;
  }
}
</style>
