/**
 * Visual overlay for the simulated physics state: 3D center of mass, its
 * ground projection, the support polygon and per-foot contact indicators.
 *
 * All inputs stay in SI units; conversion to visual units happens here via
 * `metersToVisual = visualScale / modelToMeters`. Geometry/buffers are
 * allocated once and updated in place, so `update()` does no per-frame GC.
 */
import * as THREE from 'three';
import type { StabilityReport, Vec3 } from '../types.ts';

const MAX_POLYGON_POINTS = 32;
const GROUND_Y = 0.03;
const GREEN = 0x3ce6a0;
const AMBER = 0xffc857;
const RED = 0xff5d6c;
const GROUNDED = 0x3df0cf;
const AIRBORNE = 0x59616e;

export interface OverlayFootPositions {
  r_foot?: Vec3;
  l_foot?: Vec3;
}

export class PhysicsOverlay extends THREE.Group {
  private readonly comCore: THREE.Mesh;
  private readonly comGlow: THREE.Mesh;
  private readonly projection: THREE.Mesh;
  private readonly projectionRing: THREE.Mesh;
  private readonly fill: THREE.Mesh;
  private readonly outline: THREE.LineLoop;
  private readonly footRings: Record<'r_foot' | 'l_foot', THREE.Mesh>;
  private readonly fillArray = new Float32Array(MAX_POLYGON_POINTS * 9);
  private readonly outlineArray = new Float32Array(MAX_POLYGON_POINTS * 3);
  private readonly fillMaterial: THREE.MeshBasicMaterial;
  private readonly outlineMaterial: THREE.LineBasicMaterial;
  private readonly projectionRingMaterial: THREE.MeshBasicMaterial;
  private readonly comMaterial: THREE.MeshBasicMaterial;

  constructor() {
    super();
    this.name = 'physics_overlay';

    this.comMaterial = new THREE.MeshBasicMaterial({
      color: 0xfff3b0, transparent: true, opacity: 0.95, depthWrite: false,
    });
    this.comCore = new THREE.Mesh(new THREE.SphereGeometry(0.34, 18, 12), this.comMaterial);
    this.comGlow = new THREE.Mesh(
      new THREE.SphereGeometry(0.62, 16, 10),
      new THREE.MeshBasicMaterial({
        color: 0xffe08a, transparent: true, opacity: 0.18, depthWrite: false,
      }),
    );

    this.projection = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.045, 1, 8),
      new THREE.MeshBasicMaterial({
        color: 0xffe08a, transparent: true, opacity: 0.6, depthWrite: false,
      }),
    );
    this.projectionRingMaterial = new THREE.MeshBasicMaterial({
      color: 0xfff3b0, transparent: true, opacity: 0.9,
      side: THREE.DoubleSide, depthWrite: false,
    });
    this.projectionRing = new THREE.Mesh(
      new THREE.RingGeometry(0.46, 0.72, 32),
      this.projectionRingMaterial,
    );
    this.projectionRing.rotation.x = -Math.PI / 2;

    const fillGeometry = new THREE.BufferGeometry();
    fillGeometry.setAttribute('position', new THREE.BufferAttribute(this.fillArray, 3));
    fillGeometry.setDrawRange(0, 0);
    this.fillMaterial = new THREE.MeshBasicMaterial({
      color: GREEN, transparent: true, opacity: 0.2,
      side: THREE.DoubleSide, depthWrite: false,
    });
    this.fill = new THREE.Mesh(fillGeometry, this.fillMaterial);

    const outlineGeometry = new THREE.BufferGeometry();
    outlineGeometry.setAttribute('position', new THREE.BufferAttribute(this.outlineArray, 3));
    outlineGeometry.setDrawRange(0, 0);
    this.outlineMaterial = new THREE.LineBasicMaterial({
      color: GREEN, transparent: true, opacity: 0.95, depthWrite: false,
    });
    this.outline = new THREE.LineLoop(outlineGeometry, this.outlineMaterial);

    const ringGeometry = new THREE.RingGeometry(1.55, 2.05, 32);
    this.footRings = {
      r_foot: new THREE.Mesh(ringGeometry, new THREE.MeshBasicMaterial({
        color: AIRBORNE, transparent: true, opacity: 0.45,
        side: THREE.DoubleSide, depthWrite: false,
      })),
      l_foot: new THREE.Mesh(ringGeometry, new THREE.MeshBasicMaterial({
        color: AIRBORNE, transparent: true, opacity: 0.45,
        side: THREE.DoubleSide, depthWrite: false,
      })),
    };
    for (const ring of Object.values(this.footRings)) {
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = GROUND_Y + 0.012;
      ring.visible = false;
    }

    // Dynamic buffers move every frame; skip stale bounding-sphere culling.
    for (const object of [this.comCore, this.comGlow, this.projection,
      this.projectionRing, this.fill, this.outline,
      ...Object.values(this.footRings)]) {
      object.frustumCulled = false;
      this.add(object);
    }
  }

  /** Refresh the overlay from a stability report (SI units). */
  update(
    report: StabilityReport,
    metersToVisual: number,
    footPositions: OverlayFootPositions = {},
  ): void {
    const scale = metersToVisual > 0 ? metersToVisual : 1;
    const cx = report.com[0] * scale;
    const cy = report.com[1] * scale;
    const cz = report.com[2] * scale;

    this.comCore.position.set(cx, cy, cz);
    this.comGlow.position.set(cx, cy, cz);

    const projectionHeight = Math.max(0.02, cy - GROUND_Y);
    this.projection.position.set(cx, GROUND_Y + projectionHeight / 2, cz);
    this.projection.scale.set(1, projectionHeight, 1);
    this.projectionRing.position.set(cx, GROUND_Y + 0.008, cz);
    this.comMaterial.color.setHex(
      report.isStable ? 0xfff3b0 : 0xffb3b3,
    );

    const margin = report.stabilityMarginMeters;
    const color = margin > 0.015 ? GREEN : margin >= 0 ? AMBER : RED;
    this.fillMaterial.color.setHex(color);
    this.outlineMaterial.color.setHex(color);
    this.projectionRingMaterial.color.setHex(color);

    const points = report.supportPolygon;
    const count = Math.min(points.length, MAX_POLYGON_POINTS);
    if (count >= 3) {
      let centroidX = 0;
      let centroidZ = 0;
      for (let i = 0; i < count; i++) {
        centroidX += points[i][0] * scale;
        centroidZ += points[i][1] * scale;
      }
      centroidX /= count;
      centroidZ /= count;
      const fillAttribute = this.fill.geometry.getAttribute('position') as THREE.BufferAttribute;
      const outlineAttribute = this.outline.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < count; i++) {
        const x1 = points[i][0] * scale;
        const z1 = points[i][1] * scale;
        const next = (i + 1) % count;
        const x2 = points[next][0] * scale;
        const z2 = points[next][1] * scale;
        const offset = i * 9;
        this.fillArray[offset] = centroidX;
        this.fillArray[offset + 1] = GROUND_Y;
        this.fillArray[offset + 2] = centroidZ;
        this.fillArray[offset + 3] = x1;
        this.fillArray[offset + 4] = GROUND_Y;
        this.fillArray[offset + 5] = z1;
        this.fillArray[offset + 6] = x2;
        this.fillArray[offset + 7] = GROUND_Y;
        this.fillArray[offset + 8] = z2;
        const outlineOffset = i * 3;
        this.outlineArray[outlineOffset] = x1;
        this.outlineArray[outlineOffset + 1] = GROUND_Y + 0.016;
        this.outlineArray[outlineOffset + 2] = z1;
      }
      fillAttribute.needsUpdate = true;
      outlineAttribute.needsUpdate = true;
      this.fill.geometry.setDrawRange(0, count * 3);
      this.outline.geometry.setDrawRange(0, count);
    } else {
      this.fill.geometry.setDrawRange(0, 0);
      this.outline.geometry.setDrawRange(0, 0);
    }

    for (const footId of ['r_foot', 'l_foot'] as const) {
      const ring = this.footRings[footId];
      const position = footPositions[footId];
      if (!position) {
        ring.visible = false;
        continue;
      }
      ring.visible = true;
      ring.position.x = position[0] * scale;
      ring.position.z = position[2] * scale;
      const grounded = report.groundedFeet.includes(footId);
      (ring.material as THREE.MeshBasicMaterial).color.setHex(grounded ? GROUNDED : AIRBORNE);
      (ring.material as THREE.MeshBasicMaterial).opacity = grounded ? 0.95 : 0.35;
    }
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
  }

  override dispose(): void {
    this.traverse((object) => {
      const drawable = object as THREE.Mesh;
      drawable.geometry?.dispose();
      const material = drawable.material;
      if (Array.isArray(material)) material.forEach((item) => item.dispose());
      else material?.dispose();
    });
    this.removeFromParent();
    this.clear();
  }
}
