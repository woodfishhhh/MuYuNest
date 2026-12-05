import { describe, expect, it, vi } from "vitest";

import { createSceneRenderLoop } from "@/components/scene/scene-render-loop";

function createManualFrameScheduler() {
  const queue = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  const requestFrame = vi.fn((callback: FrameRequestCallback) => {
    const id = nextId++;
    queue.set(id, callback);
    return id;
  });
  const cancelFrame = vi.fn((id: number) => {
    queue.delete(id);
  });

  return {
    queue,
    requestFrame,
    cancelFrame,
    flushOne(timestamp = 16) {
      const next = queue.entries().next();
      if (next.done) return false;
      const [id, callback] = next.value;
      queue.delete(id);
      callback(timestamp);
      return true;
    },
  };
}

describe("createSceneRenderLoop", () => {
  it("pauses on hidden and resumes with a single rAF plus onResume reset", () => {
    const scheduler = createManualFrameScheduler();
    let hidden = false;
    const onTick = vi.fn();
    const onResume = vi.fn();

    const loop = createSceneRenderLoop({
      isHidden: () => hidden,
      shouldContinue: () => true,
      onTick,
      onResume,
      requestFrame: scheduler.requestFrame,
      cancelFrame: scheduler.cancelFrame,
    });

    loop.start();
    expect(onTick).toHaveBeenCalledTimes(1);
    expect(scheduler.queue.size).toBe(1);

    hidden = true;
    loop.handleVisibilityChange();
    expect(scheduler.cancelFrame).toHaveBeenCalledTimes(1);
    expect(scheduler.queue.size).toBe(0);
    expect(loop.isScheduled).toBe(false);

    // Repeated visibilitychange while visible must not create concurrent rAFs.
    hidden = false;
    loop.handleVisibilityChange();
    loop.handleVisibilityChange();
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(scheduler.queue.size).toBe(1);

    scheduler.flushOne(32);
    expect(onTick).toHaveBeenCalledTimes(2);
    expect(scheduler.queue.size).toBe(1);

    loop.dispose();
    expect(scheduler.queue.size).toBe(0);
  });

  it("defers initial render when mounted while document is hidden", () => {
    const scheduler = createManualFrameScheduler();
    let hidden = true;
    const onTick = vi.fn();
    const onResume = vi.fn();

    const loop = createSceneRenderLoop({
      isHidden: () => hidden,
      shouldContinue: () => false,
      onTick,
      onResume,
      requestFrame: scheduler.requestFrame,
      cancelFrame: scheduler.cancelFrame,
    });

    loop.start();
    expect(onTick).not.toHaveBeenCalled();
    expect(scheduler.queue.size).toBe(0);

    hidden = false;
    loop.handleVisibilityChange();
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(scheduler.queue.size).toBe(1);

    scheduler.flushOne(16);
    expect(onTick).toHaveBeenCalledTimes(1);
    expect(scheduler.queue.size).toBe(0);
  });

  it("stops idle spinning under reduced motion while still redrawing on demand", () => {
    const scheduler = createManualFrameScheduler();
    let hidden = false;
    let reducedMotion = true;
    const onTick = vi.fn();
    const onResume = vi.fn();

    const loop = createSceneRenderLoop({
      isHidden: () => hidden,
      shouldContinue: () => !reducedMotion,
      onTick,
      onResume,
      requestFrame: scheduler.requestFrame,
      cancelFrame: scheduler.cancelFrame,
    });

    loop.start();
    expect(onTick).toHaveBeenCalledTimes(1);
    expect(scheduler.queue.size).toBe(0);

    // Coalesce multiple on-demand redraw requests (e.g. resize + theme switch).
    loop.requestRender();
    loop.requestRender();
    expect(scheduler.queue.size).toBe(1);

    scheduler.flushOne(32);
    expect(onTick).toHaveBeenCalledTimes(2);
    expect(scheduler.queue.size).toBe(0);

    // Request while hidden is deferred until the document returns to foreground.
    hidden = true;
    loop.handleVisibilityChange();
    loop.requestRender();
    expect(scheduler.queue.size).toBe(0);

    hidden = false;
    loop.handleVisibilityChange();
    expect(scheduler.queue.size).toBe(1);
    scheduler.flushOne(48);
    expect(onTick).toHaveBeenCalledTimes(3);
    expect(scheduler.queue.size).toBe(0);

    // Turning reduced motion off resumes continuous ticks cleanly.
    reducedMotion = false;
    loop.syncMotion();
    expect(onResume).toHaveBeenCalledTimes(2);
    expect(scheduler.queue.size).toBe(1);
    scheduler.flushOne(64);
    expect(onTick).toHaveBeenCalledTimes(4);
    expect(scheduler.queue.size).toBe(1);

    loop.dispose();
  });
});
