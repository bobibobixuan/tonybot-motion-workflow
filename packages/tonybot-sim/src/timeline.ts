/** Pure, DOM-free frame timeline player. Times are in seconds. */
import { DEFAULT_POSE, interpolatePose } from './config.ts';
import type { ActionFrame, Pose, TimelineOptions } from './types.ts';

function frameDurationSeconds(frame: ActionFrame, durationInMilliseconds: boolean): number {
  const raw = frame.durationMs ?? frame.duration;
  const seconds = durationInMilliseconds ? raw / 1000 : raw;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

/** Sample a pose at an absolute time without mutating any player state.
 *
 * Follows Tonybot `.rob` (ACT-40 / bus-servo) semantics: frame `i` moves from
 * the previous frame's pose to `frames[i].pose` over `frames[i].duration`.
 * Frame 0 transitions from `options.initialPose ?? frames[0].pose` to `frames[0].pose`.
 */
export function samplePoseAtTime(
  frames: readonly ActionFrame[],
  timeSeconds: number,
  options: TimelineOptions = {},
): Pose {
  if (frames.length === 0) return DEFAULT_POSE;
  const toSeconds = (f: ActionFrame) => frameDurationSeconds(f, options.durationInMilliseconds ?? true);
  const total = frames.reduce((sum, f) => sum + toSeconds(f), 0);
  if (total === 0) return frames[frames.length - 1].pose;

  const time = Math.max(0, timeSeconds);
  if (time <= 0) return options.initialPose ?? frames[0].pose;
  if (time >= total) return frames[frames.length - 1].pose;

  let elapsed = 0;
  for (let i = 0; i < frames.length; i++) {
    const duration = toSeconds(frames[i]);
    if (time < elapsed + duration || i === frames.length - 1) {
      const fromPose = i === 0 ? (options.initialPose ?? frames[0].pose) : frames[i - 1].pose;
      const t = duration > 0 ? (time - elapsed) / duration : 1;
      return interpolatePose(fromPose, frames[i].pose, t);
    }
    elapsed += duration;
  }
  return frames[frames.length - 1].pose;
}

export class PoseTimeline {
  readonly frames: readonly ActionFrame[];
  readonly durationSeconds: number;
  loop: boolean;
  speed: number;
  private readonly durationInMilliseconds: boolean;
  private readonly initialPose?: Pose;
  private timeSeconds = 0;
  private hasLooped = false;

  constructor(frames: readonly ActionFrame[], options: TimelineOptions = {}) {
    this.frames = frames;
    this.durationInMilliseconds = options.durationInMilliseconds ?? true;
    this.loop = options.loop ?? true;
    this.speed = options.speed ?? 1;
    this.initialPose = options.initialPose;
    this.durationSeconds = frames.reduce(
      (sum, frame) => sum + frameDurationSeconds(frame, this.durationInMilliseconds),
      0,
    );
  }

  /** Current playback position in seconds. */
  get time(): number {
    return this.timeSeconds;
  }

  /** Normalized playback progress in [0, 1]. */
  get progress(): number {
    return this.durationSeconds > 0 ? Math.min(1, this.timeSeconds / this.durationSeconds) : 0;
  }

  get currentFrameIndex(): number {
    let elapsed = 0;
    for (let i = 0; i < this.frames.length; i++) {
      elapsed += frameDurationSeconds(this.frames[i], this.durationInMilliseconds);
      if (this.timeSeconds < elapsed) return i;
    }
    return Math.max(0, this.frames.length - 1);
  }

  get finished(): boolean {
    return !this.loop && this.durationSeconds > 0 && this.timeSeconds >= this.durationSeconds;
  }

  setTime(timeSeconds: number): void {
    this.timeSeconds = this.durationSeconds > 0
      ? Math.max(0, Math.min(this.durationSeconds, timeSeconds))
      : 0;
  }

  setProgress(progress: number): void {
    this.setTime(Math.max(0, Math.min(1, progress)) * this.durationSeconds);
  }

  setLoop(loop: boolean): void {
    this.loop = loop;
  }

  setSpeed(speed: number): void {
    this.speed = Number.isFinite(speed) ? speed : 1;
  }

  reset(): void {
    this.timeSeconds = 0;
    this.hasLooped = false;
  }

  /** Advance by dtSeconds * speed and return the sampled pose. */
  update(dtSeconds: number): Pose {
    if (this.finished || this.durationSeconds === 0) return this.sample();
    const dt = Number.isFinite(dtSeconds) ? Math.max(0, dtSeconds) * this.speed : 0;
    this.timeSeconds += dt;
    if (this.timeSeconds >= this.durationSeconds) {
      if (this.loop) {
        this.timeSeconds = this.timeSeconds % this.durationSeconds;
        this.hasLooped = true;
      } else {
        this.timeSeconds = this.durationSeconds;
      }
    }
    return this.sample();
  }

  /** Sample the pose at the current playback time without advancing. */
  sample(): Pose {
    const startPose = this.hasLooped && this.frames.length > 0
      ? this.frames[this.frames.length - 1].pose
      : this.initialPose;
    return samplePoseAtTime(this.frames, this.timeSeconds, {
      durationInMilliseconds: this.durationInMilliseconds,
      initialPose: startPose,
    });
  }
}
