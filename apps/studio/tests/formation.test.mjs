import assert from "node:assert/strict";
import test from "node:test";
import { PerspectiveCamera, Vector3 } from "three";
import { frameFormation } from "../src/components/formationCamera.ts";
import {
  buildFormationLayout,
  compileFormationFleetSteps,
  formationCueTargets,
  FORMATION_STAND_POSE,
  makeFormationFleetProgram,
  sampleClipPose,
} from "../src/types/formation.ts";

const wave = {
  id: "official-9",
  name: "挥手",
  source: "official",
  actionId: 9,
  frames: [{ durationMs: 800, pose: [...FORMATION_STAND_POSE] }],
  totalDurationMs: 800,
  safetyTag: "queue-safe",
};
const cue = {
  id: "cue",
  startMs: 0,
  targetGroup: "ALL",
  clipId: wave.id,
  wavePattern: "center-out",
  waveStepMs: 180,
  repeat: 2,
  mirrorRightWing: false,
};
const units = buildFormationLayout(5, "v-shape", 0.62).map((unit, index) => ({
  ...unit,
  linkedRobotId: `robot-${index}`,
}));
const roster = [...units.map((unit, index) => ({
  uid: unit.linkedRobotId,
  ip: `192.0.2.${index + 1}`,
  alias: "Same name",
  groupTag: "ALL",
  model: "Tonybot",
  enabled: true,
})), { uid: "unused", ip: "192.0.2.20", groupTag: "ALL", model: "Tonybot", enabled: true }];

test("编译保留人浪起拍、重复与绑定，不受重复别名或 ALL 名册分组影响", () => {
  const { steps, error } = compileFormationFleetSteps(units, [cue], { [wave.id]: wave }, roster);
  assert.equal(error, undefined);
  assert.deepEqual(steps.map((step) => [step.offsetMs, step.targetUids]), [
    [0, ["robot-0"]],
    [180, ["robot-1", "robot-2"]],
    [360, ["robot-3", "robot-4"]],
    [800, ["robot-0"]],
    [980, ["robot-1", "robot-2"]],
    [1160, ["robot-3", "robot-4"]],
  ]);
  const tcp = makeFormationFleetProgram("tcp", steps, units.length).program;
  assert.deepEqual(tcp.steps.map((step) => [step.actionGroup, step.targetUids]),
    steps.map((step) => [9, step.targetUids]));
  const expected = formationCueTargets(cue, units).filter((entry) => entry.startMs === 180);
  assert.deepEqual(expected.map(({ unit }) => unit.linkedRobotId), steps[1].targetUids);
});

test("缺失和重复绑定、镜像、自定义动作、禁用动作、近距离和重叠均不能编译", () => {
  const compile = (patch = {}, clip = wave, liveUnits = units, liveRoster = roster) =>
    compileFormationFleetSteps(liveUnits, [{ ...cue, ...patch }], { [wave.id]: clip }, liveRoster);
  assert.match(compile({}, wave, units, roster.slice(1)).error, /绑定/);
  assert.match(compile({}, wave, units, roster.map((r) => ({ ...r, ip: roster[0].ip }))).error, /多个机位/);
  assert.match(compile({ mirrorRightWing: true }).error, /镜像/);
  assert.match(compile({}, { ...wave, source: "uploaded", actionId: undefined }).error, /仅可预演/);
  assert.match(compile({}, { ...wave, actionId: 1 }).error, /仅可预演/);
  const closeUnits = [{ ...units[0], x: units[1].x, z: units[1].z }, ...units.slice(1)];
  assert.match(compile({}, wave, closeUnits).error, /48 cm/);
  assert.match(compileFormationFleetSteps(units, [cue, { ...cue, id: "overlap", startMs: 10 }],
    { [wave.id]: wave }, roster).error, /重叠/);
});

test("重复播放从上一轮末姿态继续插值", () => {
  const lastPose = [...FORMATION_STAND_POSE];
  lastPose[0] += 100;
  const frames = [{ durationMs: 200, pose: [...FORMATION_STAND_POSE] }, { durationMs: 200, pose: lastPose }];
  assert.equal(sampleClipPose(frames, 400, 2)[0], lastPose[0]);
  assert.equal(sampleClipPose(frames, 500, 2)[0], lastPose[0] - 50);
});

test("镜头按机位包围范围居中，宽阵型和环绕都留在面板之间", () => {
  const shifted = buildFormationLayout(10, "line", 0.82).map(({ x, z }) => ({ x: x + 0.4, z: z - 0.7 }));
  const width = 1280;
  const height = 744;
  const insets = { left: 312, right: 330, top: 66, bottom: 136 };
  const camera = new PerspectiveCamera(40, width / height, 0.05, 120);
  for (const preset of ["hero45", "front", "overhead", "low", "orbit"]) {
    const frame = frameFormation(shifted, preset, width, height, camera.fov, insets, false);
    assert.ok(Math.abs(frame.target.x - 0.4) < 1e-6);
    assert.equal(frame.target.z, -0.7);
    camera.setViewOffset(width, height, frame.offsetX, frame.offsetY, width, height);
    for (const angle of preset === "orbit" ? [0, Math.PI / 2, Math.PI, Math.PI * 1.5] : [0]) {
      camera.position.copy(frame.position).sub(frame.target)
        .applyAxisAngle(new Vector3(0, 1, 0), angle).add(frame.target);
      camera.lookAt(frame.target);
      camera.updateMatrixWorld();
      const center = frame.target.clone().project(camera);
      assert.ok(Math.abs((center.x + 1) * width / 2 - (insets.left + width - insets.right) / 2) < 1e-6);
      for (const { x, z } of shifted) {
        for (const y of [0, 0.5]) {
          const point = new Vector3(x, y, z).project(camera);
          const screenX = (point.x + 1) * width / 2;
          const screenY = (1 - point.y) * height / 2;
          assert.ok(screenX >= insets.left && screenX <= width - insets.right, preset);
          assert.ok(screenY >= insets.top && screenY <= height - insets.bottom, preset);
        }
      }
    }
  }
});
