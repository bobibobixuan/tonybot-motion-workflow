import React, { useEffect, useImperativeHandle, useRef, useState } from "react";
import { AlertTriangle, Box } from "lucide-react";
import {
  TonybotScene,
  type PhysicsConfigPatch,
  type PhysicsTelemetry,
  type SimMode,
  type StabilityReport,
  type TonybotLoadState,
} from "@avorenq/tonybot-sim";

const MODEL_URL = "/tonybot-assets/tonybot_rigged.glb";
export const FLOOR_ACTION_RE =
  /滚翻|俯卧撑|仰卧起坐|地板|陀螺|爬|躺|倒立|起身|roll|pushup|situp|floor|breakdance/i;

export interface TonybotSim3DHandle {
  resetPhysics: () => void;
  resetView: () => void;
  applyForwardPush: () => void;
  applySidePush: () => void;
  updatePhysicsConfig: (patch: PhysicsConfigPatch) => void;
  resetPhysicsConfig: () => void;
  setFloorMode: (enabled: boolean) => void;
  setOverlayVisible: (visible: boolean) => void;
  toggleLabels: () => boolean;
}

export interface TonybotSim3DViewportProps {
  pose: readonly number[];
  mode: SimMode;
  theme: "dark" | "light";
  actionName?: string;
  isActive?: boolean;
  onTelemetryChange?: (telemetry: PhysicsTelemetry | null) => void;
  onFkStabilityChange?: (report: StabilityReport | null) => void;
  onFloorModeAutoChange?: (floor: boolean) => void;
  onFallback2D?: () => void;
}

export const TonybotSim3DViewport = React.forwardRef<
  TonybotSim3DHandle,
  TonybotSim3DViewportProps
>(
  (
    {
      pose,
      mode,
      theme,
      actionName = "",
      isActive = true,
      onTelemetryChange,
      onFkStabilityChange,
      onFloorModeAutoChange,
      onFallback2D,
    },
    ref
  ) => {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const sceneRef = useRef<TonybotScene | null>(null);
    const poseRef = useRef<readonly number[]>(pose);
    const lastHudUpdateRef = useRef<number>(0);

    const onTelemetryRef = useRef(onTelemetryChange);
    const onFkRef = useRef(onFkStabilityChange);
    onTelemetryRef.current = onTelemetryChange;
    onFkRef.current = onFkStabilityChange;

    const [loadState, setLoadState] = useState<TonybotLoadState>({
      loading: true,
      ready: false,
    });

    poseRef.current = pose;

    useImperativeHandle(
      ref,
      () => ({
        resetPhysics: () => {
          sceneRef.current?.resetPhysics(poseRef.current);
        },
        resetView: () => {
          sceneRef.current?.resetView();
        },
        applyForwardPush: () => {
          sceneRef.current?.applyTorsoImpulse([0, 0, 0.8]);
        },
        applySidePush: () => {
          sceneRef.current?.applyTorsoImpulse([0.8, 0, 0]);
        },
        updatePhysicsConfig: (patch: PhysicsConfigPatch) => {
          sceneRef.current?.updatePhysicsConfig(patch);
        },
        resetPhysicsConfig: () => {
          sceneRef.current?.updatePhysicsConfig({
            gravity: [0, -9.81, 0],
            ground: { friction: 0.95 },
            stiffnessScale: 1.0,
            dampingScale: 1.0,
            servoHold: { enabled: false },
          });
        },
        setFloorMode: (enabled: boolean) => {
          sceneRef.current?.updatePhysicsConfig({
            fallDetection: { cutMotorsOnFall: !enabled },
          });
        },
        setOverlayVisible: (visible: boolean) => {
          sceneRef.current?.setOverlayLayers({
            com: visible,
            trail: visible,
            gravity: visible,
            colliders: visible,
          });
        },
        toggleLabels: () => {
          return sceneRef.current?.toggleServoLabels() ?? false;
        },
      }),
      []
    );

    // Auto-detect floor/rolling action when actionName changes
    useEffect(() => {
      const isFloor = FLOOR_ACTION_RE.test(actionName);
      onFloorModeAutoChange?.(isFloor);
      sceneRef.current?.updatePhysicsConfig({
        fallDetection: { cutMotorsOnFall: !isFloor },
      });
    }, [actionName, onFloorModeAutoChange]);

    // Mount full-bleed Three.js + Rapier3D scene once
    useEffect(() => {
      const el = hostRef.current;
      if (!el) return;

      let scene: TonybotScene | null = null;
      try {
        scene = new TonybotScene(el, {
          modelUrl: MODEL_URL,
          mode,
          theme,
          showGrid: true,
          showLabels: false,
          showPhysicsOverlay: true,
          fkGroundAlign: "support-foot",
          physicsConfig: {
            fallDetection: {
              maxTiltDeg: 48,
              minTorsoHeightMeters: 0.14,
              cutMotorsOnFall: !FLOOR_ACTION_RE.test(actionName),
            },
          },
          onLoadStateChange: (state) => {
            setLoadState(state);
          },
          onTelemetry: (next) => {
            if (!next) {
              onTelemetryRef.current?.(null);
              return;
            }
            const now = performance.now();
            if (now - lastHudUpdateRef.current >= 66) {
              lastHudUpdateRef.current = now;
              onTelemetryRef.current?.(next);
            }
          },
          onFkStability: (report) => {
            const now = performance.now();
            if (now - lastHudUpdateRef.current >= 66) {
              lastHudUpdateRef.current = now;
              onFkRef.current?.(report);
            }
          },
        });
        scene.setPose(poseRef.current);
        if (mode === "physics") {
          scene.resetPhysics(poseRef.current);
        }
        sceneRef.current = scene;
      } catch (err) {
        setLoadState({
          loading: false,
          ready: false,
          error: `3D WebGL 视口初始化失败: ${
            err instanceof Error ? err.message : String(err)
          }`,
        });
        return;
      }

      const observer = new ResizeObserver(() => {
        scene?.resize();
      });
      observer.observe(el);

      return () => {
        observer.disconnect();
        scene?.destroy();
        sceneRef.current = null;
      };
      // Mount once; mode/theme/pose sync via dedicated effects.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Sync pose
    useEffect(() => {
      sceneRef.current?.setPose(pose);
    }, [pose]);

    // Sync mode
    useEffect(() => {
      const scene = sceneRef.current;
      if (!scene) return;
      if (scene.getMode() !== mode) {
        scene.setMode(mode);
        if (mode === "physics") {
          scene.resetPhysics(poseRef.current);
        }
      }
    }, [mode]);

    // Sync theme
    useEffect(() => {
      sceneRef.current?.applyTheme(theme === "light");
    }, [theme]);

    // Resize smoothly when returning to the Action Studio tab
    useEffect(() => {
      if (!isActive) return;
      const raf = requestAnimationFrame(() => {
        sceneRef.current?.resize();
      });
      return () => cancelAnimationFrame(raf);
    }, [isActive]);

    return (
      <div className="relative w-full h-full select-none overflow-hidden">
        <div ref={hostRef} className="tonybot-viewport w-full h-full" />

        {loadState.loading && !loadState.error && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
            <div className="ios-glass px-4 py-2.5 rounded-full flex items-center gap-2.5 text-xs font-medium text-[var(--text)]">
              <Box className="w-4 h-4 text-[var(--accent)] animate-pulse" />
              <span>正在加载 3D 刚体模型与 Rapier3D 物理引擎...</span>
            </div>
          </div>
        )}

        {loadState.error && (
          <div className="absolute inset-0 flex items-center justify-center p-6 z-20 bg-[var(--bg)]/85 backdrop-blur-md">
            <div className="ios-glass-strong p-6 rounded-2xl max-w-sm text-center space-y-3">
              <AlertTriangle className="w-8 h-8 text-[var(--danger)] mx-auto" />
              <div className="text-sm font-semibold text-[var(--text)]">
                3D 物理视口加载受阻
              </div>
              <div className="text-xs font-mono text-[var(--muted)] break-all">
                {loadState.error}
              </div>
              {onFallback2D && (
                <button
                  onClick={onFallback2D}
                  className="ios-btn ios-btn-primary ios-btn-pill"
                >
                  切换至 2D 骨骼预览
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }
);

TonybotSim3DViewport.displayName = "TonybotSim3DViewport";
