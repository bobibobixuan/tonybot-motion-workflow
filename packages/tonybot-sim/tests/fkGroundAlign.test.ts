import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PHYSICS_CONFIG, VISUAL_SIGN_BY_JOINT, poseToJointAngles } from '../src/config.ts';
import {
  computeSupportFootAlignment,
  quaternionFromUnitVectors,
  type FootGroundState,
} from '../src/render/fkGroundAlign.ts';
import type { AxisLetter, Pose, Vec3 } from '../src/types.ts';

const ACTIONS_DIR = path.resolve(import.meta.dirname, '../../../data/official-actions/actions');
const AXIS: Record<AxisLetter, THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

/**
 * Headless FK chain. All GLB rest rotations are identity, so each servo node's
 * world quaternion is simply the parent's times the local hinge rotation.
 */
function fkWorldQuaternions(pose: Pose): Map<string, THREE.Quaternion> {
  const angles = poseToJointAngles(pose);
  const world = new Map<string, THREE.Quaternion>([['torso', new THREE.Quaternion()]]);
  const visit = (bodyId: string): void => {
    for (const def of DEFAULT_PHYSICS_CONFIG.joints) {
      if (def.bodyA !== bodyId) continue;
      const local = new THREE.Quaternion().setFromAxisAngle(
        AXIS[def.axis],
        angles[def.joint] * VISUAL_SIGN_BY_JOINT[def.joint],
      );
      world.set(def.bodyB, world.get(bodyId)!.clone().multiply(local));
      visit(def.bodyB);
    }
  };
  visit('torso');
  return world;
}

function footState(world: Map<string, THREE.Quaternion>, id: 'r_foot' | 'l_foot'): FootGroundState {
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(world.get(id)!);
  return { minY: 0, up: [up.x, up.y, up.z] };
}

describe('support-foot FK ground alignment', () => {
  it('bows 10号鞠躬 frame 3: both soles land flat (< 2°) and the torso leans ~20°', () => {
    const file = fs.readdirSync(ACTIONS_DIR).find((name) => /^action-10-/.test(name));
    expect(file).toBeDefined();
    const action = JSON.parse(fs.readFileSync(path.join(ACTIONS_DIR, file!), 'utf8')) as {
      frames: { pose: number[] }[];
    };
    const world = fkWorldQuaternions(action.frames[3].pose);
    const alignment = computeSupportFootAlignment(
      footState(world, 'r_foot'), footState(world, 'l_foot'),
    );

    expect(alignment.dualSupport).toBe(true);
    expect(alignment.supportFoot).toBe('both');

    const q = new THREE.Quaternion(...alignment.quaternion);
    const upAngle = (quaternion: THREE.Quaternion) => THREE.MathUtils.radToDeg(
      new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion).angleTo(new THREE.Vector3(0, 1, 0)),
    );
    const alignedSupport = new THREE.Vector3(...alignment.supportUp).applyQuaternion(q);
    expect(THREE.MathUtils.radToDeg(alignedSupport.angleTo(new THREE.Vector3(0, 1, 0)))).toBeLessThan(0.01);
    for (const id of ['r_foot', 'l_foot'] as const) {
      const aligned = new THREE.Quaternion().copy(world.get(id)!).premultiply(q);
      expect(upAngle(aligned)).toBeLessThan(2);
    }

    // The pelvis inherits the support-foot tilt: a real forward bow, not a
    // torso-locked pose that merely bends the legs.
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const pitchDeg = THREE.MathUtils.radToDeg(Math.asin(-forward.y));
    expect(pitchDeg).toBeGreaterThan(15);
    expect(pitchDeg).toBeLessThan(30);
  });

  it('aligns 17号大鹏展翅 frame 4 onto the flat left foot with lateral side-lean (ankle-roll)', () => {
    const file = fs.readdirSync(ACTIONS_DIR).find((name) => /^action-17-/.test(name));
    expect(file).toBeDefined();
    const action = JSON.parse(fs.readFileSync(path.join(ACTIONS_DIR, file!), 'utf8')) as {
      frames: { pose: number[] }[];
    };
    const world = fkWorldQuaternions(action.frames[4].pose);
    // In frame 4, the right leg is raised cleanly above the left support foot.
    const rState = { ...footState(world, 'r_foot'), minY: 1.5 };
    const lState = { ...footState(world, 'l_foot'), minY: 0 };
    const alignment = computeSupportFootAlignment(rState, lState);
    expect(alignment.dualSupport).toBe(false);
    expect(alignment.supportFoot).toBe('l_foot');

    const q = new THREE.Quaternion(...alignment.quaternion);
    const alignedLeft = new THREE.Quaternion().copy(world.get('l_foot')!).premultiply(q);
    const leftUpAngle = THREE.MathUtils.radToDeg(
      new THREE.Vector3(0, 1, 0).applyQuaternion(alignedLeft).angleTo(new THREE.Vector3(0, 1, 0)),
    );
    expect(leftUpAngle).toBeLessThan(0.5);

    // Ankle-roll (ID9=556) produces real torso side-lean over the left foot.
    const rightAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    const rollDeg = THREE.MathUtils.radToDeg(Math.asin(rightAxis.y));
    expect(rollDeg).toBeLessThan(-10);
  });

  it('uses only the lower foot when the soles are far apart', () => {
    const right: FootGroundState = { minY: 1.2, up: [0, 0, 1] };
    const left: FootGroundState = { minY: 0.1, up: [1, 0, 0] };
    const alignment = computeSupportFootAlignment(right, left);
    expect(alignment.dualSupport).toBe(false);
    expect(alignment.supportFoot).toBe('l_foot');
    expect(alignment.supportUp).toEqual([1, 0, 0]);

    const coHeight = computeSupportFootAlignment(
      { minY: 0.1, up: [0, 0, 1] }, { minY: 0.2, up: [1, 0, 0] },
    );
    expect(coHeight.dualSupport).toBe(true);
    expect(coHeight.supportUp[0]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(coHeight.supportUp[2]).toBeCloseTo(Math.SQRT1_2, 6);
  });

  it('shortest-arc alignment introduces no extra yaw', () => {
    const from: Vec3 = [0, Math.cos(0.3), Math.sin(0.3)]; // pitched forward 17°
    const q = quaternionFromUnitVectors(from);
    const rotated = new THREE.Vector3(...from).applyQuaternion(new THREE.Quaternion(...q));
    expect(rotated.y).toBeCloseTo(1, 6);
    expect(rotated.x).toBeCloseTo(0, 6);
    expect(rotated.z).toBeCloseTo(0, 6);
  });
});
