/**
 * GLB rig loading, binding and resource disposal.
 *
 * The GLB is fetched once per URL and cached as a module-level promise. Each
 * loader gets its own `buffer.slice(0)` copy because GLTFLoader.parse may
 * detach / transfer the underlying ArrayBuffer. `tonybot_root` is detached
 * from the imported scene so that its own position/quaternion live directly
 * in visual space (the uniform scale is applied to its children instead).
 */
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { SERVO_LAYOUT } from '../config.ts';
import type { AxisLetter, JointName } from '../types.ts';

const glbBufferCache = new Map<string, Promise<ArrayBuffer>>();

/** Drop the cached GLB byte buffers (e.g. after an asset redeployment). */
export function clearGlbBufferCache(): void {
  glbBufferCache.clear();
}

function fetchGlbBuffer(modelUrl: string): Promise<ArrayBuffer> {
  let pending = glbBufferCache.get(modelUrl);
  if (!pending) {
    pending = fetch(modelUrl).then((response) => {
      if (!response.ok) throw new Error(`加载 GLB 失败: HTTP ${response.status} ${modelUrl}`);
      return response.arrayBuffer();
    }).catch((error: unknown) => {
      glbBufferCache.delete(modelUrl); // allow a retry after a transient failure
      throw error;
    });
    glbBufferCache.set(modelUrl, pending);
  }
  return pending;
}

const AXIS_VECTOR: Readonly<Record<AxisLetter, THREE.Vector3>> = Object.freeze({
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
});
const probeScratch = new THREE.Vector3();
const rotationScratch = new THREE.Quaternion();

export interface ServoBinding {
  id: number;
  joint: JointName;
  node: THREE.Object3D;
  axis: AxisLetter;
  visualSign: 1 | -1;
  /** Rest rotation captured when the GLB was first parsed. */
  baseRotation: THREE.Quaternion;
}

/** O(1) foot-ground probe: 8 precomputed geometry AABB corners. */
export interface GroundProbe {
  mesh: THREE.Object3D;
  corners: readonly THREE.Vector3[];
  /** Lowest world-space Y across the 8 corners (visual units). */
  minWorldY(): number;
}

export interface TonybotGlbRig {
  /** Container to attach to a THREE.Scene; owns `root`. */
  scene: THREE.Group;
  /** The `tonybot_root` node, scaled so children are in visual units. */
  root: THREE.Object3D;
  /** Servo bindings keyed by 1-based servo ID. */
  servos: Readonly<Record<number, ServoBinding>>;
  feet: { r_foot: THREE.Object3D; l_foot: THREE.Object3D };
  probes: { r_foot: GroundProbe; l_foot: GroundProbe };
  visualScale: number;
  dispose(): void;
}

function servoNodeName(id: number, joint: JointName): string {
  return `servo_${String(id).padStart(2, '0')}_${joint}`;
}

function createGroundProbe(mesh: THREE.Object3D): GroundProbe {
  mesh.updateWorldMatrix(true, true);
  const invRoot = mesh.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  const tmpBox = new THREE.Box3();
  const relMatrix = new THREE.Matrix4();

  mesh.traverse((child) => {
    const drawable = child as THREE.Mesh;
    if (!drawable.isMesh || !drawable.geometry) return;
    if (!drawable.geometry.boundingBox) drawable.geometry.computeBoundingBox();
    if (!drawable.geometry.boundingBox) return;
    tmpBox.copy(drawable.geometry.boundingBox);
    relMatrix.multiplyMatrices(invRoot, drawable.matrixWorld);
    tmpBox.applyMatrix4(relMatrix);
    box.union(tmpBox);
  });

  if (box.isEmpty()) throw new Error(`Foot mesh has no geometry: ${mesh.name}`);
  const corners: THREE.Vector3[] = [];
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
    }
  }
  return {
    mesh,
    corners,
    minWorldY() {
      mesh.updateWorldMatrix(true, false);
      let min = Infinity;
      for (const corner of corners) {
        probeScratch.copy(corner).applyMatrix4(mesh.matrixWorld);
        if (probeScratch.y < min) min = probeScratch.y;
      }
      return min;
    },
  };
}

/** Write a semantic joint angle (radians) onto a bound GLB servo node. */
export function setServoAngle(binding: ServoBinding, angleRad: number): void {
  rotationScratch.setFromAxisAngle(
    AXIS_VECTOR[binding.axis],
    angleRad * binding.visualSign,
  );
  binding.node.quaternion.copy(binding.baseRotation).multiply(rotationScratch);
}

/** Write an absolute local quaternion onto a bound GLB servo node. */
export function setServoLocalQuaternion(binding: ServoBinding, local: THREE.Quaternion): void {
  binding.node.quaternion.copy(binding.baseRotation).multiply(local);
}

const TEXTURE_KEYS = [
  'map', 'alphaMap', 'aoMap', 'bumpMap', 'displacementMap', 'emissiveMap',
  'envMap', 'lightMap', 'metalnessMap', 'normalMap', 'roughnessMap',
  'specularMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap',
  'iridescenceMap', 'iridescenceThicknessMap', 'sheenColorMap',
  'sheenRoughnessMap', 'transmissionMap', 'thicknessMap',
] as const;

/** Release every geometry, material and texture under `root` (sprites included). */
export function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((object) => {
    const drawable = object as THREE.Mesh & { skeleton?: THREE.Skeleton };
    drawable.geometry?.dispose();
    drawable.skeleton?.dispose();
    const material = drawable.material;
    if (!material) return;
    const materials = Array.isArray(material) ? material : [material];
    for (const item of materials) {
      const record = item as unknown as Record<string, THREE.Texture | null | undefined>;
      for (const key of TEXTURE_KEYS) {
        const texture = record[key];
        if (texture && typeof texture.dispose === 'function') texture.dispose();
      }
      item.dispose();
    }
  });
}

export async function loadTonybotGlb(
  modelUrl: string,
  visualScale = 15.0,
): Promise<TonybotGlbRig> {
  const cached = await fetchGlbBuffer(modelUrl);
  const buffer = cached.slice(0); // GLTFLoader.parse consumes/detaches the buffer
  const basePath = modelUrl.slice(0, modelUrl.lastIndexOf('/') + 1);
  const gltf = await new Promise<GLTF>((resolve, reject) => {
    new GLTFLoader().parse(
      buffer,
      basePath,
      resolve,
      (event) => reject(event instanceof Error ? event : new Error(String(event))),
    );
  });

  const gltfScene = gltf.scene;
  gltfScene.updateMatrixWorld(true);
  const root = gltfScene.getObjectByName('tonybot_root');
  if (!root) throw new Error(`GLB 缺少 tonybot_root 节点: ${modelUrl}`);

  // Detach so the root itself is NOT affected by the uniform scale.
  root.removeFromParent();
  root.scale.setScalar(visualScale);
  root.position.set(0, 0, 0);
  root.quaternion.identity();

  // The legacy GLB placed ID1/ID9 above hip_roll as `servo_01_r_hip_yaw` /
  // `servo_09_l_hip_yaw`. On real 16-DOF Tonybot hardware, ID1/ID9 are ankle-roll
  // servos (Z axis) between ankle-pitch (ID2/ID10) and the foot sole. Reparent
  // them here with zero world-space rest offset so both FK and physics match.
  const ankleRollReparents = [
    {
      legacyName: 'servo_01_r_hip_yaw',
      newName: 'servo_01_r_ankle_roll',
      hipRollName: 'servo_05_r_hip_roll',
      anklePitchName: 'servo_02_r_ankle',
      footMeshName: 'mesh_r_foot',
    },
    {
      legacyName: 'servo_09_l_hip_yaw',
      newName: 'servo_09_l_ankle_roll',
      hipRollName: 'servo_13_l_hip_roll',
      anklePitchName: 'servo_10_l_ankle',
      footMeshName: 'mesh_l_foot',
    },
  ] as const;

  for (const spec of ankleRollReparents) {
    const legacyNode = root.getObjectByName(spec.legacyName);
    const hipRollNode = root.getObjectByName(spec.hipRollName);
    const anklePitchNode = root.getObjectByName(spec.anklePitchName);
    const footMesh = root.getObjectByName(spec.footMeshName);
    if (legacyNode && hipRollNode && anklePitchNode && footMesh && hipRollNode.parent === legacyNode) {
      hipRollNode.position.add(legacyNode.position);
      root.add(hipRollNode);
      legacyNode.name = spec.newName;
      legacyNode.position.set(0, 0, 0);
      legacyNode.quaternion.identity();
      anklePitchNode.add(legacyNode);
      legacyNode.add(footMesh);
    }
  }

  const container = new THREE.Group();
  container.name = 'tonybot_glb_rig';
  container.add(root);
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
  });

  const servos: Record<number, ServoBinding> = {};
  for (const servo of SERVO_LAYOUT) {
    const expected = servoNodeName(servo.id, servo.joint);
    let node = root.getObjectByName(expected)
      ?? root.getObjectByName(`servo_${String(servo.id).padStart(2, '0')}`);
    if (!node) throw new Error(`GLB 缺少舵机节点: ${expected}`);
    servos[servo.id] = {
      id: servo.id,
      joint: servo.joint,
      node,
      axis: servo.axis,
      visualSign: servo.visualSign,
      baseRotation: node.quaternion.clone(),
    };
  }

  const rFoot = root.getObjectByName('mesh_r_foot');
  const lFoot = root.getObjectByName('mesh_l_foot');
  if (!rFoot || !lFoot) throw new Error('GLB 缺少 mesh_r_foot / mesh_l_foot 节点');

  const rig: TonybotGlbRig = {
    scene: container,
    root,
    servos,
    feet: { r_foot: rFoot, l_foot: lFoot },
    probes: {
      r_foot: createGroundProbe(rFoot),
      l_foot: createGroundProbe(lFoot),
    },
    visualScale,
    dispose() {
      disposeObjectTree(container);
      disposeObjectTree(gltfScene); // any leftovers after detaching the root
    },
  };
  return rig;
}
