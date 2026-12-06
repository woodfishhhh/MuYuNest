import * as THREE from "three";

export interface MobiusDataParams {
  segmentsU: number;
  segmentsV: number;
  radius: number;
  width: number;
}
export interface MobiusData {
  params: MobiusDataParams;
  positions: Float32Array;
  edges: number[];
  triangles: number[];
}

export interface MobiusStrip {
  group: THREE.Group;
  line: THREE.LineSegments;
  hitMesh: THREE.Mesh;
  occluder: THREE.Mesh;
  update: (delta: number) => void;
  lerpColor: (target: THREE.Color, factor: number) => void;
  setOpacity: (alpha: number) => void;
  setInteractionIntensity: (value: number) => void;
  dispose: () => void;
}

export const MOBIUS_ROTATION_SPEED = { y: 0.03, x: 0.01 } as const;
const MOBIUS_RING_POSE = { x: 0.32, y: 0.36 } as const;
const MOBIUS_RING_POSE_RESPONSE = 3.5;

const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
export const resolveNearestMobiusPoseAngle = (current: number, target: number) =>
  current + Math.atan2(Math.sin(target - current), Math.cos(target - current));

export function generateMobiusData(overrides: Partial<MobiusDataParams> = {}): MobiusData {
  const params: MobiusDataParams = {
    segmentsU: overrides.segmentsU ?? 84,
    segmentsV: overrides.segmentsV ?? 10,
    radius: overrides.radius ?? 2.3,
    width: overrides.width ?? 0.7,
  };
  const { segmentsU, segmentsV, radius, width } = params;
  const positions = new Float32Array(segmentsU * segmentsV * 3);
  const edges: number[] = [];
  const triangles: number[] = [];

  for (let u = 0; u < segmentsU; u++) {
    const theta = (u / segmentsU) * Math.PI * 2;
    const cosHalf = Math.cos(theta * 0.5),
      sinHalf = Math.sin(theta * 0.5);
    const cosTheta = Math.cos(theta),
      sinTheta = Math.sin(theta);
    const nextU = (u + 1) % segmentsU;

    for (let v = 0; v < segmentsV; v++) {
      const t = segmentsV === 1 ? 0 : v / (segmentsV - 1);
      const offset = (t - 0.5) * width * 2;
      const ring = radius + offset * cosHalf;
      const a = u * segmentsV + v;
      positions[a * 3] = ring * cosTheta;
      positions[a * 3 + 1] = ring * sinTheta;
      positions[a * 3 + 2] = offset * sinHalf;

      const d = nextU * segmentsV + (nextU === 0 ? segmentsV - 1 - v : v);
      edges.push(a, d);
      if (v < segmentsV - 1) {
        const b = a + 1;
        const c = nextU * segmentsV + (nextU === 0 ? segmentsV - 1 - (v + 1) : v + 1);
        edges.push(a, b);
        triangles.push(a, d, c, a, c, b);
      }
    }
  }
  return { params, positions, edges, triangles };
}

export function useMobiusStrip(): MobiusStrip {
  const { positions, edges, triangles } = generateMobiusData();
  const group = new THREE.Group();

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(edges);

  const lineMaterial = new THREE.LineBasicMaterial({
    color: 0x121212,
    transparent: true,
    opacity: 1,
    depthWrite: false,
  });
  const line = new THREE.LineSegments(geometry, lineMaterial);
  line.renderOrder = 40;
  group.add(line);

  const occluderGeometry = new THREE.BufferGeometry();
  occluderGeometry.setAttribute("position", new THREE.BufferAttribute(positions.slice(), 3));
  occluderGeometry.setIndex(triangles);

  const hitMeshGeometry = new THREE.TorusGeometry(2.3, 0.72, 8, 32);
  const hitMeshMaterial = new THREE.MeshBasicMaterial({ visible: false });
  const hitMesh = new THREE.Mesh(hitMeshGeometry, hitMeshMaterial);
  group.add(hitMesh);

  const occluderMaterial = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthTest: true,
    depthWrite: true,
    side: THREE.DoubleSide,
  });
  const occluder = new THREE.Mesh(occluderGeometry, occluderMaterial);
  occluder.name = "mobius-depth-occluder";
  occluder.renderOrder = 70;
  group.add(occluder);

  let interactionIntensity = 0;
  let interactionPose: { x: number; y: number } | null = null;

  function update(delta: number) {
    const intensity = THREE.MathUtils.clamp(interactionIntensity, 0, 1);
    const normalMotion = 1 - intensity * 0.6;
    line.rotation.y += delta * MOBIUS_ROTATION_SPEED.y * normalMotion;
    line.rotation.x += delta * MOBIUS_ROTATION_SPEED.x * normalMotion;

    if (intensity > 0) {
      interactionPose ??= {
        x: resolveNearestMobiusPoseAngle(group.rotation.x, MOBIUS_RING_POSE.x),
        y: resolveNearestMobiusPoseAngle(group.rotation.y, MOBIUS_RING_POSE.y),
      };
      const poseAlpha = 1 - Math.exp(-delta * MOBIUS_RING_POSE_RESPONSE * intensity);
      group.rotation.x = THREE.MathUtils.lerp(group.rotation.x, interactionPose.x, poseAlpha);
      group.rotation.y = THREE.MathUtils.lerp(group.rotation.y, interactionPose.y, poseAlpha);
      group.rotation.z += delta * (1.15 + intensity * 0.65) * intensity;
      line.rotation.z += delta * 0.32 * intensity;
    }

    hitMesh.rotation.copy(line.rotation);
    occluder.rotation.copy(line.rotation);
  }

  return {
    group,
    line,
    hitMesh,
    occluder,
    update,
    lerpColor(target, factor) {
      lineMaterial.color.lerp(target, factor);
    },
    setOpacity(alpha) {
      lineMaterial.opacity = THREE.MathUtils.clamp(alpha, 0, 1);
    },
    setInteractionIntensity(value) {
      const next = THREE.MathUtils.clamp(value, 0, 1);
      if (next > 0 && interactionIntensity <= 0) {
        group.rotation.set(
          wrapAngle(group.rotation.x),
          wrapAngle(group.rotation.y),
          wrapAngle(group.rotation.z),
        );
        interactionPose = {
          x: resolveNearestMobiusPoseAngle(group.rotation.x, MOBIUS_RING_POSE.x),
          y: resolveNearestMobiusPoseAngle(group.rotation.y, MOBIUS_RING_POSE.y),
        };
      } else if (next <= 0) {
        interactionPose = null;
      }
      interactionIntensity = next;
    },
    dispose() {
      [
        geometry,
        lineMaterial,
        hitMeshGeometry,
        hitMeshMaterial,
        occluderGeometry,
        occluderMaterial,
      ].forEach((r) => r.dispose());
    },
  };
}
