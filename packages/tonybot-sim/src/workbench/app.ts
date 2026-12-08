/** Spatial iOS-inspired engineering workbench for Tonybot simulation. */
import {
  DEFAULT_PHYSICS_CONFIG,
  JOINT_TO_SERVO_ID,
  SERVO_LAYOUT,
  STAND_POSE,
  formatServoAngle,
} from '../config.ts';
import { parseRobBuffer } from '../robParser.ts';
import { PoseTimeline } from '../timeline.ts';
import { TonybotScene } from '../render/tonybotScene.ts';
import type {
  ActionFrame,
  PhysicsTelemetry,
  Pose,
  SimMode,
  Vec3,
} from '../types.ts';
import type { FkGroundAlignMode } from '../render/fkGroundAlign.ts';

interface ActionIndex {
  total: number;
  actions: {
    id: number;
    name: string;
    slug: string;
    category: string;
    labels?: Record<string, string>;
    frame_count?: number;
  }[];
}

interface CategoryIndex {
  categories: { key: string; name: string }[];
  counts?: Record<string, number>;
}

interface ActionJson {
  name: string;
  frames: { index: number; duration: number; pose: number[] }[];
}

const CALIBRATION_POSES: { label: string; pose: Pose }[] = [
  { label: '立正', pose: STAND_POSE },
  { label: '双臂平举', pose: [500, 395, 500, 593, 500, 500, 500, 0, 500, 605, 500, 406, 500, 500, 500, 1000] },
  { label: '举手', pose: [500, 387, 500, 593, 500, 1000, 640, 0, 500, 612, 500, 406, 500, 425, 200, 1000] },
  { label: '鞠躬', pose: [500, 387, 500, 430, 500, 575, 800, 724, 500, 612, 500, 570, 500, 425, 200, 275] },
  { label: '半蹲', pose: [500, 500, 303, 500, 500, 575, 800, 724, 500, 500, 696, 500, 500, 425, 200, 275] },
  { label: '抬右脚', pose: [500, 340, 500, 720, 500, 575, 800, 724, 500, 612, 500, 406, 500, 425, 200, 275] },
  { label: '大字', pose: [500, 395, 500, 593, 522, 500, 500, 0, 500, 605, 500, 406, 478, 500, 500, 1000] },
];

type LimbKey = 'all' | 'l_arm' | 'r_arm' | 'l_leg' | 'r_leg';

const SERVO_GROUPS: { key: Exclude<LimbKey, 'all'>; title: string; isRight: boolean; ids: number[] }[] = [
  { key: 'l_arm', title: '左臂 · ID6–8', isRight: false, ids: [6, 7, 8] },
  { key: 'r_arm', title: '右臂 · ID14–16', isRight: true, ids: [14, 15, 16] },
  { key: 'l_leg', title: '左腿 · ID9–13', isRight: false, ids: [9, 10, 11, 12, 13] },
  { key: 'r_leg', title: '右腿 · ID1–5', isRight: true, ids: [1, 2, 3, 4, 5] },
];

const CATEGORY_ZH: Record<string, string> = {
  choreography: '编舞',
  dance: '舞蹈',
  floor: '倒地',
  greeting: '礼仪',
  kick: '踢腿',
  locomotion: '行走',
  manipulation: '抓取',
  other: '特技',
  posture: '姿态',
  punch: '出拳',
  slide: '侧滑',
  squat: '下蹲',
  twist: '扭身',
};

const SPEEDS = [0.5, 1, 1.5, 2] as const;

const TEMPLATE = `
<div class="spatial-app" id="spatial-app">
  <!-- Full-bleed 3D Canvas -->
  <div class="viewport" id="viewport"></div>

  <!-- Top Floating Islands -->
  <header class="top-bar">
    <!-- Left Island: Brand + Library Drawer Toggle -->
    <div class="island glass">
      <button type="button" class="pill-btn active" id="toggle-left-sheet" title="展开/收起动作库">动作库</button>
      <span class="vsep"></span>
      <div class="brand-chip">
        <span class="status-dot" id="status-dot"></span>
        <span>Tonybot</span>
      </div>
      <span class="now-playing" id="scene-status">加载中…</span>
    </div>

    <!-- Center Dynamic Island: Mode Switch + Compact Live Telemetry -->
    <div class="dynamic-island glass">
      <div class="segmented" id="mode-switch">
        <button type="button" data-mode="fk" class="active">FK</button>
        <button type="button" data-mode="physics">Rapier3D</button>
      </div>
      <div class="hud-strip" id="hud-strip">
        <span class="badge warn" id="hud-badge">FK</span>
        <span class="hud-kv">倾角 <b id="hud-tilt">--</b></span>
        <span class="hud-kv hud-hide-sm">P/R <b id="hud-pr">--</b></span>
        <span class="hud-kv">
          <span class="lamps">
            <span class="lamp" id="lamp-l"><i></i>L</span>
            <span class="lamp" id="lamp-r"><i></i>R</span>
          </span>
          <b id="hud-support">运动学</b>
        </span>
        <span class="hud-kv hud-hide-sm">裕度 <b id="hud-margin">--</b></span>
      </div>
    </div>

    <!-- Right Island: Reset + Display Popover + Inspector Drawer -->
    <div class="island glass">
      <button type="button" class="pill-btn" id="reset-stand" title="复位站立">复位</button>
      <button type="button" class="pill-btn" id="reset-view" title="重置相机视角">视角</button>
      <div class="popover-anchor">
        <button type="button" class="pill-btn" id="toggle-view-menu">显示</button>
        <div class="popover" id="view-popover">
          <div class="popover-title">视图叠层</div>
          <label class="ios-switch"><span>CoM 与支撑面</span><input type="checkbox" id="toggle-overlay" checked /></label>
          <label class="ios-switch"><span>舵机 ID 标注</span><input type="checkbox" id="toggle-labels" /></label>
          <label class="ios-switch"><span>地面参考网格</span><input type="checkbox" id="toggle-grid" checked /></label>
          <label class="ios-switch"><span>FK 支撑脚贴平</span><input type="checkbox" id="toggle-fk-align" checked /></label>
          <label class="ios-switch"><span>浅色外观</span><input type="checkbox" id="toggle-theme" /></label>
          <div class="popover-actions">
            <button type="button" id="quick-push-front">前推测试</button>
            <button type="button" id="quick-push-side">侧推测试</button>
          </div>
        </div>
      </div>
      <span class="vsep"></span>
      <button type="button" class="pill-btn" id="toggle-right-sheet" title="打开/收起调试面板">调试</button>
    </div>
  </header>

  <!-- Floating Left Sheet: Actions, Categories, Presets & .rob Import -->
  <aside class="sheet sheet-left glass" id="sheet-left">
    <div class="sheet-header">
      <div>
        <span class="sheet-title">动作库</span>
        <span class="sheet-sub" id="library-count"></span>
      </div>
      <button type="button" class="sheet-close" id="close-left-sheet" title="收起">✕</button>
    </div>
    <div class="search-wrap">
      <input type="search" class="search-input" id="action-search" placeholder="搜索 200 个动作或编号…" />
    </div>
    <div class="cat-pills" id="cat-pills"></div>
    <div class="preset-strip" id="preset-grid" title="快捷标定姿态"></div>
    <div class="action-list" id="action-list"></div>
    <div class="sheet-footer">
      <button type="button" class="import-bar" id="dropzone">导入 .rob 动作（支持全屏拖入）</button>
      <input type="file" id="rob-file" accept=".rob,application/octet-stream" />
      <div class="file-info" id="file-info"></div>
    </div>
  </aside>

  <!-- Floating Right Inspector Sheet (Collapsed by default so 3D takes center stage) -->
  <aside class="sheet sheet-right glass collapsed" id="sheet-right">
    <div class="sheet-seg-bar">
      <div class="segmented tabbar" id="right-tabbar">
        <button type="button" data-tab="physics" class="active">物理标定</button>
        <button type="button" data-tab="servos">16 路舵机</button>
      </div>
      <button type="button" class="sheet-close" id="close-right-sheet" title="收起">✕</button>
    </div>

    <div class="sheet-scroll">
      <!-- Physics Lab Page -->
      <div class="tab-page active" id="tab-physics">
        <div class="ios-card">
          <div class="ios-card-title"><span class="dot"></span>外力扰动</div>
          <div class="btn-pair">
            <button type="button" class="soft-btn" id="push-front">前推测试</button>
            <button type="button" class="soft-btn" id="push-side">侧推测试</button>
          </div>
          <div class="tune-row">
            <div class="tune-head"><span>冲量</span><b id="val-push">1.5 N·s</b></div>
            <input type="range" id="tune-push" min="0.2" max="3" step="0.1" value="1.5" />
          </div>
        </div>

        <div class="ios-card">
          <div class="ios-card-title"><span class="dot"></span>环境与接触</div>
          <div class="tune-row">
            <div class="tune-head"><span>重力加速度</span><b id="val-gravity">-9.81 m/s²</b></div>
            <input type="range" id="tune-gravity" min="-20" max="0" step="0.01" value="-9.81" />
          </div>
          <div class="tune-row">
            <div class="tune-head"><span>地面摩擦</span><b id="val-friction">0.95</b></div>
            <input type="range" id="tune-friction" min="0.05" max="1.5" step="0.05" value="0.95" />
            <div class="tune-hint">0.05 可模拟冰面打滑</div>
          </div>
        </div>

        <div class="ios-card">
          <div class="ios-card-title"><span class="dot"></span>伺服动力学</div>
          <div class="tune-row">
            <div class="tune-head"><span>PD 刚度</span><b id="val-stiffness">1.00×</b></div>
            <input type="range" id="tune-stiffness" min="0.2" max="2.5" step="0.05" value="1" />
          </div>
          <div class="tune-row">
            <div class="tune-head"><span>PD 阻尼</span><b id="val-damping">1.00×</b></div>
            <input type="range" id="tune-damping" min="0.2" max="2.5" step="0.05" value="1" />
          </div>
          <label class="ios-switch"><span>倒地自动断电</span><input type="checkbox" id="cut-motors" checked /></label>
          <label class="ios-switch"><span>伺服保持（闭环补偿）</span><input type="checkbox" id="servo-hold" /></label>
          <div class="note-text">常规官方动作（含 17 号大鹏展翅）在纯开环物理下即可稳定单脚站立。</div>
        </div>

        <div class="ios-card">
          <div class="ios-card-title"><span class="dot"></span>质心遥测 & 导出</div>
          <div class="tune-head"><span>CoM (cm)</span><b id="hud-com">--</b></div>
          <button type="button" class="soft-btn full" id="export-physics" style="margin-top:8px">导出 physics.json</button>
          <div class="note-text">v${DEFAULT_PHYSICS_CONFIG.version} · ${DEFAULT_PHYSICS_CONFIG.bodies.length} 刚体 / ${DEFAULT_PHYSICS_CONFIG.joints.length} 关节 · 1.5 kg</div>
        </div>
      </div>

      <!-- 16-Channel Servos Page with Limb Filter -->
      <div class="tab-page" id="tab-servos">
        <div class="limb-pills" id="limb-pills">
          <button type="button" data-limb="all" class="active">全部</button>
          <button type="button" data-limb="l_arm">左臂</button>
          <button type="button" data-limb="r_arm">右臂</button>
          <button type="button" data-limb="l_leg">左腿</button>
          <button type="button" data-limb="r_leg">右腿</button>
        </div>
        <div id="servo-groups"></div>
      </div>
    </div>

    <div class="sheet-footer" id="servo-footer" style="display:none">
      <button type="button" class="soft-btn full" id="zero-all">全部归零（立正）</button>
    </div>
  </aside>

  <!-- Centered Floating Playback Dock -->
  <div class="dock-wrap">
    <div class="dock glass">
      <button type="button" class="play-btn" id="play">播放</button>
      <button type="button" class="icon-circle" id="restart" title="从头播放">↺</button>
      <div class="timeline">
        <span class="time-readout" id="time-now">0.0s</span>
        <input type="range" id="timeline" min="0" max="1000" step="1" value="0" />
        <span class="time-readout" id="time-total">0.0s</span>
      </div>
      <button type="button" class="speed-cycle" id="speed-cycle" title="点击切换播放倍速">1x</button>
      <button type="button" class="icon-circle active" id="loop" title="循环播放">∞</button>
    </div>
  </div>

  <div class="footnote">物理仿真参考 · 非实机安全认证</div>

  <!-- Full-screen .rob Drop Overlay -->
  <div class="drop-overlay" id="drop-overlay">
    <strong>松开即可导入 .rob 动作文件</strong>
    <span>支持 ACT-40 明文与 EYPT 加密格式</span>
  </div>
</div>`;

function el<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const node = root.querySelector<T>(selector);
  if (!node) throw new Error(`Workbench DOM missing: ${selector}`);
  return node;
}

function downloadJson(data: unknown, fileName: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function mountWorkbench(root: HTMLElement): void {
  root.innerHTML = TEMPLATE;
  let currentPose: number[] = [...STAND_POSE];
  let timeline = new PoseTimeline([{ duration: 1200, pose: STAND_POSE }], { loop: true });
  let playing = false;
  let engineReady = false;
  let pushMagnitude = 1.5;
  let lightTheme = false;
  let fkAlign: FkGroundAlignMode = 'support-foot';
  let activeCategory = '';
  let activeLimb: LimbKey = 'all';
  let speedIndex = 1; // 1x
  let activeActionLabel = '已就绪';
  let userOverrodeCutMotors = false;
  const cutMotorsInput = el<HTMLInputElement>(root, '#cut-motors');

  function setCutMotors(enabled: boolean): void {
    cutMotorsInput.checked = enabled;
    scene.updatePhysicsConfig({ fallDetection: { cutMotorsOnFall: enabled } });
  }

  document.documentElement.dataset.theme = 'dark';

  const statusText = el<HTMLElement>(root, '#scene-status');
  const statusDot = el<HTMLElement>(root, '#status-dot');

  const scene = new TonybotScene(el<HTMLElement>(root, '#viewport'), {
    modelUrl: '/tonybot-assets/tonybot_rigged.glb',
    mode: 'fk',
    showGrid: true,
    showLabels: false,
    showPhysicsOverlay: true,
    theme: 'dark',
    onLoadStateChange(state) {
      statusText.textContent = state.error
        ? `加载失败: ${state.error}`
        : state.loading ? '模型加载中…' : activeActionLabel;
      statusDot.className = `status-dot${state.error ? ' error' : state.ready ? ' ready' : ''}`;
    },
    onTelemetry(telemetry) {
      updateTelemetry(telemetry);
    },
  });

  /* ---------- telemetry HUD ---------- */
  const hudTilt = el<HTMLElement>(root, '#hud-tilt');
  const hudPr = el<HTMLElement>(root, '#hud-pr');
  const hudCom = el<HTMLElement>(root, '#hud-com');
  const hudMargin = el<HTMLElement>(root, '#hud-margin');
  const hudBadge = el<HTMLElement>(root, '#hud-badge');
  const lampL = el<HTMLElement>(root, '#lamp-l');
  const lampR = el<HTMLElement>(root, '#lamp-r');
  const hudSupport = el<HTMLElement>(root, '#hud-support');
  const errorNodes = new Map<number, HTMLElement>();

  function updateTelemetry(telemetry: PhysicsTelemetry | null): void {
    if (!telemetry) {
      engineReady = false;
      hudTilt.textContent = '--';
      hudPr.textContent = '--';
      hudCom.textContent = '--';
      hudMargin.textContent = '--';
      lampL.classList.remove('on');
      lampR.classList.remove('on');
      hudSupport.textContent = '运动学';
      hudSupport.style.color = '';
      hudBadge.textContent = 'FK';
      hudBadge.className = 'badge warn';
      for (const node of errorNodes.values()) node.textContent = '';
      return;
    }
    engineReady = true;
    hudTilt.textContent = `${telemetry.torsoTiltDeg.toFixed(1)}°`;
    hudPr.textContent = `${telemetry.torsoPitchDeg.toFixed(1)}° / ${telemetry.torsoRollDeg.toFixed(1)}°`;
    const [cx, cy, cz] = telemetry.stability.com;
    hudCom.textContent = `${(cx * 100).toFixed(1)}, ${(cy * 100).toFixed(1)}, ${(cz * 100).toFixed(1)}`;
    const margin = telemetry.stability.stabilityMarginMeters;
    hudMargin.textContent = `${margin >= 0 ? '+' : ''}${(margin * 1000).toFixed(1)} mm`;
    lampL.classList.toggle('on', telemetry.feetGrounded.includes('l_foot'));
    lampR.classList.toggle('on', telemetry.feetGrounded.includes('r_foot'));
    const grounded = telemetry.feetGrounded.length;
    hudSupport.textContent = grounded === 2 ? '双脚' : grounded === 1 ? '单脚' : '腾空';
    hudSupport.style.color = grounded === 0 ? 'var(--danger)' : grounded === 1 ? 'var(--warn)' : '';
    const fallen = telemetry.fallen || telemetry.torsoTiltDeg > 48;
    const critical = margin < 0.015;
    hudBadge.textContent = fallen ? '倾倒' : critical ? '临界' : '平衡';
    hudBadge.className = `badge${fallen ? ' bad' : critical ? ' warn' : ''}`;
    for (const joint of telemetry.joints) {
      const servoId = JOINT_TO_SERVO_ID[joint.joint];
      const node = errorNodes.get(servoId);
      if (node) {
        const errorDeg = (joint.errorRad * 180) / Math.PI;
        node.textContent = `误差 ${errorDeg >= 0 ? '+' : ''}${errorDeg.toFixed(1)}°`;
        node.classList.toggle('high', Math.abs(errorDeg) > 8);
      }
    }
  }

  /* ---------- floating sheet toggles & popover ---------- */
  const leftSheet = el<HTMLElement>(root, '#sheet-left');
  const rightSheet = el<HTMLElement>(root, '#sheet-right');
  const toggleLeftBtn = el<HTMLButtonElement>(root, '#toggle-left-sheet');
  const toggleRightBtn = el<HTMLButtonElement>(root, '#toggle-right-sheet');

  function setLeftOpen(open: boolean): void {
    leftSheet.classList.toggle('collapsed', !open);
    toggleLeftBtn.classList.toggle('active', open);
  }
  function setRightOpen(open: boolean): void {
    rightSheet.classList.toggle('collapsed', !open);
    toggleRightBtn.classList.toggle('active', open);
  }
  toggleLeftBtn.addEventListener('click', () => setLeftOpen(leftSheet.classList.contains('collapsed')));
  el<HTMLElement>(root, '#close-left-sheet').addEventListener('click', () => setLeftOpen(false));
  toggleRightBtn.addEventListener('click', () => setRightOpen(rightSheet.classList.contains('collapsed')));
  el<HTMLElement>(root, '#close-right-sheet').addEventListener('click', () => setRightOpen(false));

  const viewPopover = el<HTMLElement>(root, '#view-popover');
  const viewMenuBtn = el<HTMLButtonElement>(root, '#toggle-view-menu');
  viewMenuBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = viewPopover.classList.toggle('open');
    viewMenuBtn.classList.toggle('active', open);
  });
  document.addEventListener('click', (event) => {
    if (!viewPopover.contains(event.target as Node) && event.target !== viewMenuBtn) {
      viewPopover.classList.remove('open');
      viewMenuBtn.classList.remove('active');
    }
  });

  /* ---------- servo sliders with limb filter ---------- */
  const servoGroups = el<HTMLElement>(root, '#servo-groups');
  servoGroups.innerHTML = SERVO_GROUPS.map((group) => `
    <div class="ios-card" data-limb-card="${group.key}">
      <div class="ios-card-title"><span class="dot ${group.isRight ? 'r' : ''}"></span>${group.title}</div>
      ${group.ids.map((id) => {
        const servo = SERVO_LAYOUT[id - 1];
        const value = currentPose[servo.channel];
        return `<div class="servo-row">
          <label title="ID${id} ${servo.labelZh}：${servo.motionZh}">ID${id} ${servo.labelZh.replace(/轴$/, '')}</label>
          <input type="range" min="0" max="1000" step="1" value="${value}" data-ch="${servo.channel}" />
          <span class="value" data-val="${id}">${value}</span>
          <div class="servo-meta">
            <span data-deg="${id}">${formatServoAngle(servo.channel, value)}</span>
            <span class="err" data-err="${id}"></span>
          </div>
        </div>`;
      }).join('')}
    </div>
  `).join('');
  for (const node of servoGroups.querySelectorAll<HTMLElement>('[data-err]')) {
    errorNodes.set(Number(node.dataset.err), node);
  }

  el<HTMLElement>(root, '#limb-pills').addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-limb]');
    if (!button) return;
    activeLimb = button.dataset.limb as LimbKey;
    for (const item of root.querySelectorAll<HTMLButtonElement>('#limb-pills button')) {
      item.classList.toggle('active', item === button);
    }
    for (const card of servoGroups.querySelectorAll<HTMLElement>('[data-limb-card]')) {
      card.style.display = activeLimb === 'all' || card.dataset.limbCard === activeLimb ? '' : 'none';
    }
  });

  function updateServoReadouts(): void {
    for (const servo of SERVO_LAYOUT) {
      const slider = servoGroups.querySelector<HTMLInputElement>(`input[data-ch="${servo.channel}"]`);
      const value = currentPose[servo.channel];
      if (slider && Number(slider.value) !== value) slider.value = String(value);
      const valueNode = servoGroups.querySelector<HTMLElement>(`[data-val="${servo.id}"]`);
      if (valueNode) valueNode.textContent = String(Math.round(value));
      const degreeNode = servoGroups.querySelector<HTMLElement>(`[data-deg="${servo.id}"]`);
      if (degreeNode) degreeNode.textContent = formatServoAngle(servo.channel, value);
    }
  }

  servoGroups.addEventListener('input', (event) => {
    const target = event.target as HTMLInputElement;
    if (target.type !== 'range') return;
    const channel = Number(target.dataset.ch);
    currentPose = [...currentPose];
    currentPose[channel] = Number(target.value);
    scene.setPose(currentPose);
    updateServoReadouts();
  });
  el<HTMLElement>(root, '#zero-all').addEventListener('click', () => {
    applyPose([...STAND_POSE]);
  });

  /* ---------- playback dock ---------- */
  const timelineInput = el<HTMLInputElement>(root, '#timeline');
  const timeNow = el<HTMLElement>(root, '#time-now');
  const timeTotal = el<HTMLElement>(root, '#time-total');
  const playButton = el<HTMLButtonElement>(root, '#play');
  const loopButton = el<HTMLButtonElement>(root, '#loop');
  const speedButton = el<HTMLButtonElement>(root, '#speed-cycle');

  function updateTimelineUi(): void {
    timelineInput.value = String(Math.round(timeline.progress * 1000));
    timeNow.textContent = `${timeline.time.toFixed(1)}s`;
    timeTotal.textContent = `${timeline.durationSeconds.toFixed(1)}s`;
  }

  function applyPose(pose: Pose): void {
    currentPose = [...pose];
    scene.setPose(currentPose);
    updateServoReadouts();
  }

  function loadFrames(
    frames: ActionFrame[],
    label?: string,
    options: { resetWorld?: boolean; initialPose?: Pose } = {},
  ): void {
    const startPose = options.resetWorld ? STAND_POSE : (options.initialPose ?? currentPose);
    timeline = new PoseTimeline(frames, {
      loop: loopButton.classList.contains('active'),
      speed: SPEEDS[speedIndex],
      initialPose: startPose,
    });
    if (label) {
      activeActionLabel = label;
      statusText.textContent = label;
    }
    if (options.resetWorld && scene.getMode() === 'physics') {
      scene.resetPhysics(STAND_POSE);
    }
    applyPose(timeline.sample());
    playing = true;
    playButton.textContent = '暂停';
    updateTimelineUi();
  }

  playButton.addEventListener('click', () => {
    playing = !playing;
    playButton.textContent = playing ? '暂停' : '播放';
  });
  el<HTMLElement>(root, '#restart').addEventListener('click', () => {
    timeline.reset();
    if (scene.getMode() === 'physics') {
      scene.resetPhysics(STAND_POSE);
    }
    applyPose(timeline.sample());
    playing = true;
    playButton.textContent = '暂停';
    updateTimelineUi();
  });
  timelineInput.addEventListener('input', () => {
    timeline.setProgress(Number(timelineInput.value) / 1000);
    applyPose(timeline.sample());
    updateTimelineUi();
  });
  speedButton.addEventListener('click', () => {
    speedIndex = (speedIndex + 1) % SPEEDS.length;
    const speed = SPEEDS[speedIndex];
    timeline.setSpeed(speed);
    speedButton.textContent = `${speed}x`;
  });
  loopButton.addEventListener('click', () => {
    const loop = !loopButton.classList.contains('active');
    loopButton.classList.toggle('active', loop);
    timeline.setLoop(loop);
  });

  let previousFrameTime = performance.now();
  const playbackTick = (now: number): void => {
    const dt = Math.min(0.1, Math.max(0, (now - previousFrameTime) / 1000));
    previousFrameTime = now;
    if (playing) {
      applyPose(timeline.update(dt));
      updateTimelineUi();
    }
    requestAnimationFrame(playbackTick);
  };
  requestAnimationFrame(playbackTick);

  /* ---------- mode & display switches ---------- */
  el<HTMLElement>(root, '#mode-switch').addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-mode]');
    if (!button) return;
    const mode = button.dataset.mode as SimMode;
    scene.setMode(mode);
    for (const item of root.querySelectorAll<HTMLButtonElement>('#mode-switch button')) {
      item.classList.toggle('active', item === button);
    }
    if (mode === 'fk') updateTelemetry(null);
  });

  el<HTMLInputElement>(root, '#toggle-overlay').addEventListener('change', () => scene.togglePhysicsOverlay());
  el<HTMLInputElement>(root, '#toggle-labels').addEventListener('change', () => scene.toggleServoLabels());
  el<HTMLInputElement>(root, '#toggle-grid').addEventListener('change', () => scene.toggleGrid());
  el<HTMLInputElement>(root, '#toggle-fk-align').addEventListener('change', (event) => {
    const checked = (event.target as HTMLInputElement).checked;
    fkAlign = checked ? 'support-foot' : 'torso-locked';
    scene.setFkGroundAlign(fkAlign);
  });
  el<HTMLInputElement>(root, '#toggle-theme').addEventListener('change', (event) => {
    lightTheme = (event.target as HTMLInputElement).checked;
    document.documentElement.dataset.theme = lightTheme ? 'light' : 'dark';
    scene.applyTheme(lightTheme);
  });

  el<HTMLElement>(root, '#reset-view').addEventListener('click', () => scene.resetView());
  el<HTMLElement>(root, '#reset-stand').addEventListener('click', () => {
    playing = false;
    playButton.textContent = '播放';
    timeline.reset();
    applyPose([...STAND_POSE]);
    if (scene.getMode() === 'physics') {
      scene.resetPhysics(STAND_POSE);
    }
    updateTimelineUi();
    activeActionLabel = '立正';
    statusText.textContent = '立正';
  });

  function push(impulse: Vec3): void {
    if (scene.getMode() !== 'physics') {
      el<HTMLButtonElement>(root, '#mode-switch button[data-mode="physics"]').click();
    }
    const send = () => scene.applyTorsoImpulse(impulse);
    if (engineReady) send();
    else window.setTimeout(send, 600);
  }
  el<HTMLElement>(root, '#push-front').addEventListener('click', () => push([0, 0, pushMagnitude]));
  el<HTMLElement>(root, '#push-side').addEventListener('click', () => push([pushMagnitude, 0, 0]));
  el<HTMLElement>(root, '#quick-push-front').addEventListener('click', () => push([0, 0, pushMagnitude]));
  el<HTMLElement>(root, '#quick-push-side').addEventListener('click', () => push([pushMagnitude, 0, 0]));

  /* ---------- presets & action library ---------- */
  const presetGrid = el<HTMLElement>(root, '#preset-grid');
  presetGrid.innerHTML = CALIBRATION_POSES
    .map((preset, index) => `<button type="button" class="preset-chip" data-preset="${index}">${preset.label}</button>`)
    .join('');
  presetGrid.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-preset]');
    if (!button) return;
    const preset = CALIBRATION_POSES[Number(button.dataset.preset)];
    loadFrames([{ duration: 1200, pose: preset.pose }], preset.label);
  });

  const actionList = el<HTMLElement>(root, '#action-list');
  const catPills = el<HTMLElement>(root, '#cat-pills');
  const actionSearch = el<HTMLInputElement>(root, '#action-search');
  let actions: ActionIndex['actions'] = [];

  function renderActions(): void {
    const keyword = actionSearch.value.trim().toLowerCase();
    const filtered = actions.filter((action) => {
      if (activeCategory && action.category !== activeCategory) return false;
      if (!keyword) return true;
      return [String(action.id), action.name, action.labels?.['zh-CN'], action.labels?.['en-US'], action.slug]
        .some((text) => text?.toLowerCase().includes(keyword));
    });
    actionList.innerHTML = filtered.map((action) => `
      <div class="action-item" data-slug="${action.slug}">
        <span class="aid">#${action.id}</span>
        <span class="aname">${action.name}</span>
        <span class="ameta">${action.frame_count ?? '-'}f</span>
      </div>
    `).join('') || '<div class="file-info">没有匹配的动作</div>';
  }

  actionSearch.addEventListener('input', renderActions);
  catPills.addEventListener('click', (event) => {
    const pill = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-cat]');
    if (!pill) return;
    activeCategory = pill.dataset.cat ?? '';
    for (const item of catPills.querySelectorAll('button')) {
      item.classList.toggle('active', item === pill);
    }
    renderActions();
  });

  actionList.addEventListener('click', (event) => {
    const item = (event.target as HTMLElement).closest<HTMLElement>('.action-item[data-slug]');
    if (!item) return;
    const slug = item.dataset.slug!;
    const meta = actions.find((a) => a.slug === slug);
    void fetch(`/tonybot-data/official-actions/actions/${slug}.json`)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json() as Promise<ActionJson>;
      })
      .then((action) => {
        const isFloorAction = meta?.category === 'floor' || meta?.id === 101 || meta?.id === 102;
        if (!userOverrodeCutMotors) {
          setCutMotors(!isFloorAction);
        }
        const frames: ActionFrame[] = action.frames.map((frame) => ({
          duration: frame.duration,
          durationMs: frame.duration,
          pose: frame.pose,
        }));
        loadFrames(frames, action.name, { resetWorld: true });
        for (const node of actionList.querySelectorAll('.action-item')) {
          node.classList.toggle('selected', node === item);
        }
      })
      .catch((error: unknown) => {
        el<HTMLElement>(root, '#file-info').textContent = `动作加载失败: ${String(error)}`;
      });
  });

  void Promise.all([
    fetch('/tonybot-data/official-actions/index.json').then((r) => r.json() as Promise<ActionIndex>),
    fetch('/tonybot-data/official-actions/categories.json').then((r) => r.json() as Promise<CategoryIndex>),
  ]).then(([index, categories]) => {
    actions = index.actions;
    el<HTMLElement>(root, '#library-count').textContent = `${index.total}`;
    catPills.innerHTML = [
      `<button type="button" class="cat-pill active" data-cat="">全部</button>`,
      ...categories.categories.map((c) => {
        const label = CATEGORY_ZH[c.key] ?? c.name;
        return `<button type="button" class="cat-pill" data-cat="${c.key}">${label}</button>`;
      }),
    ].join('');
    renderActions();
  }).catch(() => {
    actionList.innerHTML = '<div class="file-info">动作库加载失败</div>';
  });

  /* ---------- global .rob drag-and-drop & file import ---------- */
  const appEl = el<HTMLElement>(root, '#spatial-app');
  const dropOverlay = el<HTMLElement>(root, '#drop-overlay');
  const fileInput = el<HTMLInputElement>(root, '#rob-file');
  const fileInfo = el<HTMLElement>(root, '#file-info');

  async function handleRobFile(file: File): Promise<void> {
    try {
      const rob = parseRobBuffer(await file.arrayBuffer());
      const frames: ActionFrame[] = rob.frames.map((frame) => ({
        duration: frame.durationMs ?? frame.duration,
        durationMs: frame.durationMs,
        pose: frame.pose,
      }));
      loadFrames(frames, file.name.replace(/\.rob$/i, ''));
      fileInfo.textContent = `${file.name} · ${rob.frameCount} 帧`;
    } catch (error) {
      fileInfo.textContent = `解析失败: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  el<HTMLElement>(root, '#dropzone').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    if (fileInput.files?.[0]) void handleRobFile(fileInput.files[0]);
  });

  let dragDepth = 0;
  appEl.addEventListener('dragenter', (event) => {
    event.preventDefault();
    dragDepth++;
    dropOverlay.classList.add('visible');
  });
  appEl.addEventListener('dragover', (event) => event.preventDefault());
  appEl.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.classList.remove('visible');
  });
  appEl.addEventListener('drop', (event) => {
    event.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.remove('visible');
    const file = event.dataTransfer?.files[0];
    if (file) void handleRobFile(file);
  });

  /* ---------- physics tuning ---------- */
  const valGravity = el<HTMLElement>(root, '#val-gravity');
  const valFriction = el<HTMLElement>(root, '#val-friction');
  const valStiffness = el<HTMLElement>(root, '#val-stiffness');
  const valDamping = el<HTMLElement>(root, '#val-damping');
  const valPush = el<HTMLElement>(root, '#val-push');

  el<HTMLInputElement>(root, '#tune-gravity').addEventListener('input', (event) => {
    const value = Number((event.target as HTMLInputElement).value);
    valGravity.textContent = `${value.toFixed(2)} m/s²`;
    scene.updatePhysicsConfig({ gravity: [0, value, 0] });
  });
  el<HTMLInputElement>(root, '#tune-friction').addEventListener('input', (event) => {
    const value = Number((event.target as HTMLInputElement).value);
    valFriction.textContent = value.toFixed(2);
    scene.updatePhysicsConfig({ ground: { friction: value } });
  });
  el<HTMLInputElement>(root, '#tune-stiffness').addEventListener('input', (event) => {
    const value = Number((event.target as HTMLInputElement).value);
    valStiffness.textContent = `${value.toFixed(2)}×`;
    scene.updatePhysicsConfig({ stiffnessScale: value });
  });
  el<HTMLInputElement>(root, '#tune-damping').addEventListener('input', (event) => {
    const value = Number((event.target as HTMLInputElement).value);
    valDamping.textContent = `${value.toFixed(2)}×`;
    scene.updatePhysicsConfig({ dampingScale: value });
  });
  el<HTMLInputElement>(root, '#tune-push').addEventListener('input', (event) => {
    pushMagnitude = Number((event.target as HTMLInputElement).value);
    valPush.textContent = `${pushMagnitude.toFixed(1)} N·s`;
  });
  cutMotorsInput.addEventListener('change', (event) => {
    userOverrodeCutMotors = true;
    const checked = (event.target as HTMLInputElement).checked;
    scene.updatePhysicsConfig({ fallDetection: { cutMotorsOnFall: checked } });
  });
  el<HTMLInputElement>(root, '#servo-hold').addEventListener('change', (event) => {
    const enabled = (event.target as HTMLInputElement).checked;
    scene.updatePhysicsConfig({ servoHold: { enabled } });
  });
  el<HTMLElement>(root, '#export-physics').addEventListener('click', () => {
    downloadJson(scene.getPhysicsConfig(), 'physics.json');
  });

  /* ---------- right inspector tabs ---------- */
  const servoFooter = el<HTMLElement>(root, '#servo-footer');
  el<HTMLElement>(root, '#right-tabbar').addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-tab]');
    if (!button) return;
    for (const item of root.querySelectorAll<HTMLButtonElement>('#right-tabbar button')) {
      item.classList.toggle('active', item === button);
    }
    for (const page of root.querySelectorAll<HTMLElement>('#sheet-right .tab-page')) {
      page.classList.toggle('active', page.id === `tab-${button.dataset.tab}`);
    }
    servoFooter.style.display = button.dataset.tab === 'servos' ? '' : 'none';
  });

  updateServoReadouts();
  updateTimelineUi();
}
