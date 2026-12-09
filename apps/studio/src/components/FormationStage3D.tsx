import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  loadTonybotGlb,
  poseToJointAngles,
  SERVO_LAYOUT,
  setServoAngle,
  type TonybotGlbRig,
} from "@avorenq/tonybot-sim";
import {
  FORMATION_STAND_POSE,
  type CameraPresetId,
  type FormationCollisionPair,
  type FormationRobotUnit,
  type FormationRoleGroup,
  type StageSceneTheme,
} from "../types/formation";
import { frameFormation, type FormationFrameInsets } from "./formationCamera";

const GLB_URL = "/tonybot-assets/tonybot_rigged.glb";
/** 1.0 Three.js world unit = 1.0 real-world meter (Tonybot height = 0.38 m). */
const REAL_METER_SCALE = 0.38;
const COMPACT_INSETS = { left: 12, right: 12, top: 10, bottom: 10 };
const STAGE_UP = new THREE.Vector3(0, 1, 0);

const ROLE_COLORS: Record<FormationRoleGroup, number> = {
  "C位": 0x0a84ff,
  "左翼": 0x30d158,
  "右翼": 0xff9f0a,
  "后排": 0xbf5af2,
};

export interface FormationStage3DProps {
  units: FormationRobotUnit[];
  /** Per-unit live 16-channel pose keyed by unit.id (updated smoothly at 60fps via ref or prop). */
  posesRef: React.MutableRefObject<Record<string, number[]>>;
  sceneTheme: StageSceneTheme;
  cameraPreset: CameraPresetId;
  frameInsets?: FormationFrameInsets;
  frameRevision?: number;
  appTheme: "dark" | "light";
  selectedUnitId?: string | null;
  collisions?: FormationCollisionPair[];
  showSafetyRings?: boolean;
  showLabels?: boolean;
  compact?: boolean;
  isActive?: boolean;
  onSelectUnit?: (unitId: string | null) => void;
  onMoveUnit?: (unitId: string, x: number, z: number) => void;
}

interface StageUnitHandle {
  unitId: string;
  slotGroup: THREE.Group;
  rig: TonybotGlbRig;
  baseRing: THREE.Mesh;
  safetyRing: THREE.Mesh;
  labelSprite: THREE.Sprite;
  lastLabelText: string;
  lastRoleColor: number;
}

function makeLabelTexture(title: string, subtitle: string, accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 280;
  canvas.height = 84;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Pill background
    ctx.fillStyle = "rgba(12, 16, 26, 0.84)";
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 3;
    const r = 20;
    ctx.beginPath();
    ctx.roundRect(6, 6, canvas.width - 12, canvas.height - 12, r);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#ffffff";
    ctx.font = "700 24px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(title, canvas.width / 2, subtitle ? 32 : 43);

    if (subtitle) {
      ctx.fillStyle = "rgba(215, 226, 245, 0.85)";
      ctx.font = "500 17px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(subtitle, canvas.width / 2, 58);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function disposeGroupResources(group: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  group.traverse((obj) => {
    const drawable = obj as THREE.Mesh | THREE.Sprite;
    if ("geometry" in drawable && drawable.geometry) geometries.add(drawable.geometry);
    if (!drawable.material) return;
    const list = Array.isArray(drawable.material) ? drawable.material : [drawable.material];
    for (const material of list) {
      if ("map" in material && material.map instanceof THREE.Texture) textures.add(material.map);
      materials.add(material);
    }
  });
  textures.forEach((texture) => texture.dispose());
  materials.forEach((material) => material.dispose());
  geometries.forEach((geometry) => geometry.dispose());
}

function concertBackdropTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 384;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const wash = ctx.createLinearGradient(0, 0, 0, canvas.height);
    wash.addColorStop(0, "#0b1327");
    wash.addColorStop(0.62, "#20254c");
    wash.addColorStop(1, "#31294f");
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "rgba(160, 192, 249, .13)";
    for (let y = 8; y < canvas.height; y += 6) {
      for (let x = 5; x < canvas.width; x += 5) ctx.fillRect(x, y, 1, 1);
    }
    ctx.fillStyle = "#5c77a8";
    ctx.fillRect(8, 326, 112, 1);
    ctx.fillStyle = "#9a81c1";
    ctx.fillRect(8, 344, 112, 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function floorLightTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const glow = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    glow.addColorStop(0, "rgba(255, 255, 255, .75)");
    glow.addColorStop(0.38, "rgba(255, 255, 255, .36)");
    glow.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(canvas);
}

function buildSceneDecor(sceneTheme: StageSceneTheme, appTheme: "dark" | "light") {
  const decor = new THREE.Group();

  if (sceneTheme === "concert") {
    const bg = 0x0e1323;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.MeshStandardMaterial({ color: 0x171f32, roughness: 0.82 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.008;
    ground.receiveShadow = true;
    decor.add(ground);

    const deck = new THREE.Mesh(
      new THREE.CylinderGeometry(3.44, 3.54, 0.105, 96),
      new THREE.MeshStandardMaterial({ color: 0x202a40, roughness: 0.62, metalness: 0.24 })
    );
    deck.position.y = -0.0525;
    deck.receiveShadow = true;
    decor.add(deck);

    const edge = new THREE.Mesh(
      new THREE.RingGeometry(3.385, 3.397, 96),
      new THREE.MeshBasicMaterial({ color: 0x809dd9, side: THREE.DoubleSide })
    );
    edge.rotation.x = -Math.PI / 2;
    edge.position.y = 0.002;
    decor.add(edge);

    const seams = new THREE.PolarGridHelper(3.28, 8, 4, 96, 0x323e54, 0x39465e);
    seams.position.y = 0.001;
    decor.add(seams);

    const panelGeometry = new THREE.BoxGeometry(0.57, 1.48, 0.075);
    const panelFrame = new THREE.MeshStandardMaterial({ color: 0x131d30, roughness: 0.74, metalness: 0.16 });
    const panelFace = new THREE.MeshBasicMaterial({ map: concertBackdropTexture() });
    const screenGeometry = new THREE.PlaneGeometry(0.534, 1.38);
    const railGeometry = new THREE.BoxGeometry(0.57, 0.046, 0.10);
    const railMaterial = new THREE.MeshStandardMaterial({ color: 0x485471, roughness: 0.47, metalness: 0.52 });
    for (let index = -4; index <= 4; index += 1) {
      const angle = index * 0.174;
      const segment = new THREE.Group();
      segment.position.set(Math.sin(angle) * 3.25, 0.76, -Math.cos(angle) * 3.25);
      segment.rotation.y = -angle;
      const frame = new THREE.Mesh(panelGeometry, panelFrame);
      const screen = new THREE.Mesh(screenGeometry, panelFace);
      screen.position.z = 0.04;
      const rail = new THREE.Mesh(railGeometry, railMaterial);
      rail.position.y = 0.77;
      segment.add(frame, screen, rail);
      decor.add(segment);
    }

    const poolTexture = floorLightTexture();
    const poolGeometry = new THREE.PlaneGeometry(2.6, 2.8);
    for (const [x, z, color] of [[-1.5, -0.8, 0x719fd8], [0, -1.55, 0xa08dc7], [1.5, -0.8, 0x7798cb]]) {
      const pool = new THREE.Mesh(poolGeometry, new THREE.MeshBasicMaterial({
        map: poolTexture, color, transparent: true, opacity: 0.24, depthWrite: false,
        blending: THREE.AdditiveBlending,
      }));
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(x, 0.0015, z);
      decor.add(pool);
    }

    return { decor, bgColor: bg, fogColor: bg };
  }

  if (sceneTheme === "redcarpet") {
    const bg = appTheme === "dark" ? 0x120d14 : 0xf4eee8;
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      new THREE.MeshStandardMaterial({
        color: appTheme === "dark" ? 0x1b1620 : 0xe9e1d8,
        roughness: 0.72,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    decor.add(floor);
    const joints = new THREE.GridHelper(10, 20,
      appTheme === "dark" ? 0x423541 : 0xbcafa5,
      appTheme === "dark" ? 0x332933 : 0xcec1b7
    );
    joints.position.y = 0.001;
    decor.add(joints);

    // Crimson ceremonial red carpet runway
    const carpet = new THREE.Mesh(
      new THREE.BoxGeometry(1.55, 0.012, 4.6),
      new THREE.MeshStandardMaterial({
        color: 0x891934,
        roughness: 0.94,
      })
    );
    carpet.position.y = 0.006;
    carpet.receiveShadow = true;
    decor.add(carpet);

    // Gold border trim along carpet
    for (const sx of [-0.74, 0.74]) {
      const trim = new THREE.Mesh(
        new THREE.BoxGeometry(0.035, 0.014, 4.6),
        new THREE.MeshStandardMaterial({
          color: 0xd4a442,
          metalness: 0.7,
          roughness: 0.3,
        })
      );
      trim.position.set(sx, 0.007, 0);
      decor.add(trim);
    }

    // Gold stanchion posts along both sides
    const postGeo = new THREE.CylinderGeometry(0.009, 0.013, 0.31, 16);
    const baseGeo = new THREE.CylinderGeometry(0.032, 0.044, 0.012, 20);
    const ballGeo = new THREE.SphereGeometry(0.019, 16, 12);
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xc29b5e,
      metalness: 0.65,
      roughness: 0.34,
    });
    const ropeMaterial = new THREE.LineBasicMaterial({ color: 0x926178 });
    for (const sx of [-0.95, 0.95]) {
      for (let index = 0; index < 5; index += 1) {
        const z = -1.8 + index * 0.9;
        const post = new THREE.Mesh(postGeo, goldMat);
        post.position.set(sx, 0.155, z);
        post.castShadow = true;
        const base = new THREE.Mesh(baseGeo, goldMat);
        base.position.set(sx, 0.006, z);
        const ball = new THREE.Mesh(ballGeo, goldMat);
        ball.position.set(sx, 0.318, z);
        decor.add(post, base, ball);
        if (index < 4) {
          const points = Array.from({ length: 11 }, (_, i) => {
            const t = i / 10;
            return new THREE.Vector3(sx, 0.277 - 0.14 * t * (1 - t), z + 0.9 * t);
          });
          decor.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), ropeMaterial));
        }
      }
    }

    return { decor, bgColor: bg, fogColor: bg };
  }

  if (sceneTheme === "campus") {
    const bg = appTheme === "dark" ? 0x0f1b2b : 0xdcebf8;
    const turf = new THREE.Mesh(
      new THREE.PlaneGeometry(12, 12),
      new THREE.MeshStandardMaterial({
        color: appTheme === "dark" ? 0x1d4330 : 0x5ea368,
        roughness: 0.9,
      })
    );
    turf.rotation.x = -Math.PI / 2;
    turf.receiveShadow = true;
    decor.add(turf);
    const mowMaterial = new THREE.MeshStandardMaterial({
      color: appTheme === "dark" ? 0x234b37 : 0x66ac72, roughness: 0.92,
    });
    const mowGeometry = new THREE.PlaneGeometry(12, 0.6);
    for (let index = -4; index <= 4; index += 1) {
      const band = new THREE.Mesh(mowGeometry, mowMaterial);
      band.rotation.x = -Math.PI / 2;
      band.position.set(0, 0.0005, index * 1.2);
      band.receiveShadow = true;
      decor.add(band);
    }

    // Crisp white parade-ground boundary & center cross
    const lineMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.56,
    });
    const borderW = 3.8;
    const borderD = 2.6;
    const edges: Array<[number, number, number, number]> = [
      [0, -borderD / 2, borderW, 0.025],
      [0, borderD / 2, borderW, 0.025],
      [-borderW / 2, 0, 0.025, borderD],
      [borderW / 2, 0, 0.025, borderD],
      [0, 0, borderW, 0.014],
    ];
    for (const [ex, ez, ew, ed] of edges) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(ew, ed), lineMat);
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(ex, 0.003, ez);
      decor.add(strip);
    }

    return { decor, bgColor: bg, fogColor: bg };
  }

  // Default: "lab" precision metric floor
  const bg = appTheme === "dark" ? 0x0c0f16 : 0xedf1f7;
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(12, 12),
    new THREE.MeshStandardMaterial({
      color: appTheme === "dark" ? 0x121722 : 0xe4e9f2,
      roughness: 0.82,
      metalness: 0.08,
    })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  decor.add(floor);

  // 20 cm metric precision grid (6m / 30 divisions = 0.20 m per cell)
  const grid = new THREE.GridHelper(
    6.0,
    30,
    appTheme === "dark" ? 0x2a3b5e : 0x9aa8bf,
    appTheme === "dark" ? 0x1b2436 : 0xcbd4e2
  );
  grid.position.y = 0.002;
  decor.add(grid);
  const majorGrid = new THREE.GridHelper(
    6, 6, appTheme === "dark" ? 0x425575 : 0x8397af, appTheme === "dark" ? 0x2d3b53 : 0xa9b8c9
  );
  majorGrid.position.y = 0.003;
  decor.add(majorGrid);

  return { decor, bgColor: bg, fogColor: bg };
}

export const FormationStage3D: React.FC<FormationStage3DProps> = ({
  units,
  posesRef,
  sceneTheme,
  cameraPreset,
  frameInsets = COMPACT_INSETS,
  frameRevision = 0,
  appTheme,
  selectedUnitId = null,
  collisions = [],
  showSafetyRings = true,
  showLabels = true,
  compact = false,
  isActive = true,
  onSelectUnit,
  onMoveUnit,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Latest props synced to animation loop via refs (avoids tearing down WebGL context)
  const unitsRef = useRef(units);
  const selectedRef = useRef(selectedUnitId);
  const collisionsRef = useRef(collisions);
  const showRingsRef = useRef(showSafetyRings);
  const showLabelsRef = useRef(showLabels);
  const cameraPresetRef = useRef(cameraPreset);
  const frameInsetsRef = useRef(frameInsets);
  const isActiveRef = useRef(isActive);
  const onSelectRef = useRef(onSelectUnit);
  const onMoveRef = useRef(onMoveUnit);

  unitsRef.current = units;
  selectedRef.current = selectedUnitId;
  collisionsRef.current = collisions;
  showRingsRef.current = showSafetyRings;
  showLabelsRef.current = showLabels;
  cameraPresetRef.current = cameraPreset;
  frameInsetsRef.current = frameInsets;
  isActiveRef.current = isActive;
  onSelectRef.current = onSelectUnit;
  onMoveRef.current = onMoveUnit;

  // Imperative scene objects shared across effects
  const engineRef = useRef<{
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    renderer: THREE.WebGLRenderer;
    controls: OrbitControls;
    decorGroup: THREE.Group | null;
    collisionLinesGroup: THREE.Group;
    unitHandles: Map<string, StageUnitHandle>;
    refocus: (resetCamera?: boolean) => void;
    resize: () => void;
  } | null>(null);

  // 1. Mount WebGLRenderer, Lights, OrbitControls, Pointer Drag & Animation Loop ONCE
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 120);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.style.display = "block";
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = 0.55;

    // Clean 3-point lighting
    const hemi = new THREE.HemisphereLight(0xdbe8ff, 0x262d3d, 0.95);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.55);
    keyLight.position.set(2.4, 4.2, 2.8);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 14;
    const d = 3.2;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0004;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x7cc4ff, 0.65);
    rimLight.position.set(-2.5, 2.2, -2.5);
    scene.add(rimLight);

    const collisionLinesGroup = new THREE.Group();
    scene.add(collisionLinesGroup);

    const unitHandles = new Map<string, StageUnitHandle>();
    let framing: ReturnType<typeof frameFormation> | undefined;
    let orbitTime = 0;
    let previousFrameTime = 0;
    let manualCamera = false;
    const startManualCamera = () => { manualCamera = true; };
    controls.addEventListener("start", startManualCamera);
    let drag: {
      id: string; pointerId: number; startX: number; startY: number;
      dx: number; dz: number; maxX: number; maxZ: number; moved: boolean;
    } | null = null;

    const refocus = (resetCamera = false) => {
      if (drag) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (!w || !h) return;
      const preset = cameraPresetRef.current;
      framing = frameFormation(unitsRef.current, preset, w, h, camera.fov, frameInsetsRef.current, compact);
      camera.setViewOffset(w, h, framing.offsetX, framing.offsetY, w, h);
      controls.maxDistance = Math.max(8.5, framing.distance * 1.8);
      if (resetCamera) {
        orbitTime = 0;
        manualCamera = false;
      }
      if (!manualCamera) {
        controls.target.copy(framing.target);
        camera.position.copy(framing.position);
      }
      controls.update();
      if (scene.fog instanceof THREE.Fog) {
        scene.fog.near = Math.max(5.5, framing.distance + framing.radius);
        scene.fog.far = Math.max(16, scene.fog.near + 8);
      }
    };

    const resize = () => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (!w || !h) return;
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      if (renderer.getPixelRatio() !== pixelRatio) renderer.setPixelRatio(pixelRatio);
      renderer.setSize(w, h);
      refocus();
    };
    resize();

    const ro = new ResizeObserver(() => resize());
    ro.observe(container);

    const engine = {
      scene,
      camera,
      renderer,
      controls,
      decorGroup: null as THREE.Group | null,
      collisionLinesGroup,
      unitHandles,
      refocus,
      resize,
    };
    engineRef.current = engine;

    // Interactive Raycaster: click robot to select, drag on ground to reposition
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPoint = new THREE.Vector3();

    const setNdcFromEvent = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      ndc.y = -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    };

    const pickUnitAtEvent = (ev: PointerEvent): string | null => {
      setNdcFromEvent(ev);
      raycaster.setFromCamera(ndc, camera);
      const targets: THREE.Object3D[] = [];
      for (const h of unitHandles.values()) {
        targets.push(h.rig.scene, h.baseRing);
      }
      const hits = raycaster.intersectObjects(targets, true);
      if (!hits.length) return null;
      let curr: THREE.Object3D | null = hits[0].object;
      while (curr) {
        if (curr.userData?.formationUnitId) {
          return String(curr.userData.formationUnitId);
        }
        curr = curr.parent;
      }
      return null;
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (ev.button !== 0 || compact || drag) return;
      const picked = pickUnitAtEvent(ev);
      onSelectRef.current?.(picked);
      const unit = unitsRef.current.find((entry) => entry.id === picked);
      if (!unit || !onMoveRef.current || !raycaster.ray.intersectPlane(groundPlane, hitPoint)) return;

      ev.preventDefault();
      ev.stopImmediatePropagation();
      renderer.domElement.setPointerCapture(ev.pointerId);
      drag = {
        id: unit.id, pointerId: ev.pointerId, startX: ev.clientX, startY: ev.clientY,
        dx: unit.x - hitPoint.x, dz: unit.z - hitPoint.z,
        maxX: Math.max(2.4, Math.abs(unit.x)), maxZ: Math.max(2.2, Math.abs(unit.z)),
        moved: false,
      };
      controls.enabled = false;
      renderer.domElement.style.cursor = "grabbing";
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (!drag || ev.pointerId !== drag.pointerId || !onMoveRef.current) return;
      if (!drag.moved && Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) < 4) return;
      setNdcFromEvent(ev);
      raycaster.setFromCamera(ndc, camera);
      if (raycaster.ray.intersectPlane(groundPlane, hitPoint)) {
        drag.moved = true;
        const x = Math.max(-drag.maxX, Math.min(drag.maxX, hitPoint.x + drag.dx));
        const z = Math.max(-drag.maxZ, Math.min(drag.maxZ, hitPoint.z + drag.dz));
        onMoveRef.current(drag.id, Number(x.toFixed(3)), Number(z.toFixed(3)));
      }
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (!drag || ev.pointerId !== drag.pointerId) return;
      const { moved } = drag;
      drag = null;
      controls.enabled = true;
      renderer.domElement.style.cursor = "";
      if (moved) refocus();
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);

    const orbitOffset = new THREE.Vector3();
    let rafId = 0;
    const startTime = performance.now();

    const renderLoop = (now: number) => {
      rafId = window.requestAnimationFrame(renderLoop);
      const elapsedFrame = previousFrameTime ? Math.min(0.05, (now - previousFrameTime) * 0.001) : 0;
      previousFrameTime = now;
      if (!isActiveRef.current) return;

      const elapsedSec = (now - startTime) * 0.001;

      if (cameraPresetRef.current === "orbit" && framing && !drag && !manualCamera) {
        orbitTime += elapsedFrame;
        orbitOffset.copy(framing.position).sub(framing.target).applyAxisAngle(STAGE_UP, orbitTime * 0.24);
        camera.position.copy(framing.target).add(orbitOffset);
      }

      // Collision ID set for pulsing red safety rings
      const collidingIds = new Set<string>();
      for (const pair of collisionsRef.current) {
        collidingIds.add(pair.aId);
        collidingIds.add(pair.bId);
      }
      const pulse = 0.55 + 0.45 * Math.sin(elapsedSec * 7.0);

      // Update every robot's position, yaw, rings, and 16-DOF FK pose!
      for (const unit of unitsRef.current) {
        const handle = unitHandles.get(unit.id);
        if (!handle) continue;

        handle.slotGroup.position.set(unit.x, 0, unit.z);
        handle.slotGroup.rotation.y = (unit.yawDeg * Math.PI) / 180;

        // Ring visuals
        const isSelected = selectedRef.current === unit.id;
        const isColliding = collidingIds.has(unit.id);
        const roleColor = ROLE_COLORS[unit.groupTag] ?? 0x0a84ff;

        const baseMat = handle.baseRing.material as THREE.MeshBasicMaterial;
        baseMat.color.setHex(isSelected ? 0xffffff : roleColor);
        baseMat.opacity = isSelected ? 0.95 : 0.7;

        handle.safetyRing.visible = showRingsRef.current || isColliding;
        const safeMat = handle.safetyRing.material as THREE.MeshBasicMaterial;
        if (isColliding) {
          safeMat.color.setHex(0xff453a);
          safeMat.opacity = 0.45 + pulse * 0.5;
        } else {
          safeMat.color.setHex(roleColor);
          safeMat.opacity = isSelected ? 0.42 : 0.16;
        }

        handle.labelSprite.visible = showLabelsRef.current && !compact;

        // Play the joint pose at the assigned mark and correct vertical floor clearance.
        const pose = posesRef.current[unit.id] ?? FORMATION_STAND_POSE;
        const angles = poseToJointAngles(pose);
        for (const servo of SERVO_LAYOUT) {
          const binding = handle.rig.servos[servo.id];
          if (binding) setServoAngle(binding, angles[servo.joint]);
        }

        const root = handle.rig.root;
        root.position.y = 0;
        handle.slotGroup.updateMatrixWorld(true);

        const alignedMinY = Math.min(
          handle.rig.probes.r_foot.minWorldY(),
          handle.rig.probes.l_foot.minWorldY()
        );
        if (Number.isFinite(alignedMinY)) {
          root.position.y -= alignedMinY;
        }
      }

      controls.update();
      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(renderLoop);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      controls.removeEventListener("start", startManualCamera);
      controls.dispose();
      for (const h of unitHandles.values()) {
        h.rig.dispose();
        disposeGroupResources(h.slotGroup);
        scene.remove(h.slotGroup);
      }
      unitHandles.clear();
      if (engine.decorGroup) {
        disposeGroupResources(engine.decorGroup);
        scene.remove(engine.decorGroup);
      }
      disposeGroupResources(collisionLinesGroup);
      scene.remove(collisionLinesGroup);
      renderer.dispose();
      engineRef.current = null;
    };
  }, [compact, posesRef]);

  // 2. Rebuild stage decor when sceneTheme or appTheme changes
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.decorGroup) {
      disposeGroupResources(engine.decorGroup);
      engine.scene.remove(engine.decorGroup);
    }
    const { decor, bgColor, fogColor } = buildSceneDecor(
      sceneTheme,
      appTheme
    );
    engine.scene.background = new THREE.Color(bgColor);
    engine.scene.fog = new THREE.Fog(fogColor, 5.5, 16);
    engine.scene.add(decor);
    engine.decorGroup = decor;
  }, [sceneTheme, appTheme]);

  const layoutCoordinates = units.map(({ x, z }) => x + "," + z).join(";");
  useEffect(() => {
    engineRef.current?.refocus();
  }, [layoutCoordinates, compact, sceneTheme, appTheme,
    frameInsets.left, frameInsets.right, frameInsets.top, frameInsets.bottom]);

  useEffect(() => {
    engineRef.current?.refocus(true);
  }, [cameraPreset, frameRevision]);

  // 4. Resize when returning to tab
  useEffect(() => {
    if (!isActive) return;
    const id = window.requestAnimationFrame(() => engineRef.current?.resize());
    return () => window.cancelAnimationFrame(id);
  }, [isActive]);

  // 5. Sync robot GLB instances + labels with `units` list
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    let cancelled = false;

    const currentIds = new Set(units.map((u) => u.id));
    // Dispose removed units
    for (const [id, handle] of engine.unitHandles.entries()) {
      if (!currentIds.has(id)) {
        handle.rig.dispose();
        disposeGroupResources(handle.slotGroup);
        engine.scene.remove(handle.slotGroup);
        engine.unitHandles.delete(id);
      }
    }

    // Update existing labels & load missing rigs
    const missing = units.filter((u) => !engine.unitHandles.has(u.id));
    for (const u of units) {
      const h = engine.unitHandles.get(u.id);
      if (!h) continue;
      const roleColor = ROLE_COLORS[u.groupTag] ?? 0x0a84ff;
      const sub = u.linkedIp
        ? `${u.groupTag} · ${u.linkedIp}`
        : `${u.groupTag}${u.mirrorPose ? " · 镜像" : ""}`;
      const key = `${u.name}|${sub}`;
      if (h.lastLabelText !== key || h.lastRoleColor !== roleColor) {
        const mat = h.labelSprite.material as THREE.SpriteMaterial;
        mat.map?.dispose();
        mat.map = makeLabelTexture(
          u.name,
          sub,
          `#${roleColor.toString(16).padStart(6, "0")}`
        );
        mat.needsUpdate = true;
        h.lastLabelText = key;
        h.lastRoleColor = roleColor;
      }
    }

    setLoading(missing.length > 0);
    if (missing.length === 0) {
      setErrorMsg(null);
      return;
    }

    setErrorMsg(null);

    void Promise.allSettled(
      missing.map(async (u) => {
        const rig = await loadTonybotGlb(GLB_URL, REAL_METER_SCALE);
        if (cancelled || !engineRef.current) {
          rig.dispose();
          return;
        }
        if (engineRef.current.unitHandles.has(u.id)) {
          rig.dispose();
          return;
        }

        const slotGroup = new THREE.Group();
        slotGroup.userData.formationUnitId = u.id;
        slotGroup.position.set(u.x, 0, u.z);
        slotGroup.rotation.y = (u.yawDeg * Math.PI) / 180;
        slotGroup.add(rig.scene);

        const roleColor = ROLE_COLORS[u.groupTag] ?? 0x0a84ff;

        // Inner crisp standing ring
        const baseRing = new THREE.Mesh(
          new THREE.RingGeometry(0.105, 0.125, 32),
          new THREE.MeshBasicMaterial({
            color: roleColor,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.72,
          })
        );
        baseRing.rotation.x = -Math.PI / 2;
        baseRing.position.y = 0.004;
        slotGroup.add(baseRing);

        // Outer arm-span safety ring (radius 0.24m => diameter 0.48m)
        const safetyRing = new THREE.Mesh(
          new THREE.RingGeometry(0.23, 0.242, 40),
          new THREE.MeshBasicMaterial({
            color: roleColor,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.18,
          })
        );
        safetyRing.rotation.x = -Math.PI / 2;
        safetyRing.position.y = 0.004;
        slotGroup.add(safetyRing);

        // Floating Canvas Sprite label above head
        const sub = u.linkedIp
          ? `${u.groupTag} · ${u.linkedIp}`
          : `${u.groupTag}${u.mirrorPose ? " · 镜像" : ""}`;
        const spriteMat = new THREE.SpriteMaterial({
          map: makeLabelTexture(
            u.name,
            sub,
            `#${roleColor.toString(16).padStart(6, "0")}`
          ),
          transparent: true,
          depthTest: false,
        });
        const labelSprite = new THREE.Sprite(spriteMat);
        labelSprite.scale.set(0.32, 0.096, 1);
        labelSprite.position.set(0, 0.47, 0);
        slotGroup.add(labelSprite);

        engineRef.current.scene.add(slotGroup);
        engineRef.current.unitHandles.set(u.id, {
          unitId: u.id,
          slotGroup,
          rig,
          baseRing,
          safetyRing,
          labelSprite,
          lastLabelText: `${u.name}|${sub}`,
          lastRoleColor: roleColor,
        });
      })
    ).then((results) => {
      if (cancelled) return;
      const failure = results.find((result) => result.status === "rejected");
      if (failure) setErrorMsg(String(failure.reason));
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [units]);

  // 6. Render red connecting warning lines between colliding robot pairs
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    disposeGroupResources(engine.collisionLinesGroup);
    engine.collisionLinesGroup.clear();

    const byId = new Map(units.map((u) => [u.id, u]));
    for (const pair of collisions) {
      const a = byId.get(pair.aId);
      const b = byId.get(pair.bId);
      if (!a || !b) continue;
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(a.x, 0.03, a.z),
        new THREE.Vector3(b.x, 0.03, b.z),
      ]);
      const line = new THREE.Line(
        geo,
        new THREE.LineBasicMaterial({ color: 0xff453a })
      );
      engine.collisionLinesGroup.add(line);
    }
  }, [collisions, units]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      <div ref={hostRef} className="h-full w-full" />
      {loading && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="ios-glass-strong rounded-full px-3.5 py-1.5 text-xs text-[var(--text)]">
            正在加载多机 3D 阵列模型 ({units.length} 台)...
          </div>
        </div>
      )}
      {errorMsg && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 ios-glass-strong rounded-xl px-3 py-1.5 text-xs text-[var(--danger)]">
          3D 阵列加载失败：{errorMsg}
        </div>
      )}
    </div>
  );
};
