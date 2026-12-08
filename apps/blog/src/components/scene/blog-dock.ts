import * as THREE from "three";

export interface DockRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface BlogDockTransform {
  position: THREE.Vector3;
  projectionCorrection: THREE.Matrix4;
  scale: number;
}

export function createBlogDockTransformScratch(): BlogDockTransform {
  return {
    position: new THREE.Vector3(),
    projectionCorrection: new THREE.Matrix4(),
    scale: 1,
  };
}

// Camera-space placement keeps the small geometry attached to the navigation,
// even while the scene camera is settling or responding to the pointer.
// Pass a pre-allocated `out` scratch object from render loops to avoid per-frame allocations.
export function getBlogDockTransform(
  camera: THREE.PerspectiveCamera,
  viewport: DockRect,
  anchor: DockRect,
  geometryDiameter: number,
  progress = 1,
  out?: BlogDockTransform,
): BlogDockTransform {
  const target = out ?? createBlogDockTransformScratch();
  const distance = 12;
  const worldPerPixel =
    (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) /
    Math.max(viewport.height, 1);
  const x = anchor.left + anchor.width / 2 - viewport.left - viewport.width / 2;
  const y = viewport.height / 2 - (anchor.top + anchor.height / 2 - viewport.top);
  target.position
    .set(x * worldPerPixel, y * worldPerPixel, -distance)
    .applyMatrix4(camera.matrixWorld);
  // Compensate off-axis perspective. For a local vertex (u, v, z),
  // x = u + anchorX * (1 - z / distance), so projecting it produces
  // exactly the centered view translated to the anchor on screen.
  target.projectionCorrection.set(
    1,
    0,
    ((-x * worldPerPixel) / distance) * progress,
    0,
    0,
    1,
    ((-y * worldPerPixel) / distance) * progress,
    0,
    0,
    0,
    1,
    0,
    0,
    0,
    0,
    1,
  );
  target.scale =
    (Math.min(anchor.width, anchor.height) * 1.2 * worldPerPixel) /
    Math.max(geometryDiameter, 0.001);
  return target;
}
