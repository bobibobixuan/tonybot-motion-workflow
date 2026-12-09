#!/usr/bin/env node
/**
 * Headless Rapier3D physics verifier & ACT-40 .rob compiler for Tonybot actions.
 *
 * Usage (from repository root `tonybot/`):
 *   node .agents/skills/tonybot-action-dev/scripts/sim-action.mjs <input.json|input.rob> [options]
 *
 * Options:
 *   --floor           Disable cutMotorsOnFall (for push-ups, sit-ups, floor recovery)
 *   --out <path.rob>  Compile frames into a valid ACT-40 .rob binary
 *   --trace           Print per-frame physics telemetry summary
 *   --json            Emit machine-readable JSON report to stdout
 *   --speed <num>     Playback speed multiplier (default 1)
 *   --loops <num>     Number of consecutive cycles to simulate (default 1)
 *   --settle <sec>    Extra post-action settle duration in seconds (default 0.6)
 *   --strict-hardware Fail if any frame exceeds official aluminum-bracket envelope
 *   --gentle          Enforce low-wear / clever-motion effort audit (low servo strain, low shock, 0 clip, 0 end-stop bang)
 *   --max-clip <mm>   Max allowed non-adjacent OBB self-collision depth in mm (default 4.0)
 *   --allow-head-impact Allow critical head/neck inverted ground-impact (ONLY for head-removed mat experiments)
 *   --sim2real        Run 6-case Sim-to-Real domain-randomization stress matrix:
 *                     loop_2x, low_friction_0.45, soft_servo_80pct,
 *                     slow_0.75x, fast_1.2x, slope_1.5deg
 *                     (keep in sync with the `matrix` array near line 369)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkHardwareEnvelope } from './pose-kit.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../../../..');
const SIM_ROOT = path.join(REPO_ROOT, 'packages/tonybot-sim');

function parseArgs(argv) {
  const opts = {
    input: null,
    floor: false,
    out: null,
    trace: false,
    json: false,
    speed: 1,
    loops: 1,
    settle: 0.6,
    strictHardware: false,
    gentle: false,
    maxClipMm: 4.0,
    allowHeadImpact: false,
    sim2real: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--floor') opts.floor = true;
    else if (arg === '--trace') opts.trace = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--strict-hardware') opts.strictHardware = true;
    else if (arg === '--gentle') opts.gentle = true;
    else if (arg === '--max-clip') opts.maxClipMm = Number(argv[++i]);
    else if (arg === '--allow-head-impact') opts.allowHeadImpact = true;
    else if (arg === '--sim2real') opts.sim2real = true;
    else if (arg === '--out') opts.out = argv[++i];
    else if (arg === '--speed') opts.speed = Number(argv[++i]);
    else if (arg === '--loops') opts.loops = Math.max(1, Math.round(Number(argv[++i])));
    else if (arg === '--settle') opts.settle = Number(argv[++i]);
    else if (!arg.startsWith('--') && !opts.input) opts.input = arg;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!opts.input) {
    throw new Error('Usage: sim-action.mjs <input.json|input.rob> [--floor] [--out file.rob] [--trace] [--json]');
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const inputPath = path.resolve(opts.input);

  const viteEntry = pathToFileURL(path.join(SIM_ROOT, 'node_modules/vite/dist/node/index.js')).href;
  const { createServer } = await import(viteEntry);
  const server = await createServer({
    root: SIM_ROOT,
    server: { middlewareMode: true },
    logLevel: 'error',
    optimizeDeps: { noDiscovery: true },
  });

  try {
    const configMod = await server.ssrLoadModule('/src/config.ts');
    const robMod = await server.ssrLoadModule('/src/robParser.ts');
    const timelineMod = await server.ssrLoadModule('/src/timeline.ts');
    const engineMod = await server.ssrLoadModule('/src/physics/rapierEngine.ts');

    const { STAND_POSE, SERVO_LAYOUT, poseToJointAngles, VISUAL_SIGN_BY_JOINT } = configMod;
    const { parseRobFile, buildRobBytes } = robMod;
    const { PoseTimeline } = timelineMod;
    const { TonybotPhysicsEngine, FIXED_DT } = engineMod;

    // 1. Load frames from .rob or .json
    let name = path.basename(inputPath);
    let frames;
    let isFloor = opts.floor;
    if (inputPath.toLowerCase().endsWith('.rob')) {
      const parsed = parseRobFile(fs.readFileSync(inputPath));
      frames = parsed.frames.map((f) => ({ duration: f.durationMs ?? f.duration, pose: [...f.pose] }));
    } else {
      const raw = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
      name = raw.name ?? name;
      if (raw.mode === 'floor' || raw.category === 'floor') isFloor = true;
      if (!Array.isArray(raw.frames) || raw.frames.length === 0) {
        throw new Error('JSON must contain a non-empty `frames` array');
      }
      frames = raw.frames.map((f, idx) => {
        const dur = Number(f.durationMs ?? f.duration);
        if (!Number.isFinite(dur) || dur <= 0) throw new Error(`Invalid duration at frame ${idx}`);
        if (!Array.isArray(f.pose) || f.pose.length !== 16) {
          throw new Error(`Frame ${idx} pose must have exactly 16 numbers`);
        }
        return { duration: Math.round(dur), pose: f.pose.map((v) => Math.round(Number(v))) };
      });
    }

    // 2. Static kinematic & envelope pre-checks
    const warnings = [];
    const staticErrors = [];
    let maxRateRatio = 0;
    let maxFrameL1 = 0;
    let endstopHits = 0;
    if (frames.length > 510) staticErrors.push(`Frame count ${frames.length} exceeds ACT-40 limit 510`);

    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      if (f.duration < 80) warnings.push(`f${i}: duration ${f.duration}ms < 80ms minimum dynamic frame`);
      const angles = poseToJointAngles(f.pose);
      let frameL1 = 0;
      for (const servo of SERVO_LAYOUT) {
        const rawVal = f.pose[servo.channel];
        if (rawVal <= 20 || rawVal >= 980) endstopHits++;
        if (rawVal < 0 || rawVal > 1000) {
          staticErrors.push(`f${i} ID${servo.id} (${servo.joint}): raw ${rawVal} outside [0, 1000]`);
        }
        const motorRad = angles[servo.joint] * VISUAL_SIGN_BY_JOINT[servo.joint];
        if (motorRad < servo.limitsRad[0] - 1e-4 || motorRad > servo.limitsRad[1] + 1e-4) {
          staticErrors.push(
            `f${i} ID${servo.id} (${servo.joint}): motor ${(motorRad * 180 / Math.PI).toFixed(1)}° exceeds limit ` +
            `[${(servo.limitsRad[0] * 180 / Math.PI).toFixed(0)}°, ${(servo.limitsRad[1] * 180 / Math.PI).toFixed(0)}°]`
          );
        }
        const prevPose = i === 0 ? STAND_POSE : frames[i - 1].pose;
        const delta = Math.abs(rawVal - prevPose[servo.channel]);
        frameL1 += delta;
        const rateLimit = servo.group.includes('arm') ? 1.74 : 1.24; // counts/ms rated no-load
        if (f.duration > 0) {
          const ratio = (delta / f.duration) / rateLimit;
          if (ratio > maxRateRatio) maxRateRatio = ratio;
        }
        if (f.duration > 0 && delta / f.duration > rateLimit) {
          warnings.push(
            `f${i} ID${servo.id} (${servo.joint}): Δ${delta} in ${f.duration}ms ` +
            `(${(delta / f.duration).toFixed(2)} counts/ms > rated ${rateLimit})`
          );
        }
      }
      if (frameL1 > maxFrameL1) maxFrameL1 = frameL1;
    }

    // Hardware bracket envelope check (learned from 86 official actions / 2960 frames)
    const hwCheck = checkHardwareEnvelope(frames);
    for (const v of hwCheck.rangeViolations) {
      const msg = `f${v.frame} ID${v.id} (${v.joint}): raw ${v.value} outside hardware envelope [${v.min}, ${v.max}]`;
      if (opts.strictHardware) staticErrors.push(msg);
      else warnings.push(msg);
    }
    for (const v of hwCheck.deltaViolations) {
      const msg = `f${v.frame} ID${v.id} (${v.joint}): Δ${v.delta} exceeds hardware maxDelta ${v.maxDelta}`;
      if (opts.strictHardware) staticErrors.push(msg);
      else warnings.push(msg);
    }

    // 3. Headless Rapier3D physics simulation helper
    async function runSimulation({ loops, speed, settle, patch = {}, recordTrace = false }) {
      const engine = await TonybotPhysicsEngine.create({
        ...patch,
        fallDetection: {
          maxTiltDeg: 48,
          minTorsoHeightMeters: 0.14,
          cutMotorsOnFall: !isFloor,
          ...(patch.fallDetection ?? {}),
        },
      });
      const frameTrace = [];
      try {
        engine.setTargetPose(STAND_POSE);
        for (let i = 0; i < Math.round(0.5 / FIXED_DT); i++) engine.step(FIXED_DT);

        const timeline = new PoseTimeline(frames, {
          loop: loops > 1,
          speed,
          initialPose: STAND_POSE,
        });
        const cycleSeconds = timeline.durationSeconds / speed;
        const runSeconds = cycleSeconds * loops;
        const totalSteps = Math.ceil((runSeconds + settle) / FIXED_DT);

        const frameEnds = [];
        let acc = 0;
        for (const f of frames) { acc += (f.duration / 1000) / speed; frameEnds.push(acc); }
        let nextFrameIdx = 0;

        let maxTiltDeg = 0;
        let maxPitchDeg = -Infinity;
        let minPitchDeg = Infinity;
        let maxRollDeg = -Infinity;
        let minRollDeg = Infinity;
        let minMarginMm = Infinity;
        let maxComYCm = 0;
        let maxSpeedCmS = 0;
        let peakComAccelG = 0;
        let airborneSeconds = 0;
        let singleFootSeconds = 0;
        let leftFootOnlySeconds = 0;
        let rightFootOnlySeconds = 0;
        let maxFootLiftCm = 0;
        let startComXZ = null;
        let everFallen = false;
        let firstFallTime = null;
        let firstFallFrame = null;
        let firstFallDetail = null;
        let maxSelfCollisionMm = 0;
        let selfCollisionSteps = 0;
        let worstSelfCollision = null;
        const selfCollisionPairs = new Map();
        let minHeadCrownCm = Infinity;
        let headGroundContactSec = 0;
        let headInvertedLoadSec = 0;
        let peakHeadImpactMps = 0;
        let peakHeadDownwardMps = 0;
        let headHazardLevel = 'safe';
        let worstHeadHazard = null;
        let maxJointError = { servoId: 1, joint: 'r_ankle_roll', errorDeg: 0, time: 0 };

        for (let step = 0; step < totalSteps; step++) {
          const t = step * FIXED_DT;
          const pose = t <= runSeconds ? timeline.update(FIXED_DT) : frames[frames.length - 1].pose;
          engine.setTargetPose(pose);
          const tel = engine.step(FIXED_DT);
          if (!startComXZ) startComXZ = [tel.stability.com[0], tel.stability.com[2]];

          maxTiltDeg = Math.max(maxTiltDeg, tel.torsoTiltDeg);
          maxPitchDeg = Math.max(maxPitchDeg, tel.torsoPitchDeg);
          minPitchDeg = Math.min(minPitchDeg, tel.torsoPitchDeg);
          maxRollDeg = Math.max(maxRollDeg, tel.torsoRollDeg);
          minRollDeg = Math.min(minRollDeg, tel.torsoRollDeg);
          minMarginMm = Math.min(minMarginMm, tel.stability.stabilityMarginMeters * 1000);
          maxComYCm = Math.max(maxComYCm, tel.stability.com[1] * 100);
          maxSpeedCmS = Math.max(maxSpeedCmS, Math.hypot(...tel.comVelocity) * 100);
          if (tel.comAcceleration) {
            const accelG = Math.hypot(...tel.comAcceleration) / 9.81;
            if (accelG > peakComAccelG) peakComAccelG = accelG;
          }
          if (tel.feetGrounded.length === 0) airborneSeconds += FIXED_DT;
          else if (tel.feetGrounded.length === 1) {
            singleFootSeconds += FIXED_DT;
            if (tel.feetGrounded[0] === 'l_foot') leftFootOnlySeconds += FIXED_DT;
            else if (tel.feetGrounded[0] === 'r_foot') rightFootOnlySeconds += FIXED_DT;
            const bts = engine.getBodyTransforms();
            const rf = bts.find((b) => b.id === 'r_foot');
            const lf = bts.find((b) => b.id === 'l_foot');
            if (rf && lf) {
              maxFootLiftCm = Math.max(maxFootLiftCm, Math.abs(rf.position[1] - lf.position[1]) * 100);
            }
          }
          if (tel.fallen && !everFallen) {
            everFallen = true;
            firstFallTime = Number(t.toFixed(2));
            firstFallFrame = timeline.currentFrameIndex;
            const dir = Math.abs(tel.torsoPitchDeg) >= Math.abs(tel.torsoRollDeg)
              ? (tel.torsoPitchDeg > 0 ? 'forward_pitch' : 'backward_pitch')
              : (tel.torsoRollDeg > 0 ? 'right_roll' : 'left_roll');
            firstFallDetail = {
              direction: dir,
              pitchDeg: Number(tel.torsoPitchDeg.toFixed(1)),
              rollDeg: Number(tel.torsoRollDeg.toFixed(1)),
              comCm: tel.stability.com.map((v) => Number((v * 100).toFixed(1))),
              marginMm: Number((tel.stability.stabilityMarginMeters * 1000).toFixed(1)),
              feet: tel.feetGrounded,
            };
          }
          if (Math.abs(tel.maxJointError.errorDeg) > Math.abs(maxJointError.errorDeg)) {
            maxJointError = {
              ...tel.maxJointError,
              errorDeg: Number(tel.maxJointError.errorDeg.toFixed(1)),
              time: Number(t.toFixed(2)),
            };
          }
          if (tel.selfCollisions && tel.selfCollisions.length > 0) {
            let stepSevere = false;
            for (const h of tel.selfCollisions) {
              const mm = h.penetrationMeters * 1000;
              if (mm > opts.maxClipMm) stepSevere = true;
              const key = `${h.bodyA}<->${h.bodyB}`;
              if (mm > (selfCollisionPairs.get(key) ?? 0)) selfCollisionPairs.set(key, mm);
              if (mm > maxSelfCollisionMm) {
                maxSelfCollisionMm = mm;
                worstSelfCollision = {
                  pair: key,
                  mm: Number(mm.toFixed(1)),
                  frame: timeline.currentFrameIndex,
                  time: Number(t.toFixed(2)),
                };
              }
            }
            if (stepSevere) selfCollisionSteps++;
          }
          if (tel.headHazard) {
            const hh = tel.headHazard;
            const crownCm = hh.crownHeightMeters * 100;
            if (crownCm < minHeadCrownCm) minHeadCrownCm = crownCm;
            if (hh.groundContact) headGroundContactSec += FIXED_DT;
            if (hh.inverted && hh.crownHeightMeters <= 0.045) headInvertedLoadSec += FIXED_DT;
            if (hh.impactSpeedMps > peakHeadImpactMps) peakHeadImpactMps = hh.impactSpeedMps;
            if (hh.downwardSpeedMps > peakHeadDownwardMps) peakHeadDownwardMps = hh.downwardSpeedMps;
            const rank = (lvl) => (lvl === 'critical' ? 2 : lvl === 'warning' ? 1 : 0);
            if (rank(hh.riskLevel) > rank(headHazardLevel)) {
              headHazardLevel = hh.riskLevel;
            }
            if (
              hh.riskLevel !== 'safe' &&
              (!worstHeadHazard ||
                rank(hh.riskLevel) > rank(worstHeadHazard.riskLevel) ||
                crownCm < worstHeadHazard.crownCm)
            ) {
              worstHeadHazard = {
                riskLevel: hh.riskLevel,
                frame: timeline.currentFrameIndex,
                time: Number(t.toFixed(2)),
                crownCm: Number(crownCm.toFixed(1)),
                tiltDeg: Number(tel.torsoTiltDeg.toFixed(1)),
                impactMps: Number(hh.impactSpeedMps.toFixed(2)),
                inverted: hh.inverted,
              };
            }
          }

          if (recordTrace && nextFrameIdx < frameEnds.length && t >= frameEnds[nextFrameIdx] - 1e-6) {
            const i = nextFrameIdx++;
            frameTrace.push({
              frame: i,
              timeSec: Number(t.toFixed(2)),
              pitchDeg: Number(tel.torsoPitchDeg.toFixed(1)),
              rollDeg: Number(tel.torsoRollDeg.toFixed(1)),
              tiltDeg: Number(tel.torsoTiltDeg.toFixed(1)),
              torsoHCm: Number((tel.torsoHeightMeters * 100).toFixed(1)),
              comCm: tel.stability.com.map((v) => Number((v * 100).toFixed(1))),
              marginMm: Number((tel.stability.stabilityMarginMeters * 1000).toFixed(1)),
              feet: tel.feetGrounded,
              fallen: tel.fallen,
            });
          }
        }

        const end = engine.getTelemetry();
        const finite = engine.getBodyTransforms().every(
          (b) => b.position.every(Number.isFinite) && b.quaternion.every(Number.isFinite),
        );
        const selfCollisionOk = maxSelfCollisionMm <= opts.maxClipMm;
        const headHazardOk = opts.allowHeadImpact || headHazardLevel !== 'critical';
        const peakJointErrAbs = Math.abs(maxJointError.errorDeg);
        const gentleReasons = [];
        if (peakJointErrAbs > 12.0) gentleReasons.push(`jointStrain ${peakJointErrAbs.toFixed(1)}° > 12°`);
        if (maxRateRatio > 0.65) gentleReasons.push(`rateRatio ${(maxRateRatio * 100).toFixed(0)}% > 65%`);
        if (endstopHits > 0) gentleReasons.push(`endstopHits=${endstopHits}`);
        if (peakComAccelG > 0.85) gentleReasons.push(`shock ${peakComAccelG.toFixed(2)}g > 0.85g`);
        if (maxSelfCollisionMm > 0.5) gentleReasons.push(`clip ${maxSelfCollisionMm.toFixed(1)}mm > 0.5mm`);
        if (headHazardLevel !== 'safe') gentleReasons.push(`headHazard=${headHazardLevel}`);
        if (!isFloor && minMarginMm < 12.0) gentleReasons.push(`minMargin ${minMarginMm.toFixed(1)}mm < 12mm`);
        const gentleOk = gentleReasons.length === 0;
        const effortGrade = gentleOk
          ? 'GENTLE'
          : (peakJointErrAbs <= 16.0 && headHazardLevel !== 'critical' && peakComAccelG <= 1.5)
            ? 'MODERATE'
            : 'HEAVY';

        const passed = finite
          && staticErrors.length === 0
          && selfCollisionOk
          && headHazardOk
          && (!opts.gentle || gentleOk)
          && !end.fallen
          && end.feetGrounded.length === 2
          && end.torsoTiltDeg < 10
          && (isFloor || !everFallen);

        return {
          passed,
          finite,
          frameTrace,
          metrics: {
            maxTiltDeg: Number(maxTiltDeg.toFixed(1)),
            pitchRangeDeg: [Number(minPitchDeg.toFixed(1)), Number(maxPitchDeg.toFixed(1))],
            rollRangeDeg: [Number(minRollDeg.toFixed(1)), Number(maxRollDeg.toFixed(1))],
            endTiltDeg: Number(end.torsoTiltDeg.toFixed(1)),
            endPitchDeg: Number(end.torsoPitchDeg.toFixed(1)),
            endDriftCm: startComXZ
              ? Number((Math.hypot(end.stability.com[0] - startComXZ[0], end.stability.com[2] - startComXZ[1]) * 100).toFixed(1))
              : 0,
            endFeet: end.feetGrounded,
            endFallen: end.fallen,
            everFallen,
            firstFallTime,
            firstFallFrame,
            firstFallDetail,
            minMarginMm: Number(minMarginMm.toFixed(1)),
            maxComYCm: Number(maxComYCm.toFixed(1)),
            maxComSpeedCmS: Number(maxSpeedCmS.toFixed(1)),
            peakComAccelG: Number(peakComAccelG.toFixed(2)),
            maxRateRatio: Number(maxRateRatio.toFixed(2)),
            maxFrameL1,
            endstopHits,
            effortGrade,
            gentleOk,
            gentleReasons,
            airborneSeconds: Number(airborneSeconds.toFixed(2)),
            singleFootSeconds: Number(singleFootSeconds.toFixed(2)),
            leftFootOnlySeconds: Number(leftFootOnlySeconds.toFixed(2)),
            rightFootOnlySeconds: Number(rightFootOnlySeconds.toFixed(2)),
            maxFootLiftCm: Number(maxFootLiftCm.toFixed(1)),
            maxSelfCollisionMm: Number(maxSelfCollisionMm.toFixed(1)),
            selfCollisionOk,
            selfCollisionSteps,
            worstSelfCollision,
            selfCollisionSummary: [...selfCollisionPairs.entries()]
              .filter(([, mm]) => mm > opts.maxClipMm)
              .sort((a, b) => b[1] - a[1])
              .slice(0, 6)
              .map(([pair, mm]) => `${pair}(${mm.toFixed(1)}mm)`),
            hardwareEnvelopeOk: hwCheck.ok,
            headHazardLevel,
            headHazardOk,
            minHeadCrownCm: Number((Number.isFinite(minHeadCrownCm) ? minHeadCrownCm : 0).toFixed(1)),
            headGroundContactSec: Number(headGroundContactSec.toFixed(2)),
            headInvertedLoadSec: Number(headInvertedLoadSec.toFixed(2)),
            peakHeadImpactMps: Number(peakHeadImpactMps.toFixed(2)),
            peakHeadDownwardMps: Number(peakHeadDownwardMps.toFixed(2)),
            worstHeadHazard,
            maxJointError,
          },
        };
      } finally {
        engine.dispose();
      }
    }

    const baseRun = await runSimulation({
      loops: opts.loops,
      speed: opts.speed,
      settle: opts.settle,
      recordTrace: opts.trace,
    });
    const frameTrace = baseRun.frameTrace;

    let sim2realResults = null;
    if (opts.sim2real) {
      const matrix = [
        { id: 'loop_2x',           loops: 2, speed: 1.0,  settle: 0.6, patch: {} },
        { id: 'low_friction_0.45', loops: 1, speed: 1.0,  settle: 0.6, patch: { ground: { friction: 0.45 } } },
        { id: 'soft_servo_80pct',  loops: 1, speed: 1.0,  settle: 0.6, patch: { stiffnessScale: 0.80, dampingScale: 0.85 } },
        { id: 'slow_0.75x',        loops: 1, speed: 0.75, settle: 0.6, patch: {} },
        { id: 'fast_1.2x',         loops: 1, speed: 1.2,  settle: 0.6, patch: {} },
        { id: 'slope_1.5deg',      loops: 1, speed: 1.0,  settle: 0.6, patch: { gravity: [0.26, -9.81, 0.26] } },
      ];
      sim2realResults = [];
      for (const c of matrix) {
        const res = await runSimulation(c);
        sim2realResults.push({
          id: c.id,
          passed: res.passed,
          minMarginMm: res.metrics.minMarginMm,
          maxTiltDeg: res.metrics.maxTiltDeg,
          endDriftCm: res.metrics.endDriftCm,
          singleFootSeconds: res.metrics.singleFootSeconds,
          firstFallDetail: res.metrics.firstFallDetail,
        });
      }
    }

    const allSim2RealPassed = !sim2realResults || sim2realResults.every((r) => r.passed);
    const summary = {
      name,
      mode: isFloor ? 'floor' : 'upright',
      frameCount: frames.length,
      totalDurationMs: frames.reduce((s, f) => s + f.duration, 0),
      passed: baseRun.passed && allSim2RealPassed,
      finite: baseRun.finite,
      staticErrors,
      warnings,
      metrics: baseRun.metrics,
      ...(sim2realResults ? { sim2real: sim2realResults } : {}),
      ...(opts.trace ? { trace: frameTrace } : {}),
    };

    // 4. Optional ACT-40 .rob binary output
    if (opts.out) {
      const outPath = path.resolve(opts.out);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      const bytes = buildRobBytes(frames);
      fs.writeFileSync(outPath, bytes);
      summary.outputRob = outPath;
      summary.outputBytes = bytes.length;
    }

    if (opts.json) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      const m = summary.metrics;
      console.log(`[${summary.passed ? 'PASS' : 'FAIL'}] ${summary.name} (${summary.mode}, ${summary.frameCount}f, ${summary.totalDurationMs}ms)`);
      console.log(`  endTilt=${m.endTiltDeg}° endPitch=${m.endPitchDeg}° endDrift=${m.endDriftCm}cm endFeet=[${m.endFeet.join(',')}] endFallen=${m.endFallen}`);
      console.log(`  maxTilt=${m.maxTiltDeg}° pitch=[${m.pitchRangeDeg[0]}°, ${m.pitchRangeDeg[1]}°] roll=[${m.rollRangeDeg[0]}°, ${m.rollRangeDeg[1]}°] minMargin=${m.minMarginMm}mm`);
      console.log(`  maxComY=${m.maxComYCm}cm maxSpeed=${m.maxComSpeedCmS}cm/s singleFoot=${m.singleFootSeconds}s (L=${m.leftFootOnlySeconds}s R=${m.rightFootOnlySeconds}s, lift=${m.maxFootLiftCm}cm) airborne=${m.airborneSeconds}s hwOk=${m.hardwareEnvelopeOk}`);
      console.log(`  selfCollision=${m.maxSelfCollisionMm}mm (ok=${m.selfCollisionOk}${m.worstSelfCollision ? `, worst=${m.worstSelfCollision.pair}@f${m.worstSelfCollision.frame}(${m.worstSelfCollision.time}s)` : ''}) maxJointError=ID${m.maxJointError.servoId}(${m.maxJointError.joint}) ${m.maxJointError.errorDeg}° @${m.maxJointError.time}s`);
      if (m.selfCollisionSummary && m.selfCollisionSummary.length > 0) {
        console.log(`  CLIPPING PAIRS (>${opts.maxClipMm}mm): ${m.selfCollisionSummary.join(', ')}`);
      }
      console.log(
        `  headHazard=${m.headHazardLevel} (ok=${m.headHazardOk}, minCrown=${m.minHeadCrownCm}cm, ` +
        `contact=${m.headGroundContactSec}s, invertedLoad=${m.headInvertedLoadSec}s, peakImpact=${m.peakHeadImpactMps}m/s` +
        `${m.worstHeadHazard ? `, worst=@f${m.worstHeadHazard.frame}(${m.worstHeadHazard.time}s,tilt=${m.worstHeadHazard.tiltDeg}°)` : ''})`
      );
      console.log(
        `  effortAudit=${m.effortGrade} (gentleOk=${m.gentleOk}, rate=${Math.round(m.maxRateRatio * 100)}%, ` +
        `shock=${m.peakComAccelG}g, maxL1=${m.maxFrameL1}, endstopHits=${m.endstopHits}` +
        `${m.gentleReasons.length ? `, notes=${m.gentleReasons.join('; ')}` : ''})`
      );
      if (m.headHazardLevel === 'critical') {
        console.log(
          '  HEAD/NECK IMPACT HAZARD: Torso inverted / head-crown ground impact detected! ' +
          'Real-hardware tests confirmed somersault/inverted head load damages Tonybot head/neck rotation motor. ' +
          'Do NOT run on real hardware with head installed (use --allow-head-impact only for head-removed mat trials).'
        );
      } else if (m.headHazardLevel === 'warning') {
        console.log(
          '  HEAD/NECK CLEARANCE WARNING: Low head-crown clearance during ground phase — use soft protective mat on real hardware.'
        );
      }
      if (m.everFallen) {
        const d = m.firstFallDetail;
        console.log(
          `  firstFall=@${m.firstFallTime}s (f${m.firstFallFrame}) dir=${d.direction} ` +
          `P=${d.pitchDeg}° R=${d.rollDeg}° com=[${d.comCm.join(',')}]cm margin=${d.marginMm}mm feet=[${d.feet.join(',')}]`
        );
      }
      if (summary.staticErrors.length) {
        console.log('  STATIC ERRORS:');
        for (const err of summary.staticErrors) console.log(`    - ${err}`);
      }
      if (summary.warnings.length) {
        console.log(`  WARNINGS (${summary.warnings.length}):`);
        for (const w of summary.warnings.slice(0, 8)) console.log(`    - ${w}`);
        if (summary.warnings.length > 8) console.log(`    ... +${summary.warnings.length - 8} more`);
      }
      if (summary.sim2real) {
        const okCount = summary.sim2real.filter((r) => r.passed).length;
        console.log(`  SIM2REAL MATRIX (${okCount}/${summary.sim2real.length}):`);
        for (const r of summary.sim2real) {
          console.log(
            `    [${r.passed ? 'PASS' : 'FAIL'}] ${r.id.padEnd(18)} margin=${String(r.minMarginMm).padStart(5)}mm ` +
            `maxTilt=${String(r.maxTiltDeg).padStart(4)}° drift=${String(r.endDriftCm).padStart(4)}cm singleFoot=${r.singleFootSeconds}s` +
            (r.firstFallDetail ? ` fall=${r.firstFallDetail.direction}(P=${r.firstFallDetail.pitchDeg}° R=${r.firstFallDetail.rollDeg}°)` : '')
          );
        }
      }
      if (summary.outputRob) {
        console.log(`  WROTE .rob: ${summary.outputRob} (${summary.outputBytes} bytes)`);
      }
      if (opts.trace) {
        console.log('  FRAME TRACE:');
        for (const row of frameTrace) {
          console.log(
            `    f${String(row.frame).padStart(2, '0')} t=${row.timeSec.toFixed(2)}s ` +
            `tilt=${row.tiltDeg.toFixed(1).padStart(5)}° P=${row.pitchDeg.toFixed(1).padStart(6)}° R=${row.rollDeg.toFixed(1).padStart(5)}° ` +
            `H=${row.torsoHCm.toFixed(1).padStart(4)}cm margin=${row.marginMm.toFixed(1).padStart(6)}mm feet=[${row.feet.join(',')}]`
          );
        }
      }
    }

    process.exitCode = summary.passed ? 0 : 1;
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 2;
});
