import * as THREE from "three";
import { describe, expect, it } from "vite-plus/test";

import {
  createWorksOrbitCardFrame,
  createWorksOrbitCards,
  getWorksCaseGridSlot,
  getWorksCenterMagnetStrength,
  isWorksLaunchZone,
  resolveWorksCaseGridLayout,
  wrapWorksDescriptionLines,
} from "@/components/scene/works-orbit-cards";
import { buildStaticCommandItems, searchCommandItems } from "@/content/search-index";
import { getWorkDetail, getWorkProjects } from "@/content/works";
import { isSafeUrl } from "@/utils/input-validator";

import { arb, forAll } from "./pbt";

describe("Works module property-based invariants", () => {
  it("W1: Case grid slots stay inside desktop safe areas, preserve aspect ratio, and never overlap", () => {
    const input = arb.record({
      count: arb.integer(1, 20),
      width: arb.integer(1024, 3840),
      height: arb.integer(540, 2160),
    });

    forAll(input, ({ count, width, height }) => {
      const viewport = { width, height };
      const layout = resolveWorksCaseGridLayout(count, viewport);
      expect(layout.columns * layout.rows).toBeGreaterThanOrEqual(count);
      expect(layout.cardWidth / layout.cardHeight).toBeCloseTo(352 / 236, 4);

      const slots = Array.from({ length: count }, (_, i) =>
        getWorksCaseGridSlot(i, count, viewport),
      );
      for (const slot of slots) {
        expect(slot.x - slot.width / 2).toBeGreaterThanOrEqual(23.99);
        expect(slot.x + slot.width / 2).toBeLessThanOrEqual(width - 23.99);
        expect(slot.y - slot.height / 2).toBeGreaterThanOrEqual(103.99);
        expect(slot.y + slot.height / 2).toBeLessThanOrEqual(height - 31.99);
      }

      for (let i = 0; i < slots.length; i++) {
        for (let j = i + 1; j < slots.length; j++) {
          const a = slots[i]!;
          const b = slots[j]!;
          const overlapX = Math.abs(a.x - b.x) < (a.width + b.width) / 2 - 1e-6;
          const overlapY = Math.abs(a.y - b.y) < (a.height + b.height) / 2 - 1e-6;
          expect(overlapX && overlapY).toBe(false);
        }
      }
    });
  });

  it("W2: Case grid layout never throws and yields finite positive dimensions on degenerate inputs", () => {
    const weirdNumber = arb.pick(
      arb.oneOf(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -1, -999),
      arb.float(-50, 2000),
    );
    const input = arb.record({
      count: weirdNumber,
      index: weirdNumber,
      width: weirdNumber,
      height: weirdNumber,
    });

    forAll(input, ({ count, index, width, height }) => {
      const layout = resolveWorksCaseGridLayout(count, { width, height });
      expect(Number.isFinite(layout.cardWidth)).toBe(true);
      expect(Number.isFinite(layout.cardHeight)).toBe(true);
      expect(layout.cardWidth).toBeGreaterThan(0);
      expect(layout.cardHeight).toBeGreaterThan(0);
      expect(layout.columns).toBeGreaterThanOrEqual(1);
      expect(layout.rows).toBeGreaterThanOrEqual(1);

      const slot = getWorksCaseGridSlot(index, count, { width, height });
      expect(Number.isFinite(slot.x)).toBe(true);
      expect(Number.isFinite(slot.y)).toBe(true);
      expect(slot.width).toBeGreaterThan(0);
      expect(slot.height).toBeGreaterThan(0);
    });
  });

  it("W3: Card description wrapping appends ellipsis iff characters were truncated (regression for false ellipsis bug)", () => {
    const alphabet = "abcXYZ0123456789 文件墓碑安全回收站保质期守卫超立方体、，。🚀✨";
    const input = arb.record({
      text: arb.string(alphabet, 0, 90),
      maxWidth: arb.integer(60, 480),
      maxLines: arb.integer(1, 3),
    });

    forAll(
      input,
      ({ text, maxWidth, maxLines }) => {
        const measure = (s: string) =>
          Array.from(s).reduce((sum, ch) => sum + (/[\u4e00-\u9fff、，。🚀✨]/.test(ch) ? 24 : 13), 0);
        const { lines, truncated } = wrapWorksDescriptionLines(text, maxWidth, measure, maxLines);

        expect(lines.length).toBeLessThanOrEqual(maxLines);
        for (const line of lines) {
          expect(line.isWellFormed()).toBe(true);
        }
        if (!truncated) {
          expect(lines.join("")).toBe(text);
          if (lines.length > 0 && !text.endsWith("…")) {
            expect(lines[lines.length - 1]!.endsWith("…")).toBe(false);
          }
        } else {
          expect(lines.length).toBe(maxLines);
          expect(lines[lines.length - 1]!.endsWith("…")).toBe(true);
        }

        for (const line of lines) {
          if (Array.from(line).length > 1 && !(truncated && Array.from(line).length <= 2)) {
            expect(measure(line)).toBeLessThanOrEqual(maxWidth);
          }
        }
      },
      { runs: 200 },
    );

    const punct = wrapWorksDescriptionLines(
      "面向普通用户与 AI Coding Agent 的安全回收站与文件保质期守卫，让误删可恢复、临时文件自动到期清理。",
      456,
      (s) => Array.from(s).reduce((sum, ch) => sum + (/[\u4e00-\u9fff、，。]/.test(ch) ? 24 : 13), 0),
      2,
    );
    expect(punct.truncated).toBe(true);
    expect(punct.lines[1]).not.toMatch(/[、，,。]…$/);
  });

  it("W4: Orbit frames keep bounded depth/scale, depth-scale anti-monotonicity, and reduced-motion invariance", () => {
    const input = arb.record({
      count: arb.integer(1, 16),
      elapsedA: arb.float(-500, 500),
      elapsedB: arb.float(-500, 500),
      phaseOffset: arb.float(-10, 10),
    });

    forAll(input, ({ count, elapsedA, elapsedB, phaseOffset }) => {
      const frames = Array.from({ length: count }, (_, index) =>
        createWorksOrbitCardFrame({ count, elapsed: elapsedA, index, phaseOffset }),
      );
      for (const f of frames) {
        expect(f.depth).toBeGreaterThanOrEqual(-1);
        expect(f.depth).toBeLessThanOrEqual(1);
        expect(f.frontness).toBeGreaterThanOrEqual(0);
        expect(f.frontness).toBeLessThanOrEqual(1);
        expect(f.scale).toBeGreaterThanOrEqual(0.7 - 1e-4);
        expect(f.scale).toBeLessThanOrEqual(0.86 + 1e-4);
        expect(f.opacity).toBe(1);
      }

      for (let i = 0; i < frames.length; i++) {
        for (let j = i + 1; j < frames.length; j++) {
          if (frames[i]!.frontness > frames[j]!.frontness + 1e-3) {
            expect(frames[i]!.scale).toBeLessThanOrEqual(frames[j]!.scale);
          }
        }
      }

      const rmA = createWorksOrbitCardFrame({
        count,
        elapsed: elapsedA,
        index: 0,
        phaseOffset,
        reducedMotion: true,
      });
      const rmB = createWorksOrbitCardFrame({
        count,
        elapsed: elapsedB,
        index: 0,
        phaseOffset,
        reducedMotion: true,
      });
      expect(rmA).toEqual(rmB);
    });
  });

  it("W5: Launch zone is strictly inside positive center magnet support and reduced motion caps magnet at 0.25", () => {
    const input = arb.record({
      x: arb.float(-2, 2),
      y: arb.float(-2, 2),
      scale: arb.float(1, 2),
    });

    forAll(input, ({ x, y, scale }) => {
      const p = new THREE.Vector2(x, y);
      const further = new THREE.Vector2(x * scale, y * scale);
      const m = getWorksCenterMagnetStrength(p, false);
      const mFurther = getWorksCenterMagnetStrength(further, false);
      const mReduced = getWorksCenterMagnetStrength(p, true);

      expect(m).toBeGreaterThanOrEqual(0);
      expect(m).toBeLessThanOrEqual(1);
      expect(mFurther).toBeLessThanOrEqual(m + 1e-12);
      expect(mReduced).toBeLessThanOrEqual(0.25);

      if (isWorksLaunchZone(p)) {
        expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThanOrEqual(0.28 + 1e-12);
        expect(m).toBeGreaterThan(0);
      }
    });
  });

  it("W6: Works catalog enforces unique slugs, safe public URLs, full detail coverage, and copy redlines", () => {
    const works = getWorkProjects();
    const slugs = new Set(works.map((w) => w.slug));
    expect(slugs.size).toBe(works.length);
    expect(slugs.has("filetomb")).toBe(true);

    const forbidden = ["每一家都是一条命令", "Native hooks", "C:\\Users\\", "D:\\Coding\\"];
    for (const work of works) {
      expect(isSafeUrl(work.liveUrl)).toBe(true);
      expect(isSafeUrl(work.githubUrl)).toBe(true);
      const detail = getWorkDetail(work.slug);
      expect(detail).not.toBeNull();
      expect(detail!.highlights.length).toBeGreaterThanOrEqual(3);
      expect(detail!.stack.length).toBeGreaterThanOrEqual(2);

      const allCopy = [work.name, work.description, detail!.subtitle, ...detail!.highlights].join(
        "\n",
      );
      for (const phrase of forbidden) {
        expect(allCopy).not.toContain(phrase);
      }
    }
  });

  it("W7: 7-card Case chooses balanced rows on ultrawide/short viewports and Orbit pickHover matches highest renderOrder", () => {
    expect(resolveWorksCaseGridLayout(7, { width: 1920, height: 600 })).toMatchObject({
      columns: 4,
      rows: 2,
    });
    expect(resolveWorksCaseGridLayout(7, { width: 2560, height: 500 })).toMatchObject({
      columns: 7,
      rows: 1,
    });

    const origGetContext = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
    const ctxStub = {
      beginPath: () => {},
      clip: () => {},
      clearRect: () => {},
      closePath: () => {},
      fill: () => {},
      fillText: () => {},
      lineTo: () => {},
      measureText: (s: string) => ({ width: s.length * 12 }),
      moveTo: () => {},
      quadraticCurveTo: () => {},
      restore: () => {},
      save: () => {},
      stroke: () => {},
    };
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      configurable: true,
      value: () => ctxStub,
    });

    try {
      const works = getWorkProjects();
      const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 100);
      camera.position.set(0, 0, 12);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);
      const cards = createWorksOrbitCards({ theme: "night", works });
      const raycaster = new THREE.Raycaster();

      forAll(arb.float(0, 30), (elapsed) => {
        cards.update({
          camera,
          center: new THREE.Vector3(),
          delta: 0.016,
          elapsed,
          layout: "orbit",
          reducedMotion: false,
          viewport: { width: 1440, height: 900 },
          visible: true,
        });

        // Verify dragged card always wins pickHover even when another card sits at frontness = 1
        const frontBounds = cards.getScreenBounds(works[0]!.slug)!;
        const sample = new THREE.Vector2(frontBounds.x, frontBounds.y);
        raycaster.setFromCamera(sample, camera);
        const picked = cards.pickHover(raycaster, sample);
        expect(picked).not.toBeNull();

        const groups = cards.group.children as THREE.Group[];
        const pickedGroup = groups.find((g) => g.name === `work-orbit-card-${picked!.slug}`)!;
        for (const work of works) {
          const b = cards.getScreenBounds(work.slug);
          if (!b) continue;
          const inside =
            Math.abs(sample.x - b.x) <= b.halfWidth * 0.5 &&
            Math.abs(sample.y - b.y) <= b.halfHeight * 0.5;
          if (!inside) continue;
          const g = groups.find((node) => node.name === `work-orbit-card-${work.slug}`)!;
          expect(pickedGroup.renderOrder).toBeGreaterThanOrEqual(g.renderOrder);
        }
      }, { runs: 40 });

      // Explicit dragged-card priority over a frontness=1 card
      const targetElapsed = (Math.PI / 2 + Math.PI * 0.12) / 0.24;
      cards.update({
        camera,
        center: new THREE.Vector3(),
        delta: 0.016,
        elapsed: targetElapsed,
        layout: "orbit",
        reducedMotion: false,
        viewport: { width: 1440, height: 900 },
        visible: true,
      });
      const frontZero = cards.getScreenBounds(works[0]!.slug)!;
      const dropPoint = new THREE.Vector2(frontZero.x, frontZero.y);
      cards.beginDrag({ action: "live", slug: works[3]!.slug, url: works[3]!.liveUrl }, dropPoint);
      cards.drag(dropPoint);
      cards.update({
        camera,
        center: new THREE.Vector3(),
        delta: 0.5,
        elapsed: targetElapsed + 0.5,
        layout: "orbit",
        reducedMotion: true,
        viewport: { width: 1440, height: 900 },
        visible: true,
      });
      const draggedBounds = cards.getScreenBounds(works[3]!.slug)!;
      const hitPoint = new THREE.Vector2(draggedBounds.x, draggedBounds.y);
      raycaster.setFromCamera(hitPoint, camera);
      expect(cards.pickHover(raycaster, hitPoint)?.slug).toBe(works[3]!.slug);
      cards.dispose();
    } finally {
      Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
        configurable: origGetContext?.configurable ?? true,
        value: origGetContext?.value,
        writable: origGetContext?.writable,
      });
    }
  });

  it("W8: Global command palette search respects limit, determinism, and ranks FileTomb #1 for obituary queries", () => {
    const items = buildStaticCommandItems();
    for (const q of ["filetomb", "obituary", "obit", "文件墓碑"]) {
      const hits = searchCommandItems(items, q, 10);
      expect(hits[0]?.id).toBe("work:filetomb");
    }
    expect(searchCommandItems(items, "woodfish-theme", 10)[0]?.id).toBe("work:woodfish-theme");
    expect(searchCommandItems(items, "muyunest", 10).some((i) => i.id === "work:blog")).toBe(true);

    forAll(
      arb.record({
        query: arb.string("filetombobituarytheme0123 作品博客主题", 0, 20),
        limit: arb.integer(1, 20),
      }),
      ({ query, limit }) => {
        const a = searchCommandItems(items, query, limit);
        const b = searchCommandItems(items, query, limit);
        expect(a).toEqual(b);
        expect(a.length).toBeLessThanOrEqual(limit);
      },
    );
  });
});
