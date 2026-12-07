import { describe, expect, it } from 'vitest';
import {
  analyzeStability,
  buildSupportPolygon,
  computeCenterOfMass,
  convexHull2D,
  footBottomCorners,
  pointInPolygon,
  signedDistanceToPolygon,
  type StabilityBodyState,
} from '../src/physics/stability.ts';

function body(
  id: string,
  massKg: number,
  position: [number, number, number],
  center: [number, number, number] = [0, 0, 0],
  halfExtents: [number, number, number] = [0.05, 0.02, 0.08],
): StabilityBodyState {
  return { id, massKg, position, quaternion: [0, 0, 0, 1], colliderCenter: center, colliderHalfExtents: halfExtents };
}

describe('2D convex hull', () => {
  it('returns the four corners of a square in CCW order', () => {
    const hull = convexHull2D([[0, 0], [1, 0], [1, 1], [0, 1], [0.5, 0.5]]);
    expect(hull).toHaveLength(4);
    expect(hull).toEqual([[0, 0], [1, 0], [1, 1], [0, 1]]);
  });

  it('drops collinear points and handles < 3 points', () => {
    expect(convexHull2D([[0, 0], [1, 0], [2, 0]])).toEqual([[0, 0], [2, 0]]);
    expect(convexHull2D([[1, 1], [2, 2]])).toEqual([[1, 1], [2, 2]]);
    expect(convexHull2D([])).toEqual([]);
  });
});

describe('signed distance to polygon', () => {
  const square: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

  it('classifies inside and outside points with opposite signs', () => {
    expect(pointInPolygon([0, 0], square)).toBe(true);
    expect(pointInPolygon([2, 0], square)).toBe(false);
    expect(signedDistanceToPolygon([0, 0], square)).toBeCloseTo(1, 6);
    expect(signedDistanceToPolygon([1.5, 0], square)).toBeCloseTo(-0.5, 6);
    expect(signedDistanceToPolygon([1, 1], square)).toBeCloseTo(0, 6);
  });

  it('returns -Infinity for an empty support polygon', () => {
    expect(signedDistanceToPolygon([0, 0], [])).toBe(-Infinity);
  });
});

describe('mass-weighted CoM and support polygon', () => {
  it('weights the CoM by mass and collider center', () => {
    const { com, totalMassKg } = computeCenterOfMass([
      body('a', 1, [0, 0, 0], [0, 0, 0]),
      body('b', 3, [4, 2, 0], [0, 0, 0]),
    ]);
    expect(totalMassKg).toBe(4);
    expect(com).toEqual([3, 1.5, 0]);
  });

  it('uses each body comOffset instead of the collider center when present', () => {
    const torso = body('torso', 2, [0, 0, 0], [0, 0.3, 0]);
    torso.comOffset = [0, 0.15, -0.05]; // low, rear-mounted battery bay
    const foot = body('r_foot', 2, [0, 0, 0], [0, 0, 0]);
    const { com } = computeCenterOfMass([torso, foot]);
    expect(com[1]).toBeCloseTo(0.075, 6);
    expect(com[2]).toBeCloseTo(-0.025, 6);
  });

  it('builds a single-foot support polygon from the four bottom corners', () => {
    const feet = [body('r_foot', 0.09, [0.2, 0.03, 0.1], [0, -0.03, 0], [0.05, 0.02, 0.08])];
    expect(footBottomCorners(feet[0])).toHaveLength(4);
    const polygon = buildSupportPolygon(feet, ['r_foot']);
    expect(polygon).toHaveLength(4);
    expect(polygon.every(([x, z]) => Math.abs(x - 0.2) <= 0.05 + 1e-9 && Math.abs(z - 0.1) <= 0.08 + 1e-9)).toBe(true);
  });

  it('unions both feet and reports a positive margin at the center', () => {
    const feet = [
      body('r_foot', 0.09, [-0.08, 0.03, 0], [0, -0.03, 0], [0.05, 0.02, 0.08]),
      body('l_foot', 0.09, [0.08, 0.03, 0], [0, -0.03, 0], [0.05, 0.02, 0.08]),
    ];
    const polygon = buildSupportPolygon(feet, ['r_foot', 'l_foot']);
    expect(polygon.length).toBeGreaterThanOrEqual(4);
    const report = analyzeStability(feet, ['r_foot', 'l_foot']);
    expect(report.groundedFeet).toEqual(['r_foot', 'l_foot']);
    expect(report.stabilityMarginMeters).toBeGreaterThan(0);
    expect(report.isStable).toBe(true);
    expect(report.relativeScore).toBeGreaterThan(0.5);
    expect(report.relativeScore).toBeLessThanOrEqual(1);
  });

  it('reports a negative margin when only one foot supports an offset CoM', () => {
    const feet = [
      body('r_foot', 0.09, [-0.08, 0.03, 0], [0, -0.03, 0], [0.02, 0.02, 0.03]),
      body('l_foot', 0.09, [0.08, 0.03, 0], [0, -0.03, 0], [0.02, 0.02, 0.03]),
    ];
    const report = analyzeStability(feet, ['r_foot']);
    expect(report.groundedFeet).toEqual(['r_foot']);
    expect(report.comGround[0]).toBeCloseTo(0, 6);
    expect(report.stabilityMarginMeters).toBeLessThan(0);
    expect(report.isStable).toBe(false);
    expect(report.relativeScore).toBeLessThan(0.5);
  });
});
