/**
 * Visual overlay for the simulated physics state: 3D center of mass, its
 * ground projection, the support polygon, per-foot contact indicators,
 * dynamic CoM trajectory trail, velocity & gravity vector arrows, and optional
 * rigid-body collider wireframes.
 *
 * All inputs stay in SI units; conversion to visual units happens here via
 * `metersToVisual = visualScale / modelToMeters`. Geometry/buffers are
 * allocated once and updated in place, so `update()` does no per-frame GC.
 */
import * as THREE from 'three';
import { DEFAULT_PHYSICS_CONFIG } from '../config.ts';
import type { BodyTransform, SelfCollisionHit, StabilityReport, Vec3 } from '../types.ts';

const MAX_POLYGON_POINTS = 32;
const MAX_TRAIL_POINTS = 150;
const GROUND_Y = 0.03;
const GREEN = 0x3ce6a0;
const AMBER = 0xffc857;
const RED = 0xff5d6c;
const GROUNDED = 0x3df0cf;
const AIRBORNE = 0x59616e;
const CYAN = 0x38d9ff;
const GRAVITY_COLOR = 0xff9f0a;

export interface OverlayFootPositions {
  r_foot?: Vec3;
  l_foot?: Vec3;
}

export interface OverlayLayers {
  com?: boolean;
  trail?: boolean;
  gravity?: boolean;
  colliders?: boolean;
}

export interface OverlayUpdateExtras {
  gravity?: Vec3;
  comVelocity?: Vec3;
  bodyTransforms?: readonly BodyTransform[];
  selfCollisions?: readonly SelfCollisionHit[];
}

export class PhysicsOverlay extends THREE.Group {
  private readonly comGroup = new THREE.Group();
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

  // Dynamic CoM trail (3D + ground projection) & velocity arrow
  private readonly trailGroup = new THREE.Group();
  private readonly trail3dArray = new Float32Array(MAX_TRAIL_POINTS * 3);
  private readonly trailGroundArray = new Float32Array(MAX_TRAIL_POINTS * 3);
  private readonly trail3d: THREE.Line;
  private readonly trailGround: THREE.Line;
  private readonly velocityArrow: THREE.ArrowHelper;
  private trailCount = 0;

  // Gravity vector arrow originating at 3D CoM
  private readonly gravityArrow: THREE.ArrowHelper;

  // Optional 17-body wireframe collider visualization + auto red highlight on self-collision
  private readonly colliderGroup = new THREE.Group();
  private readonly colliderMeshes = new Map<string, THREE.LineSegments>();
  private readonly colliderNormalMaterial: THREE.LineBasicMaterial;
  private readonly colliderHitMaterial: THREE.LineBasicMaterial;

  private readonly scratchDir = new THREE.Vector3();
  private readonly scratchOrigin = new THREE.Vector3();
  private readonly scratchOffset = new THREE.Vector3();
  private readonly scratchQuat = new THREE.Quaternion();

  private overlayLayers: Required<OverlayLayers> = {
    com: true,
    trail: true,
    gravity: true,
    colliders: false,
  };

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

    for (const object of [this.comCore, this.comGlow, this.projection,
      this.projectionRing, this.fill, this.outline,
      ...Object.values(this.footRings)]) {
      object.frustumCulled = false;
      this.comGroup.add(object);
    }
    this.add(this.comGroup);

    // Dynamic CoM trails (3D + ground) & velocity vector
    const trail3dGeo = new THREE.BufferGeometry();
    trail3dGeo.setAttribute('position', new THREE.BufferAttribute(this.trail3dArray, 3));
    trail3dGeo.setDrawRange(0, 0);
    this.trail3d = new THREE.Line(
      trail3dGeo,
      new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: 0.78, depthWrite: false }),
    );
    this.trail3d.frustumCulled = false;

    const trailGroundGeo = new THREE.BufferGeometry();
    trailGroundGeo.setAttribute('position', new THREE.BufferAttribute(this.trailGroundArray, 3));
    trailGroundGeo.setDrawRange(0, 0);
    this.trailGround = new THREE.Line(
      trailGroundGeo,
      new THREE.LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.68, depthWrite: false }),
    );
    this.trailGround.frustumCulled = false;

    this.velocityArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(),
      1,
      CYAN,
      0.55,
      0.28,
    );
    this.velocityArrow.visible = false;
    this.velocityArrow.frustumCulled = false;
    this.trailGroup.add(this.trail3d, this.trailGround, this.velocityArrow);
    this.add(this.trailGroup);

    // Gravity vector arrow from 3D CoM
    this.gravityArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, -1, 0),
      new THREE.Vector3(),
      3.2,
      GRAVITY_COLOR,
      0.7,
      0.34,
    );
    this.gravityArrow.frustumCulled = false;
    this.add(this.gravityArrow);

    // 17-body collider wireframes (allocated once, scaled in update)
    this.colliderNormalMaterial = new THREE.LineBasicMaterial({
      color: 0x64d2ff, transparent: true, opacity: 0.48, depthWrite: false,
    });
    this.colliderHitMaterial = new THREE.LineBasicMaterial({
      color: RED, transparent: true, opacity: 0.96, depthWrite: false,
    });
    const unitBoxEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(2, 2, 2));
    for (const def of DEFAULT_PHYSICS_CONFIG.bodies) {
      if (def.collider.contactsGround === false) continue;
      const wire = new THREE.LineSegments(unitBoxEdges, this.colliderNormalMaterial);
      wire.frustumCulled = false;
      this.colliderMeshes.set(def.id, wire);
      this.colliderGroup.add(wire);
    }
    this.colliderGroup.visible = true;
    for (const wire of this.colliderMeshes.values()) wire.visible = false;
    this.add(this.colliderGroup);
  }

  setLayers(patch: OverlayLayers): void {
    this.overlayLayers = { ...this.overlayLayers, ...patch };
    this.comGroup.visible = this.overlayLayers.com;
    this.trailGroup.visible = this.overlayLayers.trail;
    this.gravityArrow.visible = this.overlayLayers.gravity;
    for (const wire of this.colliderMeshes.values()) {
      wire.visible = this.overlayLayers.colliders;
      wire.material = this.colliderNormalMaterial;
    }
    if (!this.overlayLayers.trail) this.clearTrail();
  }

  getLayers(): Readonly<Required<OverlayLayers>> {
    return this.overlayLayers;
  }

  clearTrail(): void {
    this.trailCount = 0;
    this.trail3d.geometry.setDrawRange(0, 0);
    this.trailGround.geometry.setDrawRange(0, 0);
    this.velocityArrow.visible = false;
  }

  /** Refresh the overlay from a stability report (SI units). */
  update(
    report: StabilityReport,
    metersToVisual: number,
    footPositions: OverlayFootPositions = {},
    extras: OverlayUpdateExtras = {},
  ): void {
    const scale = metersToVisual > 0 ? metersToVisual : 1;
    const cx = report.com[0] * scale;
    const cy = report.com[1] * scale;
    const cz = report.com[2] * scale;

    if (this.overlayLayers.com) {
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

    // Dynamic CoM trajectory trail & velocity vector
    if (this.overlayLayers.trail) {
      let shouldAppend = this.trailCount === 0;
      if (!shouldAppend) {
        const last = (this.trailCount - 1) * 3;
        const dx = cx - this.trail3dArray[last];
        const dy = cy - this.trail3dArray[last + 1];
        const dz = cz - this.trail3dArray[last + 2];
        shouldAppend = (dx * dx + dy * dy + dz * dz) > 0.0025;
      }
      if (shouldAppend) {
        if (this.trailCount >= MAX_TRAIL_POINTS) {
          this.trail3dArray.copyWithin(0, 3);
          this.trailGroundArray.copyWithin(0, 3);
          this.trailCount = MAX_TRAIL_POINTS - 1;
        }
        const idx = this.trailCount * 3;
        this.trail3dArray[idx] = cx;
        this.trail3dArray[idx + 1] = cy;
        this.trail3dArray[idx + 2] = cz;
        this.trailGroundArray[idx] = cx;
        this.trailGroundArray[idx + 1] = GROUND_Y + 0.024;
        this.trailGroundArray[idx + 2] = cz;
        this.trailCount++;
        (this.trail3d.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
        (this.trailGround.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
        this.trail3d.geometry.setDrawRange(0, this.trailCount);
        this.trailGround.geometry.setDrawRange(0, this.trailCount);
      }

      const vel = extras.comVelocity;
      const speed = vel ? Math.hypot(vel[0], vel[1], vel[2]) : 0;
      if (vel && speed > 0.015) {
        this.scratchOrigin.set(cx, cy, cz);
        this.scratchDir.set(vel[0], vel[1], vel[2]).normalize();
        const len = Math.min(4.5, Math.max(0.7, speed * 5.0));
        this.velocityArrow.position.copy(this.scratchOrigin);
        this.velocityArrow.setDirection(this.scratchDir);
        this.velocityArrow.setLength(len, Math.min(0.65, len * 0.32), 0.28);
        this.velocityArrow.visible = true;
      } else {
        this.velocityArrow.visible = false;
      }
    }

    // Gravity acceleration vector arrow from 3D CoM
    if (this.overlayLayers.gravity) {
      const g = extras.gravity ?? DEFAULT_PHYSICS_CONFIG.gravity;
      const gMag = Math.hypot(g[0], g[1], g[2]);
      if (gMag > 0.05) {
        this.scratchDir.set(g[0], g[1], g[2]).normalize();
        const arrowLen = Math.min(6.0, Math.max(0.8, (gMag / 9.81) * 3.0));
        this.gravityArrow.position.set(cx, cy, cz);
        this.gravityArrow.setDirection(this.scratchDir);
        this.gravityArrow.setLength(arrowLen, Math.min(0.72, arrowLen * 0.28), 0.32);
        this.gravityArrow.visible = true;
      } else {
        this.gravityArrow.visible = false;
      }
    }

    // Rigid-body collider wireframes + automatic bright-red self-collision highlight
    const collidingIds = new Set<string>();
    if (extras.selfCollisions) {
      for (const hit of extras.selfCollisions) {
        if (hit.penetrationMeters >= 0.004) {
          collidingIds.add(hit.bodyA);
          collidingIds.add(hit.bodyB);
        }
      }
    }
    if ((this.overlayLayers.colliders || collidingIds.size > 0) && extras.bodyTransforms) {
      const byId = new Map(extras.bodyTransforms.map((t) => [t.id, t]));
      for (const def of DEFAULT_PHYSICS_CONFIG.bodies) {
        const wire = this.colliderMeshes.get(def.id);
        const tf = byId.get(def.id);
        if (!wire || !tf) continue;
        const isHit = collidingIds.has(def.id);
        wire.visible = this.overlayLayers.colliders || isHit;
        if (!wire.visible) continue;
        wire.material = isHit ? this.colliderHitMaterial : this.colliderNormalMaterial;
        this.scratchQuat.set(tf.quaternion[0], tf.quaternion[1], tf.quaternion[2], tf.quaternion[3]);
        this.scratchOffset.set(def.collider.center[0], def.collider.center[1], def.collider.center[2])
          .applyQuaternion(this.scratchQuat);
        wire.position.set(
          (tf.position[0] + this.scratchOffset.x) * scale,
          (tf.position[1] + this.scratchOffset.y) * scale,
          (tf.position[2] + this.scratchOffset.z) * scale,
        );
        wire.quaternion.copy(this.scratchQuat);
        wire.scale.set(
          def.collider.halfExtents[0] * scale,
          def.collider.halfExtents[1] * scale,
          def.collider.halfExtents[2] * scale,
        );
      }
    } else {
      for (const wire of this.colliderMeshes.values()) wire.visible = false;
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
