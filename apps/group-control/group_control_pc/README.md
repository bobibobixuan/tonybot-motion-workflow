# GroupControl Studio `v1.5.1`

幻尔机器人（MechDog / Tonybot / LeArm）群控电脑版，当前活跃实现位于统一单仓路径 **`apps/group-control/group_control_pc/`**。技术栈为 **Tauri 2 + React 19 + TypeScript + Vite + Tailwind + Radix/shadcn 风格组件**；网络协议、SQLite 动作库与 `action_groups.json` 由 Rust 后端负责，与 Android App `com.hiwonder.mechdog` v1.0.3 的 UDP 控制格式兼容。

> **历史归档**：早期 Python tkinter 版与 Rust egui v1.1.0 版已归档至 `apps/group-control/legacy/`，不再维护。

---

## 支持设备

- **MechDog** — 机器狗
- **Tonybot** — 人形机器人
- **LeArm** — 机械臂

---

## 首次运行前必须本地构建

**仓库不包含预编译 `.exe`**（无 `target/release-1.5.1/` 产物目录）。首次使用需先安装 Node.js LTS、Rust 工具链与 Windows C++ Build Tools（MSVC），然后：

```powershell
cd apps/group-control/group_control_pc
npm install
npm run check            # tsc -b --pretty false
npm run build            # tsc -b && vite build
cargo test --manifest-path .\src-tauri\Cargo.toml
npm run tauri -- build --no-bundle
```

`.cargo/config.toml` 将产物集中到 `target/release-1.5.1/`，可执行文件为：

```powershell
.\target\release-1.5.1\release\group-control-studio.exe
```

构建完成后可双击 `启动.vbs` 无黑屏启动；`启动.bat` 仅为兼容旧用法保留。**未构建时直接运行启动脚本会找不到可执行文件。**

需要安装包时执行 `npm run tauri -- build`，NSIS 产物位于 `target/release-1.5.1/release/bundle/nsis/GroupControl Studio_*_x64-setup.exe`，可直接分发给其他 Windows 用户（接收方无需 Rust、Node 或项目目录）。

---

## 控制台操作

1. 在左侧「设备编队」扫描设备；漏扫时可用加号手动填写设备 IP 与 ID。
2. 中央「设备编队舞台」按编号展示每台机器人；单击选择，按住 `Ctrl` 可多选。
3. 底部「动作编排库」切换机型、检索预设动作或已保存编排；预设可分配给选中设备，已保存编排可引用、编辑或直接发送。
4. 使用舞台底部的「校准后发送」或「发送全编队」：先逐机探测，测响应率与中位延迟，再按 IP 定向发送；离线或 ID 不匹配的设备会跳过。
5. 右侧「动作编排」可保存编号与名称（即使暂未分配设备）；保存后回读确认。自定义编排保留每台设备的 IP、ID、机型与动作。
6. 右侧「Wi-Fi 校准」可设置 2–5 轮探测与 80–1500ms 响应窗口。稳定链路发 1 次；不稳定链路最多补发 3 次，间隔由中位延迟推导。

> 现有协议**没有动作执行回执**：校准只验证设备发现响应与网络可达性，不会伪造「动作已执行」的确认。

---

## 通信协议速查

| 用途 | 格式 | 端口 | 说明 |
| :--- | :--- | :--- | :--- |
| 扫描 | `CMD\|0\|$` | 发 9027 | 广播到 `255.255.255.255` |
| 响应 | 设备 ID（如 `MechDog_01`） | 收 9025 | 去掉 `\|END` 后作为设备 ID |
| Wi-Fi 校准 | `CMD\|0\|$` | 9027 / 9025 | 按 IP 定向探测，等待该机回应 |
| 快速动作 | 原 APK 控制格式 | 发 9027 | 广播，适合同类机器人同步 |
| 编队与动作组 | 原 APK 控制格式 | 发 9027 | 按 IP 定向，适合不同机器人各自动作 |

控制指令格式：

- **MechDog**：`CMD|2|<type>|<action>|$`
- **Tonybot / LeArm**：`CMD|2|<action>|$`

完整协议、RTT 校准算法与存储格式见 [架构与协议规格](../docs/architecture-and-protocol.md)。

---

## 工程结构

```text
apps/group-control/group_control_pc/
├── src/
│   ├── App.tsx                       # useControlStudio() + StudioShell
│   ├── hooks/useControlStudio.ts     # 前端唯一状态中枢
│   ├── components/                   # StudioShell / FleetSidebar / RehearsalStage /
│   │                                 # ActionLibrary / ChoreographyEditor / Inspector / ui
│   └── lib/                          # 类型、Tauri API 与机型辅助逻辑
├── src-tauri/
│   ├── src/                          # models / catalog / store / network / state / commands / main
│   ├── capabilities/、gen/、icons/
│   ├── Cargo.toml、tauri.conf.json
│   └── .cargo/config.toml            # target-dir = target/release-1.5.1
├── databases/                        # MechDog.db / Tonybot.db / LeArm.db
├── action_groups.json                # v1 Document 格式
├── 启动.vbs / 启动.bat
└── package.json / package-lock.json
```

`databases/` 下三份 DB 与 `apps/studio/resources/databases/` 同名文件逐字节一致（同源资产）。

---

## 本地数据

自定义动作组保存在 `action_groups.json`，为 v1 Document 格式（`{ "version": 1, "groups": [...] }`），同时兼容旧版裸数组。动作列表直接读取 `databases/` 下的三份 SQLite DB，无需额外导入。

安装版会把数据库随程序安装，并把自定义编排写入当前 Windows 用户的应用数据目录（通常为 `%APPDATA%/GroupControl Studio/action_groups.json`），普通用户安装、运行和保存均不需要管理员权限。

---

## 验证与文档

```powershell
npm run check
npm run build
cargo test --manifest-path .\src-tauri\Cargo.toml
```

- [GroupControl Studio 架构与协议规格（v1.5.1-r1）](../docs/architecture-and-protocol.md)
- [apps/group-control/ 顶层入口](../README.md)
