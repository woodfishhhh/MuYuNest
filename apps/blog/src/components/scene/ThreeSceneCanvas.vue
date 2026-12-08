<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import gsap from "gsap";
import * as THREE from "three";
import type { TrackballControls } from "three/examples/jsm/controls/TrackballControls.js";

import {
  clearSceneMagneticPointerTarget,
  projectNdcBoundsToPointerTarget,
  setSceneMagneticPointerTarget,
} from "@/utils/magnetic-pointer";
import type { HomeCardFlight } from "@/components/scene/home-card-flight";
import {
  blendDockAnchors,
  getHomeGeometryAnchor,
} from "@/components/scene/home-card-flight/layout";
import { createCircleTexture } from "@/components/scene/circle-texture";
import {
  createBlogDockTransformScratch,
  getBlogDockTransform,
  type DockRect,
} from "@/components/scene/blog-dock";
import {
  getGeometryTransformTarget,
  hasEquivalentGeometryTransformMode,
} from "@/components/scene/geometry-transform";
import {
  normalizeRotationForTween,
  shouldTweenRotation,
} from "@/components/scene/hypercube-rotation";
import {
  resolveScenePointerDownAction,
  shouldRaycastSceneGeometry,
  shouldRunSceneHoverRaycast,
  shouldRunWorksHoverPick,
  supportsWorksOrbitViewport,
} from "@/components/scene/scene-interaction";
import {
  CALM_SCENE_FRAME_INTERVAL,
  clampSceneDelta,
  createAdaptivePixelRatio,
  getScenePixelRatioCap,
  shouldSkipSceneFrame,
  type AdaptivePixelRatio,
} from "@/components/scene/scene-frame-budget";
import { createSceneRenderLoop, type SceneRenderLoop } from "@/components/scene/scene-render-loop";
import { getSceneThemeActivity } from "@/components/scene/scene-theme-activity";
import {
  resolveSceneWarpPulse,
  sampleSceneWarpPulse,
  type SceneWarpPulse,
} from "@/components/scene/scene-warp-pulse";
import {
  createWorksOrbitCards,
  getWorksCenterMagnetStrength,
  WORKS_ORBIT_CARD_RENDER_LAYER,
  type WorksOrbitCards,
} from "@/components/scene/works-orbit-cards";
import { useHypercube, type Hypercube } from "@/composables/useHypercube";
import { useMobiusStrip, type MobiusStrip } from "@/composables/useMobiusStrip";
import { useStarField, type StarField } from "@/composables/useStarField";
import { useTheme, type ThemeMode } from "@/composables/useTheme";
import { useThreeScene, type ThreeScene } from "@/composables/useThreeScene";
import { getWorkProjects } from "@/content/works";
import { useSiteStore } from "@/stores/site";
import { trackAnalyticsEvent } from "@/utils/analytics";
import { supportsContentLayout } from "@/utils/responsive";
import { getRouteLocationForSiteMode } from "@/utils/site-mode";

const container = ref<HTMLElement | null>(null);
const canvasRef = ref<HTMLCanvasElement | null>(null);
const store = useSiteStore();
const route = useRoute();
const router = useRouter();
const { theme } = useTheme();

const isCalmRoute = computed(() => route.name === "blog" || route.name === "post");
const homeFlightVisible = computed(
  () => store.mode === "home" && !store.isFocusing && store.homeExperience === "collect",
);
const homeFlightReady = ref(false);
const homeStarVisible = ref(false);
const homeCardHovered = ref(false);
const homeCardGrabActive = ref(false);
const homeCardScale = ref(1);
const isDragging = ref(false);
const cardHovered = ref(false);
const cardActionHovered = ref(false);
const cardGrabActive = ref(false);
const geometryHovered = ref(false);
const isMobile = ref(false);
const supportsWorksOrbit = ref(false);
const isBlogDocking = ref(false);

const hasWorkActionHover = computed(
  () =>
    (cardActionHovered.value ||
      (store.mode === "works" && store.worksViewMode === "case" && cardHovered.value)) &&
    !cardGrabActive.value,
);
const hasWorkCardGrabHover = computed(
  () =>
    store.mode === "works" &&
    store.worksViewMode === "orbit" &&
    cardHovered.value &&
    !cardActionHovered.value &&
    !cardGrabActive.value,
);

const INTRO_START_POS = new THREE.Vector3(0, 1.5, 92);
const INTRO_START_LOOK = new THREE.Vector3(0, 0, 0);
const NIGHT_CLEAR = new THREE.Color("#050510");
const DAY_CLEAR = new THREE.Color("#FAFAF7");
const DAY_IDLE = new THREE.Color("#151922");
const DAY_HOVER = new THREE.Color("#3558cc");
const NIGHT_IDLE = new THREE.Color("#ffffff");
const NIGHT_HOVER = new THREE.Color("#7ea8ff");
const DEFAULT_ROT = { night: { x: 0.5, y: 0.5, z: 0 }, day: { x: 0.3, y: 0.36, z: 0 } } as const;
const savedFocusRot = {
  night: new THREE.Euler(0.5, 0.5, 0),
  day: new THREE.Euler(0.3, 0.36, 0),
};

const HOME_FLIGHT_GEOMETRY_RESIZE_DEBOUNCE_MS = 120;

let threeScene: ThreeScene | null = null;
let starField: StarField | null = null;
let hypercube: Hypercube | null = null;
let mobius: MobiusStrip | null = null;
let worksOrbitCards: WorksOrbitCards | null = null;
let homeCardFlight: HomeCardFlight | null = null;
let homeFlightLoading = false;
let homeFlightGeometryResizeTimer: number | null = null;
let controls: TrackballControls | null = null;
let controlsLoading = false;
let sceneLoop: SceneRenderLoop | null = null;
let sceneTimer: THREE.Timer | null = null;
let circleTexture: THREE.CanvasTexture | null = null;
let reducedMotionQuery: MediaQueryList | null = null;
let prefersReducedMotion = false;
let geometryRoot: THREE.Group | null = null;
let blogDockAnchor: DockRect | null = null;
let blogDockViewport: DockRect | null = null;
let sceneRect: DockRect | null = null;
let lastDockMeasureAt = Number.NEGATIVE_INFINITY;
let pointerInsideCanvas = false;
let homeWheelListening = false;
let lensPointerActive = false;
let lensStrength = 0;
let suppressNextCanvasClick = false;
let sceneDisposed = false;
let adaptivePixelRatio: AdaptivePixelRatio | null = null;
let lastRenderedAt: number | null = null;
let lastFrameWasCapped = false;
let calmRouteSince = 0;
let worksRitualIntensity = 0;
let worksHoveredFromScene = false;
let worksPointerMoved = false;
let worksPickStateDirty = true;
let pendingCaseInspect: { slug: string; x: number; y: number } | null = null;
let introStartTime: number | null = null;
let introCompleted = false;
let lastGeometryHoverRaycastAt = Number.NEGATIVE_INFINITY;
const homeDock = { progress: 0 };
const blogDock = { progress: 0 };
const warpPulses: { pulse: SceneWarpPulse; startedAt: number }[] = [];
const rotationTweens: Record<ThemeMode, gsap.core.Tween | null> = { night: null, day: null };

// Reusable scratch objects eliminate per-frame heap allocations.
const blogDockTransform = createBlogDockTransformScratch();
const sceneViewport = { width: 1, height: 1 };
const worksViewport = { width: 0, height: 0 };
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const smoothedPointer = new THREE.Vector2();
const geometryWorldCenter = new THREE.Vector3();
const cameraTargetPosition = new THREE.Vector3();
const cameraTargetLook = new THREE.Vector3();
const cameraLookDirection = new THREE.Vector3();
const transformTargetPos = new THREE.Vector3();
const lensCenter = new THREE.Vector2();
const starView = {
  camera: null as unknown as THREE.PerspectiveCamera,
  width: 1,
  height: 1,
  pointer: smoothedPointer,
};

const getActiveGeometry = () => (theme.value === "day" ? mobius : hypercube);
const isDockTweening = (p: number) => p > 0 && p < 1;

function ensureThemeGeometry(targetTheme: ThemeMode) {
  if (!geometryRoot) return null;
  if (targetTheme === "day") {
    if (!mobius) {
      mobius = useMobiusStrip();
      mobius.group.rotation.set(DEFAULT_ROT.day.x, DEFAULT_ROT.day.y, DEFAULT_ROT.day.z);
      geometryRoot.add(mobius.group);
    }
    return mobius;
  }
  if (!hypercube) {
    if (!circleTexture) return null;
    hypercube = useHypercube(circleTexture);
    hypercube.group.rotation.set(DEFAULT_ROT.night.x, DEFAULT_ROT.night.y, DEFAULT_ROT.night.z);
    geometryRoot.add(hypercube.group);
  }
  return hypercube;
}

function clearHomeFlightGeometryResizeTimer() {
  if (homeFlightGeometryResizeTimer !== null) {
    window.clearTimeout(homeFlightGeometryResizeTimer);
    homeFlightGeometryResizeTimer = null;
  }
}

async function ensureTrackballControls() {
  if (controls || controlsLoading || sceneDisposed || !threeScene || !container.value || !canvasRef.value)
    return;
  controlsLoading = true;
  const mountedScene = threeScene;
  try {
    const { TrackballControls } = await import(
      "three/examples/jsm/controls/TrackballControls.js"
    );
    if (sceneDisposed || threeScene !== mountedScene || !container.value || !canvasRef.value) return;
    const nextControls = new TrackballControls(
      mountedScene.camera,
      mountedScene.renderer.domElement,
    );
    if (sceneDisposed || threeScene !== mountedScene || !container.value || !canvasRef.value) {
      nextControls.dispose();
      return;
    }
    controls = Object.assign(nextControls, {
      noZoom: false,
      noPan: true,
      rotateSpeed: 2,
      zoomSpeed: 0.9,
      staticMoving: false,
      dynamicDampingFactor: 0.08,
      maxDistance: 15,
      enabled: store.isFocusing,
    });
    controls.handleResize();
    if (store.isFocusing) {
      sceneLoop?.syncMotion();
      sceneLoop?.requestRender();
    }
  } catch (error) {
    console.error("TrackballControls failed to load", error);
  } finally {
    controlsLoading = false;
  }
}

function clearWorkCardFlags() {
  cardHovered.value = false;
  cardActionHovered.value = false;
  cardGrabActive.value = false;
}

function measureSceneRect() {
  if (!container.value) return null;
  sceneRect = container.value.getBoundingClientRect();
  return sceneRect;
}

function measureBlogDock() {
  const anchor = document.querySelector<HTMLElement>("[data-scene-blog-dock]");
  if (!anchor || !container.value) return;
  blogDockAnchor = anchor.getBoundingClientRect();
  blogDockViewport = measureSceneRect();
}

function updateBlogDock(immediate = false) {
  lastDockMeasureAt = Number.NEGATIVE_INFINITY;
  measureBlogDock();
  gsap.killTweensOf(blogDock);
  gsap.killTweensOf(homeDock);
  const homeProgress = homeFlightVisible.value ? 1 : 0;
  if (immediate || prefersReducedMotion) homeDock.progress = homeProgress;
  else gsap.to(homeDock, { progress: homeProgress, duration: 0.8, ease: "power2.inOut" });
  isBlogDocking.value = false;
  const progress = store.mode === "blog" && !store.isFocusing ? 1 : 0;
  if (immediate || prefersReducedMotion) {
    blogDock.progress = progress;
  } else if (blogDock.progress !== progress) {
    isBlogDocking.value = progress === 1;
    gsap.to(blogDock, {
      progress,
      duration: 0.85,
      ease: "power2.inOut",
      onComplete: () => {
        isBlogDocking.value = false;
      },
    });
  }
}

function applyBlogDock(elapsed: number) {
  if (!geometryRoot || !threeScene) return;
  const progress = Math.min(1, blogDock.progress + homeDock.progress);
  if (progress === 0) {
    geometryRoot.matrixAutoUpdate = true;
    geometryRoot.position.set(0, 0, 0);
    geometryRoot.rotation.set(0, 0, 0);
    geometryRoot.scale.setScalar(1);
    hypercube?.setPointScale(hypercube.group.scale.x);
    return;
  }
  const docking = isDockTweening(blogDock.progress) || isDockTweening(homeDock.progress);
  if ((!blogDockAnchor || !blogDockViewport) && (docking || elapsed - lastDockMeasureAt > 0.5)) {
    lastDockMeasureAt = elapsed;
    measureBlogDock();
  }
  const viewport = sceneRect ?? measureSceneRect();
  const geometry = getActiveGeometry();
  if (!viewport || viewport.width <= 0 || viewport.height <= 0 || !geometry) return;
  const homeAnchor = getHomeGeometryAnchor(viewport);
  const anchor = blendDockAnchors(
    homeAnchor,
    blogDockAnchor ?? homeAnchor,
    homeDock.progress,
    blogDock.progress,
  );
  threeScene.camera.updateMatrixWorld();
  const target = getBlogDockTransform(
    threeScene.camera,
    viewport,
    anchor,
    (theme.value === "day" ? 6 : 10) * geometry.group.scale.x,
    progress,
    blogDockTransform,
  );
  geometryRoot.position.copy(target.position).multiplyScalar(progress);
  geometryRoot.scale.setScalar(1 + (target.scale - 1) * progress);
  geometryRoot.quaternion.identity().slerp(threeScene.camera.quaternion, progress);
  geometryRoot.matrixAutoUpdate = false;
  geometryRoot.updateMatrix();
  geometryRoot.matrix.multiply(target.projectionCorrection);
  hypercube?.setPointScale(geometryRoot.scale.x * hypercube.group.scale.x);
}

function applyThemeGeometryState(nextTheme: ThemeMode) {
  ensureThemeGeometry(nextTheme);
  const activity = getSceneThemeActivity(nextTheme);
  const isDay = nextTheme === "day";
  const usesCase =
    store.mode === "works" && (store.worksViewMode === "case" || !supportsWorksOrbit.value);
  const activeOpacity = usesCase && !store.isFocusing ? (isMobile.value ? 0.14 : 0.32) : 1;
  if (hypercube) {
    hypercube.setOpacity(isDay ? 0 : activeOpacity);
    hypercube.group.visible = activity.hypercube;
  }
  if (mobius) {
    mobius.setOpacity(isDay ? activeOpacity : 0);
    mobius.group.visible = activity.mobius;
  }
}

function applyGroupTransform(
  group: THREE.Group,
  key: ThemeMode,
  position: THREE.Vector3,
  scale: number,
  rotation: { x: number; y: number; z: number },
  immediate: boolean,
) {
  rotationTweens[key]?.kill();
  rotationTweens[key] = null;
  if (immediate) {
    gsap.killTweensOf(group.position);
    gsap.killTweensOf(group.rotation);
    gsap.killTweensOf(group.scale);
    group.position.copy(position);
    group.rotation.set(rotation.x, rotation.y, rotation.z);
    group.scale.setScalar(scale);
    return;
  }
  const norm = normalizeRotationForTween(
    { x: group.rotation.x, y: group.rotation.y, z: group.rotation.z },
    rotation,
  );
  group.rotation.set(norm.x, norm.y, norm.z);
  gsap.to(group.position, {
    x: position.x,
    y: position.y,
    z: position.z,
    duration: 0.8,
    ease: "power2.out",
    overwrite: "auto",
  });
  if (shouldTweenRotation(norm, rotation)) {
    rotationTweens[key] = gsap.to(group.rotation, {
      x: rotation.x,
      y: rotation.y,
      z: rotation.z,
      duration: 0.8,
      ease: "power2.out",
      onComplete: () => {
        rotationTweens[key] = null;
      },
    });
  } else {
    group.rotation.set(rotation.x, rotation.y, rotation.z);
  }
  gsap.to(group.scale, {
    x: scale,
    y: scale,
    z: scale,
    duration: 0.8,
    ease: "power2.out",
    overwrite: "auto",
  });
}

function applyThemeImmediate(nextTheme: ThemeMode) {
  if (!threeScene || !starField) return;
  const isDay = nextTheme === "day";
  applyThemeGeometryState(nextTheme);
  starField.setColor(
    isDay ? 0x111111 : 0xfcfcfc,
    isDay ? THREE.NormalBlending : THREE.AdditiveBlending,
  );
  starField.setOpacity(1);
  if (hypercube) hypercube.group.scale.setScalar(isDay ? 0.001 : 1);
  if (mobius) mobius.group.scale.setScalar(isDay ? 1.7 : 0.001);
  threeScene.scene.background = null;
  threeScene.renderer.setClearColor(isDay ? DAY_CLEAR : NIGHT_CLEAR, 0);
}

function updateGeometryTransform(immediate = false) {
  if (!threeScene || !container.value) return;
  ensureThemeGeometry(theme.value);
  immediate ||= prefersReducedMotion;
  const w = container.value.clientWidth;
  const h = container.value.clientHeight;
  const splitOffset = supportsContentLayout(w)
    ? 0.5 *
      12 *
      Math.tan(THREE.MathUtils.degToRad(threeScene.camera.fov / 2)) *
      (w / Math.max(h, 1))
    : 0;
  const target = getGeometryTransformTarget({
    mode: store.mode,
    isFocusing: store.isFocusing,
    isMobile: isMobile.value,
    inwardOffset: splitOffset * 0.9,
  });
  transformTargetPos.set(target.x, target.y, target.z);

  const resolveRot = (key: ThemeMode, grp: THREE.Group) =>
    store.isFocusing && theme.value === key
      ? { x: savedFocusRot[key].x, y: savedFocusRot[key].y, z: savedFocusRot[key].z }
      : immediate
        ? DEFAULT_ROT[key]
        : { x: grp.rotation.x, y: grp.rotation.y, z: grp.rotation.z };

  if (hypercube) {
    applyGroupTransform(
      hypercube.group,
      "night",
      transformTargetPos,
      target.baseScale * (theme.value === "night" ? 1 : 0.001),
      resolveRot("night", hypercube.group),
      immediate,
    );
  }
  if (mobius) {
    applyGroupTransform(
      mobius.group,
      "day",
      transformTargetPos,
      target.baseScale * (theme.value === "day" ? 1.7 : 0.001),
      resolveRot("day", mobius.group),
      immediate,
    );
  }
}

function handleResize() {
  if (!container.value || !threeScene) return;
  const w = container.value.clientWidth;
  const h = container.value.clientHeight;
  worksViewport.width = sceneViewport.width = w;
  worksViewport.height = sceneViewport.height = h;
  worksPickStateDirty = true;
  store.syncHomeExperience(w);
  isMobile.value = !supportsContentLayout(w);
  measureSceneRect();
  measureBlogDock();
  if (homeCardFlight) {
    homeCardFlight.resize(w, h, { deferGeometry: true });
    clearHomeFlightGeometryResizeTimer();
    homeFlightGeometryResizeTimer = window.setTimeout(() => {
      homeFlightGeometryResizeTimer = null;
      if (sceneDisposed) return;
      homeCardFlight?.syncGeometrySize();
      sceneLoop?.requestRender();
    }, HOME_FLIGHT_GEOMETRY_RESIZE_DEBOUNCE_MS);
  }
  supportsWorksOrbit.value = supportsWorksOrbitViewport(w);
  applyThemeGeometryState(theme.value);
  const cap = getScenePixelRatioCap(window.devicePixelRatio);
  adaptivePixelRatio?.setMax(cap);
  threeScene.renderer.setPixelRatio(adaptivePixelRatio?.value ?? cap);
  threeScene.resize(w, h);
  controls?.handleResize();
  updateGeometryTransform();
  updateWorksOrbitCards();
  sceneLoop?.requestRender();
}

const shouldContinueSceneLoop = () =>
  !prefersReducedMotion ||
  store.isFocusing ||
  Boolean(worksOrbitCards?.isInteracting()) ||
  Boolean(homeCardFlight?.isInteracting());

function handleVisibilityChange() {
  sceneLoop?.handleVisibilityChange();
}

function handleReducedMotionChange(event: MediaQueryListEvent) {
  prefersReducedMotion = event.matches;
  if (prefersReducedMotion) {
    warpPulses.length = 0;
    lensStrength = 0;
    starField?.setLens(lensCenter, 0, 1);
  }
  updateBlogDock(true);
  updateGeometryTransform(true);
  updateWorksOrbitCards();
  sceneLoop?.syncMotion();
}

function updateWorksOrbitCards(elapsed = 0, delta = 0) {
  if (!container.value || !threeScene) return;
  const activeGeometry = getActiveGeometry();
  const visible =
    store.mode === "works" &&
    blogDock.progress === 0 &&
    supportsWorksOrbit.value &&
    !store.isFocusing &&
    !!activeGeometry;
  if (!worksOrbitCards) {
    if (!visible) return;
    worksOrbitCards = createWorksOrbitCards({ theme: theme.value, works: getWorkProjects() });
    threeScene.scene.add(worksOrbitCards.group);
  }
  if (!visible && !worksOrbitCards.group.visible) return;
  if (activeGeometry) activeGeometry.group.getWorldPosition(geometryWorldCenter);
  else geometryWorldCenter.set(0, 0, 0);

  worksOrbitCards.update({
    camera: threeScene.camera,
    center: geometryWorldCenter,
    delta,
    elapsed,
    layout: store.worksViewMode,
    pointerNdc: pointer,
    reducedMotion: prefersReducedMotion,
    viewport: worksViewport,
    visible,
  });
  if (!visible) {
    worksOrbitCards.setHovered(null);
    worksOrbitCards.clearInteraction();
    clearWorkCardFlags();
  }
  const ritual =
    visible && worksOrbitCards.isInteracting()
      ? getWorksCenterMagnetStrength(pointer, prefersReducedMotion)
      : 0;
  hypercube?.setInteractionIntensity(theme.value === "night" ? ritual : 0);
  mobius?.setInteractionIntensity(theme.value === "day" ? ritual : 0);
  worksRitualIntensity = ritual;
}

function handleRouteWarp(fromName: string | null, toName: string | null) {
  if (prefersReducedMotion || !introCompleted || !sceneTimer) return;
  const pulse = resolveSceneWarpPulse(fromName, toName);
  if (!pulse) return;
  if (warpPulses.length >= 3) warpPulses.shift();
  warpPulses.push({ pulse, startedAt: sceneTimer.getElapsed() });
}

function getStarWarpIntensity(elapsed: number) {
  let pulseIntensity = 0;
  let write = 0;
  for (let i = 0; i < warpPulses.length; i++) {
    const entry = warpPulses[i]!;
    const age = elapsed - entry.startedAt;
    if (age < entry.pulse.duration) {
      warpPulses[write++] = entry;
      pulseIntensity += sampleSceneWarpPulse(entry.pulse, age);
    }
  }
  warpPulses.length = write;
  return Math.abs(pulseIntensity) > worksRitualIntensity ? pulseIntensity : worksRitualIntensity;
}

function updateStarLens(delta: number) {
  if (!starField) return;
  const target =
    lensPointerActive &&
    !prefersReducedMotion &&
    !isCalmRoute.value &&
    !store.isFocusing &&
    !worksOrbitCards?.isInteracting() &&
    !homeCardFlight?.isInteracting()
      ? 1
      : 0;
  if (target === 0 && lensStrength === 0) return;
  if (lensStrength === 0) lensCenter.copy(pointer);
  else if (target > 0) lensCenter.lerp(pointer, 1 - Math.exp(-delta * 14));
  lensStrength +=
    (target - lensStrength) * (1 - Math.exp(-delta * (target > lensStrength ? 5 : 8)));
  if (target === 0 && lensStrength < 0.002) lensStrength = 0;
  starField.setLens(
    lensCenter,
    lensStrength,
    sceneViewport.width / Math.max(sceneViewport.height, 1),
  );
}

function getSceneFrameInterval(now: number) {
  if (
    prefersReducedMotion ||
    !shouldContinueSceneLoop() ||
    !isCalmRoute.value ||
    !introCompleted ||
    warpPulses.length > 0
  )
    return 0;
  return now - calmRouteSince >= 1.2 ? CALM_SCENE_FRAME_INTERVAL : 0;
}

async function ensureHomeCardFlight() {
  if (
    homeCardFlight ||
    homeFlightLoading ||
    !threeScene ||
    !container.value ||
    !homeFlightVisible.value
  )
    return;
  homeFlightLoading = true;
  const mountedScene = threeScene;
  try {
    const { createHomeCardFlight } = await import("@/components/scene/home-card-flight");
    if (
      sceneDisposed ||
      threeScene !== mountedScene ||
      !container.value ||
      !homeFlightVisible.value
    )
      return;
    homeCardFlight = createHomeCardFlight({
      renderer: mountedScene.renderer,
      width: Math.max(container.value.clientWidth, 1),
      height: Math.max(container.value.clientHeight, 1),
      theme: theme.value,
      onReady: () => {
        if (sceneDisposed) return;
        homeCardFlight?.update(0, homeFlightVisible.value, prefersReducedMotion);
        homeFlightReady.value = true;
        sceneLoop?.requestRender();
      },
      onError: (error) => {
        console.error("Home card assets failed to load", error);
      },
    });
  } finally {
    homeFlightLoading = false;
  }
}

function renderSceneFrame() {
  if (!threeScene || threeScene.isContextLost?.()) return;
  const { camera, renderer, scene } = threeScene;
  if (!worksOrbitCards?.group.visible) {
    camera.layers.set(0);
    threeScene.render();
    homeCardFlight?.render();
    return;
  }
  const prevAutoClear = renderer.autoClear;
  const prevBg = scene.background;
  try {
    renderer.autoClear = false;
    renderer.clear(true, true, true);
    camera.layers.set(0);
    renderer.render(scene, camera);
    worksOrbitCards.captureBackdrop(renderer, scene, camera);
    camera.layers.set(WORKS_ORBIT_CARD_RENDER_LAYER);
    scene.background = null;
    renderer.render(scene, camera);
  } finally {
    scene.background = prevBg;
    camera.layers.set(0);
    renderer.autoClear = prevAutoClear;
  }
}

function updatePointerFromEvent(event: PointerEvent | MouseEvent) {
  const rect = sceneRect ?? measureSceneRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return;
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
}

const onPointerDown = () => {
  if (store.isFocusing) isDragging.value = true;
};
const onPointerUp = () => {
  isDragging.value = false;
};
const onPointerLeave = () => {
  isDragging.value = false;
  pointerInsideCanvas = false;
  lensPointerActive = false;
  worksPickStateDirty = true;
  clearSceneMagneticPointerTarget();
  if (!worksOrbitCards?.isInteracting() && !homeCardFlight?.isInteracting()) pointer.set(0, 0);
  if (prefersReducedMotion) sceneLoop?.requestRender();
};
const onClickBackground = (event: MouseEvent) => {
  if (suppressNextCanvasClick) {
    suppressNextCanvasClick = false;
    event.stopPropagation();
    return;
  }
  if (event.target === canvasRef.value && !homeFlightVisible.value) store.triggerStep();
};

function handlePointerMove(event: PointerEvent) {
  pointerInsideCanvas = true;
  lensPointerActive = event.pointerType === "mouse";
  worksPointerMoved = true;
  updatePointerFromEvent(event);
  if (homeFlightVisible.value && homeCardFlight) {
    if (homeCardFlight.isInteracting()) {
      event.stopPropagation();
      homeCardFlight.drag(pointer);
    }
    homeCardHovered.value = !!homeCardFlight.pick(pointer);
  }
  if (worksOrbitCards?.isInteracting()) {
    event.stopPropagation();
    worksOrbitCards.drag(pointer);
  }
  const canHoverGeo = shouldRaycastSceneGeometry(
    store.mode,
    store.worksViewMode,
    store.isFocusing,
    isMobile.value,
    store.homeExperience,
  );
  if (prefersReducedMotion && (store.mode === "works" || homeFlightVisible.value || canHoverGeo)) {
    sceneLoop?.requestRender();
  }
}

function syncWorksMagneticPointerTarget(hit: ReturnType<WorksOrbitCards["pick"]>) {
  const screenBounds =
    pointerInsideCanvas && hit && container.value
      ? worksOrbitCards?.getActionScreenBounds(hit)
      : null;
  const viewport = screenBounds ? (sceneRect ?? measureSceneRect()) : null;
  if (!hit || !screenBounds || !viewport) {
    clearSceneMagneticPointerTarget();
    return;
  }
  setSceneMagneticPointerTarget(
    projectNdcBoundsToPointerTarget(
      `works-action:${hit.slug}:${hit.action}`,
      screenBounds,
      viewport,
      4,
    ),
  );
}

function setHomeWheelListening(listening: boolean) {
  if (listening === homeWheelListening) return;
  homeWheelListening = listening;
  if (listening) window.addEventListener("wheel", handleHomeWheel, { passive: false });
  else window.removeEventListener("wheel", handleHomeWheel);
}

function handleHomeWheel(event: WheelEvent) {
  if (!homeFlightVisible.value || !homeCardFlight?.isInteracting() || event.ctrlKey) return;
  const unit =
    event.deltaMode === WheelEvent.DOM_DELTA_LINE
      ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? (container.value?.clientHeight ?? window.innerHeight)
        : 1;
  const scale = homeCardFlight.zoomHeld(event.deltaY * unit);
  if (scale === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  homeCardScale.value = Number(scale.toFixed(3));
}

function handleHomeTouchMove(event: TouchEvent) {
  if (homeCardFlight?.isInteracting()) {
    event.preventDefault();
    event.stopPropagation();
  }
}

function releaseCardInteraction(event?: PointerEvent) {
  const releaseCapture = () => {
    if (
      event?.currentTarget instanceof HTMLElement &&
      event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };
  if (homeCardFlight?.isInteracting()) {
    event?.stopPropagation();
    suppressNextCanvasClick = true;
    homeCardFlight.release();
    homeCardGrabActive.value = false;
    setHomeWheelListening(false);
    releaseCapture();
    sceneLoop?.syncMotion();
    sceneLoop?.requestRender();
    return;
  }
  if (event && pendingCaseInspect && store.mode === "works" && store.worksViewMode === "case") {
    const dx = event.clientX - pendingCaseInspect.x;
    const dy = event.clientY - pendingCaseInspect.y;
    const slug = pendingCaseInspect.slug;
    pendingCaseInspect = null;
    if (Math.hypot(dx, dy) <= 6) {
      event.stopPropagation();
      suppressNextCanvasClick = true;
      store.inspectWork(slug);
    }
    return;
  }
  pendingCaseInspect = null;
  if (!worksOrbitCards?.isInteracting()) return;
  if (event) {
    updatePointerFromEvent(event);
    worksOrbitCards.drag(pointer);
  }
  event?.stopPropagation();
  suppressNextCanvasClick = true;
  const result = worksOrbitCards.release(sceneTimer?.getElapsed() ?? 0);
  if (result?.action === "launch") {
    const project = getWorkProjects().find((work) => work.liveUrl === result.url);
    trackAnalyticsEvent("works-drag-launch", { project: project?.slug ?? "unknown" });
    window.open(result.url, "_blank", "noopener,noreferrer");
  }
  cardGrabActive.value = worksOrbitCards.isInteracting();
  worksPickStateDirty = true;
  releaseCapture();
  sceneLoop?.syncMotion();
  sceneLoop?.requestRender();
}

function handleCanvasPointerDown(event: PointerEvent) {
  if (store.isFocusing || !threeScene) return;
  updatePointerFromEvent(event);
  if (homeFlightVisible.value && event.button === 0 && homeCardFlight?.beginDrag(pointer)) {
    event.preventDefault();
    event.stopPropagation();
    suppressNextCanvasClick = true;
    homeCardGrabActive.value = true;
    homeCardScale.value = 1;
    setHomeWheelListening(true);
    if (event.currentTarget instanceof HTMLCanvasElement)
      event.currentTarget.setPointerCapture(event.pointerId);
    sceneLoop?.syncMotion();
    return;
  }
  raycaster.setFromCamera(pointer, threeScene.camera);

  if (store.mode === "works" && supportsWorksOrbit.value) {
    const actionHit = worksOrbitCards?.pick(raycaster, pointer);
    const cardHit = worksOrbitCards?.pickHover(raycaster, pointer);
    const action = resolveScenePointerDownAction({
      mode: store.mode,
      worksViewMode: store.worksViewMode,
      isFocusing: store.isFocusing,
      isMobile: !supportsWorksOrbit.value,
      hasWorksActionHit: !!actionHit,
      hasWorksCardHit: !!cardHit,
      hasGeometryHit: false,
    });
    if (action === "grab-card" && cardHit) {
      event.stopPropagation();
      suppressNextCanvasClick = true;
      if (event.currentTarget instanceof HTMLCanvasElement)
        event.currentTarget.setPointerCapture(event.pointerId);
      worksOrbitCards?.beginDrag(cardHit, pointer);
      cardHovered.value = true;
      cardGrabActive.value = true;
      sceneLoop?.syncMotion();
    } else if (action === "activate-card" && actionHit) {
      event.stopPropagation();
      suppressNextCanvasClick = true;
      trackAnalyticsEvent("works-outbound", { action: actionHit.action, project: actionHit.slug });
      window.open(actionHit.url, "_blank", "noopener,noreferrer");
    } else if (store.worksViewMode === "case" && cardHit && event.button === 0) {
      pendingCaseInspect = { slug: cardHit.slug, x: event.clientX, y: event.clientY };
    }
    return;
  }

  if (
    !shouldRaycastSceneGeometry(
      store.mode,
      store.worksViewMode,
      store.isFocusing,
      isMobile.value,
      store.homeExperience,
    )
  )
    return;
  const activeGeometry = getActiveGeometry();
  if (!activeGeometry) return;
  const action = resolveScenePointerDownAction({
    mode: store.mode,
    worksViewMode: store.worksViewMode,
    isFocusing: store.isFocusing,
    isMobile: isMobile.value,
    hasWorksActionHit: false,
    hasWorksCardHit: false,
    hasGeometryHit: raycaster.intersectObject(activeGeometry.hitMesh).length > 0,
    homeExperience: store.homeExperience,
  });
  if (action !== "focus-geometry") return;
  event.stopPropagation();
  (theme.value === "day" ? savedFocusRot.day : savedFocusRot.night).copy(
    activeGeometry.group.rotation,
  );
  store.goHome();
  store.enterFocus();
  void router.push(getRouteLocationForSiteMode("home"));
}

onMounted(() => {
  if (!container.value || !canvasRef.value) return;
  sceneDisposed = false;
  const w = container.value.clientWidth;
  const h = container.value.clientHeight;
  sceneViewport.width = worksViewport.width = w;
  sceneViewport.height = worksViewport.height = h;
  store.syncHomeExperience(w);
  isMobile.value = !supportsContentLayout(w);
  supportsWorksOrbit.value = supportsWorksOrbitViewport(w);

  threeScene = useThreeScene({
    canvas: canvasRef.value,
    height: h,
    transparentBackground: true,
    width: w,
    onContextLost: () => {
      sceneLoop?.handleVisibilityChange();
    },
    onContextRestored: () => {
      if (sceneDisposed || !threeScene) return;
      starField?.invalidateBuffers?.();
      applyThemeImmediate(theme.value);
      worksOrbitCards?.setTheme(theme.value);
      worksPickStateDirty = true;
      sceneLoop?.handleVisibilityChange();
      sceneLoop?.syncMotion();
      sceneLoop?.requestRender();
    },
  });
  if (threeScene.isWebGLAvailable === false) {
    threeScene.dispose();
    threeScene = null;
    return;
  }

  adaptivePixelRatio = createAdaptivePixelRatio(getScenePixelRatioCap(window.devicePixelRatio));
  calmRouteSince = performance.now() / 1000;
  measureSceneRect();
  threeScene.camera.position.copy(INTRO_START_POS);
  threeScene.camera.lookAt(INTRO_START_LOOK);

  circleTexture = createCircleTexture();
  starField = useStarField(circleTexture);
  geometryRoot = new THREE.Group();
  ensureThemeGeometry(theme.value);
  threeScene.scene.add(starField.group, geometryRoot);

  applyThemeImmediate(theme.value);
  updateGeometryTransform(true);

  window.addEventListener("resize", handleResize);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  container.value.addEventListener("pointermove", handlePointerMove);
  canvasRef.value.addEventListener("pointerdown", handleCanvasPointerDown);
  canvasRef.value.addEventListener("pointerup", releaseCardInteraction);
  canvasRef.value.addEventListener("pointercancel", releaseCardInteraction);
  canvasRef.value.addEventListener("lostpointercapture", releaseCardInteraction);
  canvasRef.value.addEventListener("touchmove", handleHomeTouchMove, { passive: false });
  void ensureHomeCardFlight();
  if (store.isFocusing) void ensureTrackballControls();

  if (typeof window.matchMedia === "function") {
    reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    prefersReducedMotion = reducedMotionQuery.matches;
    if (typeof reducedMotionQuery.addEventListener === "function")
      reducedMotionQuery.addEventListener("change", handleReducedMotionChange);
    else reducedMotionQuery.addListener(handleReducedMotionChange);
  }

  updateBlogDock(true);
  void document.fonts?.ready.then(() => {
    if (!sceneDisposed) {
      measureBlogDock();
      sceneLoop?.requestRender();
    }
  });
  sceneTimer = new THREE.Timer();
  sceneTimer.connect(document);

  function tick(timestamp?: number) {
    if (!threeScene || threeScene.isContextLost?.() || !starField || !sceneTimer) return;
    const now = (timestamp ?? performance.now()) / 1000;
    const frameInterval = getSceneFrameInterval(now);
    if (shouldSkipSceneFrame(now, lastRenderedAt, frameInterval)) return;
    lastRenderedAt = now;

    sceneTimer.update(timestamp);
    const rawDelta = sceneTimer.getDelta();
    const delta = clampSceneDelta(rawDelta);
    const elapsed = sceneTimer.getElapsed();
    const frameCapped = frameInterval > 0;
    const nextDpr =
      frameCapped || lastFrameWasCapped ? null : (adaptivePixelRatio?.sample(rawDelta) ?? null);
    lastFrameWasCapped = frameCapped;
    if (nextDpr !== null) threeScene.renderer.setPixelRatio(nextDpr);

    const activeGeometry = getActiveGeometry() ?? ensureThemeGeometry(theme.value);
    hypercube?.setDockProgress(blogDock.progress);
    activeGeometry?.update(prefersReducedMotion ? 0 : delta);
    if (
      activeGeometry &&
      !store.isFocusing &&
      !prefersReducedMotion &&
      !worksOrbitCards?.isInteracting() &&
      !rotationTweens.night &&
      !rotationTweens.day
    ) {
      activeGeometry.group.rotation.y += delta * 0.1;
      activeGeometry.group.rotation.x += delta * 0.05;
    }

    if (store.isFocusing) {
      controls?.update();
    } else {
      introStartTime ??= elapsed;
      const zTarget = store.mode === "reading" ? 15 : store.mode === "home" ? 10 : 12;
      cameraTargetPosition.set(0, 0, zTarget);
      cameraTargetLook.set(0, 0, 0);
      if (prefersReducedMotion) {
        introCompleted = true;
        threeScene.camera.position.copy(cameraTargetPosition);
        threeScene.camera.lookAt(cameraTargetLook);
      } else if (!introCompleted) {
        const p = Math.min(Math.max((elapsed - introStartTime) / 1.8, 0), 1);
        threeScene.camera.position.lerpVectors(
          INTRO_START_POS,
          cameraTargetPosition,
          1 - (1 - p) ** 4,
        );
        threeScene.camera.lookAt(cameraTargetLook);
        if (p >= 1) introCompleted = true;
      } else {
        smoothedPointer.lerp(pointer, 2.2 * delta);
        cameraTargetPosition.x += smoothedPointer.x * 0.45;
        cameraTargetPosition.y += smoothedPointer.y * 0.25;
        cameraTargetLook.x += smoothedPointer.x * 0.65;
        cameraTargetLook.y += smoothedPointer.y * 0.35;
        threeScene.camera.getWorldDirection(cameraLookDirection);
        cameraLookDirection.add(threeScene.camera.position).lerp(cameraTargetLook, 2 * delta);
        threeScene.camera.lookAt(cameraLookDirection);
        threeScene.camera.position.lerp(cameraTargetPosition, 2 * delta);
      }
    }

    starField.setCollectMode(homeFlightVisible.value, prefersReducedMotion);
    starField.setWarpIntensity(getStarWarpIntensity(elapsed));
    updateStarLens(delta);
    starView.camera = threeScene.camera;
    starView.width = sceneViewport.width;
    starView.height = sceneViewport.height;
    starField.update(prefersReducedMotion ? 0 : delta, starView);

    applyBlogDock(elapsed);
    homeCardFlight?.update(delta, homeFlightVisible.value, prefersReducedMotion);
    homeStarVisible.value = homeFlightVisible.value && !!homeCardFlight?.isStarVisible();
    if (!homeFlightVisible.value) {
      homeCardHovered.value = false;
      homeCardGrabActive.value = false;
    }
    if (homeWheelListening && !homeCardFlight?.isInteracting()) setHomeWheelListening(false);
    updateWorksOrbitCards(elapsed, delta);

    if (
      !store.isFocusing &&
      store.mode === "works" &&
      supportsWorksOrbit.value &&
      worksOrbitCards?.group.visible
    ) {
      if (pointerInsideCanvas || worksOrbitCards.isInteracting()) {
        const cameraSettling =
          !introCompleted ||
          Math.abs(smoothedPointer.x - pointer.x) > 1e-3 ||
          Math.abs(smoothedPointer.y - pointer.y) > 1e-3;
        const shouldPickWorks = shouldRunWorksHoverPick({
          pointerMoved: worksPointerMoved,
          cardsTransformActive:
            Boolean(worksOrbitCards.hasActiveTransform?.()) || cameraSettling,
          stateDirty: worksPickStateDirty,
          isInteracting: worksOrbitCards.isInteracting(),
        });
        if (shouldPickWorks) {
          worksPointerMoved = false;
          worksPickStateDirty = false;
          const worksHit = worksOrbitCards.pick(raycaster, pointer);
          const hoverHit = worksOrbitCards.pickHover(raycaster, pointer);
          const focusFallback =
            !hoverHit && store.focusedWorkSlug
              ? { action: "live" as const, slug: store.focusedWorkSlug, url: "" }
              : null;
          worksOrbitCards.setHovered(hoverHit ?? focusFallback);
          worksHoveredFromScene = Boolean(hoverHit ?? focusFallback);
          syncWorksMagneticPointerTarget(worksHit);
          cardHovered.value = !!hoverHit || worksOrbitCards.isInteracting();
          cardActionHovered.value = !!worksHit;
          cardGrabActive.value = worksOrbitCards.isInteracting();
        }
      } else if (store.focusedWorkSlug) {
        worksOrbitCards.setHovered({ action: "live", slug: store.focusedWorkSlug, url: "" });
        worksHoveredFromScene = true;
        if (cardHovered.value || cardActionHovered.value || cardGrabActive.value) {
          clearSceneMagneticPointerTarget();
          clearWorkCardFlags();
        }
      } else if (
        worksHoveredFromScene ||
        cardHovered.value ||
        cardActionHovered.value ||
        cardGrabActive.value
      ) {
        worksOrbitCards.setHovered(null);
        worksHoveredFromScene = false;
        clearSceneMagneticPointerTarget();
        clearWorkCardFlags();
      }
    } else if (
      worksHoveredFromScene ||
      cardHovered.value ||
      cardActionHovered.value ||
      cardGrabActive.value
    ) {
      worksOrbitCards?.setHovered(null);
      worksHoveredFromScene = false;
      clearSceneMagneticPointerTarget();
      clearWorkCardFlags();
    }

    const canRaycastGeo =
      activeGeometry &&
      pointerInsideCanvas &&
      shouldRaycastSceneGeometry(
        store.mode,
        store.worksViewMode,
        store.isFocusing,
        isMobile.value,
        store.homeExperience,
      );
    if (
      canRaycastGeo &&
      (prefersReducedMotion || shouldRunSceneHoverRaycast(elapsed, lastGeometryHoverRaycastAt))
    ) {
      lastGeometryHoverRaycastAt = elapsed;
      raycaster.setFromCamera(pointer, threeScene.camera);
      geometryHovered.value = raycaster.intersectObject(activeGeometry.hitMesh).length > 0;
    } else if (!canRaycastGeo && geometryHovered.value) {
      geometryHovered.value = false;
    }

    if (activeGeometry) {
      const targetColor =
        theme.value === "day"
          ? geometryHovered.value
            ? DAY_HOVER
            : DAY_IDLE
          : geometryHovered.value
            ? NIGHT_HOVER
            : NIGHT_IDLE;
      activeGeometry.lerpColor(targetColor, prefersReducedMotion ? 1 : 0.1);
    }
    renderSceneFrame();
  }

  sceneLoop = createSceneRenderLoop({
    isHidden: () => document.hidden || Boolean(threeScene?.isContextLost?.()),
    shouldContinue: shouldContinueSceneLoop,
    onTick: tick,
    onResume: () => {
      sceneTimer?.reset();
      lastRenderedAt = null;
    },
  });
  sceneLoop.start();
});

watch(
  () => store.mode,
  (mode, prev) => {
    adaptivePixelRatio?.noteContextChange();
    worksPickStateDirty = true;
    updateBlogDock();
    void ensureHomeCardFlight();
    homeCardFlight?.update(0, homeFlightVisible.value, prefersReducedMotion);
    clearSceneMagneticPointerTarget();
    geometryHovered.value = false;
    lastGeometryHoverRaycastAt = Number.NEGATIVE_INFINITY;
    if (!hasEquivalentGeometryTransformMode(mode, prev)) updateGeometryTransform();
    applyThemeGeometryState(theme.value);
    updateWorksOrbitCards();
    sceneLoop?.requestRender();
  },
);

watch(
  () => (typeof route.name === "string" ? route.name : null),
  (to, from) => {
    if (isCalmRoute.value) calmRouteSince = performance.now() / 1000;
    adaptivePixelRatio?.noteContextChange();
    handleRouteWarp(from, to);
    sceneLoop?.requestRender();
  },
);

watch(
  () => store.homeExperience,
  () => {
    updateBlogDock();
    void ensureHomeCardFlight();
    homeCardFlight?.update(0, homeFlightVisible.value, prefersReducedMotion);
    homeCardHovered.value = false;
    homeCardGrabActive.value = false;
    geometryHovered.value = false;
    clearSceneMagneticPointerTarget();
    sceneLoop?.requestRender();
  },
);

watch(
  () => store.worksViewMode,
  () => {
    pendingCaseInspect = null;
    worksPickStateDirty = true;
    clearSceneMagneticPointerTarget();
    clearWorkCardFlags();
    worksOrbitCards?.clearInteraction();
    worksOrbitCards?.setHovered(null);
    applyThemeGeometryState(theme.value);
    updateWorksOrbitCards();
    sceneLoop?.requestRender();
  },
);

watch(
  () => store.focusedWorkSlug,
  () => {
    worksPickStateDirty = true;
    if (store.mode === "works" && supportsWorksOrbit.value) sceneLoop?.requestRender();
  },
);

watch(
  () => store.isFocusing,
  (focusing) => {
    worksPickStateDirty = true;
    updateBlogDock();
    void ensureHomeCardFlight();
    homeCardFlight?.update(0, homeFlightVisible.value, prefersReducedMotion);
    if (focusing) void ensureTrackballControls();
    if (controls) controls.enabled = focusing;
    lastGeometryHoverRaycastAt = Number.NEGATIVE_INFINITY;
    applyThemeGeometryState(theme.value);
    updateGeometryTransform();
    updateWorksOrbitCards();
    sceneLoop?.syncMotion();
    sceneLoop?.requestRender();
  },
);

watch(theme, (nextTheme) => {
  worksPickStateDirty = true;
  homeCardFlight?.setTheme(nextTheme);
  const geo = ensureThemeGeometry(nextTheme);
  if (store.isFocusing && geo)
    (nextTheme === "day" ? savedFocusRot.day : savedFocusRot.night).copy(geo.group.rotation);
  clearWorkCardFlags();
  geometryHovered.value = false;
  lastGeometryHoverRaycastAt = Number.NEGATIVE_INFINITY;
  applyThemeImmediate(nextTheme);
  worksOrbitCards?.setTheme(nextTheme);
  updateGeometryTransform(true);
  updateWorksOrbitCards();
  sceneLoop?.requestRender();
});

onBeforeUnmount(() => {
  sceneDisposed = true;
  clearHomeFlightGeometryResizeTimer();
  gsap.killTweensOf(blogDock);
  gsap.killTweensOf(homeDock);
  warpPulses.length = 0;
  clearSceneMagneticPointerTarget();
  sceneLoop?.dispose();
  window.removeEventListener("resize", handleResize);
  document.removeEventListener("visibilitychange", handleVisibilityChange);
  setHomeWheelListening(false);
  container.value?.removeEventListener("pointermove", handlePointerMove);
  if (canvasRef.value) {
    canvasRef.value.removeEventListener("pointerdown", handleCanvasPointerDown);
    canvasRef.value.removeEventListener("pointerup", releaseCardInteraction);
    canvasRef.value.removeEventListener("pointercancel", releaseCardInteraction);
    canvasRef.value.removeEventListener("lostpointercapture", releaseCardInteraction);
    canvasRef.value.removeEventListener("touchmove", handleHomeTouchMove);
  }
  if (reducedMotionQuery) {
    if (typeof reducedMotionQuery.removeEventListener === "function")
      reducedMotionQuery.removeEventListener("change", handleReducedMotionChange);
    else reducedMotionQuery.removeListener(handleReducedMotionChange);
  }
  for (const key of ["night", "day"] as const) {
    rotationTweens[key]?.kill();
    rotationTweens[key] = null;
  }
  for (const geo of [hypercube, mobius]) {
    if (!geo) continue;
    gsap.killTweensOf(geo.group.position);
    gsap.killTweensOf(geo.group.rotation);
    gsap.killTweensOf(geo.group.scale);
  }
  for (const resource of [
    homeCardFlight,
    starField,
    hypercube,
    mobius,
    worksOrbitCards,
    circleTexture,
    controls,
    sceneTimer,
    threeScene,
  ]) {
    resource?.dispose();
  }
  homeCardFlight =
    starField =
    hypercube =
    mobius =
    geometryRoot =
    worksOrbitCards =
    circleTexture =
    controls =
    sceneTimer =
    threeScene =
    sceneLoop =
    reducedMotionQuery =
    adaptivePixelRatio =
    lastRenderedAt =
      null;
});
</script>

<template>
  <div
    ref="container"
    :data-blog-entry="isBlogDocking ? 'shrinking' : 'idle'"
    :data-home-experience="store.homeExperience"
    :data-star-clock="homeFlightVisible ? 'collect' : 'roam'"
    :data-home-flight="homeFlightVisible ? 'active' : 'inactive'"
    :data-home-flight-ready="homeFlightReady"
    :data-home-falling-star="homeStarVisible"
    :data-home-card-dragging="homeCardGrabActive"
    :data-home-card-scale="homeCardScale"
    class="absolute inset-0 z-0 h-[100dvh]"
    :class="{
      'pointer-events-none': isBlogDocking,
      'cursor-grab': (store.isFocusing && !isDragging) || hasWorkCardGrabHover || homeCardHovered,
      'cursor-grabbing': (store.isFocusing && isDragging) || cardGrabActive || homeCardGrabActive,
      'cursor-pointer': (geometryHovered && !store.isFocusing) || hasWorkActionHover,
    }"
    @pointerdown="onPointerDown"
    @pointerup="onPointerUp"
    @pointerleave="onPointerLeave"
    @click="onClickBackground"
  >
    <canvas
      ref="canvasRef"
      class="relative h-full w-full outline-none"
      :style="{ touchAction: homeFlightVisible ? 'none' : undefined }"
      data-liquid-gl-snapshot
    ></canvas>
  </div>
</template>
