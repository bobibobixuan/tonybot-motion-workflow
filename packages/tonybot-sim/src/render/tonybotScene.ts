/**
 * Framework-independent Three.js scene for Tonybot.
 *
 * Two seamlessly switchable modes:
 *  - `fk`: apply a 16-channel pose through the GLB servo hierarchy, then
 *    either lay the support sole flat on the ground (`support-foot`, default)
 *    or keep the pelvis vertical (`torso-locked`), plus a quasi-static
 *    stability overlay computed with `analyzeStability`.
 *  - `physics`: lazily create a TonybotPhysicsEngine, feed Rapier body/joint
 *    transforms into `tonybot_root` and the 16 servo nodes each frame.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  DEFAULT_PHYSICS_CONFIG,
  DEFAULT_POSE,
  SERVO_LAYOUT,
  poseToJointAngles,
} from '../config.ts';
import {
  loadTonybotGlb,
  setServoAngle,
  setServoLocalQuaternion,
  type TonybotGlbRig,
} from '../rig/glbRig.ts';
import { TonybotPhysicsEngine } from '../physics/rapierEngine.ts';
import { analyzeStability, type StabilityBodyState } from '../physics/stability.ts';
import { detectSelfCollisions } from '../physics/selfCollision.ts';
import { computeSupportFootAlignment, type FootGroundState, type FkGroundAlignMode } from './fkGroundAlign.ts';
import { PhysicsOverlay, type OverlayLayers } from './physicsOverlay.ts';
import type {
  BodyTransform,
  PhysicsConfig,
  PhysicsConfigPatch,
  PhysicsTelemetry,
  Pose,
  SimMode,
  StabilityReport,
  Vec3,
} from '../types.ts';

export interface TonybotLoadState {
  loading: boolean;
  ready: boolean;
  error?: string;
}

export interface TonybotSceneOptions {
  modelUrl: string;
  /** GLB model units -> visual units. Default 15.0. */
  visualScale?: number;
  mode?: SimMode;
  showGrid?: boolean;
  showLabels?: boolean;
  showPhysicsOverlay?: boolean;
  theme?: 'dark' | 'light';
  /** FK ground alignment. Default `'support-foot'`: the support sole is laid
   *  flat and the torso naturally shows the real bow / lean. `'torso-locked'`
   *  keeps the legacy behavior (pelvis always vertical). */
  fkGroundAlign?: FkGroundAlignMode;
  physicsConfig?: Partial<PhysicsConfig>;
  onLoadStateChange?: (state: TonybotLoadState) => void;
  onTelemetry?: (telemetry: PhysicsTelemetry | null) => void;
  onFkStability?: (report: StabilityReport) => void;
}

function mergeConfigPatch(
  base: Partial<PhysicsConfig>,
  patch: PhysicsConfigPatch,
): Partial<PhysicsConfig> {
  return {
    ...DEFAULT_PHYSICS_CONFIG,
    ...base,
    ...patch,
    ground: {
      ...DEFAULT_PHYSICS_CONFIG.ground, ...base.ground, ...patch.ground,
    },
    fallDetection: {
      ...DEFAULT_PHYSICS_CONFIG.fallDetection, ...base.fallDetection, ...patch.fallDetection,
    },
    servoHold: {
      ...base.servoHold, ...patch.servoHold,
    },
  } as Partial<PhysicsConfig>;
}

export class TonybotScene {
  readonly overlay: PhysicsOverlay;

  private readonly viewport: HTMLElement;
  private readonly modelUrl: string;
  private readonly visualScale: number;
  private readonly metersToVisual: number;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly overlayEnabled: boolean;
  private readonly grid: THREE.GridHelper;
  private readonly ground: THREE.Mesh;
  private readonly groundMaterial: THREE.MeshStandardMaterial;
  private readonly hemisphere: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly onLoadStateChange?: (state: TonybotLoadState) => void;
  private readonly onTelemetry?: (telemetry: PhysicsTelemetry | null) => void;
  private readonly onFkStability?: (report: StabilityReport) => void;

  private rig?: TonybotGlbRig;
  private readonly labels: THREE.Sprite[] = [];
  private engine?: TonybotPhysicsEngine;
  private enginePromise?: Promise<void>;
  private physicsPose: Pose = DEFAULT_POSE;
  private physicsConfig: Partial<PhysicsConfig>;
  private readonly pendingPatches: PhysicsConfigPatch[] = [];
  private currentPose: Pose = DEFAULT_POSE;
  private mode: SimMode;
  private fkGroundAlign: FkGroundAlignMode;
  private showGrid: boolean;
  private labelsVisible: boolean;
  private disposed = false;
  private frameId = 0;
  private lastFrameTime = 0;

  private readonly scratchVec = new THREE.Vector3();
  private readonly scratchQuat = new THREE.Quaternion();
  private readonly scratchLocalQuat = new THREE.Quaternion();

  constructor(viewport: HTMLElement, options: TonybotSceneOptions) {
    this.viewport = viewport;
    this.modelUrl = options.modelUrl;
    this.visualScale = options.visualScale ?? 15.0;
    this.metersToVisual = this.visualScale / DEFAULT_PHYSICS_CONFIG.modelToMeters;
    this.mode = options.mode ?? 'fk';
    this.fkGroundAlign = options.fkGroundAlign ?? 'support-foot';
    this.showGrid = options.showGrid ?? true;
    this.labelsVisible = options.showLabels ?? false;
    this.overlayEnabled = options.showPhysicsOverlay ?? true;
    this.physicsConfig = options.physicsConfig ?? {};
    this.onLoadStateChange = options.onLoadStateChange;
    this.onTelemetry = options.onTelemetry;
    this.onFkStability = options.onFkStability;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    viewport.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(46, 2, 0.35, 120);
    this.camera.position.set(8.6, 12.8, 23.5);
    this.camera.lookAt(0, 7.1, 0);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 7.1, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 60;
    this.controls.maxPolarAngle = Math.PI * 0.86;
    this.controls.update();

    this.hemisphere = new THREE.HemisphereLight(0xbfd7ff, 0x20242c, 2.2);
    this.scene.add(this.hemisphere);
    this.keyLight = new THREE.DirectionalLight(0xfff0dd, 4.4);
    this.keyLight.position.set(10, 20, 14);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.bias = -0.0002;
    this.keyLight.shadow.camera.left = -10;
    this.keyLight.shadow.camera.right = 10;
    this.keyLight.shadow.camera.top = 18;
    this.keyLight.shadow.camera.bottom = -4;
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 70;
    this.keyLight.shadow.camera.updateProjectionMatrix();
    this.scene.add(this.keyLight);
    const fillLight = new THREE.DirectionalLight(0x91bdff, 1.7);
    fillLight.position.set(-9, 10, 6);
    this.scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight(0xffffff, 1.4);
    rimLight.position.set(2, 11, -12);
    this.scene.add(rimLight);

    this.groundMaterial = new THREE.MeshStandardMaterial({
      color: 0x20242c, roughness: 0.88, metalness: 0.04,
    });
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), this.groundMaterial);
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = -0.02;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    this.grid = new THREE.GridHelper(40, 40, 0x4c5870, 0x30394a);
    this.grid.position.y = 0.005;
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.38;
    this.grid.visible = this.showGrid;
    this.scene.add(this.grid);
    this.applyTheme(options.theme === 'light');

    this.overlay = new PhysicsOverlay();
    this.overlay.setVisible(this.overlayEnabled);
    this.scene.add(this.overlay);

    window.addEventListener('resize', this.resize);
    this.resize();
    this.loadState();
    this.frameId = requestAnimationFrame(this.animate);
  }

  private loadState(): void {
    this.onLoadStateChange?.({ loading: true, ready: false });
    void loadTonybotGlb(this.modelUrl, this.visualScale).then(
      (rig) => {
        if (this.disposed) { rig.dispose(); return; }
        this.rig = rig;
        this.scene.add(rig.scene);
        this.createServoLabels(rig);
        this.applyFkPose(this.currentPose);
        this.onLoadStateChange?.({ loading: false, ready: true });
      },
      (error: unknown) => {
        this.onLoadStateChange?.({
          loading: false, ready: false, error: error instanceof Error ? error.message : String(error),
        });
      },
    );
  }

  private createServoLabels(rig: TonybotGlbRig): void {
    for (const servo of SERVO_LAYOUT) {
      const binding = rig.servos[servo.id];
      if (!binding) continue;
      const isRight = servo.group.startsWith('r_');
      const label = this.createLabelSprite(`ID${servo.id}`, isRight ? '#ffb4bd' : '#9ad4ff');
      label.scale.set(2.0 / this.visualScale, 0.86 / this.visualScale, 1);
      label.position.set(isRight ? -0.055 : 0.055, 0.028, 0.05);
      label.visible = this.labelsVisible;
      binding.node.add(label);
      this.labels.push(label);
    }
  }

  private createLabelSprite(text: string, color: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 56;
    const context = canvas.getContext('2d');
    if (context) {
      context.fillStyle = 'rgba(10, 14, 20, 0.82)';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.strokeStyle = color;
      context.lineWidth = 3;
      context.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
      context.fillStyle = color;
      context.font = 'bold 30px ui-monospace, monospace';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(text, canvas.width / 2, canvas.height / 2 + 1);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: texture, transparent: true, depthTest: false, depthWrite: false,
    }));
    sprite.renderOrder = 10;
    return sprite;
  }

  /** Apply a pose in FK mode (and update the physics target if available). */
  setPose(pose: Pose): void {
    this.currentPose = pose;
    this.physicsPose = pose;
    if (this.engine) this.engine.setTargetPose(pose);
    if (this.mode === 'fk') this.applyFkPose(pose);
  }

  setMode(mode: SimMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.overlay.clearTrail();
    if (mode === 'physics') {
      this.ensurePhysicsEngine();
    } else {
      this.onTelemetry?.(null);
      this.applyFkPose(this.currentPose);
    }
  }

  getMode(): SimMode {
    return this.mode;
  }

  /** Switch between support-foot and torso-locked FK ground alignment. */
  setFkGroundAlign(mode: FkGroundAlignMode): void {
    if (this.fkGroundAlign === mode) return;
    this.fkGroundAlign = mode;
    if (this.mode === 'fk' && !this.disposed) this.applyFkPose(this.currentPose);
  }

  getFkGroundAlign(): FkGroundAlignMode {
    return this.fkGroundAlign;
  }

  resetPhysics(pose?: Pose): void {
    const next = pose ?? this.currentPose;
    this.currentPose = next;
    this.physicsPose = next;
    this.overlay.clearTrail();
    if (this.engine) this.engine.reset(next);
    else this.ensurePhysicsEngine();
  }

  applyTorsoImpulse(impulse: Vec3): void {
    this.engine?.applyTorsoImpulse(impulse);
  }

  updatePhysicsConfig(patch: PhysicsConfigPatch): void {
    this.physicsConfig = mergeConfigPatch(this.physicsConfig, patch);
    if (this.engine) this.engine.updateConfig(patch);
    else this.pendingPatches.push(patch); // replay once the lazy engine exists
  }

  getPhysicsConfig(): PhysicsConfig {
    if (this.engine) return this.engine.getConfig();
    return { ...DEFAULT_PHYSICS_CONFIG, ...this.physicsConfig } as PhysicsConfig;
  }

  toggleGrid(): boolean {
    this.showGrid = !this.showGrid;
    this.grid.visible = this.showGrid;
    return this.showGrid;
  }

  toggleServoLabels(): boolean {
    this.labelsVisible = !this.labelsVisible;
    for (const label of this.labels) label.visible = this.labelsVisible;
    return this.labelsVisible;
  }

  togglePhysicsOverlay(): boolean {
    this.overlay.setVisible(!this.overlay.visible);
    return this.overlay.visible;
  }

  setOverlayLayers(layers: OverlayLayers): void {
    this.overlay.setLayers(layers);
    if (this.mode === 'fk' && !this.disposed) this.updateFkStability();
  }

  clearOverlayTrail(): void {
    this.overlay.clearTrail();
  }

  applyTheme(isLight: boolean): void {
    const background = isLight ? 0xeef2f7 : 0x13151a;
    this.scene.background = new THREE.Color(background);
    this.scene.fog = new THREE.Fog(background, 38, 88);
    this.groundMaterial.color.setHex(isLight ? 0xd9e2ec : 0x20242c);
    const gridMaterial = this.grid.material as THREE.LineBasicMaterial;
    gridMaterial.color.setHex(isLight ? 0x8494a8 : 0x4c5870);
    this.hemisphere.intensity = isLight ? 2.6 : 2.2;
  }

  resetView(): void {
    this.camera.position.set(8.6, 12.8, 23.5);
    this.controls.target.set(0, 7.1, 0);
    this.controls.update();
  }

  resize = (): void => {
    if (this.disposed) return;
    const width = this.viewport.clientWidth || this.viewport.getBoundingClientRect().width || 1;
    const height = this.viewport.clientHeight || this.viewport.getBoundingClientRect().height || 1;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  };

  destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.removeEventListener('resize', this.resize);
    this.controls.dispose();
    this.engine?.dispose();
    this.overlay.dispose();
    this.rig?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private ensurePhysicsEngine(): void {
    if (this.engine || this.enginePromise) return;
    this.enginePromise = TonybotPhysicsEngine.create(this.physicsConfig, this.physicsPose)
      .then((engine) => {
        if (this.disposed) { engine.dispose(); return; }
        this.engine = engine;
        for (const patch of this.pendingPatches) engine.updateConfig(patch);
        this.pendingPatches.length = 0;
        this.onTelemetry?.(engine.getTelemetry());
      })
      .catch((error: unknown) => {
        this.onLoadStateChange?.({
          loading: false, ready: false,
          error: `物理引擎初始化失败: ${error instanceof Error ? error.message : String(error)}`,
        });
      })
      .finally(() => { this.enginePromise = undefined; });
  }

  private footGroundState(rig: TonybotGlbRig, footId: 'r_foot' | 'l_foot'): FootGroundState {
    rig.feet[footId].getWorldQuaternion(this.scratchQuat);
    this.scratchVec.set(0, 1, 0).applyQuaternion(this.scratchQuat);
    return {
      minY: rig.probes[footId].minWorldY(),
      up: [this.scratchVec.x, this.scratchVec.y, this.scratchVec.z],
    };
  }

  private applyFkPose(pose: Pose): void {
    const rig = this.rig;
    if (!rig) return;
    // 1. Start from a neutral root and apply the 16 servo angles.
    rig.root.position.set(0, 0, 0);
    rig.root.quaternion.identity();
    const angles = poseToJointAngles(pose);
    for (const servo of SERVO_LAYOUT) {
      const binding = rig.servos[servo.id];
      if (binding) setServoAngle(binding, angles[servo.joint] ?? 0);
    }
    rig.root.updateMatrixWorld(true);

    // 2-4. Lay the support sole flat using the shortest-arc alignment.
    if (this.fkGroundAlign === 'support-foot') {
      const right = this.footGroundState(rig, 'r_foot');
      const left = this.footGroundState(rig, 'l_foot');
      const { quaternion } = computeSupportFootAlignment(right, left);
      rig.root.quaternion.set(quaternion[0], quaternion[1], quaternion[2], quaternion[3]);
      rig.root.updateMatrixWorld(true);
    }

    // 5. Drop the lowest sole onto the ground (2 cm visual clearance).
    const minFootY = Math.min(rig.probes.r_foot.minWorldY(), rig.probes.l_foot.minWorldY());
    rig.root.position.y = -minFootY + 0.02;
    rig.root.updateMatrixWorld(true);
    this.updateFkStability();
  }

  /** Quasi-static CoM/support polygon derived from the GLB FK hierarchy. */
  private updateFkStability(): void {
    const rig = this.rig;
    if (!rig) return;
    const states: StabilityBodyState[] = [];
    const bodyTransforms: BodyTransform[] = [];
    for (const def of DEFAULT_PHYSICS_CONFIG.bodies) {
      if (!def.glbFrameNode) continue; // transition carriers have no GLB node
      const node = rig.root.getObjectByName(def.glbFrameNode);
      if (!node) continue;
      node.getWorldPosition(this.scratchVec);
      node.getWorldQuaternion(this.scratchQuat);
      const pos: Vec3 = [
        this.scratchVec.x / this.metersToVisual,
        this.scratchVec.y / this.metersToVisual,
        this.scratchVec.z / this.metersToVisual,
      ];
      const q: [number, number, number, number] = [
        this.scratchQuat.x, this.scratchQuat.y, this.scratchQuat.z, this.scratchQuat.w,
      ];
      states.push({
        id: def.id,
        massKg: def.massKg,
        position: pos,
        quaternion: q,
        colliderCenter: def.collider.center,
        colliderHalfExtents: def.collider.halfExtents,
        comOffset: def.comOffset,
      });
      bodyTransforms.push({ id: def.id, position: pos, quaternion: q });
    }
    const groundedFeet = (['r_foot', 'l_foot'] as const).filter((footId) =>
      rig.probes[footId].minWorldY() < 0.3,
    );
    const report = analyzeStability(states, groundedFeet);
    const footPositions: { r_foot?: Vec3; l_foot?: Vec3 } = {};
    for (const footId of ['r_foot', 'l_foot'] as const) {
      rig.feet[footId].getWorldPosition(this.scratchVec);
      footPositions[footId] = [
        this.scratchVec.x / this.metersToVisual,
        this.scratchVec.y / this.metersToVisual,
        this.scratchVec.z / this.metersToVisual,
      ];
    }
    this.onFkStability?.(report);
    if (this.overlay.visible) {
      const cfg = this.getPhysicsConfig();
      this.overlay.update(report, this.metersToVisual, footPositions, {
        gravity: cfg.gravity,
        bodyTransforms,
        selfCollisions: detectSelfCollisions(cfg.bodies, bodyTransforms, {
          marginMeters: 0.002,
          minPenetrationMeters: 0.002,
        }),
      });
    }
  }

  private syncPhysicsToRig(): void {
    const rig = this.rig;
    const engine = this.engine;
    if (!rig || !engine) return;
    const transforms = engine.getBodyTransforms();
    const torso = transforms.find((transform) => transform.id === 'torso');
    if (torso) {
      rig.root.position.set(
        torso.position[0] * this.metersToVisual,
        torso.position[1] * this.metersToVisual,
        torso.position[2] * this.metersToVisual,
      );
      const q = torso.quaternion;
      rig.root.quaternion.set(q[0], q[1], q[2], q[3]);
    }
    const localQuaternions = engine.getJointLocalQuaternions();
    for (const servo of SERVO_LAYOUT) {
      const binding = rig.servos[servo.id];
      const local = localQuaternions[servo.joint];
      if (!binding || !local) continue;
      this.scratchLocalQuat.set(local[0], local[1], local[2], local[3]);
      setServoLocalQuaternion(binding, this.scratchLocalQuat);
    }
    const telemetry = engine.getTelemetry();
    this.onTelemetry?.(telemetry);
    const footPositions: { r_foot?: Vec3; l_foot?: Vec3 } = {};
    for (const footId of ['r_foot', 'l_foot'] as const) {
      const foot = transforms.find((transform) => transform.id === footId);
      if (foot) footPositions[footId] = foot.position;
    }
    if (this.overlay.visible) {
      this.overlay.update(telemetry.stability, this.metersToVisual, footPositions, {
        gravity: telemetry.gravity,
        comVelocity: telemetry.comVelocity,
        bodyTransforms: transforms,
        selfCollisions: telemetry.selfCollisions,
      });
    }
  }

  private readonly animate = (): void => {
    if (this.disposed) return;
    this.frameId = requestAnimationFrame(this.animate);
    const now = performance.now();
    const dt = this.lastFrameTime === 0
      ? 1 / 60
      : Math.min(0.1, Math.max(0, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;
    if (this.mode === 'physics' && this.engine) {
      this.engine.step(dt);
      this.syncPhysicsToRig();
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };
}
