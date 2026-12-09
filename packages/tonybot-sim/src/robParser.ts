/**
 * TypeScript port of simulator/js/rob-parser.js.
 *
 * ACT-40 container: 16-byte file header + frameCount * 248-byte frames.
 * EYPT tag means the payload after the 16-byte header is TEA-32 encrypted
 * with ENCRYPT_ARRAY. The header itself is never encrypted.
 *
 * No DOM access happens at import time, so this module is safe in Node/Vitest.
 */
import type { ActionFrame, Pose, RobFile } from './types.ts';

export const FRAME_SIZE = 248;
export const FILE_HEADER_SIZE = 16;
export const FRAME_HEADER_SIZE = 8;
export const ACTIVE_CHANNELS = 16;
export const WORDS_PER_CHANNEL = 3;
const FRAME_MARKER = 0x5555;
const ACT40_VERSION = 2;
const TEA_DELTA = 0x9e3779b9;
const TEA_ROUNDS = 32;
const TEA_SUM_INIT = (TEA_DELTA * TEA_ROUNDS) >>> 0;
const ENCRYPT_ARRAY: readonly [number, number, number, number] = [
  0x00003d09, 0x00000017, 0x00001ccd, 0x3b7b8488,
];

export type TeaKey = readonly [number, number, number, number];

function u16le(data: Uint8Array, offset: number): number {
  return data[offset] | (data[offset + 1] << 8);
}

function u32le(data: Uint8Array, offset: number): number {
  return (
    data[offset] |
    (data[offset + 1] << 8) |
    (data[offset + 2] << 16) |
    (data[offset + 3] << 24)
  ) >>> 0;
}

function u32ToBytes(value: number): Uint8Array {
  return new Uint8Array([
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  ]);
}

function teaDecryptBlock(v0: number, v1: number, key: TeaKey): [number, number] {
  let sum = TEA_SUM_INIT;
  for (let i = 0; i < TEA_ROUNDS; i++) {
    v1 = (v1 - (((v0 << 4) + key[2]) ^ (v0 + sum) ^ ((v0 >>> 5) + key[3]))) >>> 0;
    v0 = (v0 - (((v1 << 4) + key[0]) ^ (v1 + sum) ^ ((v1 >>> 5) + key[1]))) >>> 0;
    sum = (sum - TEA_DELTA) >>> 0;
  }
  return [v0, v1];
}

function teaEncryptBlock(v0: number, v1: number, key: TeaKey): [number, number] {
  let sum = 0;
  for (let i = 0; i < TEA_ROUNDS; i++) {
    sum = (sum + TEA_DELTA) >>> 0;
    v0 = (v0 + (((v1 << 4) + key[0]) ^ (v1 + sum) ^ ((v1 >>> 5) + key[1]))) >>> 0;
    v1 = (v1 + (((v0 << 4) + key[2]) ^ (v0 + sum) ^ ((v0 >>> 5) + key[3]))) >>> 0;
  }
  return [v0, v1];
}

export function teaDecryptBody(body: Uint8Array, key: TeaKey = ENCRYPT_ARRAY): Uint8Array {
  if (body.length % 8 !== 0) throw new Error('TEA body length must be a multiple of 8');
  const output = new Uint8Array(body.length);
  for (let offset = 0; offset < body.length; offset += 8) {
    const [left, right] = teaDecryptBlock(u32le(body, offset), u32le(body, offset + 4), key);
    output.set(u32ToBytes(left), offset);
    output.set(u32ToBytes(right), offset + 4);
  }
  return output;
}

export function teaEncryptBody(body: Uint8Array, key: TeaKey = ENCRYPT_ARRAY): Uint8Array {
  if (body.length % 8 !== 0) throw new Error('TEA body length must be a multiple of 8');
  const output = new Uint8Array(body.length);
  for (let offset = 0; offset < body.length; offset += 8) {
    const [left, right] = teaEncryptBlock(u32le(body, offset), u32le(body, offset + 4), key);
    output.set(u32ToBytes(left), offset);
    output.set(u32ToBytes(right), offset + 4);
  }
  return output;
}

/** Decrypt an EYPT-tagged ACT-40 file (header bytes 8..12 become zero). */
export function decryptActionBytes(data: Uint8Array, key: TeaKey = ENCRYPT_ARRAY): Uint8Array {
  if (data.length < FILE_HEADER_SIZE) throw new Error('ACT-40 file is too small');
  const output = new Uint8Array(data);
  output.fill(0, 8, 12);
  output.set(teaDecryptBody(data.slice(FILE_HEADER_SIZE), key), FILE_HEADER_SIZE);
  return output;
}

/** Encrypt a plain ACT-40 file and stamp the EYPT tag. */
export function encryptActionBytes(data: Uint8Array, key: TeaKey = ENCRYPT_ARRAY): Uint8Array {
  if (data.length < FILE_HEADER_SIZE) throw new Error('ACT-40 file is too small');
  const output = new Uint8Array(data);
  output.set([0x45, 0x59, 0x50, 0x54], 8); // 'EYPT'
  output.set(teaEncryptBody(data.slice(FILE_HEADER_SIZE), key), FILE_HEADER_SIZE);
  return output;
}

/** Parse an ACT-40 buffer (plain or EYPT) into frames. */
export function parseRobFile(buffer: ArrayBuffer | ArrayBufferLike | Uint8Array): RobFile {
  const data = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (data.length < FILE_HEADER_SIZE) throw new Error('文件太小');

  const magic = String.fromCharCode(...data.slice(0, 6));
  if (magic !== 'ACT-40') throw new Error(`不支持的文件格式: ${magic}`);

  const frameCount = u16le(data, 6);
  const tag = String.fromCharCode(...data.slice(8, 12)).replace(/\0/g, '');
  const rawFrames = tag === 'EYPT' ? teaDecryptBody(data.slice(FILE_HEADER_SIZE)) : data.slice(FILE_HEADER_SIZE);
  const expectedLength = frameCount * FRAME_SIZE;
  if (rawFrames.length < expectedLength) throw new Error('帧数据不完整');

  const frames: ActionFrame[] = [];
  for (let i = 0; i < frameCount; i++) {
    const start = i * FRAME_SIZE;
    const frame = rawFrames.slice(start, start + FRAME_SIZE);
    const duration = u16le(frame, 0);
    const pose: number[] = [];
    for (let channel = 0; channel < ACTIVE_CHANNELS; channel++) {
      pose.push(u16le(frame, FRAME_HEADER_SIZE + channel * WORDS_PER_CHANNEL * 2));
    }
    frames.push({ duration, durationMs: duration, pose, raw: frame });
  }

  return { magic, tag, frameCount, frames };
}

/** Workbench-facing alias: parse an uploaded .rob ArrayBuffer. */
export function parseRobBuffer(buffer: ArrayBuffer | ArrayBufferLike | Uint8Array): RobFile {
  return parseRobFile(buffer);
}

/** Build a plain ACT-40 buffer from frames. Each raw slot holds one u16 word. */
export function buildRobBytes(frames: readonly ActionFrame[]): Uint8Array {
  const output = new Uint8Array(FILE_HEADER_SIZE + frames.length * FRAME_SIZE);
  output.set([0x41, 0x43, 0x54, 0x2d, 0x34, 0x30], 0); // 'ACT-40'
  output[6] = frames.length & 0xff;
  output[7] = (frames.length >>> 8) & 0xff;
  const view = new DataView(output.buffer);
  view.setUint16(12, ACT40_VERSION, true);
  frames.forEach((frame, index) => {
    const start = FILE_HEADER_SIZE + index * FRAME_SIZE;
    const duration = Math.max(0, Math.min(0xffff, Math.round(frame.durationMs ?? frame.duration)));
    view.setUint16(start, duration, true);
    view.setUint16(start + 2, FRAME_MARKER, true);
    for (let channel = 0; channel < ACTIVE_CHANNELS; channel++) {
      const value = Math.max(0, Math.min(0xffff, Math.round(frame.pose[channel] ?? 500)));
      const offset = start + FRAME_HEADER_SIZE + channel * WORDS_PER_CHANNEL * 2;
      view.setUint16(offset, value, true);
    }
    for (let offset = start + FRAME_HEADER_SIZE + ACTIVE_CHANNELS * WORDS_PER_CHANNEL * 2;
      offset < start + FRAME_SIZE; offset += WORDS_PER_CHANNEL * 2) {
      view.setUint16(offset, FRAME_MARKER, true);
    }
  });
  return output;
}

/** Client-only helper: save a .rob file. Safe to import in Node (no DOM at import). */
export function downloadRobFile(
  framesOrBytes: readonly ActionFrame[] | Uint8Array,
  fileName = 'action.rob',
  encrypted = false,
): void {
  const doc = globalThis.document;
  if (!doc) throw new Error('downloadRobFile requires a browser Document');
  const bytes = framesOrBytes instanceof Uint8Array ? framesOrBytes : buildRobBytes(framesOrBytes);
  const payload = encrypted ? encryptActionBytes(bytes) : bytes;
  const blob = new Blob([payload.slice().buffer as ArrayBuffer], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = doc.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

/** Convenience: decode a .rob into a plain list of poses. */
export function robToPoses(file: RobFile): Pose[] {
  return file.frames.map((frame) => frame.pose);
}
