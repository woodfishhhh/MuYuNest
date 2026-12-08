import fc from "fast-check";
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";

import {
  createBlogDockTransformScratch,
  getBlogDockTransform,
} from "@/components/scene/blog-dock";
import { clampSceneDelta, MAX_SCENE_DELTA } from "@/components/scene/scene-frame-budget";
import { shouldRunWorksHoverPick } from "@/components/scene/scene-interaction";
import { createSceneRenderLoop } from "@/components/scene/scene-render-loop";
import {
  BACKDROP_DOWNSAMPLE_SCALE,
  createWorksOrbitCards,
  resolveBackdropTargetSize,
} from "@/components/scene/works-orbit-cards";
import { createHomeStarMotion, HOME_STAR_SETTINGS } from "@/composables/home-star-motion";
import { createStarMotion } from "@/composables/star-motion";
import { shouldSyncCapsuleTransform } from "@/composables/useMatterCapsules";
import { useStarField } from "@/composables/useStarField";
import { sanitizeSceneDimensions } from "@/composables/useThreeScene";

describe("Wave 2 pure-logic & hot-path invariants (fast-check PBT)", () => {
  describe("1. useThreeScene dimension guard & context resilience", () => {
    it("always clamps arbitrary/degenerate dimensions to finite >= 1", () => {
      fc.assert(
        fc.property(
          fc.oneof(
            fc.double({ noDefaultInfinity: false, noNaN: false }),
            fc.constantFrom(0, -0, -100, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
          ),
          fc.oneof(
            fc.double({ noDefaultInfinity: false, noNaN: false }),
            fc.constantFrom(0, -0, -100, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
          ),
          (w, h) => {
            const dims = sanitizeSceneDimensions(w, h);
            expect(Number.isFinite(dims.width)).toBe(true);
            expect(Number.isFinite(dims.height)).toBe(true);
            expect(dims.width).toBeGreaterThanOrEqual(1);
            expect(dims.height).toBeGreaterThanOrEqual(1);
            expect(Number.isFinite(dims.width / dims.height)).toBe(true);
          },
        ),
        { numRuns: 100 },
      );
    });
  });

  describe("2. Half-resolution frosted glass backdrop FBO sizing", () => {
    it("always produces finite positive downsampled dimensions <= source buffer", () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 7680 }),
          fc.integer({ min: 1, max: 4320 }),
          (width, height) => {
            const target = resolveBackdropTargetSize(width, height);
            expect(Number.isInteger(target.width)).toBe(true);
            expect(Number.isInteger(target.height)).toBe(true);
            expect(target.width).toBeGreaterThanOrEqual(1);
            expect(target.height).toBeGreaterThanOrEqual(1);
            expect(target.width).toBeLessThanOrEqual(width);
            expect(target.height).toBeLessThanOrEqual(height);
            expect(target.width).toBe(Math.max(1, Math.round(width * BACKDROP_DOWNSAMPLE_SCALE)));
            expect(target.height).toBe(Math.max(1, Math.round(height * BACKDROP_DOWNSAMPLE_SCALE)));
          },
        ),
        { numRuns: 100 },
      );
    });

    it("reduces backdrop pixel count by ~75% for standard desktop and HiDPI drawing buffers", () => {
      for (const [w, h] of [
        [1440, 900],
        [2880, 1800],
        [1920, 1080],
        [3840, 2160],
      ] as const) {
        const target = resolveBackdropTargetSize(w, h);
        const ratio = (target.width * target.height) / (w * h);
        expect(ratio).toBeCloseTo(0.25, 4);
      }
    });
  });

  describe("3. blog-dock pre-allocated scratch parity", () => {
    it("writes identical transform results into a reused scratch object across arbitrary inputs", () => {
      const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 1000);
      camera.position.set(0.3, -0.2, 12);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
      const scratch = createBlogDockTransformScratch();
      const initialPosRef = scratch.position;
      const initialMatRef = scratch.projectionCorrection;

      fc.assert(
        fc.property(
          fc.integer({ min: 320, max: 3840 }),
          fc.integer({ min: 320, max: 2160 }),
          fc.integer({ min: 0, max: 400 }),
          fc.integer({ min: 0, max: 200 }),
          fc.integer({ min: 20, max: 200 }),
          fc.integer({ min: 20, max: 120 }),
          fc.double({ min: 1, max: 20, noNaN: true }),
          fc.double({ min: 0, max: 1, noNaN: true }),
          (vw, vh, ax, ay, aw, ah, diameter, progress) => {
            const viewport = { left: 0, top: 0, width: vw, height: vh };
            const anchor = { left: ax, top: ay, width: aw, height: ah };
            const fresh = getBlogDockTransform(camera, viewport, anchor, diameter, progress);
            const reused = getBlogDockTransform(
              camera,
              viewport,
              anchor,
              diameter,
              progress,
              scratch,
            );
            expect(reused).toBe(scratch);
            expect(reused.position).toBe(initialPosRef);
            expect(reused.projectionCorrection).toBe(initialMatRef);
            expect(reused.position.distanceTo(fresh.position)).toBeLessThan(1e-9);
            expect(reused.scale).toBeCloseTo(fresh.scale, 9);
            expect(reused.projectionCorrection.equals(fresh.projectionCorrection)).toBe(true);
          },
        ),
        { numRuns: 80 },
      );
    });
  });

  describe("4. Works hover pick gating eliminates idle 60Hz picking", () => {
    it("runs pick if and only if at least one activity flag is true", () => {
      fc.assert(
        fc.property(
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          fc.boolean(),
          (pointerMoved, cardsTransformActive, stateDirty, isInteracting) => {
            const expected = pointerMoved || cardsTransformActive || stateDirty || isInteracting;
            expect(
              shouldRunWorksHoverPick({
                pointerMoved,
                cardsTransformActive,
                stateDirty,
                isInteracting,
              }),
            ).toBe(expected);
          },
        ),
      );
    });
  });

  describe("5. Star motion partial GPU buffer uploads & TypedArray reuse", () => {
    it("uploads only the active prefix (~22%) in steady state and reuses TypedArrays across Home round-trips", () => {
      const count = 5000;
      const texture = new THREE.CanvasTexture(document.createElement("canvas"));
      const field = useStarField(texture, count, HOME_STAR_SETTINGS);
      const points = field.group.children[0] as THREE.Points;
      const posAttr = points.geometry.attributes.position as THREE.BufferAttribute;
      const alphaAttr = points.geometry.attributes.starOpacity as THREE.BufferAttribute;
      const sizeAttr = points.geometry.attributes.starSize as THREE.BufferAttribute;
      const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 1000);
      camera.position.z = 10;
      const view = { camera, width: 1440, height: 900, pointer: new THREE.Vector2() };

      try {
        field.setCollectMode(true, true);
        field.update(0, view);
        // Settling frame uploads the full buffer once so static suffix is synced.
        expect(posAttr.updateRanges).toHaveLength(0);

        // Subsequent steady-state frames upload ONLY the active 22% prefix (1,100 of 5,000 stars).
        field.setCollectMode(true, false);
        field.update(1 / 60, view);
        const expectedActive = Math.floor(count * HOME_STAR_SETTINGS.density);
        expect(expectedActive).toBe(1100);
        expect(posAttr.updateRanges).toEqual([{ start: 0, count: expectedActive * 3 }]);
        expect(alphaAttr.updateRanges).toEqual([{ start: 0, count: expectedActive }]);
        expect(sizeAttr.updateRanges).toEqual([{ start: 0, count: expectedActive }]);
      } finally {
        field.dispose();
        texture.dispose();
      }
    });

    it("reuses the internal original source buffer across Home enter -> leave -> re-enter cycles", () => {
      const count = 200;
      const positions = Float32Array.from({ length: count * 3 }, (_, i) => Math.sin(i) * 10);
      const opacity = new Float32Array(count).fill(1);
      const sizes = new Float32Array(count).fill(1);
      const group = new THREE.Group();
      const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 1000);
      camera.position.z = 10;
      const view = { camera, width: 1280, height: 720, pointer: new THREE.Vector2() };

      const homeMotion = createHomeStarMotion(positions, opacity, sizes, HOME_STAR_SETTINGS);
      homeMotion.update(0, true, group, view, true);
      const firstSourceRef = homeMotion.sourceFor(0);
      expect(firstSourceRef).not.toBe(positions);

      // Leave Home: hands back positions while keeping internal TypedArrays warm.
      homeMotion.update(0, false, group, view, true);
      expect(homeMotion.sourceFor(0)).toBe(positions);

      // Mutate roaming field while away (simulating navigation warp), then re-enter Home.
      positions[2] = 4.25;
      homeMotion.update(0, true, group, view, true);
      const secondSourceRef = homeMotion.sourceFor(0);
      expect(secondSourceRef).toBe(firstSourceRef);
      expect(secondSourceRef[2]).toBeCloseTo(4.25, 5);

      homeMotion.dispose();
    });

    it("keeps steady-state dirty count strictly equal to floor(count * density) across densities", () => {
      const count = 300;
      const group = new THREE.Group();
      const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 1000);
      camera.position.z = 10;
      const view = { camera, width: 1280, height: 720, pointer: new THREE.Vector2() };

      fc.assert(
        fc.property(fc.double({ min: 0.05, max: 1, noNaN: true }), (density) => {
          const positions = Float32Array.from({ length: count * 3 }, (_, i) => Math.cos(i) * 8);
          const opacity = new Float32Array(count).fill(1);
          const sizes = new Float32Array(count).fill(1);
          const motion = createStarMotion(
            positions,
            opacity,
            sizes,
            716,
            { ...HOME_STAR_SETTINGS, density },
            "rays",
          );
          motion.update(0, true, group, view, true);
          expect(motion.getDirtyCount()).toBe(count);
          motion.update(1 / 60, true, group, view, false);
          expect(motion.getDirtyCount()).toBe(Math.floor(count * density));
        }),
        { numRuns: 20 },
      );
    });
  });

  describe("6. Matter capsule settled DOM transform skip guard", () => {
    it("skips writes for settled low-speed sub-epsilon micro-jitter and wakes immediately on real motion or drag", () => {
      fc.assert(
        fc.property(
          fc.double({ min: -500, max: 1500, noNaN: true }),
          fc.double({ min: -500, max: 1500, noNaN: true }),
          fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
          fc.double({ min: -0.04, max: 0.04, noNaN: true }),
          fc.double({ min: -0.04, max: 0.04, noNaN: true }),
          fc.double({ min: -0.0004, max: 0.0004, noNaN: true }),
          (x, y, angle, dx, dy, da) => {
            const prev = { initialized: true, x, y, angle, scale: 1 };
            // Low-speed sub-epsilon jitter is skipped.
            expect(
              shouldSyncCapsuleTransform(prev, {
                x: x + dx,
                y: y + dy,
                angle: angle + da,
                scale: 1,
                linearSpeed: 0.01,
                angularSpeed: 0.0005,
                isDragging: false,
                forceSync: false,
              }),
            ).toBe(false);

            // Force sync (collision/release/snap) always wakes.
            expect(
              shouldSyncCapsuleTransform(prev, {
                x: x + dx,
                y: y + dy,
                angle: angle + da,
                scale: 1,
                linearSpeed: 0,
                angularSpeed: 0,
                isDragging: false,
                forceSync: true,
              }),
            ).toBe(true);

            // Exceeding position epsilon wakes even at low speed (zero cumulative drift).
            expect(
              shouldSyncCapsuleTransform(prev, {
                x: x + 0.06,
                y,
                angle,
                scale: 1,
                linearSpeed: 0.01,
                angularSpeed: 0,
                isDragging: false,
                forceSync: false,
              }),
            ).toBe(true);
          },
        ),
        { numRuns: 100 },
      );
    });

    it("always renders the first uninitialized frame", () => {
      expect(
        shouldSyncCapsuleTransform(
          { initialized: false, x: 0, y: 0, angle: 0, scale: 1 },
          { x: 0, y: 0, angle: 0, scale: 1, linearSpeed: 0, angularSpeed: 0 },
        ),
      ).toBe(true);
    });
  });

  describe("7. WebGL context loss & graceful degradation in useThreeScene", () => {
    it("handles webglcontextlost, webglcontextrestored, zero height resize, and constructor failures safely", async () => {
      vi.resetModules();
      const setSizeSpy = vi.fn();
      const renderSpy = vi.fn();
      const forceContextLossSpy = vi.fn();
      let shouldThrow = false;

      vi.doMock("three", async (importOriginal) => {
        const actual = await importOriginal<typeof import("three")>();
        return {
          ...actual,
          WebGLRenderer: class MockWebGLRenderer {
            constructor() {
              if (shouldThrow) throw new Error("WebGL context creation failed");
            }
            setPixelRatio() {}
            setSize = setSizeSpy;
            setClearColor() {}
            render = renderSpy;
            dispose() {}
            forceContextLoss = forceContextLossSpy;
          },
        };
      });

      const { useThreeScene } = await import("@/composables/useThreeScene");

      // Normal init + zero height guard + context lost/restored
      const canvas = document.createElement("canvas");
      const onContextLost = vi.fn();
      const onContextRestored = vi.fn();
      const scene = useThreeScene({
        canvas,
        width: 0,
        height: 0,
        onContextLost,
        onContextRestored,
      });

      expect(scene.isWebGLAvailable).toBe(true);
      expect(Number.isFinite(scene.camera.aspect)).toBe(true);
      expect(scene.camera.aspect).toBe(1);

      scene.resize(1440, 0);
      expect(Number.isFinite(scene.camera.aspect)).toBe(true);
      expect(scene.camera.aspect).toBe(1440);
      expect(setSizeSpy).toHaveBeenLastCalledWith(1440, 1);

      const lostEvent = new Event("webglcontextlost", { cancelable: true });
      canvas.dispatchEvent(lostEvent);
      expect(lostEvent.defaultPrevented).toBe(true);
      expect(onContextLost).toHaveBeenCalledTimes(1);
      expect(scene.isContextLost?.()).toBe(true);

      renderSpy.mockClear();
      scene.render();
      expect(renderSpy).not.toHaveBeenCalled();

      canvas.dispatchEvent(new Event("webglcontextrestored"));
      expect(onContextRestored).toHaveBeenCalledTimes(1);
      expect(scene.isContextLost?.()).toBe(false);
      scene.render();
      expect(renderSpy).toHaveBeenCalledTimes(1);
      scene.dispose();

      // WebGL init failure degrades without throwing
      shouldThrow = true;
      const onError = vi.fn();
      const degraded = useThreeScene({
        canvas: document.createElement("canvas"),
        width: 800,
        height: 600,
        onError,
      });
      expect(degraded.isWebGLAvailable).toBe(false);
      expect(onError).toHaveBeenCalledTimes(1);
      expect(() => {
        degraded.resize(1200, 0);
        degraded.render();
        degraded.dispose();
      }).not.toThrow();

      vi.doUnmock("three");
      vi.resetModules();
    });
  });

  describe("8. R1 regression invariants (P1-1, P1-2, P1-3, P2-2)", () => {
    it("clamps arbitrary/non-finite/negative scene deltas strictly into [0, MAX_SCENE_DELTA]", () => {
      fc.assert(
        fc.property(
          fc.oneof(
            fc.double({ noDefaultInfinity: false, noNaN: false }),
            fc.constantFrom(-10, -0, 0, 0.016, 0.1, 0.5, 5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
          ),
          (raw) => {
            const clamped = clampSceneDelta(raw);
            expect(Number.isFinite(clamped)).toBe(true);
            expect(clamped).toBeGreaterThanOrEqual(0);
            expect(clamped).toBeLessThanOrEqual(MAX_SCENE_DELTA);
          },
        ),
        { numRuns: 100 },
      );
    });

    it("clamps starField rotation and warp delta to [0, 0.1] and forces full buffer upload after invalidateBuffers()", () => {
      const count = 200;
      const texture = new THREE.CanvasTexture(document.createElement("canvas"));
      const field = useStarField(texture, count, HOME_STAR_SETTINGS);
      const points = field.group.children[0] as THREE.Points;
      const posAttr = points.geometry.attributes.position as THREE.BufferAttribute;
      const alphaAttr = points.geometry.attributes.starOpacity as THREE.BufferAttribute;
      const sizeAttr = points.geometry.attributes.starSize as THREE.BufferAttribute;
      const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 1000);
      camera.position.z = 10;
      const view = { camera, width: 1280, height: 720, pointer: new THREE.Vector2() };

      try {
        const startRot = field.group.rotation.z;
        field.update(-5);
        expect(field.group.rotation.z).toBe(startRot);

        field.update(10);
        expect(startRot - field.group.rotation.z).toBeCloseTo(MAX_SCENE_DELTA / 55, 6);

        // Enter steady-state partial upload, then simulate context restore via invalidateBuffers().
        field.setCollectMode(true, true);
        field.update(0, view);
        field.setCollectMode(true, false);
        field.update(1 / 60, view);
        const expectedActive = Math.floor(count * HOME_STAR_SETTINGS.density);
        expect(posAttr.updateRanges).toEqual([{ start: 0, count: expectedActive * 3 }]);

        field.invalidateBuffers?.();
        expect(posAttr.updateRanges).toEqual([]);
        expect(alphaAttr.updateRanges).toEqual([]);
        expect(sizeAttr.updateRanges).toEqual([]);

        // Next update after invalidateBuffers must perform a full upload (empty updateRanges), not a partial prefix.
        field.update(1 / 60, view);
        expect(posAttr.updateRanges).toEqual([]);
        expect(alphaAttr.updateRanges).toEqual([]);
        expect(sizeAttr.updateRanges).toEqual([]);
      } finally {
        field.dispose();
        texture.dispose();
      }
    });

    it("blocks sceneLoop scheduling during webglcontextlost and resumes once context is restored", () => {
      let contextLost = false;
      let nextFrameId = 1;
      const frames = new Map<number, FrameRequestCallback>();
      const onTick = vi.fn();
      const onResume = vi.fn();

      const loop = createSceneRenderLoop({
        isHidden: () => contextLost,
        shouldContinue: () => true,
        onTick,
        onResume,
        requestFrame: (cb) => {
          const id = nextFrameId++;
          frames.set(id, cb);
          return id;
        },
        cancelFrame: (id) => {
          frames.delete(id);
        },
      });

      loop.start();
      expect(onTick).toHaveBeenCalledTimes(1);
      expect(frames.size).toBe(1);

      // Context lost: cancels pending rAF and rejects requestRender/syncMotion restarts.
      contextLost = true;
      loop.handleVisibilityChange();
      expect(frames.size).toBe(0);
      loop.requestRender();
      loop.syncMotion();
      expect(frames.size).toBe(0);

      // Context restored: calls onResume and schedules a clean redraw.
      contextLost = false;
      loop.handleVisibilityChange();
      expect(onResume).toHaveBeenCalledTimes(1);
      expect(frames.size).toBe(1);
      loop.dispose();
    });

    it("updates works card uHover immediately on setHovered under reducedMotion without a 1-frame lag", () => {
      const origGetContext = Object.getOwnPropertyDescriptor(
        HTMLCanvasElement.prototype,
        "getContext",
      );
      const mockCtx = {
        beginPath: vi.fn(),
        clip: vi.fn(),
        clearRect: vi.fn(),
        closePath: vi.fn(),
        fill: vi.fn(),
        fillRect: vi.fn(),
        fillText: vi.fn(),
        lineTo: vi.fn(),
        measureText: vi.fn((text: string) => ({ width: text.length * 10 })),
        moveTo: vi.fn(),
        quadraticCurveTo: vi.fn(),
        restore: vi.fn(),
        save: vi.fn(),
        stroke: vi.fn(),
      };
      Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
        configurable: true,
        value: vi.fn(() => mockCtx),
      });

      try {
        const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
        camera.position.set(0, 0, 12);
        camera.lookAt(0, 0, 0);
        camera.updateMatrixWorld(true);
        const cards = createWorksOrbitCards({
          theme: "night",
          works: [
            {
              slug: "alpha",
              name: "Alpha",
              description: "Test A",
              kind: "App",
              avatarUrl: "",
              liveUrl: "https://a.example.com",
              githubUrl: "https://github.com/a/a",
            },
            {
              slug: "beta",
              name: "Beta",
              description: "Test B",
              kind: "App",
              avatarUrl: "",
              liveUrl: "https://b.example.com",
              githubUrl: "https://github.com/b/b",
            },
          ],
        });
        const glassMeshes = (cards.group.children as THREE.Group[]).map(
          (g) =>
            g.children.find((c) => c.name.startsWith("work-card-glass-")) as THREE.Mesh<
              THREE.PlaneGeometry,
              THREE.ShaderMaterial
            >,
        );

        cards.update({
          camera,
          center: new THREE.Vector3(),
          delta: 0,
          elapsed: 0,
          layout: "case",
          pointerNdc: new THREE.Vector2(),
          reducedMotion: true,
          viewport: { width: 1440, height: 900 },
          visible: true,
        });
        expect(glassMeshes[0]!.material.uniforms.uHover.value).toBe(0);
        expect(glassMeshes[1]!.material.uniforms.uHover.value).toBe(0);

        // Hover enter takes effect immediately before renderSceneFrame (no second update needed).
        cards.setHovered({ action: "live", slug: "alpha", url: "https://a.example.com" });
        expect(glassMeshes[0]!.material.uniforms.uHover.value).toBe(1);
        expect(glassMeshes[1]!.material.uniforms.uHover.value).toBe(0);

        // Hover switch updates both cards immediately.
        cards.setHovered({ action: "live", slug: "beta", url: "https://b.example.com" });
        expect(glassMeshes[0]!.material.uniforms.uHover.value).toBe(0);
        expect(glassMeshes[1]!.material.uniforms.uHover.value).toBe(1);

        // Pointerleave / clear removes stale highlight immediately.
        cards.setHovered(null);
        expect(glassMeshes[0]!.material.uniforms.uHover.value).toBe(0);
        expect(glassMeshes[1]!.material.uniforms.uHover.value).toBe(0);

        cards.dispose();
      } finally {
        if (origGetContext) {
          Object.defineProperty(HTMLCanvasElement.prototype, "getContext", origGetContext);
        }
      }
    });
  });
});
