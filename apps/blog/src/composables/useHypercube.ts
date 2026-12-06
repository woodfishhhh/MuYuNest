import * as THREE from "three";

export interface HypercubeData {
  vertices: number[][];
  edges: number[];
}

const CUBE_FACE_QUADS = [
  [0, 1, 3, 2],
  [4, 5, 7, 6],
  [0, 1, 5, 4],
  [2, 3, 7, 6],
  [0, 2, 6, 4],
  [1, 3, 7, 5],
] as const;

export interface Hypercube {
  group: THREE.Group;
  line: THREE.LineSegments;
  points: THREE.Points;
  hitMesh: THREE.Mesh;
  occluder: THREE.Mesh;
  update: (delta: number) => void;
  lerpColor: (target: THREE.Color, factor: number) => void;
  setOpacity: (alpha: number) => void;
  setPointScale: (scale: number) => void;
  setDockProgress: (progress: number) => void;
  setInteractionIntensity: (value: number) => void;
  dispose: () => void;
}

export const HYPERCUBE_PROJECTION_ROTATION_SPEED = { alpha: 0.03, beta: 0.01 } as const;

export function generateHypercubeData(): HypercubeData {
  const vertices: number[][] = [];
  const edges: number[] = [];
  for (let i = 0; i < 16; i++) {
    vertices.push([i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1, i & 8 ? 1 : -1]);
    for (let j = 0; j < 4; j++) {
      const neighbor = i ^ (1 << j);
      if (i < neighbor) edges.push(i, neighbor);
    }
  }
  return { vertices, edges };
}

export function generateHypercubeSurfaceIndices(vertices: number[][]) {
  const indices: number[] = [];
  for (let fixedAxis = 0; fixedAxis < 4; fixedAxis++) {
    const remainingAxes = [0, 1, 2, 3].filter((axis) => axis !== fixedAxis);
    for (const fixedSign of [-1, 1] as const) {
      const map = Array.from<number>({ length: 8 });
      for (let vi = 0; vi < vertices.length; vi++) {
        const v = vertices[vi]!;
        if (v[fixedAxis] !== fixedSign) continue;
        let local = 0;
        if (v[remainingAxes[0]!]! > 0) local |= 1;
        if (v[remainingAxes[1]!]! > 0) local |= 2;
        if (v[remainingAxes[2]!]! > 0) local |= 4;
        map[local] = vi;
      }
      for (const [a, b, c, d] of CUBE_FACE_QUADS) {
        indices.push(map[a]!, map[b]!, map[c]!, map[a]!, map[c]!, map[d]!);
      }
    }
  }
  return indices;
}

export function useHypercube(circleTexture: THREE.CanvasTexture): Hypercube {
  const { vertices, edges } = generateHypercubeData();
  const basePositions = vertices.flatMap(([x, y, z, w]) => {
    const s = 4 / (2.5 - w!);
    return [x! * s, y! * s, z! * s];
  });
  const group = new THREE.Group();

  const hitGeom = new THREE.SphereGeometry(3.1, 16, 16);
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const hitMesh = new THREE.Mesh(hitGeom, hitMat);
  group.add(hitMesh);

  const positions = new Float32Array(basePositions);
  const positionAttribute = new THREE.BufferAttribute(positions, 3).setUsage(
    THREE.DynamicDrawUsage,
  );
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", positionAttribute);
  geometry.setIndex(edges);

  const occluderGeometry = new THREE.BufferGeometry();
  occluderGeometry.setAttribute("position", positionAttribute);
  occluderGeometry.setIndex(generateHypercubeSurfaceIndices(vertices));

  const lineMaterial = new THREE.LineBasicMaterial({ color: 0xffffff });
  const line = new THREE.LineSegments(geometry, lineMaterial);
  line.renderOrder = 40;
  group.add(line);

  const pointsMaterial = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 0.15,
    sizeAttenuation: true,
    transparent: true,
    depthWrite: false,
    map: circleTexture,
    alphaTest: 0.1,
  });
  const points = new THREE.Points(geometry, pointsMaterial);
  points.renderOrder = 45;
  group.add(points);

  const occluderMaterial = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthTest: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    transparent: true,
  });
  const occluder = new THREE.Mesh(occluderGeometry, occluderMaterial);
  occluder.name = "hypercube-depth-occluder";
  occluder.renderOrder = 70;
  group.add(occluder);

  let alphaRot = 0;
  let betaRot = 0;
  let jitterTime = 0;
  let interactionIntensity = 0;
  let dockProgress = 0;
  let projectionDirty = false;

  function update(delta: number) {
    const intensity = interactionIntensity;
    const motion = (1 - intensity) * (1 - dockProgress);
    jitterTime += delta;
    alphaRot += delta * HYPERCUBE_PROJECTION_ROTATION_SPEED.alpha * motion;
    betaRot += delta * HYPERCUBE_PROJECTION_ROTATION_SPEED.beta * motion;
    if (!projectionDirty && (delta === 0 || dockProgress === 1)) return;
    projectionDirty = false;
    const cosA = Math.cos(alphaRot),
      sinA = Math.sin(alphaRot);
    const cosB = Math.cos(betaRot),
      sinB = Math.sin(betaRot);

    for (let i = 0; i < 16; i++) {
      const [x, y, z, w] = vertices[i]!;
      const x1 = x! * cosA - w! * sinA;
      const w1 = x! * sinA + w! * cosA;
      const z1 = z! * cosB - w1 * sinB;
      const w2 = z! * sinB + w1 * cosB;
      const scale = 4 / (2.5 - w2);
      const o = i * 3;
      const jitter = Math.sin(jitterTime * 8 + i * 1.7) * 0.024 * intensity;
      positions[o] = THREE.MathUtils.lerp(
        THREE.MathUtils.lerp(x1 * scale, basePositions[o]! + jitter, intensity),
        basePositions[o]!,
        dockProgress,
      );
      positions[o + 1] = THREE.MathUtils.lerp(
        THREE.MathUtils.lerp(y! * scale, basePositions[o + 1]! - jitter, intensity),
        basePositions[o + 1]!,
        dockProgress,
      );
      positions[o + 2] = THREE.MathUtils.lerp(
        THREE.MathUtils.lerp(z1 * scale, basePositions[o + 2]! + jitter, intensity),
        basePositions[o + 2]!,
        dockProgress,
      );
    }
    positionAttribute.needsUpdate = true;
  }

  return {
    group,
    line,
    points,
    hitMesh,
    occluder,
    update,
    lerpColor(target, factor) {
      lineMaterial.color.lerp(target, factor);
      pointsMaterial.color.lerp(target, factor);
    },
    setOpacity(alpha) {
      const next = THREE.MathUtils.clamp(alpha, 0, 1);
      lineMaterial.transparent = next < 1;
      lineMaterial.opacity = pointsMaterial.opacity = next;
    },
    setPointScale(scale) {
      pointsMaterial.size = Math.max(0.018, 0.15 * scale);
    },
    setDockProgress(progress) {
      const n = THREE.MathUtils.clamp(progress, 0, 1);
      projectionDirty ||= n !== dockProgress;
      dockProgress = n;
    },
    setInteractionIntensity(value) {
      const n = THREE.MathUtils.clamp(value, 0, 1);
      projectionDirty ||= n !== interactionIntensity;
      interactionIntensity = n;
    },
    dispose() {
      [
        hitGeom,
        hitMat,
        occluderGeometry,
        occluderMaterial,
        geometry,
        lineMaterial,
        pointsMaterial,
      ].forEach((r) => r.dispose());
    },
  };
}
