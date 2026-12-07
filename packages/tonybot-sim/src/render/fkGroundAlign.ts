/**
 * DOM-free support-foot ground alignment math for FK mode.
 *
 * FK poses come from open-loop servo angles with no ground contact solver.
 * Instead of snapping an arbitrary foot to the floor, we align the average
 * sole normal of the co-height feet (or the single lower support foot) with
 * the world up vector. The pelvis then naturally leans forward/back/sideways
 * by exactly the angle the real support foot is tilted.
 */
import type { Quat, Vec3 } from '../types.ts';

export type FkGroundAlignMode = 'support-foot' | 'torso-locked';

/** World-up in visual space (matches the Three.js ground plane). */
export const WORLD_UP: Vec3 = [0, 1, 0];

/** Two feet count as co-height when their sole heights differ by less than
 *  this many visual units (0.4 / 15 ≈ 2.7 cm of model height). */
export const DEFAULT_HEIGHT_EPSILON = 0.4;

export interface FootGroundState {
  /** Lowest world-space Y of the foot sole (visual units). */
  minY: number;
  /** World-space direction of the foot's local +Y (sole normal); need not be normalized. */
  up: Vec3;
}

export interface SupportFootAlignment {
  /** Normalized world-space support sole normal used for alignment. */
  supportUp: Vec3;
  /** Shortest-arc quaternion rotating `supportUp` onto `WORLD_UP`. */
  quaternion: Quat;
  /** True when both feet were treated as co-height supports. */
  dualSupport: boolean;
  /** Which foot's normal determined the alignment. */
  supportFoot: 'r_foot' | 'l_foot' | 'both';
}

const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

function normalize(v: Vec3, fallback: Vec3 = WORLD_UP): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  if (length < 1e-9) return [...fallback];
  return [v[0] / length, v[1] / length, v[2] / length];
}

/**
 * Shortest-arc quaternion rotating unit vector `from` onto unit vector `to`.
 * No extra yaw: the rotation axis is always `from × to`, so a bow stays a
 * clean forward pitch and a side lean stays a clean roll.
 */
export function quaternionFromUnitVectors(from: Vec3, to: Vec3 = WORLD_UP): Quat {
  const a = normalize(from);
  const b = normalize(to);
  const r = dot(a, b) + 1;
  if (r < 1e-8) {
    // 180°: pick any axis perpendicular to `a` (deterministic, yaw-free).
    const axis: Vec3 = Math.abs(a[0]) > Math.abs(a[2])
      ? [-a[1], a[0], 0]
      : [0, -a[2], a[1]];
    const [x, y, z] = normalize(axis, [1, 0, 0]);
    return [x, y, z, 0];
  }
  const [x, y, z] = cross(a, b);
  const q: Quat = [x, y, z, r];
  const length = Math.hypot(x, y, z, r);
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
}

/**
 * Pick the support normal for an FK pose and return the root alignment that
 * lays that sole flat on the horizontal floor.
 */
export function computeSupportFootAlignment(
  right: FootGroundState,
  left: FootGroundState,
  heightEpsilon: number = DEFAULT_HEIGHT_EPSILON,
): SupportFootAlignment {
  const dualSupport = Math.abs(right.minY - left.minY) < heightEpsilon;
  const lowerIsRight = right.minY <= left.minY;
  const supportFoot: SupportFootAlignment['supportFoot'] = dualSupport
    ? 'both'
    : lowerIsRight ? 'r_foot' : 'l_foot';
  const rawUp: Vec3 = dualSupport
    ? [
        right.up[0] + left.up[0],
        right.up[1] + left.up[1],
        right.up[2] + left.up[2],
      ]
    : (lowerIsRight ? right.up : left.up);
  const supportUp = normalize(rawUp);
  return {
    supportUp,
    quaternion: quaternionFromUnitVectors(supportUp, WORLD_UP),
    dualSupport,
    supportFoot,
  };
}
