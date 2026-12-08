/** Lightweight, framework-free engineering workbench for physics tuning. */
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
  { label: '举手欢呼', pose: [500, 387, 500, 593, 500, 1000, 640, 0, 500, 612, 500, 406, 500, 425, 200, 1000] },
  { label: '前倾鞠躬', pose: [500, 387, 500, 430, 500, 575, 800, 724, 500, 612, 500, 570, 500, 425, 200, 275] },
  { label: '半蹲', pose: [500, 500, 303, 500, 500, 575, 800, 724, 500, 500, 696, 500, 500, 425, 200, 275] },
  { label: '右脚抬起', pose: [500, 340, 500, 720, 500, 575, 800, 724, 500, 612, 500, 406, 500, 425, 200, 275] },
  { label: '大字展开', pose: [500, 395, 500, 593, 522, 500, 500, 0, 500, 605, 500, 406, 478, 500, 500, 1000] },
];

const SERVO_GROUPS: { title: string; isRight: boolean; ids: number[] }[] = [
  { title: '左臂 · ID6–8', isRight: false, ids: [6, 7, 8] },
  { title: '右臂 · ID14–16', isRight: true, ids: [14, 15, 16] },
  { title: '左腿 · ID9–13', isRight: false, ids: [9, 10, 11, 12, 13] },
  { title: '右腿 · ID1–5', isRight: true, ids: [1, 2, 3, 4, 5] },
];

const TEMPLATE = `
<div class="app">
  <header class="toolbar">
    <div class="brand">TONYBOT <span>SIM</span></div>
    <div class="segmented" id="mode-switch">
      <button type="button" data-mode="fk" class="active">FK 运动学</button>
      <button type="button" data-mode="physics">Rapier3D 物理</button>
    </div>
    <div class="toolbar-divider"></div>
    <div class="toolbar-group">
      <button type="button" class="chip active" id="toggle-overlay">CoM</button>
      <button type="button" class="chip" id="toggle-labels">舵机 ID</button>
      <button type="button" class="chip active" id="toggle-grid">网格</button>
      <button type="button" class="chip active" id="toggle-fk-align" title="FK 模式：支撑脚平贴地面 / 躯干锁定竖直">支撑脚贴平</button>
    </div>
    <div class="spacer"></div>
    <div class="status-pill">
      <span class="status-dot" id="status-dot"></span>
      <span id="scene-status">模型加载中…</span>
    </div>
    <div class="toolbar-group">
      <button type="button" class="chip" id="reset-stand">复位站立</button>
      <button type="button" class="chip" id="reset-view">重置视角</button>
      <button type="button" class="chip" id="toggle-theme">暗色</button>
      <button type="button" class="chip active" id="toggle-right-panel" title="展开/收起右侧参数面板">面板</button>
    </div>
  </header>

  <div class="workspace" id="workspace">
    <aside class="sidebar sidebar-left" id="left-drop-target">
      <div class="sidebar-tabs" id="left-tabbar">
        <div class="seg-wrap">
          <button type="button" data-left-tab="library" class="active" id="library-title">动作库</button>
          <button type="button" data-left-tab="presets">姿态 / 导入</button>
        </div>
        <button type="button" class="icon-btn" id="quick-import" title="导入本地 .rob 动作文件">+ .rob</button>
      </div>
      <div class="sidebar-body">
        <div class="tab-page no-scroll active" id="left-tab-library">
          <div class="library-toolbar">
            <div class="library-row">
              <input type="search" id="action-search" placeholder="搜索动作名称或编号…" />
            </div>
            <div class="library-row">
              <select id="category-select"><option value="">全部分类</option></select>
            </div>
          </div>
          <div class="action-list" id="action-list"></div>
        </div>
        <div class="tab-page" id="left-tab-presets">
          <div class="section-label">常用标定姿态</div>
          <div class="preset-grid" id="preset-grid"></div>
          <div class="section-label">.ROB 动作导入</div>
          <div class="dropzone" id="dropzone">
            <strong>拖入 .rob 文件</strong>
            <span>或点击选择 · ACT-40 / EYPT 实时解析</span>
            <input type="file" id="rob-file" accept=".rob,application/octet-stream" />
          </div>
          <div class="file-info" id="file-info"></div>
        </div>
      </div>
    </aside>

    <main class="stage">
      <div class="viewport" id="viewport"></div>
      <div class="hud">
        <span class="hud-mode-tag" id="hud-mode">FK</span>
        <span class="badge warn" id="hud-badge">待机</span>
        <span class="hud-sep"></span>
        <span class="hud-item">倾角 <b id="hud-tilt">--</b></span>
        <span class="hud-item">P/R <b id="hud-pr">--</b></span>
        <span class="hud-sep"></span>
        <span class="hud-item">
          <span class="lamps">
            <span class="lamp" id="lamp-l"><i></i>L</span>
            <span class="lamp" id="lamp-r"><i></i>R</span>
          </span>
          <b id="hud-support">--</b>
        </span>
        <span class="hud-sep"></span>
        <span class="hud-item">裕度 <b id="hud-margin">--</b></span>
        <span class="hud-item">CoM <b id="hud-com">--</b></span>
      </div>
      <div class="stage-note">物理仿真参考 · 非实机安全认证</div>
      <div class="player">
        <button type="button" class="primary" id="play">播放</button>
        <button type="button" id="restart" title="从头播放">重播</button>
        <div class="timeline">
          <span class="time-readout" id="time-now">0.0s</span>
          <input type="range" id="timeline" min="0" max="1000" step="1" value="0" />
          <span class="time-readout" id="time-total">0.0s</span>
        </div>
        <div class="speed-group" id="speed-group">
          <button type="button" data-speed="0.5">0.5x</button>
          <button type="button" data-speed="1" class="active">1x</button>
          <button type="button" data-speed="1.5">1.5x</button>
          <button type="button" data-speed="2">2x</button>
        </div>
        <button type="button" id="loop" class="active">循环</button>
      </div>
    </main>

    <aside class="sidebar sidebar-right">
      <div class="sidebar-tabs tabbar">
        <div class="seg-wrap">
          <button type="button" data-tab="servos" class="active">16 路舵机</button>
          <button type="button" data-tab="physics">物理标定</button>
        </div>
      </div>
      <div class="sidebar-body">
        <div class="tab-page active" id="tab-servos">
          <div id="servo-groups"></div>
        </div>
        <div class="tab-page" id="tab-physics">
          <div class="card">
            <div class="card-title">外力扰动测试</div>
            <div class="btn-row">
              <button type="button" id="push-front">前推测试</button>
              <button type="button" id="push-side">侧推测试</button>
            </div>
            <div class="tune-row">
              <div class="tune-head"><span>冲量大小</span><b id="val-push">1.5 N·s</b></div>
              <input type="range" id="tune-push" min="0.2" max="3" step="0.1" value="1.5" />
            </div>
          </div>

          <div class="card">
            <div class="card-title">环境与接触</div>
            <div class="tune-row">
              <div class="tune-head"><span>重力加速度</span><b id="val-gravity">-9.81 m/s²</b></div>
              <input type="range" id="tune-gravity" min="-20" max="0" step="0.01" value="-9.81" />
            </div>
            <div class="tune-row">
              <div class="tune-head"><span>地面摩擦</span><b id="val-friction">0.95</b></div>
              <input type="range" id="tune-friction" min="0.05" max="1.5" step="0.05" value="0.95" />
              <div class="tune-hint">调到 0.05 可验证冰面打滑</div>
            </div>
          </div>

          <div class="card">
            <div class="card-title">伺服动力学</div>
            <div class="tune-row">
              <div class="tune-head"><span>PD 刚度倍率</span><b id="val-stiffness">1.00×</b></div>
              <input type="range" id="tune-stiffness" min="0.2" max="2.5" step="0.05" value="1" />
            </div>
            <div class="tune-row">
              <div class="tune-head"><span>PD 阻尼倍率</span><b id="val-damping">1.00×</b></div>
              <input type="range" id="tune-damping" min="0.2" max="2.5" step="0.05" value="1" />
            </div>
            <label class="checkbox-row"><span>倒地自动断电</span><input type="checkbox" id="cut-motors" checked /></label>
            <label class="checkbox-row"><span>伺服保持（闭环补偿）</span><input type="checkbox" id="servo-hold" /></label>
            <div class="section-note">默认关闭；常规官方动作（含「17号大鹏展翅」）在纯开环物理下即可稳定完成。</div>
          </div>

          <button type="button" class="full-width" id="export-physics">导出当前 physics.json</button>
          <div class="section-note">基线 v${DEFAULT_PHYSICS_CONFIG.version} · ${DEFAULT_PHYSICS_CONFIG.bodies.length} 刚体 / ${DEFAULT_PHYSICS_CONFIG.joints.length} 关节 · 1.5 kg</div>
        </div>
      </div>
      <div class="sticky-footer" id="servo-footer">
        <button type="button" class="full-width" id="zero-all">全部归零（立正）</button>
      </div>
    </aside>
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
  let lightTheme = true;
  let fkAlign: FkGroundAlignMode = 'support-foot';
  document.documentElement.dataset.theme = 'light';

  const scene = new TonybotScene(el<HTMLElement>(root, '#viewport'), {
    modelUrl: '/tonybot-assets/tonybot_rigged.glb',
    mode: 'fk',
    showGrid: true,
    showLabels: false,
    showPhysicsOverlay: true,
    theme: 'light',
    onLoadStateChange(state) {
      const status = el<HTMLElement>(root, '#scene-status');
      const dot = el<HTMLElement>(root, '#status-dot');
      status.textContent = state.error
        ? `模型加载失败: ${state.error}`
        : state.loading ? '模型加载中…' : 'GLB 模型已就绪';
      dot.className = `status-dot${state.error ? ' error' : state.ready ? ' ready' : ''}`;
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
  const hudMode = el<HTMLElement>(root, '#hud-mode');
  const lampL = el<HTMLElement>(root, '#lamp-l');
  const lampR = el<HTMLElement>(root, '#lamp-r');
  const hudSupport = el<HTMLElement>(root, '#hud-support');
  const errorNodes = new Map<number, HTMLElement>();

  function updateTelemetry(telemetry: PhysicsTelemetry | null): void {
    if (!telemetry) {
      engineReady = false;
      hudMode.textContent = 'FK MODE';
      hudTilt.textContent = '--';
      hudPr.textContent = '--';
      hudCom.textContent = '--';
      hudMargin.textContent = '--';
      lampL.classList.remove('on');
      lampR.classList.remove('on');
      hudSupport.textContent = 'FK 运动学';
      hudBadge.textContent = 'FK 运动学';
      hudBadge.className = 'badge warn';
      for (const node of errorNodes.values()) node.textContent = '';
      return;
    }
    engineReady = true;
    hudMode.textContent = 'RAPIER 3D';
    hudTilt.textContent = `${telemetry.torsoTiltDeg.toFixed(1)}°`;
    hudPr.textContent = `${telemetry.torsoPitchDeg.toFixed(1)}° / ${telemetry.torsoRollDeg.toFixed(1)}°`;
    const [cx, cy, cz] = telemetry.stability.com;
    hudCom.textContent = `${(cx * 100).toFixed(1)}, ${(cy * 100).toFixed(1)}, ${(cz * 100).toFixed(1)}`;
    const margin = telemetry.stability.stabilityMarginMeters;
    hudMargin.textContent = `${margin >= 0 ? '+' : ''}${(margin * 1000).toFixed(1)} mm`;
    lampL.classList.toggle('on', telemetry.feetGrounded.includes('l_foot'));
    lampR.classList.toggle('on', telemetry.feetGrounded.includes('r_foot'));
    const grounded = telemetry.feetGrounded.length;
    hudSupport.textContent = grounded === 2 ? '双脚接地' : grounded === 1 ? '单脚支撑' : '腾空';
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

  /* ---------- servo sliders ---------- */
  const servoGroups = el<HTMLElement>(root, '#servo-groups');
  servoGroups.innerHTML = SERVO_GROUPS.map((group) => `
    <details class="servo-group ${group.isRight ? 'r' : ''}" open>
      <summary>${group.title}</summary>
      <div class="servo-list">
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
    </details>
  `).join('');
  for (const node of servoGroups.querySelectorAll<HTMLElement>('[data-err]')) {
    errorNodes.set(Number(node.dataset.err), node);
  }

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

  /* ---------- playback ---------- */
  const timelineInput = el<HTMLInputElement>(root, '#timeline');
  const timeNow = el<HTMLElement>(root, '#time-now');
  const timeTotal = el<HTMLElement>(root, '#time-total');
  const playButton = el<HTMLButtonElement>(root, '#play');
  const loopButton = el<HTMLButtonElement>(root, '#loop');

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

  function loadFrames(frames: ActionFrame[], speed = 1): void {
    timeline = new PoseTimeline(frames, {
      loop: loopButton.classList.contains('active'),
      speed,
    });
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
  el<HTMLElement>(root, '#speed-group').addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-speed]');
    if (!button) return;
    timeline.setSpeed(Number(button.dataset.speed));
    for (const item of el<HTMLElement>(root, '#speed-group').querySelectorAll('button')) {
      item.classList.toggle('active', item === button);
    }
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

  /* ---------- toolbar ---------- */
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
  function toggleChip(id: string, toggle: () => boolean): void {
    const button = el<HTMLButtonElement>(root, id);
    button.addEventListener('click', () => {
      button.classList.toggle('active', toggle());
    });
  }
  toggleChip('#toggle-overlay', () => scene.togglePhysicsOverlay());
  toggleChip('#toggle-labels', () => scene.toggleServoLabels());
  toggleChip('#toggle-grid', () => scene.toggleGrid());
  const fkAlignButton = el<HTMLButtonElement>(root, '#toggle-fk-align');
  fkAlignButton.addEventListener('click', () => {
    fkAlign = fkAlign === 'support-foot' ? 'torso-locked' : 'support-foot';
    scene.setFkGroundAlign(fkAlign);
    fkAlignButton.textContent = fkAlign === 'support-foot' ? '支撑脚贴平' : '躯干锁定';
    fkAlignButton.classList.toggle('active', fkAlign === 'support-foot');
  });
  el<HTMLElement>(root, '#toggle-theme').addEventListener('click', (event) => {
    lightTheme = !lightTheme;
    document.documentElement.dataset.theme = lightTheme ? 'light' : 'dark';
    scene.applyTheme(lightTheme);
    (event.currentTarget as HTMLElement).textContent = lightTheme ? '暗色' : '亮色';
  });
  const workspaceEl = el<HTMLElement>(root, '#workspace');
  const toggleRightButton = el<HTMLButtonElement>(root, '#toggle-right-panel');
  toggleRightButton.addEventListener('click', () => {
    const collapsed = workspaceEl.classList.toggle('right-collapsed');
    toggleRightButton.classList.toggle('active', !collapsed);
    requestAnimationFrame(() => scene.resize());
  });
  el<HTMLElement>(root, '#reset-view').addEventListener('click', () => scene.resetView());
  el<HTMLElement>(root, '#reset-stand').addEventListener('click', () => {
    applyPose([...STAND_POSE]);
    scene.resetPhysics(STAND_POSE);
  });

  function push(impulse: Vec3): void {
    if (scene.getMode() !== 'physics') {
      const physicsButton = el<HTMLButtonElement>(root, '#mode-switch button[data-mode="physics"]');
      physicsButton.click();
    }
    const send = () => scene.applyTorsoImpulse(impulse);
    if (engineReady) send();
    else window.setTimeout(send, 600);
  }
  el<HTMLElement>(root, '#push-front').addEventListener('click', () => push([0, 0, pushMagnitude]));
  el<HTMLElement>(root, '#push-side').addEventListener('click', () => push([pushMagnitude, 0, 0]));

  /* ---------- presets & action library ---------- */
  const presetGrid = el<HTMLElement>(root, '#preset-grid');
  presetGrid.innerHTML = CALIBRATION_POSES
    .map((preset, index) => `<button type="button" data-preset="${index}">${preset.label}</button>`)
    .join('');
  presetGrid.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-preset]');
    if (!button) return;
    const preset = CALIBRATION_POSES[Number(button.dataset.preset)];
    loadFrames([{ duration: 1200, pose: preset.pose }]);
  });

  const actionList = el<HTMLElement>(root, '#action-list');
  const categorySelect = el<HTMLSelectElement>(root, '#category-select');
  const actionSearch = el<HTMLInputElement>(root, '#action-search');
  let actions: ActionIndex['actions'] = [];

  function renderActions(): void {
    const category = categorySelect.value;
    const keyword = actionSearch.value.trim().toLowerCase();
    const filtered = actions.filter((action) => {
      if (category && action.category !== category) return false;
      if (!keyword) return true;
      return [action.name, action.labels?.['zh-CN'], action.labels?.['en-US'], action.slug]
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

  categorySelect.addEventListener('change', renderActions);
  actionSearch.addEventListener('input', renderActions);
  actionList.addEventListener('click', (event) => {
    const item = (event.target as HTMLElement).closest<HTMLElement>('.action-item[data-slug]');
    if (!item) return;
    const slug = item.dataset.slug!;
    void fetch(`/tonybot-data/official-actions/actions/${slug}.json`)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json() as Promise<ActionJson>;
      })
      .then((action) => {
        const frames: ActionFrame[] = action.frames.map((frame) => ({
          duration: frame.duration,
          durationMs: frame.duration,
          pose: frame.pose,
        }));
        loadFrames(frames);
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
    el<HTMLElement>(root, '#library-title').textContent = `动作库 (${index.total})`;
    categorySelect.innerHTML = '<option value="">全部分类</option>' + categories.categories
      .map((category) => `<option value="${category.key}">${category.name} (${categories.counts?.[category.key] ?? ''})</option>`)
      .join('');
    renderActions();
  }).catch(() => {
    actionList.innerHTML = '<div class="file-info">动作库加载失败，请检查 /tonybot-data 映射</div>';
  });

  /* ---------- .rob upload ---------- */
  const dropzone = el<HTMLElement>(root, '#dropzone');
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
      loadFrames(frames);
      fileInfo.textContent = `${file.name} · ${rob.frameCount} 帧 · ${rob.tag || 'ACT-40'}`;
    } catch (error) {
      fileInfo.textContent = `解析失败: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  dropzone.addEventListener('click', () => fileInput.click());
  el<HTMLElement>(root, '#quick-import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    if (fileInput.files?.[0]) void handleRobFile(fileInput.files[0]);
  });
  dropzone.addEventListener('dragover', (event) => {
    event.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    dropzone.classList.remove('dragover');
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
  el<HTMLInputElement>(root, '#cut-motors').addEventListener('change', (event) => {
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

  /* ---------- tabs ---------- */
  el<HTMLElement>(root, '#left-tabbar').addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-left-tab]');
    if (!button) return;
    for (const item of root.querySelectorAll<HTMLButtonElement>('#left-tabbar button[data-left-tab]')) {
      item.classList.toggle('active', item === button);
    }
    for (const page of root.querySelectorAll<HTMLElement>('[id^="left-tab-"]')) {
      page.classList.toggle('active', page.id === `left-tab-${button.dataset.leftTab}`);
    }
  });

  const servoFooter = el<HTMLElement>(root, '#servo-footer');
  root.querySelector<HTMLElement>('.tabbar')!.addEventListener('click', (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-tab]');
    if (!button) return;
    for (const item of root.querySelectorAll<HTMLButtonElement>('.tabbar button')) {
      item.classList.toggle('active', item === button);
    }
    for (const page of root.querySelectorAll<HTMLElement>('.sidebar-right .tab-page')) {
      page.classList.toggle('active', page.id === `tab-${button.dataset.tab}`);
    }
    servoFooter.style.display = button.dataset.tab === 'servos' ? '' : 'none';
  });

  updateServoReadouts();
  updateTimelineUi();
}
