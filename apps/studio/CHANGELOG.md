# Changelog

All notable changes to **Hiwonder Studio** are documented in this file.

## [0.2.0] - 2026-11-16

### Added
- **Full 16MB Flash Action Group Burning Protocol (`CMD_ACTION_DOWNLOAD = 0x05`)**:
  - Implemented complete 5-phase Flash burning state machine in Rust backend (`hid_servo.rs`) and GUI (`ActionStudioView.tsx`):
    - Phase 1: Dynamic block page allocation ($\lceil \text{frames} / 255 \rceil$).
    - Phase 2: Frame allocation confirmation.
    - Phase 3: Frame index sequencing map.
    - Phase 4: Dense frame payload generation (16-servo time/id/pos triplets packed to 56 bytes per frame).
    - Phase 5: Flash write commit and lock.
  - Live progress feedback, burn status toast, and pre-burn safety audit.
- **Hand-Teaching Workflow ("手掰示教" via CMD 20 & 21)**:
  - Added servo torque release (`CMD_SERVO_UNLOAD = 0x14`): powers off 16 servo motor H-bridges while keeping potentiometers active.
  - Added live joint angle capture (`CMD_SERVO_POS_READ = 0x15`): samples internal 10-bit ADC potentiometer positions and automatically inserts a keyframe into the DAW timeline.
- **Hardware Zero-Point Offset Calibration (CMD 22, 23, 24)**:
  - Added modal dialog for 16-servo zero-point offset trim ($-128 \sim +127$):
    - Dynamic live preview (`CMD_SERVO_OFFSET_ADJUST = 0x18`).
    - Flash EEPROM permanent save (`CMD_SERVO_OFFSET_WRITE = 0x16`).
    - Current offset reading (`CMD_SERVO_OFFSET_READ = 0x17`).
- **Flash Action Group Erase Protocol (`CMD_ACTION_ERASE = 0x08`)**:
  - Added single action group (0~230) and full-flash wipe (ID 255) support with confirmation dialogs.
- **Official 101 Original `.rob` Action Library**:
  - Unpacked and bundled 101 unique official action groups into `resources/tonybot/rob-files/`.
  - Added category drawer (`全部`, `步态`, `舞蹈`, `搏击`, `礼仪`, `校准`) in UI with 1-click timeline import.
  - TEA-32 decryptor verified with official master key `[15625, 23, 7373, 997950600]`.
- **Extended CLI Commands (`hiwonder-cli`)**:
  - Added `flash` (burn `.rob` to Flash group 0~230), `erase` (single or all), `unload` (hand-teaching torque off), `read-pos` (sample 16 potentiometer angles).
- **Comprehensive Technical Whitepaper**:
  - Authored `docs/technical_spec_v0.2.0.md` detailing dual-brain hardware topology, MM32F103 protocol framing, TEA-32 cipher internals, and 5-phase burning state machine.
- **New Release Packages**:
  - Produced `release/Hiwonder Studio_0.2.0_x64-setup.exe` (5.3 MiB), `release/hiwonder-studio.exe` (26 MiB), and `release/hiwonder-cli.exe` (4.2 MiB).

### Added
- **Phase 1 · Cyber-Cockpit Visual Foundation & Audio Synthesizer**:
  - Blueprint engineering grid pattern (`bg-cyber-grid`) with radial vignette and high-tech glassmorphism (`cyber-panel`).
  - Cockpit HUD topbar with live heartbeat pulse, robot roster counters, and Framer Motion sliding pill tab navigation (`layoutId="activeTabPill"`).
  - Pure Web Audio API algorithmic sound synthesizer (`src/lib/sound.ts`) delivering tactile clicks, servo ticks, radar pings, and success chimes with quick mute control.
- **Phase 2 · 2D Kinematic Vector Mechanical Puppet (`KinematicPuppet2D.tsx`)**:
  - 16-DOF vector humanoid puppet driven by Framer Motion spring physics; limbs rotate smoothly in real time as 16 servo values change.
  - Interactive silhouette: clicking limbs auto-focuses corresponding joint sliders.
  - Upgraded 16 servo sliders to Precision Joint Energy Gauges featuring dual-directional fill bars from neutral 500, exact angle degree badges, and anatomical color themes (Cyan, Purple, Emerald, Amber).
- **Phase 3 · DAW-grade Dope Sheet Timeline**:
  - Keyframe blocks with proportional duration width mapping, diamond markers (`◆`), and inter-frame angular jump velocity safety sparkline (green/yellow/red).
- **Phase 4 · Interactive Hardware Topology Graph (`@xyflow/react`)**:
  - Replaced plain diagnostic cards with a fully interactive node graph in `DiagnosticsView.tsx` powered by React Flow 12.
  - Animated particle edges mapping Host PC -> ESP32 Serial -> HID Servo Board and Host PC -> UDP Broadcast -> Online Robots.
  - Node click inspector drawer with direct navigation jumps.

## [0.1.1] - 2026-11-16

### Added
- **Independent Communications CLI (`hiwonder-cli`)**:
  - Added standalone binary target `hiwonder-cli` in `hiwonder-core` with subcommands: `scan` (UDP robot discovery), `dispatch` (direct command dispatch by IP/action ID), `stop` (emergency broadcast stop), `ports` (serial enumeration), `probe` (MicroPython REPL probe), `upload` (lossless serial chunk upload & `os.stat` check), and `audit` (ACT-40/EYPT parser & safety audit).
  - Explicit terminal stdout echo feedback (`[OK] 写入成功：...`) for all operations.
- **Custom Action Number Dispatch Bar (`FleetSchedulerView.tsx`)**:
  - Added direct custom action number input (`actionId`, `actionType`, memo) allowing arbitrary choreography triggers (e.g. `#171`, `#172`) without being bound to SQLite bundled action buttons.
- **Continuous Dance / Action Timeline Player (`ActionStudioView.tsx`)**:
  - Built-in multi-frame timeline player with Play, Pause, Stop, Loop, 0.5x~2.0x speed control, timeline scrubber, and elapsed time calculation driving 16-channel joint sliders in real time.
- **Unified Diagnostics Hub (`DiagnosticsView.tsx`, `App.tsx`)**:
  - Added 4th main navigation view "设备自检总览" providing one-click full-system health check across ESP32 serial REPL, USB-HID servo board, and UDP fleet discovery with real-time diagnostic logging and one-click roster import.

## [0.1.0] - 2026-11-12

### Added
- **Windows Release & Pre-compiled Dependencies (`release/`, `dist/`, `node_modules/`)**:
  - Pre-packaged `release/Hiwonder Studio_0.1.0_x64-setup.exe` (5.16 MiB NSIS installer) and `release/hiwonder-studio.exe` (~25 MiB) with `WebView2Loader.dll` for instant Windows laptop installation without requiring local compilers.
  - Bundled frontend compilation assets (`dist/`) and complete Node dependencies (`node_modules/`).
  - Added `release/README.md` Windows installation guide.
  - Published and pushed to Avorenq Code (`https://code.avorenq.com/admin/hiwonder-studio`).
- **Greenfield workspace** initialized at `/home/agent/workspace/tools/hiwonder-studio` with clean Tauri 2 + React 19 + TypeScript + Tailwind CSS + Rust (`hiwonder-core` crate + thin Tauri wrapper) architecture.
- **Module 1 · ESP32 Provisioning (`esp32_repl.rs`, `Esp32ProvisionView.tsx`)**:
  - Port enumeration (`serialport`), 80ms DTR/RTS hardware reset pulse, Ctrl-C MicroPython REPL synchronization (`>>> `), file inspect/read/run/delete, and lossless hex-escaped chunk upload with `os.stat` remote byte verification.
  - `main.py` template generator modeled on verified `main(1).py` (Wi-Fi SSID/password, BLE prefix, optional startup stand action, toggle for `runActionGroup(19, 1)` compatibility).
- **Module 2 · Action Studio (`rob_codec.rs`, `rob_safety.rs`, `hid_servo.rs`, `ActionStudioView.tsx`)**:
  - `ACT-40` binary parser/serializer with `EYPT` TEA-32 encrypt/decrypt support.
  - 16-channel joint slider/numeric panel backed by bundled `servo-map.json` + 200+ official Tonybot action browser & segment splicer.
  - Hardware safety auditor (`<= 510` frames, `0..1000` range, `40..1800ms` duration advisory, step-jump and neutral stand checks).
  - **Experimental** USB-HID sub-board lab (`0x55 0x55` packet framing for `0x03`, `0x06`, `0x07`, `0x14`, Linux `/dev/hidraw*` scan + safe dry-run mode).
- **Module 3 · Fleet Group Control & Cue Scheduler (`fleet_udp.rs`, `scheduler.rs`, `catalog.rs`, `FleetSchedulerView.tsx`)**:
  - Rewritten UDP `9025/9027` scanner (`CMD|0|$`), per-robot RTT calibration & adaptive retry plan, bundled `Tonybot.db` / `MechDog.db` / `LeArm.db` catalog reader, multi-step Cue timeline runner, and emergency stop (`0号立正`).
- **Windows Cross-Compilation & NSIS Packaging (`build:win`)**:
  - Configured Linux Devbox cross-compilation (`x86_64-pc-windows-gnu`, `gcc-mingw-w64-x86-64-win32`, `nsis`, `~/.cargo/config.toml` linker/ar) and fixed `tauri.conf.json` directory resource mapping (`"../resources": "resources"`).
  - Verified `npm run build:win` builds `hiwonder-studio.exe` (~25 MiB, zero MinGW runtime DLL dependencies) and `Hiwonder Studio_0.1.0_x64-setup.exe` (~5.15 MiB NSIS installer bundling `WebView2Loader.dll` and `resources/`).
- **Explicit Exclusions**: Omitted experimental 3D Rehearsal Stage as requested.

