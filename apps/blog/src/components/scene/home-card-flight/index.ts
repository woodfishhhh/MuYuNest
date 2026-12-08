import * as THREE from "three";

import maskUrl from "../../../assets/home-flight/sprite-vanish.webp?url";
import type { ContentCard } from "./card-config";
import { loadCardImage, renderImageCard, renderTextCard, type CardSurface } from "./card-surface";
import { catalog, catalogIssues, resolveImageSource } from "./catalog";
import { createDropSchedule, type DropKind } from "./drop-schedule";
import { createFallingStar } from "./falling-star";
import { Flight, layoutFor, MAX_ACTIVE, PERSPECTIVE, STEP } from "./motion";

export interface HomeCardFlightOptions {
  renderer: THREE.WebGLRenderer;
  width: number;
  height: number;
  theme: "day" | "night";
  cards?: ContentCard[];
  onReady?: () => void;
  onDrop?: (drop: { kind: DropKind; id?: string }) => void;
  onError?: (error: unknown) => void;
}

type Entry = {
  flight: Flight;
  surface: CardSurface;
  mesh: THREE.Mesh;
  width: number;
  height: number;
  materials: THREE.Material[];
  dragMaterials: THREE.Material[];
  front: THREE.MeshBasicMaterial;
  mask: THREE.Texture;
  liveTexture?: THREE.CanvasTexture;
  wasThrown: boolean;
  zoom: number;
  targetZoom: number;
  disposeImage?: () => void;
  vanish: {
    enabled: { value: number };
    shift: { value: number };
    size: { value: THREE.Vector2 };
    paper: { value: THREE.Color };
  };
};

export function createHomeCardFlight(options: HomeCardFlightOptions) {
  const { renderer } = options;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 30000);
  camera.position.z = PERSPECTIVE;
  const raycaster = new THREE.Raycaster();
  const definitions = options.cards ?? catalog;
  let layout = layoutFor(options.width, options.height);
  const flightSpeed = 2.5;
  let theme = options.theme;
  let disposed = false,
    ready = false,
    active = false,
    pendingDrop = false;
  let accumulator = 0,
    simTime = 0,
    nextThrow = 2 / flightSpeed;
  let nextEntryIndex = 0,
    nextTextIndex = 0,
    nextImageIndex = 0;
  let dragged: Entry | undefined;
  let maskBase: THREE.Texture | undefined;

  const pointer = { x: layout.smileX, y: layout.smileY };
  const dragTarget = { x: 0, y: 0 };
  const entries: Entry[] = [];
  const schedule = createDropSchedule(Math.random);
  const images = definitions.filter((card) => card.type === "image");
  const failedImages = new Set<string>();
  const star = createFallingStar(definitions.length + 1);
  scene.add(star.mesh);

  const sideMaterial = new THREE.MeshBasicMaterial({
    color: theme === "night" ? "#242830" : "#c8c0b2",
  });
  const hiddenMaterial = new THREE.MeshBasicMaterial({ visible: false });
  const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  blank.colorSpace = THREE.SRGBColorSpace;
  blank.needsUpdate = true;
  const resources: { dispose(): void }[] = [blank, sideMaterial, hiddenMaterial, star];

  function forgetResource(resource: { dispose(): void }) {
    resource.dispose();
    const idx = resources.indexOf(resource);
    if (idx >= 0) resources.splice(idx, 1);
  }

  function createFallbackMaskTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 30;
    canvas.height = 1;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 30, 1);
    return new THREE.CanvasTexture(canvas);
  }

  function addFrame(surface: CardSurface, baseMask: THREE.Texture) {
    const index = nextEntryIndex++;
    const width = layout.cardWidth;
    const height = (width * surface.height) / surface.width;
    const depth = 16;
    const mask = baseMask.clone();
    const front = new THREE.MeshBasicMaterial({
      map: blank,
      alphaMap: mask,
      alphaTest: 0.5,
      side: THREE.DoubleSide,
    });
    const vanish = {
      enabled: { value: 0 },
      shift: { value: 0 },
      size: { value: new THREE.Vector2(width, height) },
      paper: { value: new THREE.Color(theme === "day" ? "#fafaf7" : "#050510") },
    };
    front.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        uVanish: vanish.enabled,
        uMaskShift: vanish.shift,
        uCardSize: vanish.size,
        uPaper: vanish.paper,
      });
      shader.fragmentShader =
        `uniform float uVanish; uniform float uMaskShift; uniform vec2 uCardSize; uniform vec3 uPaper;\n${shader.fragmentShader}`.replace(
          "#include <alphamap_fragment>",
          `#ifdef USE_ALPHAMAP
          float innerMask = texture2D(alphaMap, vAlphaMapUv).g;
          if (uVanish > 0.5) {
            float outerMask = texture2D(alphaMap, vAlphaMapUv + vec2(uMaskShift, 0.0)).g;
            vec2 gridUv = mod((vMapUv - 0.5) * uCardSize + 13.0, 26.0);
            float grid = max(1.0 - step(1.0, gridUv.x), 1.0 - step(1.0, gridUv.y));
            diffuseColor.rgb = mix(mix(uPaper, vec3(0.008023, 0.0, 0.0), grid), diffuseColor.rgb, innerMask);
            diffuseColor.a *= outerMask;
          } else { diffuseColor.a *= innerMask; }
        #endif`,
        );
    };
    const materials = [
      sideMaterial,
      sideMaterial,
      sideMaterial,
      sideMaterial,
      front,
      hiddenMaterial,
    ];
    const dragMaterials = [
      hiddenMaterial,
      hiddenMaterial,
      hiddenMaterial,
      hiddenMaterial,
      front,
      hiddenMaterial,
    ];
    const geometry = new THREE.BoxGeometry(width, height, depth).translate(0, 0, -depth / 2);
    const mesh = new THREE.Mesh(geometry, materials);
    mesh.visible = false;
    mesh.userData = { cardId: surface.card.id, kind: surface.card.type, page: surface.page };
    scene.add(mesh);
    const entry: Entry = {
      flight: new Flight(index),
      surface,
      mesh,
      width,
      height,
      materials,
      dragMaterials,
      front,
      mask,
      vanish,
      wasThrown: false,
      zoom: 1,
      targetZoom: 1,
    };
    entries.push(entry);
    resources.push(mask, front, geometry);
    return entry;
  }

  function releaseTexture(entry: Entry) {
    if (!entry.liveTexture) return;
    forgetResource(entry.liveTexture);
    entry.liveTexture = undefined;
    entry.front.map = blank;
  }

  function syncEntry(entry: Entry) {
    const { flight: f, mesh } = entry;
    mesh.visible = f.state !== "waiting";
    if (!mesh.visible) {
      releaseTexture(entry);
      return;
    }
    if (!entry.liveTexture) {
      const texture = new THREE.CanvasTexture(entry.surface.render(theme));
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      entry.liveTexture = texture;
      entry.front.map = texture;
      resources.push(texture);
    }
    mesh.position.set(f.x, layout.perspectiveY - layout.originY - f.y, f.z);
    mesh.rotation.set(
      (-f.rx * Math.PI) / 180,
      (f.ry * Math.PI) / 180,
      (-f.rz * Math.PI) / 180,
      "XYZ",
    );
    const sizeRatio = entry.width > 0 ? layout.cardWidth / entry.width : 1;
    mesh.scale.setScalar(f.s * entry.zoom * sizeRatio);
    const frame = f.state === "vanishing" ? Math.min(29, Math.floor((f.vanishAge / 0.75) * 29)) : 0;
    entry.mask.offset.x = frame / 30;
    entry.vanish.enabled.value = f.state === "vanishing" ? 1 : 0;
    entry.vanish.shift.value =
      (Math.min(29, Math.floor((Math.max(0, f.vanishAge - 0.105) / 0.75) * 29)) - frame) / 30;
    mesh.material =
      f.state === "dragging" || f.state === "vanishing" ? entry.dragMaterials : entry.materials;
  }

  function syncEntries() {
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]!;
      if (
        entry.surface.card.type === "image" &&
        entry.wasThrown &&
        entry.flight.state === "waiting"
      ) {
        releaseTexture(entry);
        entry.disposeImage?.();
        forgetResource(entry.mesh.geometry);
        forgetResource(entry.front);
        forgetResource(entry.mask);
        scene.remove(entry.mesh);
        entries.splice(i, 1);
      } else syncEntry(entry);
    }
    star.sync(layout);
  }

  async function throwOne(warm = false) {
    const activeCount = entries.reduce(
      (n, e) => n + Number(e.flight.state !== "waiting"),
      Number(star.flight.state !== "waiting"),
    );
    if (disposed || !maskBase || pendingDrop || activeCount >= MAX_ACTIVE) return;
    const usableImages = images.filter((card) => !failedImages.has(card.id));
    const kind = schedule.next(
      entries.some((e) => e.surface.card.type === "text"),
      usableImages.length > 0,
    );
    if (!kind) return;
    if (kind === "star") {
      if (star.flight.state !== "waiting") return;
      star.flight.reset(layout, Math.random, warm);
      star.sync(layout);
      schedule.record(kind);
      options.onDrop?.({ kind });
      return;
    }
    pendingDrop = true;
    try {
      let entry: Entry | undefined;
      if (kind === "text") {
        const textPages = entries.filter((e) => e.surface.card.type === "text");
        entry = textPages[nextTextIndex % textPages.length];
        if (!entry || entry.flight.state !== "waiting") return;
      } else {
        const card = usableImages[nextImageIndex % usableImages.length]!;
        entry = entries.find((e) => e.surface.card.id === card.id);
        if (entry && entry.flight.state !== "waiting") return;
        if (!entry) {
          try {
            const image = await loadCardImage(resolveImageSource(card.src));
            if (disposed || (!active && !warm)) {
              image.src = "";
              return;
            }
            entry = addFrame(renderImageCard(card, image)[0]!, maskBase);
            entry.disposeImage = () => {
              image.src = "";
            };
          } catch {
            if (!disposed) {
              failedImages.add(card.id);
              options.onError?.(new Error(`卡片 ${card.id} 的图片加载失败`));
            }
            return;
          }
        }
      }
      if (disposed || (!active && !warm)) return;
      entry.wasThrown = true;
      entry.zoom = entry.targetZoom = 1;
      entry.flight.reset(layout, Math.random, warm);
      if (kind === "text") nextTextIndex++;
      else nextImageIndex++;
      schedule.record(kind);
      syncEntry(entry);
      options.onDrop?.({ kind, id: entry.surface.card.id });
    } finally {
      pendingDrop = false;
    }
  }

  function rebuildGeometries() {
    if (disposed) return;
    let changed = false;
    for (const entry of entries) {
      if (entry.width === layout.cardWidth) continue;
      forgetResource(entry.mesh.geometry);
      entry.width = layout.cardWidth;
      entry.height = (entry.width * entry.surface.height) / entry.surface.width;
      entry.mesh.geometry = new THREE.BoxGeometry(entry.width, entry.height, 16).translate(
        0,
        0,
        -8,
      );
      resources.push(entry.mesh.geometry);
      entry.vanish.size.value.set(entry.width, entry.height);
      changed = true;
    }
    if (changed) syncEntries();
  }

  function resize(width: number, height: number, resizeOptions?: { deferGeometry?: boolean }) {
    const safeWidth = Number.isFinite(width) ? Math.max(width, 1) : 1;
    const safeHeight = Number.isFinite(height) ? Math.max(height, 1) : 1;
    layout = layoutFor(safeWidth, safeHeight);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(safeHeight / (2 * PERSPECTIVE)));
    camera.setViewOffset(
      safeWidth,
      safeHeight,
      0,
      safeHeight / 2 - layout.perspectiveY,
      safeWidth,
      safeHeight,
    );
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    if (!resizeOptions?.deferGeometry) {
      rebuildGeometries();
    }
    syncEntries();
  }

  function setTheme(value: "day" | "night") {
    if (theme === value) return;
    theme = value;
    sideMaterial.color.set(theme === "night" ? "#242830" : "#c8c0b2");
    for (const entry of entries) {
      entry.vanish.paper.value.set(theme === "day" ? "#fafaf7" : "#050510");
      releaseTexture(entry);
    }
    syncEntries();
  }

  function drag(ndc: THREE.Vector2) {
    pointer.x = ((ndc.x + 1) * layout.width) / 2;
    pointer.y = ((1 - ndc.y) * layout.height) / 2;
  }

  function release() {
    if (!dragged) return;
    dragged.flight.state = "vanishing";
    dragged.flight.vanishAge = 0;
    dragged = undefined;
  }

  function pick(ndc: THREE.Vector2) {
    if (!active || !ready) return undefined;
    raycaster.setFromCamera(ndc, camera);
    scene.updateMatrixWorld(true);
    const candidates = entries.filter((e) => e.mesh.visible && e.flight.state === "flying");
    const hit = raycaster.intersectObjects(
      candidates.map((e) => e.mesh),
      false,
    )[0];
    return hit ? candidates.find((e) => e.mesh === hit.object) : undefined;
  }

  async function initialize() {
    if (!options.cards) catalogIssues.forEach((issue) => options.onError?.(new Error(issue)));
    let nextMask: THREE.Texture;
    try {
      // sprite-vanish.webp pre-bakes the original alpha mask directly into
      // opaque grayscale RGB channels so WebGL alphaMap (.g) reads it directly
      // without a 30 MB main-thread getImageData pixel loop.
      const maskImage = await loadCardImage(maskUrl);
      if (disposed) return;
      nextMask = new THREE.Texture(maskImage);
      nextMask.needsUpdate = true;
    } catch (error) {
      if (disposed) return;
      options.onError?.(error);
      nextMask = createFallbackMaskTexture();
    }
    if (disposed) {
      nextMask.dispose();
      return;
    }
    maskBase = nextMask;
    maskBase.repeat.set(1 / 30, 1);
    maskBase.minFilter = maskBase.magFilter = THREE.LinearFilter;
    maskBase.generateMipmaps = false;
    resources.push(maskBase);
    for (const card of definitions) {
      if (card.type === "text") for (const page of renderTextCard(card)) addFrame(page, maskBase);
    }
    setTheme(theme);
    await throwOne(true);
    if (disposed) return;
    ready = true;
    options.onReady?.();
    void throwOne(true);
  }

  resize(options.width, options.height);
  void initialize().catch((error) => {
    if (!disposed) options.onError?.(error);
  });

  return {
    resize,
    syncGeometrySize: rebuildGeometries,
    setTheme,
    drag,
    release,
    pick,
    beginDrag(ndc: THREE.Vector2) {
      const entry = pick(ndc);
      if (!entry) return false;
      drag(ndc);
      dragged = entry;
      entry.flight.state = "dragging";
      return true;
    },
    zoomHeld(deltaPixels: number) {
      if (!dragged) return undefined;
      return (dragged.targetZoom = THREE.MathUtils.clamp(
        dragged.targetZoom * Math.exp(-deltaPixels * 0.0015),
        0.5,
        3,
      ));
    },
    update(delta: number, visible: boolean, reducedMotion: boolean) {
      if (disposed) return;
      if (!visible && active) release();
      active = visible;
      if (!ready || !active || document.hidden) {
        accumulator = 0;
        return;
      }
      accumulator += Math.min(delta, 0.1);
      while (accumulator >= STEP) {
        accumulator -= STEP;
        if (!reducedMotion) simTime += STEP;
        dragTarget.x = pointer.x - layout.smileX;
        dragTarget.y = pointer.y - layout.originY;
        for (const entry of entries) {
          if (
            !reducedMotion ||
            entry.flight.state === "dragging" ||
            entry.flight.state === "vanishing"
          ) {
            entry.flight.tick(dragTarget, flightSpeed);
            entry.zoom += (entry.targetZoom - entry.zoom) * 0.25;
          }
        }
        if (!reducedMotion) star.flight.tick(undefined, flightSpeed);
        if (!reducedMotion && simTime >= nextThrow) {
          void throwOne();
          nextThrow =
            simTime + ((0.5 + Math.random() * 0.5) * (layout.width > 767 ? 1.25 : 2)) / flightSpeed;
        }
      }
      syncEntries();
    },
    render() {
      if (!ready || !active || disposed) return;
      const previous = renderer.autoClear;
      try {
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(scene, camera);
      } finally {
        renderer.autoClear = previous;
      }
    },
    isInteracting: () => !!dragged,
    isStarVisible: () => star.mesh.visible,
    dispose() {
      if (disposed) return;
      disposed = true;
      dragged = undefined;
      entries.forEach((e) => e.disposeImage?.());
      resources.forEach((r) => r.dispose());
      resources.length = entries.length = 0;
      scene.clear();
    },
  };
}

export type HomeCardFlight = ReturnType<typeof createHomeCardFlight>;
