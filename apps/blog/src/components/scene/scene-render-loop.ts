export interface SceneRenderLoopOptions {
  isHidden: () => boolean;
  shouldContinue: () => boolean;
  onTick: (timestamp?: number) => void;
  onResume?: () => void;
  requestFrame?: (callback: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
}

export interface SceneRenderLoop {
  readonly isScheduled: boolean;
  start: () => void;
  pause: () => void;
  requestRender: () => void;
  syncMotion: () => void;
  handleVisibilityChange: () => void;
  dispose: () => void;
}

/**
 * Coordinates single-rAF scheduling for the WebGL scene:
 * - pauses immediately while the document is hidden and resumes without duplicate rAFs
 * - avoids idle frame spinning when continuous motion is disabled (e.g. prefers-reduced-motion)
 * - coalesces on-demand redraw requests (resize, theme change, route/layout updates)
 */
export function createSceneRenderLoop(options: SceneRenderLoopOptions): SceneRenderLoop {
  const requestFrame = options.requestFrame ?? ((callback: FrameRequestCallback) => requestAnimationFrame(callback));
  const cancelFrame = options.cancelFrame ?? ((id: number) => cancelAnimationFrame(id));

  let frameId: number | null = null;
  let disposed = false;
  let started = false;
  let pausedByVisibility = false;
  let needsRender = false;
  let inTick = false;

  function cancelScheduledFrame() {
    if (frameId !== null) {
      cancelFrame(frameId);
      frameId = null;
    }
  }

  function scheduleFrame() {
    if (disposed || !started || frameId !== null || options.isHidden()) return;
    frameId = requestFrame(runScheduledFrame);
  }

  function runFrame(timestamp?: number) {
    if (disposed || !started || options.isHidden()) return;
    needsRender = false;
    inTick = true;
    try {
      options.onTick(timestamp);
    } finally {
      inTick = false;
    }
    if (!disposed && started && !options.isHidden() && (options.shouldContinue() || needsRender)) {
      scheduleFrame();
    }
  }

  function runScheduledFrame(timestamp: number) {
    frameId = null;
    runFrame(timestamp);
  }

  return {
    get isScheduled() {
      return frameId !== null;
    },
    start() {
      if (disposed || started) return;
      started = true;
      if (options.isHidden()) {
        pausedByVisibility = true;
        needsRender = true;
        return;
      }
      pausedByVisibility = false;
      runFrame();
    },
    pause() {
      cancelScheduledFrame();
    },
    requestRender() {
      if (disposed || !started) return;
      needsRender = true;
      if (options.isHidden()) return;
      if (!inTick) scheduleFrame();
    },
    syncMotion() {
      if (disposed || !started) return;
      if (options.isHidden()) {
        needsRender = true;
        cancelScheduledFrame();
        return;
      }
      if (options.shouldContinue()) {
        if (frameId === null) {
          options.onResume?.();
          scheduleFrame();
        }
        return;
      }
      // Reduced motion became active: paint one settled frame and stop spinning.
      needsRender = true;
      if (!inTick) scheduleFrame();
    },
    handleVisibilityChange() {
      if (disposed || !started) return;
      if (options.isHidden()) {
        pausedByVisibility = true;
        cancelScheduledFrame();
        return;
      }
      if (!pausedByVisibility) {
        if (options.shouldContinue() || needsRender) scheduleFrame();
        return;
      }
      pausedByVisibility = false;
      options.onResume?.();
      if (options.shouldContinue() || needsRender) {
        scheduleFrame();
      }
    },
    dispose() {
      disposed = true;
      needsRender = false;
      cancelScheduledFrame();
    },
  };
}
