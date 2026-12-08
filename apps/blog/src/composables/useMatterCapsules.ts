import { nextTick, onBeforeUnmount, onMounted, watch, type ShallowRef } from "vue";
import Matter from "matter-js";
import { supportsContentLayout } from "@/utils/responsive";

type CapsuleSkill = { title: string; color: string; officialUrl: string };

interface UseMatterCapsulesOptions {
  active: Readonly<ShallowRef<boolean>>;
  sceneRef: Readonly<ShallowRef<HTMLElement | null>>;
  skills: Readonly<ShallowRef<CapsuleSkill[]>>;
}

interface CapsuleBody {
  body: Matter.Body;
  element: HTMLElement;
  initiallyStatic: boolean;
  released: boolean;
  width: number;
  height: number;
  skill: CapsuleSkill;
  hasRenderedTransform: boolean;
  lastX: number;
  lastY: number;
  lastAngle: number;
  lastScale: number;
  dirty: boolean;
}

interface SnapPreview {
  locked: boolean;
  proximity: number;
  shouldSnap: boolean;
  strength: number;
  targetX: number;
  targetY: number;
}

type MatterMouseHandlers = Matter.Mouse & {
  mousedown: EventListener;
  mousemove: EventListener;
  mouseup: EventListener;
  mousewheel: EventListener;
};

export interface CapsuleTransformState {
  initialized: boolean;
  x: number;
  y: number;
  angle: number;
  scale: number;
}

export interface CapsuleTransformNext {
  x: number;
  y: number;
  angle: number;
  scale: number;
  linearSpeed: number;
  angularSpeed: number;
  isDragging?: boolean;
  forceSync?: boolean;
}

const WALL_THICKNESS = 96;
const STEP_MS = 1000 / 60;
const SNAP_OPEN_DELAY_MS = 90;
const SETTLED_LINEAR_SPEED = 0.08;
const SETTLED_ANGULAR_SPEED = 0.004;
const TRANSFORM_POSITION_EPS = 0.05;
const TRANSFORM_ANGLE_EPS = 0.0005;
const TRANSFORM_SCALE_EPS = 0.0005;

export function shouldSyncCapsuleTransform(
  prev: CapsuleTransformState,
  next: CapsuleTransformNext,
): boolean {
  if (!prev.initialized || next.forceSync) return true;
  const dx = Math.abs(next.x - prev.x);
  const dy = Math.abs(next.y - prev.y);
  const da = Math.abs(next.angle - prev.angle);
  const ds = Math.abs(next.scale - prev.scale);
  if (dx === 0 && dy === 0 && da === 0 && ds === 0) return false;
  if (next.isDragging) return true;
  const isSettled =
    next.linearSpeed <= SETTLED_LINEAR_SPEED && next.angularSpeed <= SETTLED_ANGULAR_SPEED;
  if (
    isSettled &&
    dx < TRANSFORM_POSITION_EPS &&
    dy < TRANSFORM_POSITION_EPS &&
    da < TRANSFORM_ANGLE_EPS &&
    ds < TRANSFORM_SCALE_EPS
  ) {
    return false;
  }
  return true;
}
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const prefersReducedMotion = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Computes a safe horizontal spawn coordinate for a Matter.js skill capsule.
 * On narrow screens where `capsuleWidth > usableWidth`, clamping the available
 * span to `>= 0` and bounding within container walls prevents capsules from
 * spawning outside the left wall.
 */
export function computeCapsuleSpawnX({
  containerWidth,
  gutter,
  usableWidth,
  capsuleWidth,
  initiallyStatic,
  randomValue,
}: {
  containerWidth: number;
  gutter: number;
  usableWidth: number;
  capsuleWidth: number;
  initiallyStatic: boolean;
  randomValue: number;
}): number {
  const safeContainer = Number.isFinite(containerWidth) && containerWidth > 0 ? containerWidth : 1;
  const safeWidth = Number.isFinite(capsuleWidth) && capsuleWidth > 0 ? capsuleWidth : 1;
  const safeRandom = Number.isFinite(randomValue) ? Math.max(0, Math.min(1, randomValue)) : 0.5;

  if (safeWidth >= safeContainer) {
    return safeContainer / 2;
  }

  const minX = safeWidth / 2;
  const maxX = safeContainer - safeWidth / 2;

  if (initiallyStatic) {
    const preferred = Math.min(
      safeContainer - safeWidth / 2 - 24,
      Math.max(safeWidth / 2 + 28, safeContainer * 0.38),
    );
    return Math.max(minX, Math.min(maxX, preferred));
  }

  const freeSpan = Math.max(0, usableWidth - safeWidth);
  const rawX = freeSpan > 0 ? gutter + safeWidth / 2 + safeRandom * freeSpan : safeContainer / 2;
  return Math.max(minX, Math.min(maxX, rawX));
}

export function useMatterCapsules({ active, sceneRef, skills }: UseMatterCapsulesOptions) {
  let engine: Matter.Engine | null = null;
  let mouseConstraint: Matter.MouseConstraint | null = null;
  let mouse: Matter.Mouse | null = null;
  let windowResizeHandler: (() => void) | null = null;
  let resizeTimer: number | null = null;
  let animationFrameId: number | null = null;
  let capsuleBodies: CapsuleBody[] = [];
  const bodyToCapsule = new Map<Matter.Body, CapsuleBody>();
  let lastTimestamp = 0;
  let accumulatedTime = 0;
  let suppressNextClick = false;
  let agitationTimer: number | null = null;
  let collisionHandler: ((e: Matter.IEventCollision<Matter.Engine>) => void) | null = null;
  let draggingBody: Matter.Body | null = null;
  let dropzoneEl: HTMLElement | null = null;
  let cachedDropzone: {
    centerX: number;
    centerY: number;
    width: number;
    height: number;
    left: number;
    top: number;
  } | null = null;
  let snapCandidate: CapsuleBody | null = null;
  let snapPreviewState: SnapPreview | null = null;
  let launchTimer: number | null = null;
  const pendingTimers = new Set<number>();

  const scheduleTimeout = (callback: () => void, delayMs: number): number => {
    const id = window.setTimeout(() => {
      pendingTimers.delete(id);
      callback();
    }, delayMs);
    pendingTimers.add(id);
    return id;
  };
  const cancelTimeout = (id: number | null) => {
    if (id === null) return;
    window.clearTimeout(id);
    pendingTimers.delete(id);
  };
  const clearAllTimeouts = () => {
    for (const id of pendingTimers) {
      window.clearTimeout(id);
    }
    pendingTimers.clear();
    launchTimer = null;
    resizeTimer = null;
  };
  const stopAnimation = () => {
    if (animationFrameId !== null) {
      cancelAnimationFrame(animationFrameId);
      animationFrameId = null;
    }
  };
  const clearLaunchTimer = () => {
    cancelTimeout(launchTimer);
    launchTimer = null;
  };
  const setDropzoneVisible = (visible: boolean) => {
    dropzoneEl?.classList.toggle("is-dropzone-visible", visible);
  };

  function clearSnapState() {
    dropzoneEl?.classList.remove("is-snap-active", "is-snap-locked");
    for (const prop of ["--dropzone-magnet-x", "--dropzone-magnet-y", "--dropzone-magnet-scale"]) {
      dropzoneEl?.style.removeProperty(prop);
    }
    for (const c of capsuleBodies) c.element.classList.remove("is-snap-preview", "is-snap-locked");
    snapCandidate = null;
    snapPreviewState = null;
  }

  function setSnapState(candidate: CapsuleBody | null, locked: boolean) {
    snapCandidate = candidate;
    dropzoneEl?.classList.toggle("is-snap-active", Boolean(candidate));
    dropzoneEl?.classList.toggle("is-snap-locked", Boolean(candidate) && locked);
    for (const c of capsuleBodies) {
      const hit = c === candidate;
      c.element.classList.toggle("is-snap-preview", hit);
      c.element.classList.toggle("is-snap-locked", hit && locked);
    }
  }

  function measureDropzone() {
    const container = sceneRef.value;
    if (!container || !dropzoneEl) return null;
    const cRect = container.getBoundingClientRect();
    const dRect = dropzoneEl.getBoundingClientRect();
    const left = dRect.left - cRect.left;
    const top = dRect.top - cRect.top;
    return {
      left,
      top,
      width: dRect.width,
      height: dRect.height,
      centerX: left + dRect.width / 2,
      centerY: top + dRect.height / 2,
    };
  }

  function getSnapPreview(c: CapsuleBody): SnapPreview | null {
    const dz = cachedDropzone ?? measureDropzone();
    if (!dz) return null;
    const ox =
      Math.min(c.body.position.x + c.width / 2, dz.left + dz.width) -
      Math.max(c.body.position.x - c.width / 2, dz.left);
    const oy =
      Math.min(c.body.position.y + c.height / 2, dz.top + dz.height) -
      Math.max(c.body.position.y - c.height / 2, dz.top);
    const shouldSnap = ox > 0 && oy > 0;
    const dist = Math.hypot(c.body.position.x - dz.centerX, c.body.position.y - dz.centerY);
    const overlapDepth = shouldSnap
      ? Math.min(ox / Math.min(c.width, dz.width), oy / Math.min(c.height, dz.height))
      : 0;
    const centerFalloff = clamp(
      1 - dist / Math.max(Math.hypot(c.width, c.height), Math.hypot(dz.width, dz.height)),
      0,
      1,
    );
    const proximity = shouldSnap ? clamp(Math.max(overlapDepth, centerFalloff), 0, 1) : 0;
    const eased = proximity * proximity * (3 - 2 * proximity);
    return {
      locked: proximity > 0.82,
      proximity,
      shouldSnap,
      strength: shouldSnap ? 0.08 + eased * 0.34 : 0,
      targetX: dz.centerX,
      targetY: dz.centerY,
    };
  }

  function syncBodies(forceAll = false) {
    for (const c of capsuleBodies) {
      const dragged = c.body === draggingBody;
      const preview = dragged && c === snapCandidate ? snapPreviewState : null;
      const nextX = c.body.position.x - c.width / 2;
      const nextY = c.body.position.y - c.height / 2;
      const nextAngle = dragged && preview?.shouldSnap ? 0 : c.body.angle;
      const nextScale =
        preview?.shouldSnap && preview.proximity > 0 ? 1 + preview.proximity * 0.012 : 1;
      const vx = c.body.velocity?.x ?? 0;
      const vy = c.body.velocity?.y ?? 0;
      const linearSpeed = Math.hypot(vx, vy);
      const angularSpeed = Math.abs(c.body.angularVelocity ?? 0);

      const shouldSync = shouldSyncCapsuleTransform(
        {
          initialized: c.hasRenderedTransform,
          x: c.lastX,
          y: c.lastY,
          angle: c.lastAngle,
          scale: c.lastScale,
        },
        {
          x: nextX,
          y: nextY,
          angle: nextAngle,
          scale: nextScale,
          linearSpeed,
          angularSpeed,
          isDragging: dragged,
          forceSync: forceAll || c.dirty,
        },
      );
      if (!shouldSync) continue;

      const scaleSuffix = nextScale !== 1 ? ` scale(${nextScale})` : "";
      c.element.style.transform = `translate(${nextX}px, ${nextY}px) rotate(${nextAngle}rad)${scaleSuffix}`;
      c.hasRenderedTransform = true;
      c.lastX = nextX;
      c.lastY = nextY;
      c.lastAngle = nextAngle;
      c.lastScale = nextScale;
      c.dirty = false;
    }
  }

  function setDraggingState(body: Matter.Body | null, dragging: boolean) {
    for (const c of capsuleBodies) {
      const activeDrag = c.body === body && dragging;
      c.element.style.zIndex = activeDrag ? "3" : "1";
      c.element.style.cursor = dragging ? "grabbing" : "grab";
      c.element.style.filter = activeDrag ? "brightness(1.06)" : "none";
    }
  }

  function releaseCapsule(c: CapsuleBody, impulse = true) {
    if (c.released) return;
    c.released = true;
    c.dirty = true;
    Matter.Body.setStatic(c.body, false);
    c.element.removeAttribute("data-author-fixed");
    c.element.classList.add("is-released");
    if (!impulse) return;
    Matter.Body.setVelocity(c.body, { x: (Math.random() - 0.5) * 4, y: 1.5 + Math.random() * 2 });
    Matter.Body.setAngularVelocity(c.body, (Math.random() - 0.5) * 0.16);
  }

  function cleanup() {
    stopAnimation();
    clearAllTimeouts();
    clearSnapState();
    setDropzoneVisible(false);
    if (windowResizeHandler) {
      window.removeEventListener("resize", windowResizeHandler);
      windowResizeHandler = null;
    }
    if (agitationTimer !== null) {
      window.clearInterval(agitationTimer);
      agitationTimer = null;
    }
    if (mouseConstraint) {
      for (const evt of ["startdrag", "enddrag", "mousedown", "mouseup"])
        Matter.Events.off(mouseConstraint, evt);
    }
    if (mouse) {
      const m = mouse as MatterMouseHandlers;
      for (const [ev, fn] of [
        ["mousemove", m.mousemove],
        ["mousedown", m.mousedown],
        ["mouseup", m.mouseup],
        ["wheel", m.mousewheel],
        ["touchmove", m.mousemove],
        ["touchstart", m.mousedown],
        ["touchend", m.mouseup],
      ] as const)
        m.element.removeEventListener(ev, fn);
      Matter.Mouse.clearSourceEvents(mouse);
    }
    if (engine) {
      if (collisionHandler) {
        Matter.Events.off(engine, "collisionStart", collisionHandler);
        collisionHandler = null;
      }
      Matter.Composite.clear(engine.world, false);
      Matter.Engine.clear(engine);
    }
    mouseConstraint = mouse = engine = draggingBody = dropzoneEl = cachedDropzone = null;
    capsuleBodies = [];
    bodyToCapsule.clear();
    lastTimestamp = accumulatedTime = 0;
    suppressNextClick = false;
  }

  function layoutStatic(container: HTMLElement) {
    const els = Array.from(container.querySelectorAll<HTMLElement>("[data-author-capsule]"));
    const bounds = container.getBoundingClientRect();
    const cols = bounds.width < 520 ? 2 : bounds.width < 900 ? 3 : 5;
    const colW = (bounds.width - 48) / cols;
    const isMobile = !supportsContentLayout(bounds.width);
    let freeIdx = 0;
    for (const el of els) {
      const isTitle = el.hasAttribute("data-author-fixed");
      const w = Math.max(el.offsetWidth, isTitle ? 260 : isMobile ? 60 : 120);
      if (isTitle) {
        el.style.transform = `translate(${Math.max(24, bounds.width * 0.32 - w / 2)}px, 48px)`;
        continue;
      }
      const x = Math.min(24 + (freeIdx % cols) * colW + (colW - w) / 2, bounds.width - w - 24);
      el.style.transform = `translate(${Math.max(24, x)}px, ${220 + Math.floor(freeIdx / cols) * 62}px)`;
      freeIdx++;
    }
  }

  function tick(timestamp: number) {
    if (!engine) return;
    if (lastTimestamp === 0) lastTimestamp = timestamp;
    accumulatedTime += Math.min(48, timestamp - lastTimestamp);
    lastTimestamp = timestamp;
    while (accumulatedTime >= STEP_MS) {
      Matter.Engine.update(engine, STEP_MS);
      accumulatedTime -= STEP_MS;
    }

    if (draggingBody) {
      const dragged = bodyToCapsule.get(draggingBody) ?? null;
      const preview = dragged ? getSnapPreview(dragged) : null;
      if (dragged && preview?.shouldSnap) {
        snapPreviewState = preview;
        setSnapState(dragged, preview.locked);
        if (dropzoneEl) {
          const pull = preview.strength * 0.12;
          dropzoneEl.style.setProperty(
            "--dropzone-magnet-x",
            `${clamp((dragged.body.position.x - preview.targetX) * pull, -18, 18).toFixed(2)}px`,
          );
          dropzoneEl.style.setProperty(
            "--dropzone-magnet-y",
            `${clamp((dragged.body.position.y - preview.targetY) * pull, -12, 12).toFixed(2)}px`,
          );
          dropzoneEl.style.setProperty(
            "--dropzone-magnet-scale",
            (1 + preview.proximity * 0.045).toFixed(3),
          );
        }
      } else {
        clearSnapState();
      }
      const a = draggingBody.angle;
      Matter.Body.setAngle(
        draggingBody,
        a + (Math.round(a / (Math.PI * 2)) * Math.PI * 2 - a) * 0.14,
      );
      Matter.Body.setAngularVelocity(draggingBody, 0);
    }
    syncBodies();
    animationFrameId = requestAnimationFrame(tick);
  }

  function buildWorld(container: HTMLElement) {
    cleanup();
    if (prefersReducedMotion()) {
      layoutStatic(container);
      return;
    }
    const els = Array.from(container.querySelectorAll<HTMLElement>("[data-author-capsule]"));
    dropzoneEl = container.querySelector<HTMLElement>("[data-author-dropzone]");
    const bounds = container.getBoundingClientRect();
    if (!els.length || bounds.width <= 0 || bounds.height <= 0) return;

    engine = Matter.Engine.create({
      gravity: { x: 0, y: 0.5 },
      positionIterations: 10,
      velocityIterations: 6,
      constraintIterations: 4,
    });
    mouse = Matter.Mouse.create(container);
    const m = mouse as MatterMouseHandlers;
    m.element.removeEventListener("wheel", m.mousewheel);
    Matter.Mouse.setOffset(mouse, { x: 0, y: 0 });
    mouse.pixelRatio = 1;
    mouseConstraint = Matter.MouseConstraint.create(engine, {
      mouse,
      constraint: { stiffness: 0.22, damping: 0.16, render: { visible: false } },
    });

    const { width: bw, height: bh } = bounds;
    const walls = [
      Matter.Bodies.rectangle(
        bw / 2,
        bh + WALL_THICKNESS / 2,
        bw + WALL_THICKNESS * 2,
        WALL_THICKNESS,
        { isStatic: true },
      ),
      Matter.Bodies.rectangle(
        bw / 2,
        -WALL_THICKNESS / 2,
        bw + WALL_THICKNESS * 2,
        WALL_THICKNESS,
        { isStatic: true },
      ),
      Matter.Bodies.rectangle(
        -WALL_THICKNESS / 2,
        bh / 2,
        WALL_THICKNESS,
        bh + WALL_THICKNESS * 2,
        { isStatic: true },
      ),
      Matter.Bodies.rectangle(
        bw + WALL_THICKNESS / 2,
        bh / 2,
        WALL_THICKNESS,
        bh + WALL_THICKNESS * 2,
        { isStatic: true },
      ),
    ];

    const gutter = Math.min(40, bw * 0.06);
    const usableW = Math.max(1, bw - gutter * 2);
    const isMobile = !supportsContentLayout(bw);
    capsuleBodies = els.map((element, index) => {
      const initiallyStatic = element.hasAttribute("data-author-fixed");
      const width = Math.max(element.offsetWidth, initiallyStatic ? 288 : isMobile ? 60 : 120);
      const height = Math.max(element.offsetHeight, initiallyStatic ? 126 : isMobile ? 26 : 52);
      const x = computeCapsuleSpawnX({
        containerWidth: bw,
        gutter,
        usableWidth: usableW,
        capsuleWidth: width,
        initiallyStatic,
        randomValue: Math.random(),
      });
      const y = initiallyStatic
        ? Math.min(bh * 0.22, height / 2 + 48)
        : height / 2 + 10 + Math.random() * (bh * 0.4);
      const body = Matter.Bodies.rectangle(x, y, width, height, {
        isStatic: initiallyStatic,
        restitution: 0.72,
        friction: 0.014,
        frictionStatic: 0,
        frictionAir: 0.012,
        density: 0.0018,
        slop: 0.05,
        chamfer: { radius: height / 2 },
      });
      if (!initiallyStatic) {
        Matter.Body.setVelocity(body, {
          x: (Math.random() - 0.5) * 1.8,
          y: 0.6 + Math.random() * 2.4,
        });
        Matter.Body.setAngularVelocity(body, (Math.random() - 0.5) * 0.06);
      }
      const entry: CapsuleBody = {
        body,
        element,
        initiallyStatic,
        released: !initiallyStatic,
        width,
        height,
        skill: skills.value[index] ?? {
          title: element.getAttribute("aria-label") ?? "",
          color: "",
          officialUrl: "",
        },
        hasRenderedTransform: false,
        lastX: 0,
        lastY: 0,
        lastAngle: 0,
        lastScale: 1,
        dirty: true,
      };
      bodyToCapsule.set(body, entry);
      return entry;
    });

    Matter.Composite.add(engine.world, [
      ...walls,
      ...capsuleBodies.map((c) => c.body),
      mouseConstraint,
    ]);

    collisionHandler = (event) => {
      for (const pair of event.pairs) {
        const a = bodyToCapsule.get(pair.bodyA);
        const b = bodyToCapsule.get(pair.bodyB);
        if (a) a.dirty = true;
        if (b) b.dirty = true;
        if (!a || !b) continue;
        if (a.initiallyStatic && !a.released && !b.initiallyStatic) releaseCapsule(a);
        if (b.initiallyStatic && !b.released && !a.initiallyStatic) releaseCapsule(b);
      }
    };
    Matter.Events.on(engine, "collisionStart", collisionHandler);

    agitationTimer = window.setInterval(() => {
      if (!engine || !capsuleBodies.length || !active.value) return;
      const released = capsuleBodies.filter((c) => c.released);
      for (let i = 0; i < Math.min(2, released.length); i++) {
        const c = released[Math.floor(Math.random() * released.length)]!;
        c.dirty = true;
        Matter.Body.applyForce(c.body, c.body.position, {
          x: (Math.random() - 0.5) * 0.006,
          y: -0.002 - Math.random() * 0.003,
        });
      }
    }, 3600);

    Matter.Events.on(mouseConstraint, "startdrag", (event) => {
      const body = (event as typeof event & { body: Matter.Body }).body;
      clearLaunchTimer();
      clearSnapState();
      suppressNextClick = true;
      draggingBody = body;
      const draggedCapsule = bodyToCapsule.get(body);
      if (draggedCapsule) draggedCapsule.dirty = true;
      cachedDropzone = measureDropzone();
      setDropzoneVisible(Boolean(draggedCapsule));
      setDraggingState(body, true);
    });

    Matter.Events.on(mouseConstraint, "enddrag", (event) => {
      const body = (event as typeof event & { body: Matter.Body }).body;
      const dragged = bodyToCapsule.get(body) ?? null;
      const preview = dragged ? getSnapPreview(dragged) : null;
      draggingBody = null;
      snapPreviewState = null;
      cachedDropzone = null;
      setDraggingState(body, false);
      if (dragged) dragged.dirty = true;

      if (dragged && preview?.shouldSnap) {
        Matter.Body.setPosition(body, { x: preview.targetX, y: preview.targetY });
        Matter.Body.setVelocity(body, { x: 0, y: 0 });
        Matter.Body.setAngle(body, 0);
        Matter.Body.setAngularVelocity(body, 0);
        setSnapState(dragged, true);
        syncBodies(true);
        clearLaunchTimer();
        launchTimer = scheduleTimeout(() => {
          if (dragged.skill.officialUrl)
            window.open(dragged.skill.officialUrl, "_blank", "noopener,noreferrer");
          clearSnapState();
          setDropzoneVisible(false);
          clearLaunchTimer();
        }, SNAP_OPEN_DELAY_MS);
      } else {
        clearSnapState();
        setDropzoneVisible(false);
      }
      scheduleTimeout(() => {
        suppressNextClick = false;
      }, 120);
    });

    Matter.Events.on(mouseConstraint, "mouseup", () => {
      scheduleTimeout(() => {
        suppressNextClick = false;
      }, 120);
    });

    windowResizeHandler = () => {
      if (draggingBody) {
        cachedDropzone = measureDropzone();
      }
      cancelTimeout(resizeTimer);
      resizeTimer = scheduleTimeout(() => {
        resizeTimer = null;
        if (sceneRef.value) buildWorld(sceneRef.value);
      }, 200);
    };
    window.addEventListener("resize", windowResizeHandler);
    syncBodies(true);
    animationFrameId = requestAnimationFrame(tick);
  }

  function activateSkill(index: number) {
    const target = engine && !suppressNextClick ? capsuleBodies[index] : undefined;
    if (!target) return;
    if (target.initiallyStatic && !target.released) {
      releaseCapsule(target);
      return;
    }
    target.dirty = true;
    Matter.Body.setVelocity(target.body, {
      x: (Math.random() - 0.5) * 9,
      y: -5.2 - Math.random() * 2.1,
    });
    Matter.Body.setAngularVelocity(target.body, (Math.random() - 0.5) * 0.28);
    for (const c of capsuleBodies) {
      if (c !== target) {
        c.dirty = true;
        Matter.Body.applyForce(c.body, c.body.position, {
          x: (Math.random() - 0.5) * 0.018,
          y: -0.004 - Math.random() * 0.008,
        });
      }
    }
  }

  async function setup() {
    await nextTick();
    if (active.value && sceneRef.value && skills.value.length > 0) buildWorld(sceneRef.value);
  }

  onMounted(() => void setup());
  watch(
    () => active.value,
    (nextActive) => {
      if (nextActive) void setup();
      else cleanup();
    },
  );
  onBeforeUnmount(cleanup);

  return { activateSkill };
}
