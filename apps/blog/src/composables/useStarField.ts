import * as THREE from "three";

import { clampSceneDelta } from "@/components/scene/scene-frame-budget";
import { createHomeStarMotion, HOME_STAR_SEED, HOME_STAR_SETTINGS } from "./home-star-motion";
import type { StarClockView } from "./star-clock";
import { createStarClusters, type ClusterSettings } from "./star-clusters";
import type { StarMotionSettings } from "./star-motion";

export const STAR_FIELD_BACK_Z = -40;
export const STAR_FIELD_FRONT_Z = 8;
const STAR_FIELD_DEPTH = STAR_FIELD_FRONT_Z - STAR_FIELD_BACK_Z;
export const STAR_LENS_RADIUS = 0.09;
const STAR_WRAP_FADE_DEPTH = 6;
const STAR_WRAP_FADE_GAIN = 4;

const STAR_VERTEX_PARS = /* glsl */ `
attribute float starOpacity;
attribute float starSize;
varying float vStarOpacity;
uniform vec2 uLensCenter;
uniform float uLensStrength;
uniform float uLensAspect;
uniform float uWarpFade;
`;

const STAR_LENS_VERTEX = /* glsl */ `
float starWrapFade = smoothstep(${STAR_FIELD_BACK_Z.toFixed(1)}, ${(STAR_FIELD_BACK_Z + STAR_WRAP_FADE_DEPTH).toFixed(1)}, transformed.z)
  * (1.0 - smoothstep(${(STAR_FIELD_FRONT_Z - STAR_WRAP_FADE_DEPTH).toFixed(1)}, ${STAR_FIELD_FRONT_Z.toFixed(1)}, transformed.z));
vStarOpacity *= mix(1.0, starWrapFade, uWarpFade);
float starLensGain = 1.0;
if (uLensStrength > 0.001 && gl_Position.w > 0.0) {
  vec2 lensAxis = vec2(uLensAspect, 1.0);
  vec2 lensOffset = (gl_Position.xy / gl_Position.w - uLensCenter) * lensAxis;
  float lensBeta = length(lensOffset);
  float lensEinstein = ${STAR_LENS_RADIUS.toFixed(3)} * uLensStrength;
  float lensTheta = 0.5 * (lensBeta + sqrt(lensBeta * lensBeta + 4.0 * lensEinstein * lensEinstein));
  vec2 lensDirection = lensBeta > 1e-5 ? lensOffset / lensBeta : vec2(0.0, 1.0);
  gl_Position.xy = (uLensCenter + lensDirection * lensTheta / lensAxis) * gl_Position.w;
  float lensU = lensBeta / lensEinstein;
  float lensMagnification = (lensU * lensU + 2.0) / max(lensU * sqrt(lensU * lensU + 4.0), 1e-3);
  starLensGain = min(sqrt(lensMagnification), 1.8);
}
`;

const wrapStarZ = (value: number) =>
  value >= STAR_FIELD_BACK_Z && value <= STAR_FIELD_FRONT_Z
    ? value
    : STAR_FIELD_BACK_Z +
      THREE.MathUtils.euclideanModulo(value - STAR_FIELD_BACK_Z, STAR_FIELD_DEPTH);

export interface StarField {
  group: THREE.Group;
  setColor: (color: THREE.ColorRepresentation, blending?: THREE.Blending) => void;
  setOpacity: (alpha: number) => void;
  setWarpIntensity: (value: number) => void;
  setLens: (center: THREE.Vector2, strength: number, aspect: number) => void;
  setCollectMode: (active: boolean, reducedMotion?: boolean) => void;
  invalidateBuffers?: () => void;
  update: (delta: number, view?: StarClockView) => void;
  dispose: () => void;
}

export function useStarField(
  circleTexture: THREE.CanvasTexture,
  count = 5000,
  settings: StarMotionSettings | ClusterSettings | null = HOME_STAR_SETTINGS,
): StarField {
  const group = new THREE.Group();
  group.rotation.set(0, 0, Math.PI / 4);

  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = 40 * Math.cbrt(Math.random());
    const theta = Math.random() * 2 * Math.PI;
    const phi = Math.acos(2 * Math.random() - 1);
    const sinPhi = Math.sin(phi);
    positions[i * 3] = r * sinPhi * Math.cos(theta);
    positions[i * 3 + 1] = r * sinPhi * Math.sin(theta);
    positions[i * 3 + 2] = wrapStarZ(r * Math.cos(phi));
  }

  const geometry = new THREE.BufferGeometry();
  const starOpacity = new Float32Array(count).fill(1);
  const starSizes = new Float32Array(count).fill(1);
  const positionAttribute = new THREE.BufferAttribute(positions, 3).setUsage(
    THREE.DynamicDrawUsage,
  );
  const opacityAttribute = new THREE.BufferAttribute(starOpacity, 1).setUsage(
    THREE.DynamicDrawUsage,
  );
  const sizeAttribute = new THREE.BufferAttribute(starSizes, 1).setUsage(
    THREE.DynamicDrawUsage,
  );
  geometry.setAttribute("position", positionAttribute);
  geometry.setAttribute("starOpacity", opacityAttribute);
  geometry.setAttribute("starSize", sizeAttribute);

  const clusters = settings
    ? "count" in settings
      ? createHomeStarMotion(positions, starOpacity, starSizes, settings)
      : createStarClusters(positions, starOpacity, starSizes, HOME_STAR_SEED, settings)
    : null;
  let collectActive = false;
  let reducedMotion = false;
  let warpIntensity = 0;

  const material = new THREE.PointsMaterial({
    color: 0xfcfcfc,
    size: 0.05,
    sizeAttenuation: true,
    transparent: true,
    depthWrite: false,
    map: circleTexture,
    alphaTest: 0.1,
    blending: THREE.AdditiveBlending,
  });
  const starUniforms = {
    uLensCenter: { value: new THREE.Vector2() },
    uLensStrength: { value: 0 },
    uLensAspect: { value: 1 },
    uWarpFade: { value: 0 },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, starUniforms);
    shader.vertexShader =
      STAR_VERTEX_PARS +
      shader.vertexShader
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvStarOpacity = starOpacity;")
        .replace("#include <project_vertex>", `#include <project_vertex>\n${STAR_LENS_VERTEX}`)
        .replace("gl_PointSize = size;", "gl_PointSize = size * starSize * starLensGain;");
    shader.fragmentShader = `varying float vStarOpacity;\n${shader.fragmentShader.replace("#include <alphatest_fragment>", "diffuseColor.a *= vStarOpacity;\n#include <alphatest_fragment>")}`;
  };

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  group.add(points);

  return {
    group,
    setColor(color, blending = THREE.NormalBlending) {
      material.color.set(color);
      material.blending = blending;
      material.needsUpdate = true;
    },
    setOpacity(alpha) {
      material.opacity = THREE.MathUtils.clamp(alpha, 0, 1);
    },
    setWarpIntensity(value) {
      warpIntensity = THREE.MathUtils.clamp(value, -1, 1);
    },
    setLens(center, strength, aspect) {
      starUniforms.uLensCenter.value.copy(center);
      starUniforms.uLensStrength.value = THREE.MathUtils.clamp(strength, 0, 1);
      starUniforms.uLensAspect.value = aspect > 0 ? aspect : 1;
    },
    setCollectMode(active, reduced = false) {
      reducedMotion = reduced;
      collectActive = active;
    },
    invalidateBuffers() {
      if (clusters && "markSourceDirty" in clusters) {
        clusters.markSourceDirty();
      }
      positionAttribute.clearUpdateRanges();
      opacityAttribute.clearUpdateRanges();
      sizeAttribute.clearUpdateRanges();
      positionAttribute.needsUpdate = true;
      opacityAttribute.needsUpdate = true;
      sizeAttribute.needsUpdate = true;
    },
    update(rawDelta, view) {
      const delta = clampSceneDelta(rawDelta);
      const magnitude = Math.abs(warpIntensity);
      if (!reducedMotion) group.rotation.z -= delta * (1 / 55 + magnitude / 20);
      starUniforms.uWarpFade.value = Math.min(1, magnitude * STAR_WRAP_FADE_GAIN);

      if (warpIntensity !== 0) {
        const speed = 34 * warpIntensity * delta;
        for (let i = 2; i < positions.length; i += 3) {
          const array = clusters?.sourceFor((i - 2) / 3) ?? positions;
          array[i] = wrapStarZ(array[i]! + speed);
        }
        if (clusters && "markSourceDirty" in clusters) {
          clusters.markSourceDirty();
        }
        positionAttribute.clearUpdateRanges();
        positionAttribute.needsUpdate = true;
        material.size = 0.05 + magnitude * 0.025;
      } else if (material.size !== 0.05) {
        material.size = 0.05;
      }
      if (view && clusters?.update(delta, collectActive, group, view, reducedMotion)) {
        const dirtyCount =
          "getDirtyCount" in clusters ? clusters.getDirtyCount() : count;
        if (dirtyCount > 0) {
          positionAttribute.clearUpdateRanges();
          opacityAttribute.clearUpdateRanges();
          sizeAttribute.clearUpdateRanges();
          if (dirtyCount < count) {
            positionAttribute.addUpdateRange(0, dirtyCount * 3);
            opacityAttribute.addUpdateRange(0, dirtyCount);
            sizeAttribute.addUpdateRange(0, dirtyCount);
          }
          positionAttribute.needsUpdate = true;
          opacityAttribute.needsUpdate = true;
          sizeAttribute.needsUpdate = true;
        }
      }
    },
    dispose() {
      if (clusters && "dispose" in clusters) {
        clusters.dispose();
      }
      geometry.dispose();
      material.dispose();
    },
  };
}
