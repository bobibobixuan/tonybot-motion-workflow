import { describe, expect, it } from 'vitest';
import {
  buildRobBytes, encryptActionBytes, FILE_HEADER_SIZE, FRAME_SIZE, FRAME_HEADER_SIZE,
  parseRobBuffer,
} from '../src/robParser';

describe('ACT-40 exports', () => {
  it('writes the canonical frame marker and filler on every frame', () => {
    const pose = Array.from({ length: 16 }, (_, channel) => 450 + channel);
    const frames = [
      { duration: 180, pose, raw: new Uint8Array() },
      { duration: 250, pose, raw: new Uint8Array() },
    ];
    const bytes = buildRobBytes(frames);
    const view = new DataView(bytes.buffer);
    expect(view.getUint16(12, true)).toBe(2);
    for (const [index, frame] of frames.entries()) {
      const start = FILE_HEADER_SIZE + index * FRAME_SIZE;
      expect(view.getUint16(start, true)).toBe(frame.duration);
      expect(view.getUint16(start + 2, true)).toBe(0x5555);
      for (let slot = 16; slot < 40; slot++) {
        const offset = start + FRAME_HEADER_SIZE + slot * 6;
        expect([
          view.getUint16(offset, true),
          view.getUint16(offset + 2, true),
          view.getUint16(offset + 4, true),
        ]).toEqual([0x5555, 0, 0]);
      }
    }
    const exported = parseRobBuffer(encryptActionBytes(bytes));
    expect(exported.tag).toBe('EYPT');
    expect(exported.frames.map(({ duration, pose }) => ({ duration, pose })))
      .toEqual(frames.map(({ duration, pose }) => ({ duration, pose })));
  });
});
