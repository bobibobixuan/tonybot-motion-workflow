/**
 * Quasi-static CoM + support-polygon analysis.
 * Pure math, no Rapier/DOM dependency, in SI units (meters, kilograms).
 */
import type { Quat, StabilityReport, Vec3 } from '../types.ts';

export type Point2 = [number, number];

/** Rigid-body state required for CoM and foot contact-geometry analysis. */
export interface StabilityBodyState {
  id: string;
  massKg: number;
  position: Vec3;
  quaternion: Quat;
  /** Collider center relative to the body frame origin. */
  colliderCenter: Vec3;
  colliderHalfExtents: Vec3;
  /** Real center of mass; falls back to `colliderCenter` when omitted. */
  comOffset?: Vec3;
}

function rotateVector(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  const vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  return [
    vx + w * tx + (y * tz - z * ty),
    vy + w * ty + (z * tx - x * tz),
    vz + w * tz + (x * ty - y * tx),
  ];
}

export function worldPoint(body: StabilityBodyState, localPoint: Vec3): Vec3 {
  const rotated = rotateVector(body.quaternion, localPoint);
  return [
    body.position[0] + rotated[0],
    body.position[1] + rotated[1],
    body.position[2] + rotated[2],
  ];
}

/** Mass-weighted 3D center of mass, honoring each body's real `comOffset`. */
export function computeCenterOfMass(bodies: readonly StabilityBodyState[]): {
  com: Vec3;
  totalMassKg: number;
} {
  let mx = 0, my = 0, mz = 0, total = 0;
  for (const body of bodies) {
    const p = worldPoint(body, body.comOffset ?? body.colliderCenter);
    mx += body.massKg * p[0];
    my += body.massKg * p[1];
    mz += body.massKg * p[2];
    total += body.massKg;
  }
  if (total === 0) return { com: [0, 0, 0], totalMassKg: 0 };
  return { com: [mx / total, my / total, mz / total], totalMassKg: total };
}

/** Andrew's monotone chain. Returns CCW hull without duplicate endpoints. */
export function convexHull2D(points: readonly Point2[]): Point2[] {
  if (points.length < 3) return points.map((p) => [p[0], p[1]] as Point2);
  const sorted = points
    .map((p) => [p[0], p[1]] as Point2)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Point2, a: Point2, b: Point2) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

  const lower: Point2[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point2[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

export function pointInPolygon(point: Point2, polygon: readonly Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0], yi = polygon[i][1];
    const xj = polygon[j][0], yj = polygon[j][1];
    const intersects = yi > point[1] !== yj > point[1]
      && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function distanceToSegment(p: Point2, a: Point2, b: Point2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSq));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Positive when inside the polygon, negative when outside. */
export function signedDistanceToPolygon(point: Point2, polygon: readonly Point2[]): number {
  if (polygon.length === 0) return -Infinity;
  let minDistance = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    minDistance = Math.min(minDistance, distanceToSegment(point, polygon[i], polygon[(i + 1) % polygon.length]));
  }
  return pointInPolygon(point, polygon) ? minDistance : -minDistance;
}

/** Four bottom-face corners of a foot collider, in world XZ coordinates. */
export function footBottomCorners(foot: StabilityBodyState): Point2[] {
  const [hx, hy, hz] = foot.colliderHalfExtents;
  const c = foot.colliderCenter;
  const corners: Point2[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const world = worldPoint(foot, [c[0] + sx * hx, c[1] - hy, c[2] + sz * hz]);
      corners.push([world[0], world[2]]);
    }
  }
  return corners;
}

export function buildSupportPolygon(
  bodies: readonly StabilityBodyState[],
  groundedFeet: readonly ('r_foot' | 'l_foot')[],
): Point2[] {
  const points: Point2[] = [];
  for (const body of bodies) {
    if ((body.id === 'r_foot' || body.id === 'l_foot') && groundedFeet.includes(body.id)) {
      points.push(...footBottomCorners(body));
    }
  }
  return convexHull2D(points);
}

/**
 * Full quasi-static report.
 *
 * NOTE: `relativeScore` is a normalized simulator-only reference value for UI
 * and experiments. It is NOT a real-machine safety certification.
 */
export function analyzeStability(
  bodies: readonly StabilityBodyState[],
  groundedFeet: readonly ('r_foot' | 'l_foot')[],
): StabilityReport {
  const { com, totalMassKg } = computeCenterOfMass(bodies);
  const supportPolygon = buildSupportPolygon(bodies, groundedFeet);
  const comGround: Point2 = [com[0], com[2]];
  const stabilityMarginMeters = signedDistanceToPolygon(comGround, supportPolygon);
  return {
    com,
    comGround,
    supportPolygon,
    stabilityMarginMeters,
    relativeScore: Math.min(1, Math.max(0, 0.5 + stabilityMarginMeters / 0.06)),
    groundedFeet: [...groundedFeet],
    totalMassKg,
    isStable: stabilityMarginMeters > 0 && groundedFeet.length > 0,
  };
}
