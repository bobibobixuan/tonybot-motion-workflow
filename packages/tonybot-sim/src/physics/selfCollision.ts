/**
 * Exact 3D Oriented Bounding Box (OBB) Separating Axis Theorem (SAT)
 * self-collision detector for Tonybot's 17 rigid bodies.
 *
 * Only non-adjacent limb pairs (which never touch in valid poses and would
 * physically jam/tangle on real hardware) are tested. Adjacent parent/child
 * hinge brackets are excluded so normal joint articulation never false-triggers.
 */
import type { BodyDefinition, BodyTransform, SelfCollisionHit, Vec3 } from '../types.ts';

/**
 * Curated non-adjacent limb pairs whose overlap represents real hardware
 * interpenetration (arm-through-torso, arm-through-arm, arm-through-leg,
 * leg-through-leg, or shin/foot-through-torso).
 */
export const SELF_COLLISION_PAIRS: ReadonlyArray<readonly [string, string]> = [
  // Arms vs Torso (chest/head shell)
  ['l_forearm', 'torso'],
  ['l_upper_arm', 'torso'],
  ['r_forearm', 'torso'],
  ['r_upper_arm', 'torso'],

  // Left Arm vs Right Arm
  ['l_forearm', 'r_forearm'],
  ['l_forearm', 'r_upper_arm'],
  ['r_forearm', 'l_upper_arm'],

  // Left Arm vs Both Legs
  ['l_forearm', 'l_thigh'],
  ['l_forearm', 'l_shin'],
  ['l_forearm', 'l_foot'],
  ['l_forearm', 'r_thigh'],
  ['l_forearm', 'r_shin'],
  ['l_forearm', 'r_foot'],
  ['l_upper_arm', 'l_thigh'],
  ['l_upper_arm', 'l_shin'],
  ['l_upper_arm', 'l_foot'],

  // Right Arm vs Both Legs
  ['r_forearm', 'r_thigh'],
  ['r_forearm', 'r_shin'],
  ['r_forearm', 'r_foot'],
  ['r_forearm', 'l_thigh'],
  ['r_forearm', 'l_shin'],
  ['r_forearm', 'l_foot'],
  ['r_upper_arm', 'r_thigh'],
  ['r_upper_arm', 'r_shin'],
  ['r_upper_arm', 'r_foot'],

  // Left Leg vs Right Leg
  ['l_foot', 'r_foot'],
  ['l_foot', 'r_shin'],
  ['l_foot', 'r_thigh'],
  ['r_foot', 'l_shin'],
  ['r_foot', 'l_thigh'],
  ['l_shin', 'r_shin'],
  ['l_shin', 'r_thigh'],
  ['r_shin', 'l_thigh'],
  ['l_thigh', 'r_thigh'],

  // Non-adjacent Leg vs Torso
  ['l_shin', 'torso'],
  ['r_shin', 'torso'],
  ['l_foot', 'torso'],
  ['r_foot', 'torso'],
];

interface WorldObb {
  id: string;
  center: Vec3;
  /** Orthonormal local axes in world space (rows: ux, uy, uz). */
  axes: [Vec3, Vec3, Vec3];
  halfExtents: Vec3;
}

function quatToAxes(q: readonly [number, number, number, number]): [Vec3, Vec3, Vec3] {
  const [x, y, z, w] = q;
  const xx = x * x, yy = y * y, zz = z * z;
  const xy = x * y, xz = x * z, yz = y * z;
  const wx = w * x, wy = w * y, wz = w * z;
  return [
    [1 - 2 * (yy + zz), 2 * (xy + wz), 2 * (xz - wy)],
    [2 * (xy - wz), 1 - 2 * (xx + zz), 2 * (yz + wx)],
    [2 * (xz + wy), 2 * (yz - wx), 1 - 2 * (xx + yy)],
  ];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function buildWorldObb(def: BodyDefinition, tf: BodyTransform, shrinkMeters: number): WorldObb {
  const axes = quatToAxes(tf.quaternion);
  const [cx, cy, cz] = def.collider.center;
  const center: Vec3 = [
    tf.position[0] + axes[0][0] * cx + axes[1][0] * cy + axes[2][0] * cz,
    tf.position[1] + axes[0][1] * cx + axes[1][1] * cy + axes[2][1] * cz,
    tf.position[2] + axes[0][2] * cx + axes[1][2] * cy + axes[2][2] * cz,
  ];
  const [hx, hy, hz] = def.collider.halfExtents;
  return {
    id: def.id,
    center,
    axes,
    halfExtents: [
      Math.max(0.001, hx - shrinkMeters),
      Math.max(0.001, hy - shrinkMeters),
      Math.max(0.001, hz - shrinkMeters),
    ],
  };
}

/**
 * Compute OBB-vs-OBB penetration depth using the 15-axis Separating Axis Theorem.
 * Returns `> 0` (meters) if overlapping, or `0` if separated.
 */
function obbPenetrationMeters(a: WorldObb, b: WorldObb): number {
  const diff: Vec3 = [
    b.center[0] - a.center[0],
    b.center[1] - a.center[1],
    b.center[2] - a.center[2],
  ];

  // Fast bounding-sphere reject
  const radA = Math.hypot(a.halfExtents[0], a.halfExtents[1], a.halfExtents[2]);
  const radB = Math.hypot(b.halfExtents[0], b.halfExtents[1], b.halfExtents[2]);
  if (diff[0] * diff[0] + diff[1] * diff[1] + diff[2] * diff[2] > (radA + radB) * (radA + radB)) {
    return 0;
  }

  let minOverlap = Infinity;

  const testAxis = (axis: Vec3): boolean => {
    const lenSq = axis[0] * axis[0] + axis[1] * axis[1] + axis[2] * axis[2];
    if (lenSq < 1e-10) return true; // parallel edges — skip degenerate cross axis
    const invLen = 1 / Math.sqrt(lenSq);
    const n: Vec3 = [axis[0] * invLen, axis[1] * invLen, axis[2] * invLen];

    const projA =
      a.halfExtents[0] * Math.abs(dot(n, a.axes[0])) +
      a.halfExtents[1] * Math.abs(dot(n, a.axes[1])) +
      a.halfExtents[2] * Math.abs(dot(n, a.axes[2]));
    const projB =
      b.halfExtents[0] * Math.abs(dot(n, b.axes[0])) +
      b.halfExtents[1] * Math.abs(dot(n, b.axes[1])) +
      b.halfExtents[2] * Math.abs(dot(n, b.axes[2]));
    const dist = Math.abs(dot(diff, n));
    const overlap = projA + projB - dist;
    if (overlap <= 0) return false;
    if (overlap < minOverlap) minOverlap = overlap;
    return true;
  };

  // 6 face normals
  for (let i = 0; i < 3; i++) if (!testAxis(a.axes[i])) return 0;
  for (let i = 0; i < 3; i++) if (!testAxis(b.axes[i])) return 0;

  // 9 edge-edge cross products
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      if (!testAxis(cross(a.axes[i], b.axes[j]))) return 0;
    }
  }

  return Number.isFinite(minOverlap) ? minOverlap : 0;
}

/**
 * Detect all non-adjacent limb self-collisions for a given frame's body transforms.
 * `marginMeters` (default 0.002 m = 2 mm) trims outer AABB bevel slack so curved
 * aluminum bracket corners don't false-trigger on grazing clearance.
 */
export function detectSelfCollisions(
  bodyDefs: readonly BodyDefinition[],
  transforms: readonly BodyTransform[],
  { marginMeters = 0.002, minPenetrationMeters = 0.001 } = {},
): SelfCollisionHit[] {
  const obbById = new Map<string, WorldObb>();
  const defById = new Map<string, BodyDefinition>();
  for (const d of bodyDefs) defById.set(d.id, d);
  for (const tf of transforms) {
    const def = defById.get(tf.id);
    if (def) obbById.set(tf.id, buildWorldObb(def, tf, marginMeters));
  }

  const hits: SelfCollisionHit[] = [];
  for (const [idA, idB] of SELF_COLLISION_PAIRS) {
    const a = obbById.get(idA);
    const b = obbById.get(idB);
    if (!a || !b) continue;
    const pen = obbPenetrationMeters(a, b);
    if (pen >= minPenetrationMeters) {
      hits.push({
        bodyA: idA,
        bodyB: idB,
        penetrationMeters: pen,
        midpoint: [
          (a.center[0] + b.center[0]) * 0.5,
          (a.center[1] + b.center[1]) * 0.5,
          (a.center[2] + b.center[2]) * 0.5,
        ],
      });
    }
  }
  return hits;
}
