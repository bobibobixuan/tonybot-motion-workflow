# GroupControl Studio

幻尔机器人 (Hiwonder) 群控电脑版，现以 **Tauri 2 + React + shadcn/Radix 组件模式 + Tailwind + Lucide** 重构为现代化桌面控制台。网络协议、SQLite 动作库和 `action_groups.json` 仍由 Rust 后端负责，和 Android App `com.hiwonder.mechdog` v1.0.3 保持兼容。

## 支持设备

- **MechDog** - 机器狗
- **Tonybot** - 人形机器人
- **LeArm** - 机械臂

## 启动

已构建版本请直接双击 `启动.vbs`，它会在后台打开 `target/release-1.5.1/release/group-control-studio.exe`，不会出现黑色命令行窗口。`启动.bat` 仅为兼容旧用法保留；Windows 双击批处理文件本身可能短暂显示命令行，因此需要无黑屏时请始终使用 `启动.vbs`。

首次开发构建需要 Rust 和 Windows C++ Build Tools：

```powershell
npm run tauri -- build --no-bundle
```

构建完成后也可以直接运行：

```powershell
.\target\release-1.5.1\release\group-control-studio.exe
```

## 控制台操作

1. 在左侧「设备编队」扫描设备；漏扫时可使用加号手动填写设备 IP 与 ID。
2. 中央「设备编队舞台」按编号展示每台机器人。单击选择，按住 `Ctrl` 可多选。
3. 在底部「动作编排库」中切换机器人类型、检索并选择预设动作或已保存编排。预设动作可分配到选中设备；选择已保存编排后可在右侧引用、编辑或直接发送。
4. 使用舞台底部的「校准后发送」或「发送全编队」。程序会先向每台设备发送发现探测，测量响应率和中位延迟，再按设备 IP 定向执行动作；离线或 ID 不匹配设备会跳过。
5. 右侧「动作编排」可保存编号和名称，即使暂未分配设备也可先建立；保存后会回读确认写入结果。自定义编排会保留每台设备的 IP、ID、机器人类型和动作。

右侧「Wi-Fi 校准」可设置 2 至 5 轮探测和响应窗口。稳定链路只发送一次；响应不稳定的设备按实测结果最多补发 3 次，并采用由中位延迟推导的间隔。现有机器人协议没有动作执行回执，因此校准验证的是设备发现响应和网络可达性，不会伪造“动作已执行”的确认。

## 通信协议

| 用途 | 格式 | 端口 | 说明 |
|------|------|------|------|
| 扫描 | `CMD\|0\|$` | 9027 | 广播到 `255.255.255.255` |
| 响应 | 设备 ID | 9025 | 例如 `MechDog_01` |
| Wi-Fi 校准 | `CMD\|0\|$` | 9027 / 9025 | 按设备 IP 定向探测并等待该设备的发现响应 |
| 快速动作 | 原 APK 控制格式 | 9027 | 广播发送，适合同类机器人同步动作 |
| 编队与动作组 | 原 APK 控制格式 | 9027 | 按设备 IP 连续定向发送，适合不同机器人同时执行不同动作 |

控制指令格式：

- MechDog: `CMD|2|<type>|<action>|$`
- Tonybot / LeArm: `CMD|2|<action>|$`

## 工程结构

- `src-tauri/src/models.rs` - 共享数据模型与协议指令格式
- `src-tauri/src/catalog.rs` - SQLite 动作库读取
- `src-tauri/src/store.rs` - 动作组兼容读写
- `src-tauri/src/network.rs` - UDP 扫描、逐机 Wi-Fi 校准和自适应定向发送
- `src-tauri/src/commands.rs` - 前端可调用的 Tauri 命令
- `src/hooks/useControlStudio.ts` - 前端状态、动作组检索和 Tauri 调用协调层
- `src/components/` - 编队、排练舞台、统一动作编排库、动作编辑器、检视器和通用 UI 组件
- `src/lib/` - 前端类型、Tauri API 与机器人辅助逻辑

## 本地数据

自定义动作组保存在 `action_groups.json`，格式与 Python 版完全兼容。动作列表直接读取 `databases/` 下的 `MechDog.db`、`Tonybot.db` 和 `LeArm.db`，无需额外导入。

安装版会将三份动作数据库随程序安装，并把自定义动作编排写入当前 Windows 用户的应用数据目录；因此普通用户安装、运行和保存动作都不需要管理员权限。

## 分发安装包

Windows 安装包使用 NSIS 生成。构建后可直接分发 `target/release-1.5.1/release/bundle/nsis/` 下的 `GroupControl Studio_*_x64-setup.exe`；接收方双击安装即可，不需要 Rust、Node.js 或项目目录。

## 验证

```powershell
npm run check
npm run build
cargo test --manifest-path .\src-tauri\Cargo.toml
```
