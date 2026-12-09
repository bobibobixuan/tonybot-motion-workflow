# GroupControl Studio v1.5.1 架构与协议规格

> 文档版本：v1.5.1-r1　核对日期：2026-12-09
> 核对基准：`apps/group-control/group_control_pc/src-tauri/src/{models,catalog,store,network,state,commands,main}.rs`、`src/hooks/useControlStudio.ts`、`src/lib/api.ts`、`src/components/`、`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/.cargo/config.toml`、`CHANGELOG.md`。
> 本文只描述当前实现；`../legacy/` 与 `../design-system/` 仅作归档/设计说明，不参与构建。

> **与 Hiwonder Studio 的收口关系**：本规格描述的是**前代独立 UDP 群控版**（`apps/group-control/`，v1.5.1）。其 **UDP 9027/9025 群控核心** 与 **三机种 SQLite 动作库** 已收编进统一旗舰上位机 **[`apps/studio/`（Hiwonder Studio）](../README.md)**，并在 Studio 内新增 **TCP 9028 实时姿态群控** 与 **内置 3D 刚体物理仿真**。本目录作为轻量独立稳定版与历史对照保留；如需当前旗舰能力，请以 Studio 为准。

---

## 1. 总览

GroupControl Studio 是幻尔机器人（MechDog / Tonybot / LeArm）的 PC 群控台，当前活跃实现位于 `apps/group-control/group_control_pc/`，版本 **1.5.1**。

- 技术栈：**Tauri 2 + React 19 + TypeScript + Vite + Tailwind + Radix/shadcn 风格组件**；Rust 后端使用 `rusqlite`、`serde`、`tauri`。
- 定位：与 Android App `com.hiwonder.mechdog` v1.0.3 的 UDP 控制格式兼容；负责设备发现、动作库检索、逐机 Wi-Fi 链路校准、动作组编排与定向/广播发送。
- 边界：现有机器人协议**没有动作执行回执**；所有「校准」只验证发现响应与网络可达性，不会伪造「动作已执行」的确认。
- **演进收口**：本实现是前代独立纯 UDP 群控端；其 `network.rs` 的 UDP 9027/9025 发现/发送与 `catalog.rs` 的三机种 SQLite 动作库已并入 `apps/studio/` 的 `fleet_udp.rs` / `catalog.rs`，并由 Studio 演进为 TCP 9028 实时姿态群控 + 内置 3D 物理仿真。本文完整保留 v1.5.1 独立版规格，作为历史对照与轻量独立部署依据。

---

## 2. 架构

### 2.1 Rust 后端模块（`src-tauri/src/`）

| 模块 | 文件 | 职责 |
| :--- | :--- | :--- |
| 模型 | `models.rs` | `Robot`（MechDog/Tonybot/LeArm）、`ActionItem`、`DeviceInfo`、`DeviceAssignment`、`ActionGroup`、`SendReport`、`CalibrationEntry/Report`、`CalibratedSendReport`；`Robot::command()` 生成 UDP 指令 |
| 动作库 | `catalog.rs` | 用 `rusqlite` 打开 `<database_dir>/<Robot>.db`，查询 `command` 表 |
| 动作组存储 | `store.rs` | `action_groups.json` 的 v1 Document 读写、兼容旧裸数组、按编号排序与回读校验 |
| 网络 | `network.rs` | UDP 扫描、广播/定向发送、逐机 Wi-Fi RTT 校准与自适应补发 |
| 状态/路径 | `state.rs` | `ProjectPaths::discover()`：优先项目根 `databases/` + `action_groups.json`，否则用 Tauri `resource_dir()` / `app_data_dir()` |
| 命令 | `commands.rs` | 8 个 `#[tauri::command]` 桥接函数 |
| 入口 | `main.rs` | `tauri::Builder` + `app.manage(AppState)` + `generate_handler!` |

### 2.2 8 个 Tauri 命令

| 命令 | 参数 | 返回 | 说明 |
| :--- | :--- | :--- | :--- |
| `get_actions` | `robot: String` | `ActionItem[]` | 按机型查 SQLite 动作库 |
| `scan_devices` | — | `DeviceInfo[]` | UDP 发现 |
| `load_action_groups` | — | `ActionGroup[]` | 读取 `action_groups.json` |
| `save_action_groups` | `groups: ActionGroup[]` | `ActionGroupsSave` | 写入并回读确认，返回 `storagePath` |
| `send_broadcast` | `robot, action, actionType, repeat, delayMs` | `SendReport` | 广播单次/多次动作 |
| `send_assignments` | `assignments, repeat, delayMs` | `SendReport` | 按 IP 定向发送 |
| `calibrate_assignments` | `assignments, probeCount, probeTimeoutMs` | `CalibrationReport` | 仅校准，不发送动作 |
| `calibrate_and_send_assignments` | `assignments, probeCount, probeTimeoutMs` | `CalibratedSendReport` | 校准后按计划发送 |

前端通过 `src/lib/api.ts` 的 `invoke()` 一一对接；Rust 侧参数使用 camelCase（`delayMs`、`probeCount`、`probeTimeoutMs`）。

### 2.3 前端状态流与组件

`src/App.tsx` 极简：`useControlStudio()` 产出 `ControlStudio` 对象，交给 `<StudioShell studio={studio} />`。

`src/hooks/useControlStudio.ts` 是唯一状态中枢，管理：

- `catalog`（三机型动作库）、`groups`（动作组）、`devices`（当前编队）、`selectedKeys` / `selectedEntries`；
- `activeRobot` / `assignmentRobot` / `selectedAction` / `libraryQuery`；
- `groupNumber` / `groupName` / `selectedGroupNumber` / `resolvedGroup` / `visibleGroups`；
- `probeCount`（默认 3）、`probeTimeoutMs`（默认 280）、`calibration`、`calibrating`、`scanning`、`notice`。

关键流程：

1. `useEffect` 首次并行加载三套动作库与保存的动作组。
2. `scanDevices()` → `api.scanDevices()` → 用 `inferRobot(deviceId, activeRobot)` 推断机型，补默认动作，按 `deviceKey` 去重合并。
3. `applySelectedAction()` 把选中动作写入选中设备的 `robot/action/type/title`。
4. `sendSelected()` / `sendFormation()` / `sendGroup()` → `api.calibrateAndSendAssignments()`；`calibrateFormation()` 只调 `api.calibrateAssignments()`。
5. `saveGroup()` / `deleteGroup()` → `api.saveGroups()` → 后端写入后回读，再 `setGroups(saved.groups)`。
6. `sendGroup()` 发送前按 `device_id` 把动作组中的旧 IP 替换为当前在线 IP。

6 大组件（`src/components/`）：

| 组件 | 职责 |
| :--- | :--- |
| `StudioShell.tsx` | 三栏外壳与导航/状态灯 |
| `FleetSidebar.tsx` | 设备编队：扫描、手动添加、单选/Ctrl 多选、清空 |
| `RehearsalStage.tsx` | 编队舞台：逐机卡片、校准后发送 / 发送全编队 |
| `ActionLibrary.tsx` | 底部动作编排库：机型切换、动作检索、预设与已保存编排 |
| `ChoreographyEditor.tsx` | 动作编排编辑：编号、名称、设备分配 |
| `Inspector.tsx` | 右侧检视器：动作组引用、保存、删除、Wi-Fi 校准参数 |
| `ui.tsx` | 通用 UI 原语（如 `StatusDot`），非业务组件 |

---

## 3. UDP 群控协议完整规格

### 3.1 端口与发现

| 项 | 值 | 来源 |
| :--- | :--- | :--- |
| 发送端口 | **9027** | `network.rs::SEND_PORT` |
| 接收端口 | **9025** | `network.rs::RECEIVE_PORT` |
| 发现载荷 | `CMD|0|$` | `network.rs::PROBE_COMMAND` |
| 广播地址 | `255.255.255.255` | `Ipv4Addr::BROADCAST` |

`scan_devices()`：绑定 `0.0.0.0:9025`，开启广播，读超时 80ms，最多 4 秒；每 100ms 周期向 9027 广播一次 `CMD|0|$` 并收集回包。回包用 `String::from_utf8_lossy` 解码，去掉 `|END` 后的内容并 `trim()`，作为 `device_id`（如 `MechDog_01`）；按 `ip|device_id` 去重，最后按 IP 排序。

### 3.2 动作指令格式（`Robot::command(action_type, action)`）

| 机型 | 指令 | 示例 |
| :--- | :--- | :--- |
| **Tonybot / LeArm** | `CMD\|2\|<action>\|$` | `CMD\|2\|171\|$` |
| **MechDog** | `CMD\|2\|<type>\|<action>\|$` | `CMD\|2\|1\|7\|$` |

- 广播：`send_broadcast()` 对 `255.255.255.255:9027` 连续发送 `repeat.max(1)` 次，间隔 `delay_ms`。
- 定向：`send_assignments()` 对每台设备的 `ip:9027` 发送各自机型/动作对应的指令；任何一台发送失败计入 `failed`，不影响其他台。

### 3.3 逐机 Wi-Fi RTT 校准算法

`calibrate_with_socket()` 对每台设备单独执行：

1. 参数钳制：`probes = probe_count.clamp(2, 5)`，`timeout = probe_timeout_ms.clamp(80, 1500)` ms。
2. 每轮探测前 `drain_socket()` 清空残留；记录 `Instant`，向 `ip:9027` 发送 `CMD|0|$`；在 `timeout` 窗口内以最多 40ms 的读超时轮询 `9025` 回包。
3. 只接受源 IP 与目标一致、且 `device_id` 非空的回包；若期望 ID 非空且不以 `Manual_` 开头，还要求回包 ID 与期望一致，否则标记 `device-mismatch`。
4. 记录每次成功往返的 RTT；轮次间固定暂停 24ms。
5. 取**中位数 RTT**（偶数样本取排序后 `len/2` 位置）。
6. 状态判定：`offline`（0 次回应）、`unstable`（回应少于探测轮数）、`send-failed`（发送失败且无回应）、`device-mismatch`、`ready`（全部回应且 ID 匹配）。

自适应补发计划 `delivery_plan(replies, probes, median_rtt)`：

| 条件 | 补发次数 `copies` |
| :--- | :--- |
| `replies == 0` 或 `probes == 0` | `0`（不发送） |
| 全部回应且中位 RTT ≤ 90ms | `1` |
| `replies × 2 >= probes` | `2` |
| 其他 | `3` |

补发间隔：`delay = (median_rtt / 2 + 18).clamp(30, 160)` ms；无 RTT 样本时取 `80` ms。

`calibrate_and_send_assignments()` 用 `(ip, device_id)` 作为 key 把校准结果映射回每台设备，仅对 `copies > 0` 的设备按计划发送，返回 `CalibratedSendReport { calibration, delivery }`。

### 3.4 无执行回执边界（重要）

- 发现探测（`CMD|0|$`）有回包，因此可以用于 RTT 校准与可达性判断。
- **动作指令（`CMD|2|...|$`）没有执行回执**：`SendReport { sent, failed }` 只统计 `send_to()` 的系统调用成功次数，不代表机器人真的执行了动作。
- 因此 UI 文案应为「已按校准发送 / 校准完成」，不得表述为「动作执行成功」。

---

## 4. 动作库与动作组存储

### 4.1 SQLite 动作库

- 路径：`group_control_pc/databases/{MechDog,Tonybot,LeArm}.db`。
- 与 `apps/studio/resources/databases/` 下三份 DB **逐字节一致**（SHA-256 相同），属同源资产；packaged 安装时由 `tauri.conf.json::bundle.resources = ["../databases"]` 携带。
- 查询（`catalog.rs`）：

```sql
SELECT id, title, title_en, title_tw, action, type
FROM command
ORDER BY type, id
```

映射为 `ActionItem { id, title, titleEn?, titleTw?, action, type }`。

### 4.2 `action_groups.json` v1 Document 格式

`store.rs` 写入格式：

```json
{
  "version": 1,
  "groups": [
    {
      "number": 1,
      "name": "示例编排",
      "assignments": [
        {
          "ip": "192.0.2.42",
          "device_id": "MechDog_42",
          "robot": "MechDog",
          "action": 7,
          "type": 1,
          "title": "前进"
        }
      ]
    }
  ]
}
```

- `version` 缺省为 `1`；读取时同时兼容旧版**裸数组** `Legacy(Vec<ActionGroup>)`。
- 写入时按 `number` 排序、过滤空名称、`to_string_pretty` + `sync_all()`，写完立即 `load_groups()` 回读校验。
- 字段别名：`device_id` 兼容 `deviceId`，`type` 兼容 `actionType`。
- 路径发现（`state.rs`）：开发态优先项目根下的 `databases/` 与 `action_groups.json`；安装态数据库在 `resource_dir()/databases`，自定义动作组在 `app_data_dir()/action_groups.json`（Windows 通常为 `%APPDATA%/GroupControl Studio/`），避免安装目录写权限问题。

---

## 5. 本地构建与分发

### 5.1 首次构建（仓库不含预编译 exe）

仓库**不包含** `target/release-1.5.1/*.exe` 或已编译的安装包；首次使用必须本地构建：

```powershell
cd apps/group-control/group_control_pc
npm install
npm run check            # tsc -b --pretty false
npm run build            # tsc -b && vite build
cargo test --manifest-path .\src-tauri\Cargo.toml

npm run tauri -- build --no-bundle
# 需要安装包时：
npm run tauri -- build
```

- 前置：Node.js LTS、Rust 工具链、Windows C++ Build Tools（MSVC）、WebView2 Runtime。
- `.cargo/config.toml` 设定 `target-dir = "target/release-1.5.1"`，所有 cargo 产物集中在该目录；可执行文件位于 `target/release-1.5.1/release/group-control-studio.exe`。
- NSIS 配置：`bundle.targets = "nsis"`、`installMode = "currentUser"`、`startMenuFolder = "GroupControl Studio"`；安装包产物在 `target/release-1.5.1/release/bundle/nsis/GroupControl Studio_*_x64-setup.exe`。
- 启动脚本 `启动.vbs` / `启动.bat` 指向 `target/release-1.5.1/release/group-control-studio.exe`；**未构建时直接运行会找不到文件**。
- 分发：把 NSIS 安装包交给目标 Windows 用户即可；接收方无需 Rust/Node/项目目录。

### 5.2 升级版本号需同步的 6 处位置

| # | 位置 | 字段 |
| :--- | :--- | :--- |
| 1 | `group_control_pc/package.json` | `"version"` |
| 2 | `group_control_pc/src-tauri/tauri.conf.json` | `"version"`（同时决定 NSIS 安装包文件名） |
| 3 | `group_control_pc/src-tauri/Cargo.toml` | `[package] version` |
| 4 | `group_control_pc/.cargo/config.toml` | `build.target-dir = "target/release-<版本>"` |
| 5 | `group_control_pc/启动.vbs` 与 `启动.bat` | 可执行文件路径中的 `release-<版本>` |
| 6 | `CHANGELOG.md` 与 `更新日志/<日期>.md` | 版本标题与变更条目 |

> `group_control_pc/Cargo.lock` 与 `src-tauri/Cargo.lock` 中的版本号由 `cargo` 自动更新，不要手工编辑。

---

## 6. 遗留实现与设计资产（仅说明，不修改）

### 6.1 `../legacy/` — 已归档的两代实现

| 路径 | 内容 | 状态 |
| :--- | :--- | :--- |
| `legacy/python-tkinter/group_control_pc.py` | 最早的 Python tkinter 桌面实现 | 归档，不维护 |
| `legacy/rust-egui/` | eframe/egui 0.31 实现，`Cargo.toml` 版本 `1.1.0` | 归档，不维护 |

当前唯一活跃版本为 `../group_control_pc/`（v1.5.1）。

### 6.2 `../design-system/` — 设计规格资料

包含三份设计稿目录，仅供界面与交互参考，不参与构建：

- `groupcontrol-tauri/`（`MASTER.md`、`pages/control-console.md`）
- `groupcontrol-studio-rehearsal/`（`MASTER.md`、`pages/live-rehearsal.md`）
- `robot-group-control/`（`MASTER.md`）

---

## 相关文档

- [GroupControl Studio 顶层入口](../README.md)
- [group_control_pc 使用说明](../group_control_pc/README.md)
- [Hiwonder Studio 技术规格（TCP 9028 链路）](../../studio/docs/technical_spec_v0.2.0.md)
- [Hiwonder Studio CLI 手册](../../studio/docs/cli-and-troubleshooting.md)
