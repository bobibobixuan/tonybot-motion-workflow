import { Vector3 } from "three";
import type { CameraPresetId, FormationRobotUnit } from "../types/formation";

export interface FormationFrameInsets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const VIEW_DIRECTIONS: Record<CameraPresetId, [number, number, number]> = {
  hero45: [0.82, 0.50, 1.12],
  front: [0, 0.22, 1],
  overhead: [0, 1.55, 0.45],
  low: [0.38, 0.09, 1],
  orbit: [0.82, 0.39, 1.12],
};

export function frameFormation(
  units: readonly Pick<FormationRobotUnit, "x" | "z">[],
  preset: CameraPresetId,
  width: number,
  height: number,
  fov: number,
  insets: FormationFrameInsets,
  compact: boolean
) {
  const [left, right, top, bottom] = [
    Math.min(insets.left, width * 0.35),
    Math.min(insets.right, width * 0.35),
    Math.min(insets.top, height * 0.30),
    Math.min(insets.bottom, height * 0.30),
  ];
  const vertical = Math.tan(fov * Math.PI / 360);
  const fitX = vertical * (width - left - right) / height;
  const fitY = vertical * (height - top - bottom) / height;
  const positions = units.length ? units : [{ x: 0, z: 0 }];
  const minX = Math.min(...positions.map(({ x }) => x));
  const maxX = Math.max(...positions.map(({ x }) => x));
  const minZ = Math.min(...positions.map(({ z }) => z));
  const maxZ = Math.max(...positions.map(({ z }) => z));
  const target = new Vector3((minX + maxX) / 2, compact ? 0.21 : 0.26, (minZ + maxZ) / 2);
  const back = new Vector3(...VIEW_DIRECTIONS[preset]).normalize();
  const side = new Vector3(back.z, 0, -back.x).normalize();
  const up = new Vector3().crossVectors(back, side);
  const dx = (maxX - minX) / 2 + 0.26;
  const dz = (maxZ - minZ) / 2 + 0.26;
  const dy = target.y + (compact ? 0.03 : 0.05);
  const radius = Math.hypot(dx, dy, dz);
  let distance = 0.8;

  if (preset === "orbit") {
    distance = radius / Math.sin(Math.atan(Math.min(fitX, fitY)));
  } else {
    const corner = new Vector3();
    for (const x of [-dx, dx]) {
      for (const y of [-dy, dy]) {
        for (const z of [-dz, dz]) {
          corner.set(x, y, z);
          distance = Math.max(distance, corner.dot(back) + Math.max(
            Math.abs(corner.dot(side)) / fitX,
            Math.abs(corner.dot(up)) / fitY
          ));
        }
      }
    }
  }

  return {
    target,
    position: back.multiplyScalar(distance).add(target),
    offsetX: (right - left) / 2,
    offsetY: (bottom - top) / 2,
    distance,
    radius,
  };
}
