import * as THREE from "three";
import selected from "@/content/home-stars.json";
import { createStarMotion, type StarMotionSettings } from "./star-motion";
import type { StarClockView } from "./star-clock";

export const HOME_STAR_SETTINGS: StarMotionSettings = selected.settings;
export const HOME_STAR_SEED = selected.seed;

// Capture the current roaming field on entry, and hand it back after the exit
// transition. Reuse the allocated TypedArray buffers across Home route round-trips
// and release them explicitly on dispose.
export function createHomeStarMotion(
  positions: Float32Array,
  opacity: Float32Array,
  sizes: Float32Array,
  settings: StarMotionSettings,
) {
  let motion: ReturnType<typeof createStarMotion> | undefined;
  let engaged = false;
  function update(
    delta: number,
    active: boolean,
    group: THREE.Group,
    view: StarClockView,
    immediate = false,
  ) {
    if (!engaged) {
      if (!active) return false;
      if (!motion) {
        motion = createStarMotion(positions, opacity, sizes, HOME_STAR_SEED, settings, "rays");
      } else {
        motion.captureSource();
      }
      engaged = true;
    }
    motion!.update(delta, active, group, view, immediate);
    if (!active && !motion!.isActive()) {
      engaged = false;
    }
    return true;
  }
  return {
    update,
    sourceFor: (index: number) => (engaged && motion ? motion.sourceFor(index) : positions),
    getDirtyCount: () => (motion ? motion.getDirtyCount() : opacity.length),
    markSourceDirty: () => {
      if (engaged) motion?.markSourceDirty();
    },
    dispose: () => {
      engaged = false;
      motion = undefined;
    },
  };
}
