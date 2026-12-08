import * as THREE from "three";

import {
  createWorksCardPresentation,
  WORKS_CARD_PRESET,
  WORKS_WEBGL_GLASS_PROFILE,
} from "@/components/home/works/works-card-preset";
import type { ThemeMode } from "@/composables/useTheme";
import type { WorkProjectData } from "@/types/content";

export type WorksOrbitCardAction = "live" | "github";
export type WorksCardsLayout = "orbit" | "case";
export type WorksOrbitCardReleaseResult =
  | { action: "launch"; url: string }
  | { action: "resume" }
  | null;

export interface WorksOrbitCardHit {
  slug: string;
  action: WorksOrbitCardAction;
  url: string;
}

export interface WorksOrbitCardFrame {
  angle: number;
  depth: number;
  frontness: number;
  opacity: number;
  position: { x: number; y: number; z: number };
  scale: number;
}

export interface WorksOrbitCardFrameOptions {
  center?: { x: number; y: number; z: number };
  count: number;
  elapsed: number;
  index: number;
  radiusX?: number;
  radiusY?: number;
  radiusZ?: number;
  phaseOffset?: number;
  reducedMotion?: boolean;
}

export interface WorksOrbitCardScreenBounds {
  corners?: readonly [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
  ];
  halfHeight: number;
  halfWidth: number;
  x: number;
  y: number;
}

export interface WorksCaseGridSlot {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface WorksCaseGridLayout {
  cardHeight: number;
  cardWidth: number;
  centerY: number;
  columns: number;
  count: number;
  gap: number;
  gridHeight: number;
  rows: number;
}

interface WorksOrbitCardsUpdateOptions {
  camera: THREE.PerspectiveCamera;
  center: THREE.Vector3;
  delta: number;
  elapsed: number;
  layout: WorksCardsLayout;
  pointerNdc?: THREE.Vector2;
  reducedMotion: boolean;
  viewport: { width: number; height: number };
  visible: boolean;
}

export interface WorksOrbitCards {
  group: THREE.Group;
  beginDrag: (hit: WorksOrbitCardHit, pointerNdc: THREE.Vector2) => void;
  captureBackdrop: (
    renderer: THREE.WebGLRenderer,
    scene?: THREE.Scene,
    camera?: THREE.Camera,
  ) => void;
  clearInteraction: () => void;
  dispose: () => void;
  drag: (pointerNdc: THREE.Vector2) => void;
  getActionScreenBounds: (hit: WorksOrbitCardHit) => WorksOrbitCardScreenBounds | null;
  getScreenBounds: (slug: string) => WorksOrbitCardScreenBounds | null;
  hasActiveTransform: () => boolean;
  isInteracting: () => boolean;
  isLayoutTransitioning: () => boolean;
  pick: (raycaster: THREE.Raycaster, pointerNdc?: THREE.Vector2) => WorksOrbitCardHit | null;
  pickHover: (raycaster: THREE.Raycaster, pointerNdc?: THREE.Vector2) => WorksOrbitCardHit | null;
  release: (elapsed: number) => WorksOrbitCardReleaseResult;
  setHovered: (hit: WorksOrbitCardHit | null) => void;
  setTheme: (theme: ThemeMode) => void;
  update: (options: WorksOrbitCardsUpdateOptions) => void;
}

interface WorksLocalRect {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

interface CardInteractionState {
  grabOffset: THREE.Vector3 | null;
  hit: WorksOrbitCardHit;
  pickupElapsed: number;
  pointerNdc: THREE.Vector2;
  slug: string;
  startPointerNdc: THREE.Vector2;
  startPosition: THREE.Vector3;
  startQuaternion: THREE.Quaternion;
  startRenderOrder: number;
  startScale: number;
}

interface MutableCorner {
  x: number;
  y: number;
}

interface MutableScreenBounds {
  corners: [MutableCorner, MutableCorner, MutableCorner, MutableCorner];
  halfHeight: number;
  halfWidth: number;
  x: number;
  y: number;
}

interface CardScreenHit extends MutableScreenBounds {
  actions: Record<WorksOrbitCardAction, MutableScreenBounds>;
  frontness: number;
  renderOrder: number;
  githubHit: WorksOrbitCardHit;
  liveHit: WorksOrbitCardHit;
}

interface CardReturnState {
  startedAt: number;
  startPosition: THREE.Vector3;
  startScale: number;
}

const TAU = Math.PI * 2;
const ORBIT_SPEED = 0.24;
const WORKS_ORBIT_CARD_WORLD_SCALE = 0.875;
export const WORKS_ORBIT_CARD_SIZE = {
  height: (WORKS_CARD_PRESET.height / 100) * WORKS_ORBIT_CARD_WORLD_SCALE,
  width: (WORKS_CARD_PRESET.width / 100) * WORKS_ORBIT_CARD_WORLD_SCALE,
} as const;
const CARD_WIDTH = WORKS_ORBIT_CARD_SIZE.width;
const CARD_HEIGHT = WORKS_ORBIT_CARD_SIZE.height;
const CARD_ASPECT = CARD_WIDTH / CARD_HEIGHT;
const TEXTURE_SCALE = 2;
const TEXTURE_WIDTH = WORKS_CARD_PRESET.width * TEXTURE_SCALE;
const TEXTURE_HEIGHT = WORKS_CARD_PRESET.height * TEXTURE_SCALE;
const WORKS_ACTION_TEXTURE_RECTS = {
  live: { bottom: 358, left: 512, right: 664, top: 316 },
  github: { bottom: 412, left: 536, right: 664, top: 370 },
} as const;
const toLocalRect = (r: {
  bottom: number;
  left: number;
  right: number;
  top: number;
}): WorksLocalRect => ({
  bottom: (0.5 - r.bottom / TEXTURE_HEIGHT) * CARD_HEIGHT,
  left: (r.left / TEXTURE_WIDTH - 0.5) * CARD_WIDTH,
  right: (r.right / TEXTURE_WIDTH - 0.5) * CARD_WIDTH,
  top: (0.5 - r.top / TEXTURE_HEIGHT) * CARD_HEIGHT,
});
const WORKS_ACTION_LOCAL_RECTS = {
  live: toLocalRect(WORKS_ACTION_TEXTURE_RECTS.live),
  github: toLocalRect(WORKS_ACTION_TEXTURE_RECTS.github),
} as const;
const WORKS_CARD_LOCAL_RECT: WorksLocalRect = {
  bottom: -CARD_HEIGHT / 2,
  left: -CARD_WIDTH / 2,
  right: CARD_WIDTH / 2,
  top: CARD_HEIGHT / 2,
};

const DRAG_DISTANCE = 5.2;
const LAUNCH_ZONE_HALF_NDC = 0.28;
const MAGNET_FALLOFF_NDC = 0.78;
const LAYOUT_DURATION = 0.72;
const LAYOUT_EPS = 0.001;
const CASE_GAP_PX = 24;
const CASE_Y_OFFSET_PX = 18;
const HOVER_MAX_TILT = THREE.MathUtils.degToRad(6.5);
const ORBIT_SAFE_AREA = { bottom: 32, side: 24, top: 104 } as const;
export const WORKS_ORBIT_CARD_RENDER_LAYER = 1;
export const BACKDROP_DOWNSAMPLE_SCALE = 0.5;

export function resolveBackdropTargetSize(
  drawingWidth: number,
  drawingHeight: number,
  scale = BACKDROP_DOWNSAMPLE_SCALE,
) {
  const safeScale = Number.isFinite(scale) && scale > 0 ? Math.min(scale, 1) : BACKDROP_DOWNSAMPLE_SCALE;
  const safeW = Number.isFinite(drawingWidth) ? Math.max(drawingWidth, 1) : 1;
  const safeH = Number.isFinite(drawingHeight) ? Math.max(drawingHeight, 1) : 1;
  return {
    width: Math.max(1, Math.round(safeW * safeScale)),
    height: Math.max(1, Math.round(safeH * safeScale)),
  };
}

export const LIQUID_GLASS_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// 5-tap deterministic frosted disk replaces the 16-tap Monte Carlo loop (~3.2x fewer tex fetches, zero noise grain).
export const LIQUID_GLASS_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uBackdrop;
  uniform vec2 uResolution;
  uniform vec2 uPointer;
  uniform vec2 uCardSize;
  uniform vec3 uBaseColor;
  uniform vec3 uGlassTint;
  uniform float uAberration;
  uniform float uBevelDepth;
  uniform float uBevelWidth;
  uniform float uDayBorderWidthPx;
  uniform float uDayMode;
  uniform float uFrost;
  uniform float uGlassOpacity;
  uniform float uHover;
  uniform float uRefraction;
  uniform float uRimWidthPx;
  uniform float uSaturation;
  uniform float uTintStrength;
  uniform float uViewAlpha;
  varying vec2 vUv;

  float roundedBoxSdf(vec2 p, vec2 b, float r) {
    vec2 d = abs(p) - b + r;
    return min(max(d.x, d.y), 0.0) + length(max(d, 0.0)) - r;
  }
  vec3 readBackdrop(vec2 uv) {
    vec4 s = texture2D(uBackdrop, clamp(uv, vec2(0.001), vec2(0.999)));
    return mix(uBaseColor, clamp(s.rgb / max(s.a, 0.001), 0.0, 1.0), smoothstep(0.0, 0.92, s.a));
  }
  vec3 readFrostedBackdrop(vec2 uv, vec2 px) {
    vec2 r = px * (uFrost * 3.0);
    vec3 c = readBackdrop(uv) * 0.28
      + (readBackdrop(uv + vec2(r.x, r.y * 0.5))
       + readBackdrop(uv + vec2(-r.x * 0.5, r.y))
       + readBackdrop(uv + vec2(-r.x, -r.y * 0.5))
       + readBackdrop(uv + vec2(r.x * 0.5, -r.y))) * 0.18;
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return mix(vec3(luma), c, uSaturation);
  }
  vec3 screenBlend(vec3 a, vec3 b) { return 1.0 - (1.0 - a) * (1.0 - b); }
  vec3 overlayBlend(vec3 a, vec3 b) {
    return mix(2.0 * a * b, 1.0 - 2.0 * (1.0 - a) * (1.0 - b), step(vec3(0.5), a));
  }

  void main() {
    vec2 p = (vUv - 0.5) * vec2(${CARD_ASPECT.toFixed(6)}, 1.0);
    vec2 halfSize = vec2(${(CARD_ASPECT * 0.5 - 0.012).toFixed(6)}, 0.488);
    float rad = ${(WORKS_CARD_PRESET.cornerRadius / WORKS_CARD_PRESET.height).toFixed(6)};
    float dist = roundedBoxSdf(p, halfSize, rad);
    if (dist > 0.0) discard;

    float eps = 0.003;
    vec2 normal = normalize(vec2(
      roundedBoxSdf(p + vec2(eps, 0.0), halfSize, rad) - roundedBoxSdf(p - vec2(eps, 0.0), halfSize, rad),
      roundedBoxSdf(p + vec2(0.0, eps), halfSize, rad) - roundedBoxSdf(p - vec2(0.0, eps), halfSize, rad)
    ) + vec2(0.0001));

    float inside = -dist;
    float edge = 1.0 - smoothstep(0.0, uBevelWidth, inside);
    vec2 invRes = 1.0 / max(uResolution, vec2(1.0));
    vec2 screenUv = gl_FragCoord.xy * invRes;
    vec2 disp = normal * (edge * uRefraction + pow(edge, 10.0) * uBevelDepth);
    vec2 refractedUv = screenUv - disp;
    vec3 refracted = readFrostedBackdrop(refractedUv, invRes);
    if (uAberration > 0.0) {
      vec2 chroma = disp * uAberration;
      refracted.r = readBackdrop(refractedUv - chroma).r;
      refracted.b = readBackdrop(refractedUv + chroma).b;
    }

    vec2 pVec = normalize((uPointer - screenUv) * vec2(uResolution.x * invRes.y, 1.0) + vec2(0.0001));
    float pLight = max(dot(normal, pVec), 0.0);
    float aLight = max(dot(normal, normalize(vec2(-0.72, 0.68))), 0.0);
    float rimW = uRimWidthPx / max(uCardSize.y, 1.0);
    float screenRim = 1.0 - smoothstep(0.0, rimW * 1.8, inside);
    float overlayRim = smoothstep(rimW * 1.5, rimW * 3.0, inside) * (1.0 - smoothstep(rimW * 3.0, rimW * 7.0, inside));
    float dayBorder = 1.0 - smoothstep(0.0, (uDayBorderWidthPx / max(uCardSize.y, 1.0)) * 1.15, inside);

    vec3 color = mix(refracted, uGlassTint, uTintStrength + edge * 0.045);
    color = mix(color, vec3(0.0), dayBorder * uDayMode * 0.2);
    color = mix(color, screenBlend(color, vec3(1.0)), clamp(screenRim * (0.16 + pLight * 0.26 + aLight * 0.16), 0.0, 0.72));
    color = mix(color, overlayBlend(color, mix(uGlassTint, vec3(1.0), 0.7)), overlayRim * (0.22 + uHover * 0.08));
    gl_FragColor = vec4(color, clamp(uGlassOpacity + screenRim * 0.08, 0.0, 0.88) * uViewAlpha);
  }
`;

// Reusable scratch objects eliminate per-frame heap allocations.
const WHITE_COLOR = new THREE.Color(0xffffff);
const orbitPos = new THREE.Vector3();
const casePos = new THREE.Vector3();
const resolvedPos = new THREE.Vector3();
const scratchRay = new THREE.Raycaster();
const dragPos = new THREE.Vector3();
const dragCenterNdc = new THREE.Vector2();
const dragCenterPos = new THREE.Vector3();
const dragTargetPos = new THREE.Vector3();
const dragTargetQuat = new THREE.Quaternion();
const camSpacePos = new THREE.Vector3();
const caseNdc = new THREE.Vector2();
const lastCenter = new THREE.Vector3();
const fbSize = new THREE.Vector2();
const screenPos = new THREE.Vector3();
const projCorner = new THREE.Vector3();
const orbitRadiiScratch = { radiusX: 6.2, radiusY: 2.6, radiusZ: 6.2 };
const orbitFrameScratch: WorksOrbitCardFrame = {
  angle: 0,
  depth: 0,
  frontness: 0,
  opacity: 1,
  position: { x: 0, y: 0, z: 0 },
  scale: 1,
};
const hoverTiltScratch = { x: 0, y: 0 };
const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);
const round = (v: number) => Math.round(v * 1e4) / 1e4;
const lerpAlpha = (delta: number, speed: number) => 1 - Math.exp(-Math.max(delta, 0) * speed);
const easeLayout = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const easePickup = (t: number) => {
  const s = clamp(t, 0, 1);
  return s * s * (3 - 2 * s);
};
const lastRadii = { radiusX: 9, radiusY: 2.4, radiusZ: 7.578947368421052 };

function writeWorksOrbitCardFrame(
  out: WorksOrbitCardFrame,
  centerX: number,
  centerY: number,
  centerZ: number,
  count: number,
  elapsed: number,
  index: number,
  radiusX: number,
  radiusY: number,
  radiusZ: number,
  phaseOffset: number,
  reducedMotion: boolean,
): WorksOrbitCardFrame {
  const angle =
    (index / Math.max(count, 1)) * TAU -
    Math.PI * 0.12 +
    phaseOffset +
    (reducedMotion ? 0 : elapsed * ORBIT_SPEED);
  const depth = Math.sin(angle);
  const frontness = (depth + 1) / 2;
  out.angle = round(angle);
  out.depth = round(depth);
  out.frontness = round(frontness);
  out.opacity = 1;
  out.position.x = round(centerX + Math.cos(angle) * radiusX);
  out.position.y = round(centerY - 0.32 + depth * radiusY);
  out.position.z = round(centerZ + depth * radiusZ);
  out.scale = round(0.86 - frontness * 0.16);
  return out;
}

export function createWorksOrbitCardFrame({
  center = { x: 0, y: 0, z: 0 },
  count,
  elapsed,
  index,
  radiusX = 6.2,
  radiusY = 2.6,
  radiusZ = 6.2,
  phaseOffset = 0,
  reducedMotion = false,
}: WorksOrbitCardFrameOptions): WorksOrbitCardFrame {
  return writeWorksOrbitCardFrame(
    {
      angle: 0,
      depth: 0,
      frontness: 0,
      opacity: 1,
      position: { x: 0, y: 0, z: 0 },
      scale: 1,
    },
    center.x,
    center.y,
    center.z,
    count,
    elapsed,
    index,
    radiusX,
    radiusY,
    radiusZ,
    phaseOffset,
    reducedMotion,
  );
}

function writeWorksOrbitRadii(
  width: number,
  out: { radiusX: number; radiusY: number; radiusZ: number },
) {
  out.radiusX = clamp(width / 160, 6.2, 9.2);
  out.radiusY = clamp(width / 600, 2.1, 2.6);
  out.radiusZ = clamp(width / 190, 6.2, 8.2);
  return out;
}

export function getWorksOrbitRadii(width: number) {
  return writeWorksOrbitRadii(width, { radiusX: 0, radiusY: 0, radiusZ: 0 });
}

export const isWorksLaunchZone = (p: THREE.Vector2) =>
  Math.abs(p.x) <= LAUNCH_ZONE_HALF_NDC && Math.abs(p.y) <= LAUNCH_ZONE_HALF_NDC;

export function getWorksCenterMagnetStrength(p: THREE.Vector2, reducedMotion = false) {
  const strength = clamp(1 - Math.hypot(p.x, p.y) / MAGNET_FALLOFF_NDC, 0, 1);
  return reducedMotion ? Math.min(strength, 0.25) : strength;
}

export function resolveWorksCaseGridLayout(
  count: number,
  viewport: { height: number; width: number },
): WorksCaseGridLayout {
  const safeCount = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 1;
  const safeWidth = Number.isFinite(viewport.width) ? Math.max(viewport.width, 1) : 1;
  const safeHeight = Number.isFinite(viewport.height) ? Math.max(viewport.height, 1) : 1;
  const safeCorridorH = Math.max(safeHeight - ORBIT_SAFE_AREA.top - ORBIT_SAFE_AREA.bottom, 0);
  const availW = Math.max(safeWidth - ORBIT_SAFE_AREA.side * 2, 1);
  const availH = Math.max(safeCorridorH - CASE_Y_OFFSET_PX * 2, Math.min(safeCorridorH, 1), 1);
  const availAspect = availW / availH;
  const maxCols = Math.min(
    safeCount,
    Math.max(1, Math.floor((availW + CASE_GAP_PX) / (248 + CASE_GAP_PX))),
  );
  let best:
    | (WorksCaseGridLayout & { aspectError: number; emptySlots: number; scale: number })
    | null = null;

  for (let columns = 1; columns <= maxCols; columns += 1) {
    const rows = Math.ceil(safeCount / columns);
    const natW = columns * WORKS_CARD_PRESET.width + (columns - 1) * CASE_GAP_PX;
    const natH = rows * WORKS_CARD_PRESET.height + (rows - 1) * CASE_GAP_PX;
    const scale = Math.min(1, availW / natW, availH / natH);
    const cardWidth = WORKS_CARD_PRESET.width * scale;
    const cardHeight = WORKS_CARD_PRESET.height * scale;
    const gap = CASE_GAP_PX * scale;
    const gridHeight = rows * cardHeight + (rows - 1) * gap;
    const halfSlack = Math.max(0, (safeCorridorH - gridHeight) * 0.5);
    const yOffset = Math.min(CASE_Y_OFFSET_PX * scale, halfSlack);
    const candidate = {
      aspectError: Math.abs(Math.log(natW / natH / availAspect)),
      cardHeight,
      cardWidth,
      centerY: ORBIT_SAFE_AREA.top + safeCorridorH * 0.5 + yOffset,
      columns,
      count: safeCount,
      emptySlots: columns * rows - safeCount,
      gap,
      gridHeight,
      rows,
      scale,
    };
    if (
      !best ||
      candidate.scale > best.scale + 0.001 ||
      (Math.abs(candidate.scale - best.scale) <= 0.001 &&
        (candidate.emptySlots < best.emptySlots ||
          (candidate.emptySlots === best.emptySlots && candidate.aspectError < best.aspectError)))
    ) {
      best = candidate;
    }
  }
  const { aspectError: _a, emptySlots: _e, scale: _s, ...layout } = best!;
  return layout;
}

function getCaseSlotFromLayout(index: number, layout: WorksCaseGridLayout): WorksCaseGridSlot {
  const safeIdx = Number.isFinite(index) ? clamp(Math.floor(index), 0, layout.count - 1) : 0;
  const row = Math.floor(safeIdx / layout.columns);
  const col = safeIdx % layout.columns;
  const inRow = Math.min(layout.columns, Math.max(layout.count - row * layout.columns, 1));
  const rowW = inRow * layout.cardWidth + (inRow - 1) * layout.gap;
  return {
    height: layout.cardHeight,
    width: layout.cardWidth,
    x: -rowW * 0.5 + layout.cardWidth * 0.5 + col * (layout.cardWidth + layout.gap),
    y:
      layout.centerY -
      layout.gridHeight * 0.5 +
      layout.cardHeight * 0.5 +
      row * (layout.cardHeight + layout.gap),
  };
}

export function getWorksCaseGridSlot(
  index: number,
  count: number,
  viewport: { height: number; width: number },
) {
  const safeWidth = Number.isFinite(viewport.width) ? Math.max(viewport.width, 1) : 1;
  const slot = getCaseSlotFromLayout(index, resolveWorksCaseGridLayout(count, viewport));
  slot.x += safeWidth * 0.5;
  return slot;
}

function setCasePositionAndScale(
  camera: THREE.PerspectiveCamera,
  slot: WorksCaseGridSlot,
  viewport: { width: number; height: number },
) {
  caseNdc.set(
    (slot.x / Math.max(viewport.width, 1)) * 2 - 1,
    1 - (slot.y / Math.max(viewport.height, 1)) * 2,
  );
  scratchRay.setFromCamera(caseNdc, camera);
  casePos.copy(scratchRay.ray.origin).addScaledVector(scratchRay.ray.direction, DRAG_DISTANCE);
  const depth = Math.max(
    Math.abs(camSpacePos.copy(casePos).applyMatrix4(camera.matrixWorldInverse).z),
    0.001,
  );
  const viewW = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * depth * camera.aspect;
  return ((slot.width / Math.max(viewport.width, 1)) * viewW) / CARD_WIDTH;
}

function getPointerWorld(
  pointerNdc: THREE.Vector2,
  camera: THREE.PerspectiveCamera,
  target = dragPos,
) {
  scratchRay.setFromCamera(pointerNdc, camera);
  return target
    .copy(scratchRay.ray.origin)
    .addScaledVector(scratchRay.ray.direction, DRAG_DISTANCE);
}

function getDragScale(camera: THREE.PerspectiveCamera, frameScale: number, strength: number) {
  const viewW =
    2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * DRAG_DISTANCE * camera.aspect;
  const maxScale = (viewW * 0.46) / CARD_WIDTH;
  const minScale = Math.max(frameScale * 1.06, maxScale * 0.72);
  return THREE.MathUtils.lerp(minScale, Math.max(minScale, maxScale), strength);
}

function createMutableScreenBounds(): MutableScreenBounds {
  return {
    corners: [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ],
    halfHeight: 0,
    halfWidth: 0,
    x: 0,
    y: 0,
  };
}

function createCardScreenHit(
  liveHit: WorksOrbitCardHit,
  githubHit: WorksOrbitCardHit,
): CardScreenHit {
  return {
    ...createMutableScreenBounds(),
    actions: {
      live: createMutableScreenBounds(),
      github: createMutableScreenBounds(),
    },
    frontness: 0,
    renderOrder: 0,
    githubHit,
    liveHit,
  };
}

function writeProjectBounds(
  camera: THREE.PerspectiveCamera,
  group: THREE.Group,
  rect: WorksLocalRect,
  out: MutableScreenBounds,
): MutableScreenBounds {
  const c0 = out.corners[0];
  const c1 = out.corners[1];
  const c2 = out.corners[2];
  const c3 = out.corners[3];
  projCorner.set(rect.left, rect.top, 0.03).applyMatrix4(group.matrixWorld).project(camera);
  c0.x = projCorner.x;
  c0.y = projCorner.y;
  projCorner.set(rect.right, rect.top, 0.03).applyMatrix4(group.matrixWorld).project(camera);
  c1.x = projCorner.x;
  c1.y = projCorner.y;
  projCorner.set(rect.right, rect.bottom, 0.03).applyMatrix4(group.matrixWorld).project(camera);
  c2.x = projCorner.x;
  c2.y = projCorner.y;
  projCorner.set(rect.left, rect.bottom, 0.03).applyMatrix4(group.matrixWorld).project(camera);
  c3.x = projCorner.x;
  c3.y = projCorner.y;

  const left = Math.min(c0.x, c1.x, c2.x, c3.x);
  const right = Math.max(c0.x, c1.x, c2.x, c3.x);
  const bottom = Math.min(c0.y, c1.y, c2.y, c3.y);
  const top = Math.max(c0.y, c1.y, c2.y, c3.y);
  out.halfHeight = (top - bottom) / 2;
  out.halfWidth = (right - left) / 2;
  out.x = (left + right) / 2;
  out.y = (top + bottom) / 2;
  return out;
}

function writeScreenHit(
  camera: THREE.PerspectiveCamera,
  cardGroup: THREE.Group,
  liveHit: WorksOrbitCardHit,
  githubHit: WorksOrbitCardHit,
  frontness: number,
  renderOrder: number,
  out: CardScreenHit,
): CardScreenHit {
  cardGroup.updateWorldMatrix(true, false);
  writeProjectBounds(camera, cardGroup, WORKS_CARD_LOCAL_RECT, out);
  writeProjectBounds(camera, cardGroup, WORKS_ACTION_LOCAL_RECTS.live, out.actions.live);
  writeProjectBounds(camera, cardGroup, WORKS_ACTION_LOCAL_RECTS.github, out.actions.github);
  out.frontness = frontness;
  out.renderOrder = renderOrder;
  out.liveHit = liveHit;
  out.githubHit = githubHit;
  return out;
}

function containsPoint(bounds: WorksOrbitCardScreenBounds, p: THREE.Vector2) {
  if (!bounds.corners) {
    return (
      Math.abs(p.x - bounds.x) <= bounds.halfWidth && Math.abs(p.y - bounds.y) <= bounds.halfHeight
    );
  }
  let pos = false;
  let neg = false;
  for (let i = 0; i < 4; i++) {
    const a = bounds.corners[i]!;
    const b = bounds.corners[(i + 1) & 3]!;
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    pos ||= cross > 0;
    neg ||= cross < 0;
    if (pos && neg) return false;
  }
  return true;
}

export function constrainOrbitToViewport(
  camera: THREE.PerspectiveCamera,
  position: THREE.Vector3,
  scale: number,
  rotZ: number,
  viewport: { width: number; height: number },
) {
  screenPos.copy(position).project(camera);
  const depth = Math.max(
    Math.abs(camSpacePos.copy(position).applyMatrix4(camera.matrixWorldInverse).z),
    0.001,
  );
  const viewH = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * depth;
  const viewW = viewH * camera.aspect;
  const cos = Math.abs(Math.cos(rotZ));
  const sin = Math.abs(Math.sin(rotZ));
  const halfW = ((CARD_WIDTH * cos + CARD_HEIGHT * sin) * scale) / viewW;
  const halfH = ((CARD_HEIGHT * cos + CARD_WIDTH * sin) * scale) / viewH;
  const sideInset = (ORBIT_SAFE_AREA.side * 2) / Math.max(viewport.width, 1);
  const topInset = (ORBIT_SAFE_AREA.top * 2) / Math.max(viewport.height, 1);
  const bottomInset = (ORBIT_SAFE_AREA.bottom * 2) / Math.max(viewport.height, 1);
  const clampCenter = (v: number, min: number, max: number) =>
    min > max ? (min + max) * 0.5 : clamp(v, min, max);
  const nx = clampCenter(screenPos.x, -1 + sideInset + halfW, 1 - sideInset - halfW);
  const ny = clampCenter(screenPos.y, -1 + bottomInset + halfH, 1 - topInset - halfH);
  if (nx === screenPos.x && ny === screenPos.y) return;
  screenPos.set(nx, ny, screenPos.z).unproject(camera);
  position.copy(screenPos);
}

const workAvatarCache = new Map<string, HTMLImageElement>();
const workAvatarFailures = new Set<string>();

function getWorkAvatar(url: string, onLoad?: () => void) {
  if (typeof Image === "undefined" || workAvatarFailures.has(url)) return null;
  let img = workAvatarCache.get(url);
  const attach = (el: HTMLImageElement) => {
    if (!onLoad) return;
    el.addEventListener("load", onLoad, { once: true });
    el.addEventListener(
      "error",
      () => {
        workAvatarFailures.add(url);
        onLoad();
      },
      { once: true },
    );
  };
  if (!img) {
    img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    workAvatarCache.set(url, img);
    attach(img);
    img.src = url;
  } else if (!img.complete) {
    attach(img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const nr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + nr, y);
  ctx.lineTo(x + w - nr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + nr);
  ctx.lineTo(x + w, y + h - nr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - nr, y + h);
  ctx.lineTo(x + nr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - nr);
  ctx.lineTo(x, y + nr);
  ctx.quadraticCurveTo(x, y, x + nr, y);
  ctx.closePath();
}

export function wrapWorksDescriptionLines(
  text: string,
  maxWidth: number,
  measureWidth: (s: string) => number,
  maxLines = 2,
): { lines: string[]; truncated: boolean } {
  const safeMaxLines = Math.max(1, Math.floor(maxLines));
  const chars = Array.from(text);
  const lines: string[] = [];
  let cur = "";
  let truncated = false;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    const next = cur + ch;
    if (measureWidth(next) <= maxWidth || !cur) {
      cur = next;
      continue;
    }
    if (lines.length + 1 >= safeMaxLines) {
      truncated = true;
      break;
    }
    lines.push(cur);
    cur = ch;
  }
  if (cur && lines.length < safeMaxLines) lines.push(cur);

  if (truncated && lines.length > 0) {
    const lastChars = Array.from(lines[lines.length - 1]!);
    while (lastChars.length > 1 && measureWidth(`${lastChars.join("")}…`) > maxWidth) {
      lastChars.pop();
    }
    const base = lastChars.join("");
    const cleaned = base.replace(/[、，,。；;：:\s]+$/u, "");
    lines[lines.length - 1] = `${cleaned || base}…`;
  }
  return { lines, truncated };
}

function drawTextLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxW: number,
) {
  let out = text;
  while (ctx.measureText(out).width > maxW && out.length > 4) out = `${out.slice(0, -2)}…`;
  ctx.fillText(out, x, y);
}

function drawCardTexture(
  canvas: HTMLCanvasElement,
  work: WorkProjectData,
  index: number,
  theme: ThemeMode,
  onAvatarLoad?: () => void,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const isDay = theme === "day";
  ctx.clearRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);
  const palette = isDay
    ? {
        badgeFill: "rgba(255,255,255,0.3)",
        badgeStroke: "rgba(17,24,39,0.12)",
        fg: "rgba(17,24,39,0.92)",
        muted: "rgba(17,24,39,0.72)",
        shadow: "rgba(255,255,255,0.28)",
      }
    : {
        badgeFill: "rgba(0,0,0,0.1)",
        badgeStroke: "rgba(255,255,255,0.12)",
        fg: "rgba(248,250,255,0.96)",
        muted: "rgba(255,255,255,0.92)",
        shadow: "rgba(0,0,0,0.4)",
      };
  const p = createWorksCardPresentation(work, index);

  ctx.save();
  ctx.shadowBlur = 24;
  ctx.shadowColor = palette.shadow;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = palette.fg;
  ctx.font = '600 40px "Avenir Next", "Segoe UI", sans-serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  drawTextLine(ctx, p.title, 64, 84, 576);
  ctx.restore();

  roundedRect(ctx, 64, 120, 96, 96, 20);
  ctx.fillStyle = palette.badgeFill;
  ctx.fill();
  ctx.strokeStyle = palette.badgeStroke;
  ctx.lineWidth = 2;
  ctx.stroke();

  const avatar = getWorkAvatar(p.avatarUrl, onAvatarLoad);
  let drewAvatar = false;
  if (avatar) {
    try {
      ctx.save();
      roundedRect(ctx, 64, 120, 96, 96, 20);
      ctx.clip();
      ctx.drawImage(avatar, 64, 120, 96, 96);
      drewAvatar = true;
    } catch {
      workAvatarFailures.add(p.avatarUrl);
    } finally {
      ctx.restore();
    }
  }
  if (!drewAvatar) {
    ctx.fillStyle = palette.fg;
    ctx.font = '600 27px "IBM Plex Mono", "Cascadia Code", monospace';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(p.orderLabel, 112, 168);
  }
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = palette.fg;
  ctx.font = '500 32px "Avenir Next", "Segoe UI", sans-serif';
  drawTextLine(ctx, p.kind, 184, 154, 456);

  ctx.fillStyle = palette.muted;
  ctx.font = '400 24px "Avenir Next", "Segoe UI", sans-serif';
  const wrapped = wrapWorksDescriptionLines(p.description, 456, (s) => ctx.measureText(s).width, 2);
  wrapped.lines.forEach((line, i) => ctx.fillText(line, 184, 188 + i * 28));

  ctx.font = '500 25px "Avenir Next", "Segoe UI", sans-serif';
  ctx.fillText(p.actionLabels.website, 64, 344);
  ctx.fillText(p.actionLabels.source, 64, 398);
  ctx.fillStyle = palette.fg;
  ctx.font = '600 25px "Avenir Next", "Segoe UI", sans-serif';
  ctx.textAlign = "right";
  ctx.fillText(p.actionLabels.live, 640, 344);
  ctx.fillText(p.actionLabels.github, 640, 398);
  ctx.textAlign = "left";
}

export function applyGlassMaterialTheme(material: THREE.ShaderMaterial, theme: ThemeMode) {
  const isDay = theme === "day";
  (material.uniforms.uBaseColor.value as THREE.Color).set(isDay ? "#fafaf7" : "#050510");
  (material.uniforms.uGlassTint.value as THREE.Color).set("#ffffff");
  material.uniforms.uAberration.value = isDay ? 0.01 : 0;
  material.uniforms.uDayMode.value = isDay ? 1 : 0;
  material.uniforms.uGlassOpacity.value = isDay ? 0.58 : 0.64;
  material.uniforms.uTintStrength.value = isDay ? 0.18 : 0.075;
}

export function createWorksLiquidGlassMaterial(backdropTexture: THREE.Texture, theme: ThemeMode) {
  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    fragmentShader: LIQUID_GLASS_FRAGMENT_SHADER,
    side: THREE.DoubleSide,
    toneMapped: false,
    transparent: true,
    uniforms: {
      uAberration: { value: WORKS_WEBGL_GLASS_PROFILE.aberration },
      uBackdrop: { value: backdropTexture },
      uBaseColor: { value: new THREE.Color() },
      uBevelDepth: { value: WORKS_WEBGL_GLASS_PROFILE.bevelDepth },
      uBevelWidth: { value: WORKS_WEBGL_GLASS_PROFILE.bevelWidth },
      uCardSize: { value: new THREE.Vector2(WORKS_CARD_PRESET.width, WORKS_CARD_PRESET.height) },
      uDayBorderWidthPx: { value: WORKS_CARD_PRESET.dayBorderWidth },
      uDayMode: { value: 0 },
      uFrost: { value: WORKS_WEBGL_GLASS_PROFILE.frost },
      uGlassTint: { value: new THREE.Color() },
      uGlassOpacity: { value: 0.64 },
      uHover: { value: 0 },
      uPointer: { value: new THREE.Vector2(0.5, 0.5) },
      uRefraction: { value: WORKS_WEBGL_GLASS_PROFILE.refraction },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uRimWidthPx: { value: WORKS_CARD_PRESET.rimWidth },
      uSaturation: { value: WORKS_CARD_PRESET.saturation },
      uTintStrength: { value: 0.075 },
      uViewAlpha: { value: 1 },
    },
    vertexShader: LIQUID_GLASS_VERTEX_SHADER,
  });
  applyGlassMaterialTheme(material, theme);
  return material;
}

function createBackdropRenderTarget(width: number, height: number) {
  return new THREE.WebGLRenderTarget(width, height, {
    depthBuffer: true,
    generateMipmaps: false,
    magFilter: THREE.LinearFilter,
    minFilter: THREE.LinearFilter,
    stencilBuffer: false,
  });
}

function createBackdropTexture(width: number, height: number) {
  const tex = new THREE.FramebufferTexture(width, height);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  return tex;
}

function writeCardHoverTilt(
  out: { x: number; y: number },
  pointerNdc: { x: number; y: number } | null | undefined,
  hit: { x: number; y: number; halfWidth: number; halfHeight: number } | null | undefined,
  maxTilt = HOVER_MAX_TILT,
): { x: number; y: number } {
  if (
    !pointerNdc ||
    !hit ||
    !Number.isFinite(hit.halfWidth) ||
    !Number.isFinite(hit.halfHeight) ||
    hit.halfWidth <= 0 ||
    hit.halfHeight <= 0 ||
    !Number.isFinite(pointerNdc.x) ||
    !Number.isFinite(pointerNdc.y) ||
    !Number.isFinite(hit.x) ||
    !Number.isFinite(hit.y)
  ) {
    out.x = 0;
    out.y = 0;
    return out;
  }
  const safeMaxTilt = Number.isFinite(maxTilt) && maxTilt >= 0 ? maxTilt : HOVER_MAX_TILT;
  const rawX = (pointerNdc.y - hit.y) / hit.halfHeight;
  const rawY = (pointerNdc.x - hit.x) / hit.halfWidth;
  out.x = (Number.isFinite(rawX) ? clamp(rawX, -1, 1) : Math.sign(rawX) || 0) * safeMaxTilt;
  out.y = (Number.isFinite(rawY) ? clamp(rawY, -1, 1) : Math.sign(rawY) || 0) * safeMaxTilt;
  return out;
}

/**
 * Computes bounded card hover tilt while guarding against zero/non-finite
 * projected half-extents so division by zero can never poison `hoverTilt`
 * with `NaN`.
 */
export function computeCardHoverTilt(
  pointerNdc: { x: number; y: number } | null | undefined,
  hit: { x: number; y: number; halfWidth: number; halfHeight: number } | null | undefined,
  maxTilt = HOVER_MAX_TILT,
): { x: number; y: number } {
  return writeCardHoverTilt({ x: 0, y: 0 }, pointerNdc, hit, maxTilt);
}

export function createWorksOrbitCards({
  theme,
  works,
}: {
  theme: ThemeMode;
  works: WorkProjectData[];
}): WorksOrbitCards {
  const group = new THREE.Group();
  group.name = "works-orbit-cards";
  group.visible = false;

  const backdropTarget = createBackdropRenderTarget(1, 1);
  let fallbackBackdropTexture: THREE.FramebufferTexture | null = null;
  const cardGeometry = new THREE.PlaneGeometry(CARD_WIDTH, CARD_HEIGHT);
  const makeHitGeo = (r: WorksLocalRect) =>
    new THREE.PlaneGeometry(r.right - r.left, r.top - r.bottom);
  const actionHitGeometries = {
    live: makeHitGeo(WORKS_ACTION_LOCAL_RECTS.live),
    github: makeHitGeo(WORKS_ACTION_LOCAL_RECTS.github),
  };
  // Keeping hit meshes on WORKS_ORBIT_CARD_RENDER_LAYER with visible: false ensures
  // they never enter the Layer 0 background pass or emit Layer 1 draw calls, while
  // pickFallback enables WORKS_ORBIT_CARD_RENDER_LAYER on the Raycaster when needed.
  const hitMaterial = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });

  const hitMeshes: THREE.Mesh[] = [];
  const cards = works.map((work, index) => {
    const canvas = document.createElement("canvas");
    canvas.width = TEXTURE_WIDTH;
    canvas.height = TEXTURE_HEIGHT;
    let cardTheme = theme;
    let disposed = false;
    let texture: THREE.CanvasTexture | null = null;
    drawCardTexture(canvas, work, index, theme, () => {
      if (disposed) return;
      drawCardTexture(canvas, work, index, cardTheme);
      if (texture) texture.needsUpdate = true;
    });
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;

    const cardMaterial = new THREE.MeshBasicMaterial({
      alphaTest: 0.02,
      color: 0xffffff,
      depthTest: true,
      depthWrite: false,
      map: texture,
      opacity: 1,
      side: THREE.DoubleSide,
      toneMapped: false,
      transparent: true,
    });
    const cardMesh = new THREE.Mesh(cardGeometry, cardMaterial);
    cardMesh.name = `work-card-content-${work.slug}`;
    cardMesh.position.z = 0.018;
    cardMesh.renderOrder = 91;
    cardMesh.layers.set(WORKS_ORBIT_CARD_RENDER_LAYER);

    const glassMaterial = createWorksLiquidGlassMaterial(backdropTarget.texture, theme);
    glassMaterial.depthTest = true;
    const glassMesh = new THREE.Mesh(cardGeometry, glassMaterial);
    glassMesh.name = `work-card-glass-${work.slug}`;
    glassMesh.renderOrder = 90;
    glassMesh.layers.set(WORKS_ORBIT_CARD_RENDER_LAYER);

    const liveHit: WorksOrbitCardHit = { action: "live", slug: work.slug, url: work.liveUrl };
    const githubHit: WorksOrbitCardHit = { action: "github", slug: work.slug, url: work.githubUrl };
    const makeHitMesh = (
      geo: THREE.PlaneGeometry,
      rect: WorksLocalRect,
      hit: WorksOrbitCardHit,
    ) => {
      const m = new THREE.Mesh(geo, hitMaterial);
      m.userData = hit;
      m.renderOrder = 120;
      m.layers.set(WORKS_ORBIT_CARD_RENDER_LAYER);
      m.position.set((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2, 0.03);
      return m;
    };
    const liveHitMesh = makeHitMesh(
      actionHitGeometries.live,
      WORKS_ACTION_LOCAL_RECTS.live,
      liveHit,
    );
    const githubHitMesh = makeHitMesh(
      actionHitGeometries.github,
      WORKS_ACTION_LOCAL_RECTS.github,
      githubHit,
    );
    hitMeshes.push(liveHitMesh, githubHitMesh);

    const cardGroup = new THREE.Group();
    cardGroup.name = `work-orbit-card-${work.slug}`;
    cardGroup.add(glassMesh, cardMesh, liveHitMesh, githubHitMesh);
    group.add(cardGroup);

    return {
      cardMaterial,
      cardMesh,
      glassMaterial,
      glassMesh,
      group: cardGroup,
      texture,
      work,
      index,
      liveHit,
      githubHit,
      hoverScale: 1,
      hoverTilt: new THREE.Vector2(),
      screenHitBuffers: [
        createCardScreenHit(liveHit, githubHit),
        createCardScreenHit(liveHit, githubHit),
      ] as [CardScreenHit, CardScreenHit],
      dispose() {
        disposed = true;
        texture.dispose();
        cardMaterial.dispose();
        glassMaterial.dispose();
      },
      redrawTexture(nextTheme: ThemeMode) {
        if (disposed) return;
        cardTheme = nextTheme;
        drawCardTexture(canvas, work, index, nextTheme);
        texture.needsUpdate = true;
      },
    };
  });
  const cardsBySlug = new Map(cards.map((c) => [c.work.slug, c]));

  let hoveredSlug: string | null = null;
  let interaction: CardInteractionState | null = null;
  let interactionEnabled = false;
  let hasResolvedVisibility = false;
  let viewAlpha = 0;
  let layoutProgress = 0;
  let layoutTransitionElapsed = 0;
  let layoutTransitionStart = 0;
  let layoutTarget = 0;
  let lastReducedMotion = false;
  let lastVisible = false;
  let lastDelta = 0;
  let screenHitParity: 0 | 1 = 0;
  const phaseOffsets = new Map<string, number>();
  const returnStates = new Map<string, CardReturnState>();
  let screenHits = new Map<string, CardScreenHit>();
  let prevScreenHits = new Map<string, CardScreenHit>();
  let caseSlots: WorksCaseGridSlot[] = [];
  let caseW = -1;
  let caseH = -1;

  function resolveCaseSlots(viewport: { width: number; height: number }) {
    if (viewport.width === caseW && viewport.height === caseH && caseSlots.length === cards.length)
      return caseSlots;
    const layout = resolveWorksCaseGridLayout(cards.length, viewport);
    caseSlots = cards.map((_, i) => {
      const slot = getCaseSlotFromLayout(i, layout);
      slot.x += viewport.width * 0.5;
      return slot;
    });
    caseW = viewport.width;
    caseH = viewport.height;
    return caseSlots;
  }

  function findTopScreenHit(p: THREE.Vector2) {
    let top: CardScreenHit | undefined;
    for (const hit of screenHits.values()) {
      if (!containsPoint(hit, p)) continue;
      if (
        !top ||
        hit.renderOrder > top.renderOrder ||
        (hit.renderOrder === top.renderOrder && hit.frontness > top.frontness)
      ) {
        top = hit;
      }
    }
    return top;
  }

  function pickFallback(raycaster: THREE.Raycaster): WorksOrbitCardHit | null {
    const prevMask = raycaster.layers.mask;
    raycaster.layers.enable(WORKS_ORBIT_CARD_RENDER_LAYER);
    try {
      const hit = raycaster.intersectObjects(hitMeshes, false)[0]?.object.userData as
        | Partial<WorksOrbitCardHit>
        | undefined;
      return hit?.slug && hit.action && hit.url
        ? { action: hit.action, slug: hit.slug, url: hit.url }
        : null;
    } finally {
      raycaster.layers.mask = prevMask;
    }
  }

  return {
    group,
    beginDrag(hit, pointerNdc) {
      const card = cardsBySlug.get(hit.slug);
      if (!card) return;
      returnStates.delete(card.work.slug);
      interaction = {
        grabOffset: null,
        hit: { action: "live", slug: card.work.slug, url: card.work.liveUrl },
        pickupElapsed: 0,
        pointerNdc: pointerNdc.clone(),
        slug: card.work.slug,
        startPointerNdc: pointerNdc.clone(),
        startPosition: card.group.position.clone(),
        startQuaternion: card.group.quaternion.clone(),
        startRenderOrder: card.group.renderOrder,
        startScale: card.group.scale.x,
      };
      hoveredSlug = card.work.slug;
    },
    captureBackdrop(renderer, scene, camera) {
      renderer.getDrawingBufferSize(fbSize);
      const fullW = Math.max(1, Math.round(fbSize.x));
      const fullH = Math.max(1, Math.round(fbSize.y));
      for (const card of cards) {
        (card.glassMaterial.uniforms.uResolution.value as THREE.Vector2).set(fullW, fullH);
      }
      if (scene && camera && typeof renderer.setRenderTarget === "function") {
        const targetSize = resolveBackdropTargetSize(fullW, fullH);
        if (
          backdropTarget.width !== targetSize.width ||
          backdropTarget.height !== targetSize.height
        ) {
          backdropTarget.setSize(targetSize.width, targetSize.height);
        }
        for (const card of cards) {
          if (card.glassMaterial.uniforms.uBackdrop.value !== backdropTarget.texture) {
            card.glassMaterial.uniforms.uBackdrop.value = backdropTarget.texture;
          }
        }
        const prevTarget = renderer.getRenderTarget();
        const prevAutoClear = renderer.autoClear;
        try {
          renderer.setRenderTarget(backdropTarget);
          renderer.autoClear = false;
          renderer.clear(true, true, false);
          renderer.render(scene, camera);
        } finally {
          renderer.setRenderTarget(prevTarget);
          renderer.autoClear = prevAutoClear;
        }
        return;
      }
      const img = fallbackBackdropTexture?.image as { height: number; width: number } | undefined;
      if (!fallbackBackdropTexture || img?.width !== fullW || img?.height !== fullH) {
        const prev = fallbackBackdropTexture;
        fallbackBackdropTexture = createBackdropTexture(fullW, fullH);
        for (const card of cards) {
          card.glassMaterial.uniforms.uBackdrop.value = fallbackBackdropTexture;
        }
        prev?.dispose();
      }
      renderer.copyFramebufferToTexture(fallbackBackdropTexture);
    },
    clearInteraction() {
      interaction = null;
    },
    drag(pointerNdc) {
      interaction?.pointerNdc.copy(pointerNdc);
    },
    getActionScreenBounds: (hit) => screenHits.get(hit.slug)?.actions[hit.action] ?? null,
    getScreenBounds(slug) {
      const b = screenHits.get(slug);
      return b
        ? { corners: b.corners, halfHeight: b.halfHeight, halfWidth: b.halfWidth, x: b.x, y: b.y }
        : null;
    },
    dispose() {
      for (const card of cards) card.dispose();
      backdropTarget.dispose();
      fallbackBackdropTexture?.dispose();
      fallbackBackdropTexture = null;
      cardGeometry.dispose();
      actionHitGeometries.live.dispose();
      actionHitGeometries.github.dispose();
      hitMaterial.dispose();
      group.clear();
    },
    hasActiveTransform: () =>
      interaction !== null ||
      Math.abs(layoutProgress - layoutTarget) > LAYOUT_EPS ||
      returnStates.size > 0 ||
      (lastVisible && viewAlpha < 1) ||
      (layoutProgress < 1 && !lastReducedMotion),
    isInteracting: () => interaction !== null,
    isLayoutTransitioning: () => Math.abs(layoutProgress - layoutTarget) > LAYOUT_EPS,
    pick(raycaster, pointerNdc) {
      if (!group.visible || !interactionEnabled) return null;
      if (!pointerNdc) return pickFallback(raycaster);
      const top = findTopScreenHit(pointerNdc);
      if (!top) return null;
      if (containsPoint(top.actions.live, pointerNdc)) return top.liveHit;
      if (containsPoint(top.actions.github, pointerNdc)) return top.githubHit;
      return null;
    },
    pickHover(raycaster, pointerNdc) {
      if (!group.visible || !interactionEnabled) return null;
      return pointerNdc ? (findTopScreenHit(pointerNdc)?.liveHit ?? null) : pickFallback(raycaster);
    },
    release(elapsed) {
      if (!interaction) return null;
      const active = interaction;
      const card = cardsBySlug.get(active.slug);
      interaction = null;
      if (!card) return null;
      hoveredSlug = card.work.slug;
      if (isWorksLaunchZone(active.pointerNdc)) {
        returnStates.delete(card.work.slug);
        return { action: "launch", url: card.work.liveUrl || active.hit.url };
      }
      const angle = Math.atan2(
        (card.group.position.z - lastCenter.z) / lastRadii.radiusZ,
        (card.group.position.x - lastCenter.x) / lastRadii.radiusX,
      );
      const baseAngle =
        (card.index / Math.max(cards.length, 1)) * TAU - Math.PI * 0.12 + elapsed * ORBIT_SPEED;
      phaseOffsets.set(card.work.slug, angle - baseAngle);
      returnStates.set(card.work.slug, {
        startedAt: elapsed,
        startPosition: card.group.position.clone(),
        startScale: card.group.scale.x,
      });
      return { action: "resume" };
    },
    setHovered(hit) {
      const nextHovered = interactionEnabled ? (hit?.slug ?? null) : null;
      const changed = nextHovered !== hoveredSlug;
      hoveredSlug = nextHovered;
      if (lastReducedMotion) {
        for (const card of cards) {
          const active = hoveredSlug === card.work.slug || interaction?.slug === card.work.slug;
          card.glassMaterial.uniforms.uHover.value = active ? 1 : 0;
        }
      } else if (changed && lastDelta > 0) {
        const alpha = lerpAlpha(lastDelta, 10);
        for (const card of cards) {
          const active = hoveredSlug === card.work.slug || interaction?.slug === card.work.slug;
          const curHover = card.glassMaterial.uniforms.uHover.value as number;
          card.glassMaterial.uniforms.uHover.value = THREE.MathUtils.lerp(
            curHover,
            active ? 1 : 0,
            alpha,
          );
        }
      }
    },
    setTheme(nextTheme) {
      for (const card of cards) {
        card.redrawTexture(nextTheme);
        applyGlassMaterialTheme(card.glassMaterial, nextTheme);
      }
    },
    update({
      camera,
      center,
      delta,
      elapsed,
      layout,
      pointerNdc,
      reducedMotion,
      viewport,
      visible,
    }) {
      const nextTarget = layout === "case" ? 1 : 0;
      if (nextTarget !== layoutTarget) {
        layoutTransitionStart = layoutProgress;
        layoutTransitionElapsed = 0;
        layoutTarget = nextTarget;
        interaction = null;
        hoveredSlug = null;
        returnStates.clear();
      }
      if (reducedMotion) {
        layoutProgress = layoutTarget;
      } else if (Math.abs(layoutProgress - layoutTarget) > LAYOUT_EPS) {
        layoutTransitionElapsed += Math.max(delta, 0);
        const dist = Math.max(Math.abs(layoutTarget - layoutTransitionStart), 0.001);
        const t = clamp(layoutTransitionElapsed / (LAYOUT_DURATION * dist), 0, 1);
        layoutProgress =
          t >= 1
            ? layoutTarget
            : THREE.MathUtils.lerp(layoutTransitionStart, layoutTarget, easeLayout(t));
      }

      const targetAlpha = visible ? 1 : 0;
      if (!visible) {
        viewAlpha = 0;
        hasResolvedVisibility = true;
      } else if (!hasResolvedVisibility || reducedMotion) {
        viewAlpha = targetAlpha;
        hasResolvedVisibility = true;
      } else {
        viewAlpha = THREE.MathUtils.lerp(viewAlpha, targetAlpha, lerpAlpha(delta, 12));
        if (Math.abs(viewAlpha - targetAlpha) <= 0.002) viewAlpha = targetAlpha;
      }

      interactionEnabled = visible && Math.abs(layoutProgress - layoutTarget) <= LAYOUT_EPS;
      group.visible = visible || viewAlpha > 0;
      for (const card of cards) {
        card.cardMaterial.opacity = viewAlpha;
        card.glassMaterial.uniforms.uViewAlpha.value = viewAlpha;
      }
      if (!visible) {
        interaction = null;
        hoveredSlug = null;
        screenHits.clear();
      }
      if (!group.visible) {
        for (const card of cards) {
          card.hoverScale = 1;
          card.hoverTilt.set(0, 0);
        }
        return;
      }

      lastReducedMotion = reducedMotion;
      lastVisible = visible;
      lastDelta = Math.max(delta, 0);
      const radii = writeWorksOrbitRadii(viewport.width, orbitRadiiScratch);
      const activePointer = interaction?.pointerNdc ?? pointerNdc;
      const px = (activePointer?.x ?? 0) * 0.5 + 0.5;
      const py = (activePointer?.y ?? 0) * 0.5 + 0.5;
      lastCenter.copy(center);
      lastRadii.radiusX = radii.radiusX;
      lastRadii.radiusY = radii.radiusY;
      lastRadii.radiusZ = radii.radiusZ;
      // Swap double-buffered maps and per-card hit buffers instead of allocating every frame.
      const tmp = prevScreenHits;
      prevScreenHits = screenHits;
      screenHits = tmp;
      screenHits.clear();
      screenHitParity = screenHitParity === 0 ? 1 : 0;

      const needsCase = layoutProgress > 0;
      const needsOrbit = layoutProgress < 1;
      const activeCaseSlots = needsCase ? resolveCaseSlots(viewport) : null;

      for (let index = 0; index < cards.length; index++) {
        const card = cards[index]!;
        const frame =
          needsOrbit || interaction?.slug === card.work.slug
            ? writeWorksOrbitCardFrame(
                orbitFrameScratch,
                center.x,
                center.y,
                center.z,
                cards.length,
                elapsed,
                index,
                radii.radiusX,
                radii.radiusY,
                radii.radiusZ,
                phaseOffsets.get(card.work.slug) ?? 0,
                reducedMotion,
              )
            : null;
        const frameFrontness = frame?.frontness ?? 1;
        const frameScale = frame?.scale ?? 1;
        const hovered = hoveredSlug === card.work.slug;
        const activeDrag = interaction?.slug === card.work.slug ? interaction : null;
        const hoverTarget = hovered || activeDrag ? 1 : 0;
        const curHover = card.glassMaterial.uniforms.uHover.value as number;
        card.glassMaterial.uniforms.uHover.value = reducedMotion
          ? hoverTarget
          : THREE.MathUtils.lerp(curHover, hoverTarget, lerpAlpha(delta, 10));
        (card.glassMaterial.uniforms.uPointer.value as THREE.Vector2).set(
          reducedMotion ? 0.5 : px,
          reducedMotion ? 0.5 : py,
        );

        const prevHit = prevScreenHits.get(card.work.slug);
        const tiltActive =
          hovered && !activeDrag && Boolean(pointerNdc) && Boolean(prevHit) && !reducedMotion;
        if (tiltActive) {
          writeCardHoverTilt(hoverTiltScratch, pointerNdc, prevHit, HOVER_MAX_TILT);
        } else {
          hoverTiltScratch.x = 0;
          hoverTiltScratch.y = 0;
        }
        const tiltLerp = reducedMotion ? 1 : lerpAlpha(delta, 10);
        card.hoverTilt.set(
          THREE.MathUtils.lerp(card.hoverTilt.x, hoverTiltScratch.x, tiltLerp),
          THREE.MathUtils.lerp(card.hoverTilt.y, hoverTiltScratch.y, tiltLerp),
        );

        if (activeDrag) {
          const pWorld = getPointerWorld(activeDrag.pointerNdc, camera, dragPos);
          if (!activeDrag.grabOffset) {
            screenPos.copy(activeDrag.startPosition).project(camera);
            dragCenterNdc.set(screenPos.x, screenPos.y);
            getPointerWorld(dragCenterNdc, camera, dragCenterPos);
            getPointerWorld(activeDrag.startPointerNdc, camera, dragTargetPos);
            activeDrag.grabOffset = dragCenterPos.clone().sub(dragTargetPos);
          }
          dragTargetPos.copy(pWorld).add(activeDrag.grabOffset);
          const targetScale = getDragScale(
            camera,
            frameScale,
            getWorksCenterMagnetStrength(activeDrag.pointerNdc, reducedMotion),
          );
          activeDrag.pickupElapsed += delta;
          const pProg = clamp(activeDrag.pickupElapsed / (reducedMotion ? 0.12 : 0.32), 0, 1);
          const pEase = easePickup(pProg);
          dragTargetQuat.copy(camera.quaternion);
          if (pProg < 1) {
            card.group.position.lerpVectors(activeDrag.startPosition, dragTargetPos, pEase);
            card.group.scale.setScalar(
              THREE.MathUtils.lerp(activeDrag.startScale, targetScale, pEase),
            );
            card.group.quaternion.slerpQuaternions(
              activeDrag.startQuaternion,
              dragTargetQuat,
              pEase,
            );
          } else {
            card.group.position.lerp(dragTargetPos, lerpAlpha(delta, 18));
            card.group.scale.setScalar(
              THREE.MathUtils.lerp(card.group.scale.x, targetScale, lerpAlpha(delta, 11)),
            );
            card.group.quaternion.slerp(dragTargetQuat, lerpAlpha(delta, 12));
          }
          const order = Math.round(THREE.MathUtils.lerp(activeDrag.startRenderOrder, 1000, pEase));
          card.group.renderOrder = order;
          card.cardMesh.renderOrder = order;
          card.glassMesh.renderOrder = order - 1;
          if (!card.cardMaterial.color.equals(WHITE_COLOR)) {
            card.cardMaterial.color.copy(WHITE_COLOR);
          }
          if (interactionEnabled)
            screenHits.set(
              card.work.slug,
              writeScreenHit(
                camera,
                card.group,
                activeDrag.hit,
                card.githubHit,
                2,
                order,
                card.screenHitBuffers[screenHitParity],
              ),
            );
          continue;
        }

        const rotZ = THREE.MathUtils.lerp((index - 1) * 0.025, 0, layoutProgress);
        card.group.quaternion.copy(camera.quaternion);
        card.group.rotateX(card.hoverTilt.x);
        card.group.rotateY(card.hoverTilt.y);
        card.group.rotateZ(rotZ);

        const viewScale = 0.965 + viewAlpha * 0.035;
        const hoverScaleTarget =
          hovered && !reducedMotion ? THREE.MathUtils.lerp(1.08, 1.025, layoutProgress) : 1;
        card.hoverScale = reducedMotion
          ? 1
          : THREE.MathUtils.lerp(card.hoverScale, hoverScaleTarget, lerpAlpha(delta, 8));

        let orbitScale = frameScale * card.hoverScale * viewScale;
        if (needsOrbit && frame) {
          orbitPos.set(frame.position.x, frame.position.y, frame.position.z);
          constrainOrbitToViewport(camera, orbitPos, orbitScale, rotZ, viewport);
        }
        let caseScale = orbitScale;
        if (needsCase) {
          caseScale =
            setCasePositionAndScale(camera, activeCaseSlots![index]!, viewport) *
            card.hoverScale *
            viewScale;
        }

        if (layoutProgress === 0) resolvedPos.copy(orbitPos);
        else if (layoutProgress === 1) resolvedPos.copy(casePos);
        else resolvedPos.lerpVectors(orbitPos, casePos, layoutProgress);

        const resolvedScale =
          layoutProgress === 0
            ? orbitScale
            : layoutProgress === 1
              ? caseScale
              : THREE.MathUtils.lerp(orbitScale, caseScale, layoutProgress);
        const cardOrder = Math.round(
          THREE.MathUtils.lerp(Math.round(90 + frameFrontness * 50), 100 + index, layoutProgress),
        );
        let finalOrder = cardOrder;

        const ret = returnStates.get(card.work.slug);
        if (ret) {
          const t = clamp((elapsed - ret.startedAt) / (reducedMotion ? 0.18 : 0.38), 0, 1);
          const eased = 1 - (1 - t) ** 3;
          card.group.position.lerpVectors(ret.startPosition, resolvedPos, eased);
          card.group.scale.setScalar(THREE.MathUtils.lerp(ret.startScale, resolvedScale, eased));
          finalOrder = Math.round(THREE.MathUtils.lerp(1000, cardOrder, eased));
          if (t >= 1) returnStates.delete(card.work.slug);
        } else {
          card.group.position.copy(resolvedPos);
          card.group.scale.setScalar(resolvedScale);
        }

        card.group.renderOrder = finalOrder;
        card.cardMesh.renderOrder = finalOrder;
        card.glassMesh.renderOrder = finalOrder - 1;
        if (!card.cardMaterial.color.equals(WHITE_COLOR)) {
          card.cardMaterial.color.copy(WHITE_COLOR);
        }
        if (interactionEnabled) {
          screenHits.set(
            card.work.slug,
            writeScreenHit(
              camera,
              card.group,
              card.liveHit,
              card.githubHit,
              THREE.MathUtils.lerp(frameFrontness, 1, layoutProgress),
              finalOrder,
              card.screenHitBuffers[screenHitParity],
            ),
          );
        }
      }
    },
  };
}
