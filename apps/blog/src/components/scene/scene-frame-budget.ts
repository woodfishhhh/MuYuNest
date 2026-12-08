export const SCENE_MAX_PIXEL_RATIO = 2;
export const CALM_SCENE_FRAME_INTERVAL = 1 / 30;
export const ADAPTIVE_SAMPLE_WINDOW_SECONDS = 0.75;
export const MAX_SCENE_DELTA = 0.1;

export function clampSceneDelta(delta: number, maxDelta = MAX_SCENE_DELTA): number {
  if (!Number.isFinite(delta) || delta <= 0) return 0;
  return Math.min(delta, maxDelta);
}

const MIN_PIXEL_RATIO = 1;
const PIXEL_RATIO_STEP = 0.25;
const MIN_WINDOW_FRAMES = 8;
const MAX_WINDOW_FRAMES = 256;
const SLOW_FRAME_INTERVAL = 1 / 45;
const FAST_FRAME_INTERVAL = 1 / 57;
const MAX_SAMPLED_FRAME_INTERVAL = 0.25;
const SLOW_WINDOWS_TO_DOWNGRADE = 2;
const FAST_WINDOWS_TO_UPGRADE = 8;
const TRIAL_IMPROVEMENT = 0.9;
const TRIAL_MAX_STEPS = 2;
const MAX_DIRECTION_CHANGES = 2;
const FRAME_INTERVAL_TOLERANCE = 0.004;

export interface AdaptivePixelRatio {
  readonly value: number;
  sample: (interval: number) => number | null;
  setMax: (max: number) => void;
  noteContextChange: () => void;
}

interface DowngradeTrial {
  fromValue: number;
  baseline: number;
  steps: number;
}

export function getScenePixelRatioCap(devicePixelRatio: number): number {
  return Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
    ? Math.min(devicePixelRatio, SCENE_MAX_PIXEL_RATIO)
    : 1;
}

export function createAdaptivePixelRatio(initialMax: number): AdaptivePixelRatio {
  const samples = new Float64Array(MAX_WINDOW_FRAMES);
  let max = initialMax;
  let value = initialMax;
  let sampleCount = 0;
  let windowElapsed = 0;
  let slowWindows = 0;
  let fastWindows = 0;
  let lastDirection = 0;
  let directionChanges = 0;
  let trial: DowngradeTrial | null = null;
  let resolutionIneffective = false;

  const restartWindows = () => {
    sampleCount = windowElapsed = slowWindows = fastWindows = 0;
  };

  function step(direction: -1 | 1) {
    const next = Math.min(
      max,
      Math.max(Math.min(MIN_PIXEL_RATIO, max), value + direction * PIXEL_RATIO_STEP),
    );
    if (next === value) return null;
    if (lastDirection !== 0 && direction !== lastDirection) directionChanges += 1;
    lastDirection = direction;
    value = next;
    return value;
  }

  function evaluateWindow(median: number) {
    if (trial) {
      if (median < trial.baseline * TRIAL_IMPROVEMENT) {
        trial = null;
      } else {
        if (trial.steps < TRIAL_MAX_STEPS) {
          const next = step(-1);
          if (next !== null) {
            trial.steps += 1;
            return next;
          }
        }
        value = trial.fromValue;
        trial = null;
        resolutionIneffective = true;
        return value;
      }
    }
    if (resolutionIneffective || directionChanges >= MAX_DIRECTION_CHANGES) return null;

    if (median > SLOW_FRAME_INTERVAL) {
      fastWindows = 0;
      if (++slowWindows < SLOW_WINDOWS_TO_DOWNGRADE) return null;
      slowWindows = 0;
      const fromValue = value;
      const next = step(-1);
      if (next !== null) trial = { fromValue, baseline: median, steps: 1 };
      return next;
    }

    slowWindows = 0;
    if (median < FAST_FRAME_INTERVAL) {
      if (++fastWindows < FAST_WINDOWS_TO_UPGRADE) return null;
      fastWindows = 0;
      return step(1);
    }
    fastWindows = 0;
    return null;
  }

  return {
    get value() {
      return value;
    },
    sample(interval) {
      if (!(interval > 0) || interval > MAX_SAMPLED_FRAME_INTERVAL) return null;
      if (!trial && (resolutionIneffective || directionChanges >= MAX_DIRECTION_CHANGES))
        return null;
      samples[sampleCount++] = interval;
      windowElapsed += interval;
      if (
        (windowElapsed < ADAPTIVE_SAMPLE_WINDOW_SECONDS || sampleCount < MIN_WINDOW_FRAMES) &&
        sampleCount < MAX_WINDOW_FRAMES
      )
        return null;
      const median = samples.subarray(0, sampleCount).sort()[sampleCount >> 1]!;
      sampleCount = windowElapsed = 0;
      return evaluateWindow(median);
    },
    setMax(nextMax) {
      if (nextMax === max) return;
      max = value = nextMax;
      restartWindows();
      lastDirection = directionChanges = 0;
      trial = null;
      resolutionIneffective = false;
    },
    noteContextChange() {
      restartWindows();
      trial = null;
      lastDirection = directionChanges = 0;
    },
  };
}

export function shouldSkipSceneFrame(
  now: number,
  lastRenderedAt: number | null,
  minInterval: number,
): boolean {
  return (
    minInterval > 0 &&
    lastRenderedAt !== null &&
    now - lastRenderedAt < minInterval - FRAME_INTERVAL_TOLERANCE
  );
}
