// Regenerates data/physics.json directly from the authoritative GLB asset.
// Run from anywhere: node tools/generate-physics-from-glb.mjs
//
// The GLB is the single source of truth for:
//   - the 16 servo pivot local translations (joint anchors)
//   - the 15 visual mesh local AABBs (collider half-extents + centers)
// All numbers are emitted with 6 decimal places in SI units (meters).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GLB_PATH = path.resolve(PACKAGE_ROOT, '../../simulator/assets/tonybot_rigged.glb');
const OUT_PATH = path.join(PACKAGE_ROOT, 'data/physics.json');
const MODEL_TO_METERS = 0.38;
const PRECISION = 6;

const r6 = (v) => Number(v.toFixed(PRECISION));
const vec3 = (a) => a.map(r6);
const add = (a, b) => a.map((v, i) => v + b[i]);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const scale = (a, s) => a.map((v) => v * s);

// ---- GLB (glTF 2.0 binary) minimal reader --------------------------------
const buf = fs.readFileSync(GLB_PATH);
if (buf.toString('utf8', 0, 4) !== 'glTF') throw new Error(`Not a GLB: ${GLB_PATH}`);
let offset = 12;
const chunks = [];
while (offset < buf.length) {
  const length = buf.readUInt32LE(offset);
  const type = buf.readUInt32LE(offset + 4);
  chunks.push({ length, start: offset + 8, type });
  offset += 8 + length;
}
const jsonChunk = chunks.find((c) => c.type === 0x4e4f534a);
const gltf = JSON.parse(buf.toString('utf8', jsonChunk.start, jsonChunk.start + jsonChunk.length));
const nodes = gltf.nodes;
const nodeByName = new Map(nodes.map((n, i) => [n.name, { index: i, node: n }]));
const parentOf = new Map();
nodes.forEach((n, i) => (n.children ?? []).forEach((c) => parentOf.set(c, i)));
const localTranslation = (i) => vec3(nodes[i].translation ?? [0, 0, 0]);
function worldTranslation(i) {
  const chain = [];
  let cur = i;
  while (cur !== undefined) {
    chain.push(cur);
    cur = parentOf.get(cur);
  }
  return chain.reverse().reduce((acc, idx) => add(acc, localTranslation(idx)), [0, 0, 0]);
}
function localAabb(meshName) {
  const entry = nodeByName.get(meshName);
  if (!entry || entry.node.mesh === undefined) throw new Error(`Missing mesh node ${meshName}`);
  const mn = [Infinity, Infinity, Infinity];
  const mx = [-Infinity, -Infinity, -Infinity];
  for (const primitive of gltf.meshes[entry.node.mesh].primitives) {
    const accessor = gltf.accessors[primitive.attributes.POSITION];
    if (!accessor.min || !accessor.max) throw new Error(`POSITION accessor without min/max on ${meshName}`);
    for (let k = 0; k < 3; k++) {
      mn[k] = Math.min(mn[k], accessor.min[k]);
      mx[k] = Math.max(mx[k], accessor.max[k]);
    }
  }
  return { min: vec3(scale(mn, MODEL_TO_METERS)), max: vec3(scale(mx, MODEL_TO_METERS)) };
}

// ---- Structural map: body frame node, visual mesh node, mass -------------
// The body frame is the servo node that comes AFTER that body's own joint.
// The `hip_yaw_carrier` frame is the hip_yaw servo node itself; `hip_roll`
// is the hip_roll servo node, etc.
// `com` overrides the collider-AABB center as the body's real center of mass
// (body-local meters). The torso is a hollow plastic head shell above a rear
// battery/controller bay, so its real CoM sits low and slightly behind the
// geometric center. Bodies without `com` fall back to `collider.center`.
// Mass budget matches the calibrated 1.5 kg Tonybot hardware (16 LX-824HV
// bus servos, aluminium brackets, rear battery/controller bay in the chest,
// hollow plastic head shell). Legs follow the real 5-DOF serial chain:
// torso -> hip_roll (ID5/13) -> hip_pitch (ID4/12) -> knee (ID3/11)
//       -> ankle_pitch (ID2/10) -> ankle_carrier -> ankle_roll (ID1/9) -> foot.
const BODY_DEFS = [
  { id: 'torso', frame: 'tonybot_root', mesh: 'mesh_torso', mass: 0.45, ground: true, com: [-0.000037, 0.275, -0.01] },
  { id: 'r_hip_roll', frame: 'servo_05_r_hip_roll', mesh: 'mesh_r_hip_roll', mass: 0.043, ground: true },
  { id: 'r_thigh', frame: 'servo_04_r_hip_pitch', mesh: 'mesh_r_thigh', mass: 0.09, ground: true },
  { id: 'r_shin', frame: 'servo_03_r_knee', mesh: 'mesh_r_shin', mass: 0.082, ground: true },
  { id: 'r_ankle_carrier', frame: 'servo_02_r_ankle', mesh: null, mass: 0.05, ground: false },
  { id: 'r_foot', frame: 'servo_02_r_ankle', outputFrame: 'servo_01_r_ankle_roll', mesh: 'mesh_r_foot', mass: 0.11, ground: true },
  { id: 'l_hip_roll', frame: 'servo_13_l_hip_roll', mesh: 'mesh_l_hip_roll', mass: 0.043, ground: true },
  { id: 'l_thigh', frame: 'servo_12_l_hip_pitch', mesh: 'mesh_l_thigh', mass: 0.09, ground: true },
  { id: 'l_shin', frame: 'servo_11_l_knee', mesh: 'mesh_l_shin', mass: 0.082, ground: true },
  { id: 'l_ankle_carrier', frame: 'servo_10_l_ankle', mesh: null, mass: 0.05, ground: false },
  { id: 'l_foot', frame: 'servo_10_l_ankle', outputFrame: 'servo_09_l_ankle_roll', mesh: 'mesh_l_foot', mass: 0.11, ground: true },
  { id: 'l_shoulder_mount', frame: 'servo_08_l_shoulder_pitch', mesh: 'mesh_l_shoulder_mount', mass: 0.033, ground: true },
  { id: 'l_upper_arm', frame: 'servo_07_l_shoulder_roll', mesh: 'mesh_l_upper_arm', mass: 0.063, ground: true },
  { id: 'l_forearm', frame: 'servo_06_l_elbow', mesh: 'mesh_l_forearm', mass: 0.054, ground: true, com: [-0.003774, -0.028, 0.005601] },
  { id: 'r_shoulder_mount', frame: 'servo_16_r_shoulder_pitch', mesh: 'mesh_r_shoulder_mount', mass: 0.033, ground: true },
  { id: 'r_upper_arm', frame: 'servo_15_r_shoulder_roll', mesh: 'mesh_r_upper_arm', mass: 0.063, ground: true },
  { id: 'r_forearm', frame: 'servo_14_r_elbow', mesh: 'mesh_r_forearm', mass: 0.054, ground: true, com: [0.006385, -0.028, 0.00595] },
];

// 16 revolute joints. anchorA = child pivot minus parent pivot in world rest frame
// (all GLB rest rotations are identity); anchorB = [0,0,0].
// Limits accommodate the real 240° LX-824HV span across all 200 official actions.
const JOINT_DEFS = [
  { joint: 'r_hip_roll', id: 5, bodyA: 'torso', bodyB: 'r_hip_roll', parentFrame: 'tonybot_root', childFrame: 'servo_05_r_hip_roll', axis: 'z', limits: [-1.2, 1.2], stiffness: 18, damping: 1.44, maxForce: 6 },
  { joint: 'r_hip_pitch', id: 4, bodyA: 'r_hip_roll', bodyB: 'r_thigh', parentFrame: 'servo_05_r_hip_roll', childFrame: 'servo_04_r_hip_pitch', axis: 'x', limits: [-2.1, 2.1], stiffness: 30, damping: 1.3, maxForce: 10 },
  { joint: 'r_knee', id: 3, bodyA: 'r_thigh', bodyB: 'r_shin', parentFrame: 'servo_04_r_hip_pitch', childFrame: 'servo_03_r_knee', axis: 'x', limits: [-2.5, 2.5], stiffness: 30, damping: 1.3, maxForce: 10 },
  { joint: 'r_ankle', id: 2, bodyA: 'r_shin', bodyB: 'r_ankle_carrier', parentFrame: 'servo_03_r_knee', childFrame: 'servo_02_r_ankle', axis: 'x', limits: [-1.75, 1.75], stiffness: 26, damping: 1.1, maxForce: 8 },
  { joint: 'r_ankle_roll', id: 1, bodyA: 'r_ankle_carrier', bodyB: 'r_foot', parentFrame: 'servo_02_r_ankle', childFrame: 'servo_02_r_ankle', outputNode: 'servo_01_r_ankle_roll', axis: 'z', limits: [-1.0, 1.0], stiffness: 26, damping: 2.2, maxForce: 10 },
  { joint: 'l_hip_roll', id: 13, bodyA: 'torso', bodyB: 'l_hip_roll', parentFrame: 'tonybot_root', childFrame: 'servo_13_l_hip_roll', axis: 'z', limits: [-1.2, 1.2], stiffness: 18, damping: 1.44, maxForce: 6 },
  { joint: 'l_hip_pitch', id: 12, bodyA: 'l_hip_roll', bodyB: 'l_thigh', parentFrame: 'servo_13_l_hip_roll', childFrame: 'servo_12_l_hip_pitch', axis: 'x', limits: [-2.1, 2.1], stiffness: 30, damping: 1.3, maxForce: 10 },
  { joint: 'l_knee', id: 11, bodyA: 'l_thigh', bodyB: 'l_shin', parentFrame: 'servo_12_l_hip_pitch', childFrame: 'servo_11_l_knee', axis: 'x', limits: [-2.5, 2.5], stiffness: 30, damping: 1.3, maxForce: 10 },
  { joint: 'l_ankle', id: 10, bodyA: 'l_shin', bodyB: 'l_ankle_carrier', parentFrame: 'servo_11_l_knee', childFrame: 'servo_10_l_ankle', axis: 'x', limits: [-1.75, 1.75], stiffness: 26, damping: 1.1, maxForce: 8 },
  { joint: 'l_ankle_roll', id: 9, bodyA: 'l_ankle_carrier', bodyB: 'l_foot', parentFrame: 'servo_10_l_ankle', childFrame: 'servo_10_l_ankle', outputNode: 'servo_09_l_ankle_roll', axis: 'z', limits: [-1.0, 1.0], stiffness: 26, damping: 2.2, maxForce: 10 },
  { joint: 'l_shoulder_pitch', id: 8, bodyA: 'torso', bodyB: 'l_shoulder_mount', parentFrame: 'tonybot_root', childFrame: 'servo_08_l_shoulder_pitch', axis: 'x', limits: [-3.15, 3.15], stiffness: 22, damping: 0.7, maxForce: 8 },
  { joint: 'l_shoulder_roll', id: 7, bodyA: 'l_shoulder_mount', bodyB: 'l_upper_arm', parentFrame: 'servo_08_l_shoulder_pitch', childFrame: 'servo_07_l_shoulder_roll', axis: 'z', limits: [-3.0, 3.0], stiffness: 22, damping: 0.7, maxForce: 8 },
  { joint: 'l_elbow', id: 6, bodyA: 'l_upper_arm', bodyB: 'l_forearm', parentFrame: 'servo_07_l_shoulder_roll', childFrame: 'servo_06_l_elbow', axis: 'z', limits: [-2.6, 2.6], stiffness: 20, damping: 0.7, maxForce: 8 },
  { joint: 'r_shoulder_pitch', id: 16, bodyA: 'torso', bodyB: 'r_shoulder_mount', parentFrame: 'tonybot_root', childFrame: 'servo_16_r_shoulder_pitch', axis: 'x', limits: [-3.15, 3.15], stiffness: 22, damping: 0.7, maxForce: 8 },
  { joint: 'r_shoulder_roll', id: 15, bodyA: 'r_shoulder_mount', bodyB: 'r_upper_arm', parentFrame: 'servo_16_r_shoulder_pitch', childFrame: 'servo_15_r_shoulder_roll', axis: 'z', limits: [-3.0, 3.0], stiffness: 22, damping: 0.7, maxForce: 8 },
  { joint: 'r_elbow', id: 14, bodyA: 'r_upper_arm', bodyB: 'r_forearm', parentFrame: 'servo_15_r_shoulder_roll', childFrame: 'servo_14_r_elbow', axis: 'z', limits: [-2.6, 2.6], stiffness: 20, damping: 0.7, maxForce: 8 },
];

function aabbOf(frameNodeName, meshName, outputFrame) {
  const frameIdx = nodeByName.get(frameNodeName)?.index;
  if (frameIdx === undefined) throw new Error(`Missing frame node ${frameNodeName}`);
  const worldFrameM = scale(worldTranslation(frameIdx), MODEL_TO_METERS);
  if (!meshName) {
    // Dual-axis ankle carrier: transitions ankle_pitch (X) -> ankle_roll (Z), no ground collision.
    return {
      initialPosition: worldFrameM,
      glbFrameNode: outputFrame ?? frameNodeName,
      collider: {
        shape: 'box',
        halfExtents: [0.008, 0.008, 0.008],
        center: [0, 0, 0],
        friction: 0.5,
        restitution: 0,
        contactsGround: false,
      },
    };
  }
  const { min, max } = localAabb(meshName);
  const center = vec3(min.map((v, k) => (v + max[k]) / 2));
  const halfExtents = vec3(max.map((v, k) => (v - min[k]) / 2));
  return {
    initialPosition: worldFrameM,
    glbFrameNode: outputFrame ?? frameNodeName,
    glbVisualMesh: meshName,
    meshLocalAabbMin: min,
    meshLocalAabbMax: max,
    collider: {
      shape: 'box',
      halfExtents,
      center,
      friction: meshName.includes('foot') ? 0.95 : meshName.includes('forearm') ? 0.45 : 0.7,
      restitution: meshName.includes('foot') ? 0.02 : 0,
      contactsGround: BODY_DEFS.find((d) => d.mesh === meshName).ground,
    },
  };
}

const bodies = BODY_DEFS.map((d) => ({
  id: d.id,
  massKg: d.mass,
  ...aabbOf(d.frame, d.mesh, d.outputFrame),
  ...(d.com ? { comOffset: vec3(d.com) } : {}),
}));

const joints = JOINT_DEFS.map((d) => {
  const parentIdx = nodeByName.get(d.parentFrame).index;
  const childIdx = nodeByName.get(d.childFrame).index;
  const relModelUnits = sub(worldTranslation(childIdx), worldTranslation(parentIdx));
  return {
    joint: d.joint,
    servoId: d.id,
    bodyA: d.bodyA,
    bodyB: d.bodyB,
    anchorA: vec3(scale(relModelUnits, MODEL_TO_METERS)),
    anchorB: [0, 0, 0],
    axis: d.axis,
    limitsRad: vec3(d.limits),
    pd: { stiffness: d.stiffness, damping: d.damping, maxForce: d.maxForce },
    glbFrameNode: d.outputNode ?? d.childFrame,
    glbServoLocalTranslationModelUnits: vec3(relModelUnits),
  };
});

const out = {
  version: 1,
  units: 'SI: meters (m), kilograms (kg), seconds (s), newton-meters (N*m), radians (rad)',
  source: {
    glb: 'simulator/assets/tonybot_rigged.glb',
    generator: 'tools/generate-physics-from-glb.mjs',
    note: '16 servo_XX local translations and 15 mesh_* local AABBs are read verbatim from the GLB and scaled by modelToMeters; colliders are centered on the mesh AABB in the body frame, so visual and physics geometry are zero-offset aligned.',
  },
  comments: {
    modelHeightMeters: 'GLB model height is 1.0 unit; one model unit = 0.38 m.',
    modelToMeters: 'Multiplier applied to every GLB translation and mesh AABB coordinate.',
    gravity: 'World gravity vector in m/s^2.',
    substepsPerFrame: 'Fixed Rapier substeps per rendered frame; fixedDt = 1/(60*substepsPerFrame).',
    fixedDt: '1/240 s (60 fps x 4 substeps).',
    bodies: '17 rigid bodies: 15 visual bodies + 2 ankle_carrier transition bodies carrying ankle_pitch (X) -> ankle_roll (Z) dual axes.',
    'bodies[].collider.center': 'Collider center relative to the body frame origin (the servo pivot).',
    'bodies[].comOffset': 'Real center of mass in body-local meters; omitted means collider.center. Independent from collision geometry (e.g. hollow head shell + rear battery).',
    'bodies[].collider.halfExtents': 'Half extents of the box collider, derived from the GLB mesh local AABB.',
    'bodies[].collider.contactsGround': 'Whether this collider is allowed to contact the ground collider.',
    'joints[].anchorA': 'Joint anchor in bodyA local frame; equals the child servo pivot translation relative to the parent body frame.',
    'joints[].limitsRad': 'Mechanical joint limits in radians (per revolute free coordinate).',
    'joints[].pd': 'Position-motor spring stiffness (N*m/rad), damping (N*m*s/rad) and max torque (N*m). maxForce keeps a simulation safety margin above the real LX-16A ~1.5-1.7 N*m stall torque; it is NOT a real-machine torque rating.',
    ground: 'Ground plane contact material.',
    fallDetection: 'Heuristics for reporting a fall: torso tilt and minimum torso height.',
  },
  modelHeightMeters: 0.38,
  modelToMeters: MODEL_TO_METERS,
  gravity: [0, -9.81, 0],
  substepsPerFrame: 4,
  fixedDt: r6(1 / 240),
  ground: { friction: 0.95, restitution: 0.02 },
  fallDetection: { maxTiltDeg: 48, minTorsoHeightMeters: 0.14 },
  bodies,
  joints,
};

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
const totalMass = bodies.reduce((sum, b) => sum + b.massKg, 0);
console.log(`Wrote ${OUT_PATH}`);
console.log(`bodies=${bodies.length} joints=${joints.length} totalMassKg=${r6(totalMass)}`);
