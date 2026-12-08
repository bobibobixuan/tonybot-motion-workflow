#!/usr/bin/env python3
"""
GroupControl PC - Hiwonder robot group-control demo.

Supports MechDog / Tonybot / LeArm action commands based on the original
Android app protocol, plus PC-side custom action groups for choreography.
"""

from __future__ import annotations

import json
import os
import queue
import socket
import sqlite3
import threading
import time
import tkinter as tk
from tkinter import messagebox, ttk


# ------------------------------------------------------------
# Constants
# ------------------------------------------------------------
UDP_PORT_RECV = 9025
UDP_PORT_SEND = 9027
BROADCAST_ADDR = "255.255.255.255"

DEFAULT_SEND_REPEAT = 8
DEFAULT_SEND_DELAY_MS = 25
ACTION_GROUPS_FILE = "action_groups.json"

ROBOTS = {
    "MechDog": {"db": "MechDog.db", "device_id": 0},
    "Tonybot": {"db": "Tonybot.db", "device_id": 1},
    "LeArm": {"db": "LeArm.db", "device_id": 2},
}


def safe_int(value, default=0):
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return default


def infer_robot_from_device_id(device_id: str, fallback: str = "MechDog") -> str:
    text = (device_id or "").lower()
    if "tony" in text:
        return "Tonybot"
    if "learm" in text or "arm" in text:
        return "LeArm"
    if "mech" in text or "dog" in text:
        return "MechDog"
    return fallback if fallback in ROBOTS else "MechDog"


def action_title(action: dict) -> str:
    title = (action.get("title") or "").strip()
    title_en = (action.get("title_en") or "").strip()
    if title and title_en:
        return f"{title} / {title_en}"
    return title or title_en or f"动作 {action.get('action', '')}"


def action_option(action: dict) -> str:
    return f"{action.get('action', 0)} | {action_title(action)}"


def build_command(robot: str, action: dict) -> str:
    action_idx = safe_int(action.get("action"))
    action_type = safe_int(action.get("type"))
    if robot == "MechDog":
        return f"CMD|2|{action_type}|{action_idx}|$"
    return f"CMD|2|{action_idx}|$"


def device_key(ip: str, device_id: str) -> str:
    return f"{ip.strip()}|{device_id.strip()}"


# ------------------------------------------------------------
# UDP communication
# ------------------------------------------------------------
class UDPManager:
    def __init__(self):
        self.socket: socket.socket | None = None
        self.devices: list[dict] = []
        self.is_scanning = False
        self.is_sending = False
        self._running = False
        self._recv_thread: threading.Thread | None = None
        self._callback = None
        self._callback_queue = queue.Queue()
        self._devices_lock = threading.Lock()

    def set_callback(self, cb):
        self._callback = cb

    def init(self) -> bool:
        if self.socket:
            return True
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            sock.bind(("0.0.0.0", UDP_PORT_RECV))
            sock.settimeout(0.3)

            self.socket = sock
            self._running = True
            self._recv_thread = threading.Thread(target=self._recv_loop, daemon=True)
            self._recv_thread.start()
            return True
        except Exception as exc:
            self.close()
            self._queue_event("error", f"UDP 初始化失败: {exc}")
            return False

    def _queue_event(self, event: str, payload=None):
        self._callback_queue.put((event, payload))

    def _recv_loop(self):
        while self._running:
            sock = self.socket
            if not sock:
                break
            try:
                data, addr = sock.recvfrom(512)
                msg = data.decode("utf-8", errors="replace").strip()
                msg_clean = msg.replace("|END", "").strip()
                if not msg_clean:
                    continue

                ip = addr[0]
                with self._devices_lock:
                    exists = any(
                        d["ip"] == ip and d["id"] == msg_clean for d in self.devices
                    )
                    if exists:
                        continue
                    device = {"ip": ip, "id": msg_clean}
                    self.devices.append(device)

                self._queue_event("device_found", device)
            except socket.timeout:
                continue
            except OSError:
                if self._running:
                    self._queue_event("error", "UDP 接收已中断")
                break
            except Exception:
                # Device packets can be noisy; keep the receiver alive.
                continue

    def start_scan(self) -> bool:
        if not self.socket and not self.init():
            return False
        if self.is_scanning:
            return False

        self.is_scanning = True
        with self._devices_lock:
            self.devices.clear()
        self._queue_event("clear_devices", None)
        threading.Thread(target=self._scan_send, daemon=True).start()
        return True

    def _scan_send(self):
        try:
            data = "CMD|0|$".encode("utf-8")
            for _ in range(100):
                sock = self.socket
                if not sock:
                    raise RuntimeError("UDP socket 未初始化")
                sock.sendto(data, (BROADCAST_ADDR, UDP_PORT_SEND))
                time.sleep(0.05)
            self._queue_event("scan_done", None)
        except Exception as exc:
            self._queue_event("error", f"扫描失败: {exc}")
        finally:
            self.is_scanning = False

    def send_command_async(
        self,
        cmd: str,
        target_ip: str | None = None,
        repeat: int = DEFAULT_SEND_REPEAT,
        delay_ms: int = DEFAULT_SEND_DELAY_MS,
    ) -> bool:
        if not self.socket and not self.init():
            return False
        target = target_ip or BROADCAST_ADDR
        threading.Thread(
            target=self._send_command_loop,
            args=(cmd, target, max(1, repeat), max(0, delay_ms)),
            daemon=True,
        ).start()
        return True

    def _send_command_loop(self, cmd: str, target: str, repeat: int, delay_ms: int):
        try:
            data = cmd.encode("utf-8")
            for _ in range(repeat):
                sock = self.socket
                if not sock:
                    raise RuntimeError("UDP socket 未初始化")
                sock.sendto(data, (target, UDP_PORT_SEND))
                if delay_ms:
                    time.sleep(delay_ms / 1000)
            self._queue_event(
                "command_done", {"target": target, "cmd": cmd, "repeat": repeat}
            )
        except Exception as exc:
            self._queue_event("error", f"发送失败: {exc}")

    def send_action_group(
        self,
        assignments: list[dict],
        repeat: int = DEFAULT_SEND_REPEAT,
        delay_ms: int = DEFAULT_SEND_DELAY_MS,
    ) -> bool:
        if not self.socket and not self.init():
            return False
        if self.is_sending:
            self._queue_event("error", "上一次动作组仍在发送中")
            return False
        if not assignments:
            self._queue_event("error", "没有可发送的设备动作")
            return False

        self.is_sending = True
        threading.Thread(
            target=self._send_action_group_loop,
            args=(assignments, max(1, repeat), max(0, delay_ms)),
            daemon=True,
        ).start()
        return True

    def _send_action_group_loop(self, assignments: list[dict], repeat: int, delay_ms: int):
        try:
            encoded = [
                (a["cmd"].encode("utf-8"), a["ip"], a.get("label", ""))
                for a in assignments
            ]
            for _ in range(repeat):
                sock = self.socket
                if not sock:
                    raise RuntimeError("UDP socket 未初始化")
                for data, ip, _label in encoded:
                    sock.sendto(data, (ip, UDP_PORT_SEND))
                if delay_ms:
                    time.sleep(delay_ms / 1000)
            self._queue_event(
                "action_group_done",
                {"count": len(assignments), "repeat": repeat},
            )
        except Exception as exc:
            self._queue_event("error", f"动作组发送失败: {exc}")
        finally:
            self.is_sending = False

    def process_callbacks(self):
        while True:
            try:
                event, payload = self._callback_queue.get_nowait()
            except queue.Empty:
                break
            if self._callback:
                self._callback(event, payload)

    def close(self):
        self._running = False
        if self.socket:
            try:
                self.socket.close()
            except Exception:
                pass
            self.socket = None


# ------------------------------------------------------------
# Data files
# ------------------------------------------------------------
class DatabaseManager:
    def __init__(self, db_dir: str):
        self.db_dir = db_dir
        self._cache: dict[str, list[dict]] = {}

    def get_actions(self, robot: str) -> list[dict]:
        if robot in self._cache:
            return self._cache[robot]
        if robot not in ROBOTS:
            return []

        db_path = os.path.join(self.db_dir, ROBOTS[robot]["db"])
        if not os.path.exists(db_path):
            self._cache[robot] = []
            return []

        try:
            with sqlite3.connect(db_path) as conn:
                conn.row_factory = sqlite3.Row
                cursor = conn.cursor()
                cursor.execute(
                    "SELECT id, title, title_en, title_tw, action, type "
                    "FROM command ORDER BY type, id"
                )
                rows = [dict(r) for r in cursor.fetchall()]
        except sqlite3.Error:
            rows = []

        self._cache[robot] = rows
        return rows

    def first_action(self, robot: str) -> dict:
        actions = self.get_actions(robot)
        if actions:
            return actions[0]
        return {"action": 0, "type": 0, "title": "动作 0", "title_en": ""}

    def find_action(self, robot: str, action_idx: int, action_type: int = 0) -> dict:
        actions = self.get_actions(robot)
        for action in actions:
            if (
                safe_int(action.get("action")) == action_idx
                and safe_int(action.get("type")) == action_type
            ):
                return action
        return {"action": action_idx, "type": action_type, "title": f"动作 {action_idx}"}


class ActionGroupStore:
    def __init__(self, path: str):
        self.path = path

    def load(self) -> list[dict]:
        if not os.path.exists(self.path):
            return []
        try:
            with open(self.path, "r", encoding="utf-8") as file:
                data = json.load(file)
        except (OSError, json.JSONDecodeError):
            return []

        if isinstance(data, list):
            groups = data
        elif isinstance(data, dict):
            groups = data.get("groups", [])
        else:
            groups = []
        normalized = [self._normalize_group(group) for group in groups]
        return [group for group in normalized if group]

    def save(self, groups: list[dict]) -> bool:
        data = {
            "version": 1,
            "groups": sorted(groups, key=lambda g: safe_int(g.get("number"))),
        }
        try:
            with open(self.path, "w", encoding="utf-8") as file:
                json.dump(data, file, ensure_ascii=False, indent=2)
            return True
        except OSError:
            return False

    def _normalize_group(self, group) -> dict | None:
        if not isinstance(group, dict):
            return None
        number = safe_int(group.get("number"), None)
        if number is None:
            return None
        name = str(group.get("name") or f"动作组 {number}").strip()
        assignments = [
            self._normalize_assignment(item)
            for item in group.get("assignments", [])
            if isinstance(item, dict)
        ]
        assignments = [item for item in assignments if item]
        return {"number": number, "name": name, "assignments": assignments}

    def _normalize_assignment(self, item) -> dict | None:
        ip = str(item.get("ip") or "").strip()
        robot = str(item.get("robot") or "MechDog").strip()
        if not ip or robot not in ROBOTS:
            return None
        action_idx = safe_int(item.get("action"))
        action_type = safe_int(item.get("type"))
        return {
            "ip": ip,
            "device_id": str(item.get("device_id") or "").strip(),
            "robot": robot,
            "action": action_idx,
            "type": action_type,
            "title": str(item.get("title") or f"动作 {action_idx}").strip(),
        }


# ------------------------------------------------------------
# GUI
# ------------------------------------------------------------
class MainWindow:
    def __init__(self, root: tk.Tk):
        self.root = root
        self.root.title("GroupControl PC - 幻尔机器人编队控制台")
        self.root.geometry("1280x760")
        self.root.minsize(1040, 640)
        self._closed = False

        self.palette = {
            "bg": "#edf1f7",
            "surface": "#ffffff",
            "surface_alt": "#f7f9fc",
            "line": "#d8e0ec",
            "ink": "#182333",
            "muted": "#667085",
            "accent": "#2563eb",
            "accent_dark": "#1d4ed8",
            "danger": "#b42318",
            "success": "#067647",
        }

        self.udp = UDPManager()
        self.udp.set_callback(self._on_udp_event)

        app_dir = os.path.dirname(os.path.abspath(__file__))
        db_dir = os.path.join(app_dir, "databases")
        self.db = DatabaseManager(db_dir)
        self.group_store = ActionGroupStore(os.path.join(app_dir, ACTION_GROUPS_FILE))
        self.action_groups = self.group_store.load()

        self.current_robot = tk.StringVar(value="MechDog")
        self.action_search = tk.StringVar(value="")
        self.assign_robot = tk.StringVar(value="MechDog")
        self.assign_action = tk.StringVar(value="")
        self.group_number = tk.StringVar(value=self._next_group_number())
        self.group_name = tk.StringVar(value="")
        self.group_search = tk.StringVar(value="")
        self.send_repeat = tk.IntVar(value=DEFAULT_SEND_REPEAT)
        self.send_delay_ms = tk.IntVar(value=DEFAULT_SEND_DELAY_MS)
        self.manual_ip = tk.StringVar(value="")
        self.manual_id = tk.StringVar(value="")
        self.scan_status = tk.StringVar(value="等待扫描")
        self.device_count_text = tk.StringVar(value="0 台设备")
        self.group_count_text = tk.StringVar(value="0 个动作组")
        self.group_library_text = tk.StringVar(value="0 个动作组，当前显示 0 个")
        self.group_detail_text = tk.StringVar(value="选中动作组后会显示分配详情")

        self.device_assignments: dict[str, dict] = {}
        self._action_buttons: list[tk.Button] = []
        self._action_option_map: dict[str, dict] = {}

        self._configure_style()
        self._build_ui()
        self._load_actions()
        self._refresh_assignment_actions()
        self._refresh_group_tree()
        self._refresh_counts()

        if not self.udp.init():
            self._status("UDP 初始化失败，请检查端口 9025 是否被占用")

        self.root.after(100, self._poll_udp)
        self.root.protocol("WM_DELETE_WINDOW", self._on_close)

    # ----- UI ------------------------------------------------
    def _configure_style(self):
        self.root.configure(bg=self.palette["bg"])
        style = ttk.Style()
        try:
            style.theme_use("clam")
        except tk.TclError:
            pass

        style.configure("TFrame", background=self.palette["bg"])
        style.configure("Surface.TFrame", background=self.palette["surface"])
        style.configure("Alt.TFrame", background=self.palette["surface_alt"])
        style.configure(
            "TLabel",
            background=self.palette["bg"],
            foreground=self.palette["ink"],
            font=("Microsoft YaHei", 9),
        )
        style.configure(
            "Surface.TLabel",
            background=self.palette["surface"],
            foreground=self.palette["ink"],
            font=("Microsoft YaHei", 9),
        )
        style.configure(
            "Muted.TLabel",
            background=self.palette["surface"],
            foreground=self.palette["muted"],
            font=("Microsoft YaHei", 8),
        )
        style.configure(
            "Title.TLabel",
            background=self.palette["surface"],
            foreground=self.palette["ink"],
            font=("Microsoft YaHei", 12, "bold"),
        )
        style.configure(
            "Header.TLabel",
            background=self.palette["ink"],
            foreground="#ffffff",
            font=("Microsoft YaHei", 16, "bold"),
        )
        style.configure(
            "HeaderMuted.TLabel",
            background=self.palette["ink"],
            foreground="#cbd5e1",
            font=("Microsoft YaHei", 9),
        )
        style.configure(
            "Metric.TLabel",
            background=self.palette["surface_alt"],
            foreground=self.palette["ink"],
            font=("Microsoft YaHei", 10, "bold"),
            padding=(10, 6),
        )
        style.configure(
            "TButton",
            font=("Microsoft YaHei", 9),
            padding=(10, 6),
            background="#eef2f7",
            foreground=self.palette["ink"],
            bordercolor=self.palette["line"],
            focusthickness=0,
        )
        style.map("TButton", background=[("active", "#e3e8f0")])
        style.configure(
            "Accent.TButton",
            background=self.palette["accent"],
            foreground="#ffffff",
            bordercolor=self.palette["accent"],
        )
        style.map("Accent.TButton", background=[("active", self.palette["accent_dark"])])
        style.configure(
            "Danger.TButton",
            background="#fee4e2",
            foreground=self.palette["danger"],
            bordercolor="#fecdca",
        )
        style.configure("TEntry", padding=(6, 4))
        style.configure("TCombobox", padding=(6, 4))
        style.configure(
            "Treeview",
            rowheight=30,
            background=self.palette["surface"],
            fieldbackground=self.palette["surface"],
            foreground=self.palette["ink"],
            bordercolor=self.palette["line"],
            font=("Microsoft YaHei", 9),
        )
        style.configure(
            "Treeview.Heading",
            background=self.palette["surface_alt"],
            foreground=self.palette["muted"],
            font=("Microsoft YaHei", 9, "bold"),
            relief=tk.FLAT,
        )
        style.map("Treeview", background=[("selected", "#dbeafe")], foreground=[("selected", self.palette["ink"])])
        style.configure("Vertical.TScrollbar", background=self.palette["surface_alt"])

    def _build_ui(self):
        shell = ttk.Frame(self.root, padding=12)
        shell.pack(fill=tk.BOTH, expand=True)

        self._build_header(shell)
        self._build_toolbar(shell)

        body = ttk.PanedWindow(shell, orient=tk.HORIZONTAL)
        body.pack(fill=tk.BOTH, expand=True, pady=(10, 8))

        device_panel = self._surface(body)
        action_panel = self._surface(body)
        group_panel = self._surface(body)
        body.add(device_panel, weight=3)
        body.add(action_panel, weight=4)
        body.add(group_panel, weight=3)

        self._build_device_panel(device_panel)
        self._build_action_panel(action_panel)
        self._build_action_group_panel(group_panel)

        self.status_bar = ttk.Label(
            shell,
            text="  就绪 - 扫描设备后即可编队，也可以手动添加固定 IP",
            style="Surface.TLabel",
            anchor=tk.W,
            padding=(10, 6),
        )
        self.status_bar.pack(fill=tk.X)

    def _surface(self, parent) -> tk.Frame:
        outer = tk.Frame(parent, bg=self.palette["line"], highlightthickness=0)
        inner = tk.Frame(outer, bg=self.palette["surface"], padx=12, pady=12)
        inner.pack(fill=tk.BOTH, expand=True, padx=1, pady=1)
        return outer

    def _content(self, surface: tk.Frame) -> tk.Frame:
        return surface.winfo_children()[0]

    def _build_header(self, parent: ttk.Frame):
        header = tk.Frame(parent, bg=self.palette["ink"], padx=16, pady=14)
        header.pack(fill=tk.X)

        title_area = tk.Frame(header, bg=self.palette["ink"])
        title_area.pack(side=tk.LEFT, fill=tk.X, expand=True)
        ttk.Label(
            title_area,
            text="幻尔机器人编队控制台",
            style="Header.TLabel",
        ).pack(anchor=tk.W)
        ttk.Label(
            title_area,
            text="扫描、分配、保存动作组，然后按设备定向同步发送",
            style="HeaderMuted.TLabel",
        ).pack(anchor=tk.W, pady=(3, 0))

        metrics = tk.Frame(header, bg=self.palette["ink"])
        metrics.pack(side=tk.RIGHT)
        ttk.Label(metrics, textvariable=self.device_count_text, style="Metric.TLabel").pack(
            side=tk.LEFT, padx=(0, 8)
        )
        ttk.Label(metrics, textvariable=self.group_count_text, style="Metric.TLabel").pack(
            side=tk.LEFT
        )

    def _build_toolbar(self, parent: ttk.Frame):
        toolbar = ttk.Frame(parent, style="Surface.TFrame", padding=(12, 10))
        toolbar.pack(fill=tk.X, pady=(10, 0))

        self.scan_btn = ttk.Button(
            toolbar, text="扫描设备", style="Accent.TButton", command=self._scan
        )
        self.scan_btn.pack(side=tk.LEFT)
        ttk.Button(toolbar, text="清空设备", command=self._clear_devices).pack(
            side=tk.LEFT, padx=(8, 14)
        )

        ttk.Label(toolbar, text="重复", style="Surface.TLabel").pack(side=tk.LEFT)
        ttk.Spinbox(
            toolbar,
            from_=1,
            to=30,
            width=4,
            textvariable=self.send_repeat,
            justify=tk.CENTER,
        ).pack(side=tk.LEFT, padx=(4, 10))

        ttk.Label(toolbar, text="间隔 ms", style="Surface.TLabel").pack(side=tk.LEFT)
        ttk.Spinbox(
            toolbar,
            from_=0,
            to=200,
            increment=5,
            width=5,
            textvariable=self.send_delay_ms,
            justify=tk.CENTER,
        ).pack(side=tk.LEFT, padx=(4, 14))

        ttk.Label(toolbar, textvariable=self.scan_status, style="Muted.TLabel").pack(
            side=tk.LEFT
        )

    def _panel_title(self, parent, title: str, subtitle: str = ""):
        content = self._content(parent)
        ttk.Label(content, text=title, style="Title.TLabel").pack(anchor=tk.W)
        if subtitle:
            ttk.Label(content, text=subtitle, style="Muted.TLabel").pack(
                anchor=tk.W, pady=(2, 10)
            )
        else:
            ttk.Frame(content, height=8, style="Surface.TFrame").pack()
        return content

    def _build_device_panel(self, parent: tk.Frame):
        content = self._panel_title(parent, "设备编队", "选择设备后分配它自己的机器人类型和动作")

        tree_wrap = tk.Frame(content, bg=self.palette["surface"])
        tree_wrap.pack(fill=tk.BOTH, expand=True)
        columns = ("ip", "device_id", "robot", "action")
        self.device_tree = ttk.Treeview(
            tree_wrap, columns=columns, show="headings", selectmode="extended"
        )
        self.device_tree.heading("ip", text="IP")
        self.device_tree.heading("device_id", text="设备 ID")
        self.device_tree.heading("robot", text="机器人")
        self.device_tree.heading("action", text="预定动作")
        self.device_tree.column("ip", width=120, anchor=tk.W)
        self.device_tree.column("device_id", width=130, anchor=tk.W)
        self.device_tree.column("robot", width=80, anchor=tk.CENTER)
        self.device_tree.column("action", width=210, anchor=tk.W)
        self.device_tree.pack(fill=tk.BOTH, expand=True, side=tk.LEFT)
        self.device_tree.bind("<<TreeviewSelect>>", self._on_device_selected)

        scrollbar = ttk.Scrollbar(
            tree_wrap, orient=tk.VERTICAL, command=self.device_tree.yview
        )
        self.device_tree.configure(yscrollcommand=scrollbar.set)
        scrollbar.pack(side=tk.RIGHT, fill=tk.Y)

        form = ttk.Frame(content, style="Surface.TFrame")
        form.pack(fill=tk.X, pady=(12, 0))
        self._form_label(form, "手动 IP", 0, 0)
        ttk.Entry(form, textvariable=self.manual_ip).grid(
            row=1, column=0, sticky="ew", padx=(0, 8)
        )
        self._form_label(form, "设备 ID", 0, 1)
        ttk.Entry(form, textvariable=self.manual_id).grid(
            row=1, column=1, sticky="ew", padx=(0, 8)
        )
        ttk.Button(form, text="添加设备", command=self._add_manual_device).grid(
            row=1, column=2, sticky="ew"
        )
        form.columnconfigure(0, weight=1)
        form.columnconfigure(1, weight=1)

        assign = ttk.Frame(content, style="Surface.TFrame")
        assign.pack(fill=tk.X, pady=(10, 0))
        self._form_label(assign, "机器人", 0, 0)
        self.assign_robot_cb = ttk.Combobox(
            assign,
            textvariable=self.assign_robot,
            values=list(ROBOTS.keys()),
            state="readonly",
            width=12,
        )
        self.assign_robot_cb.grid(row=1, column=0, sticky="ew", padx=(0, 8))
        self.assign_robot_cb.bind("<<ComboboxSelected>>", self._on_assign_robot_changed)

        self._form_label(assign, "动作", 0, 1)
        self.assign_action_cb = ttk.Combobox(
            assign, textvariable=self.assign_action, values=[], state="normal"
        )
        self.assign_action_cb.grid(row=1, column=1, sticky="ew", padx=(0, 8))
        ttk.Button(
            assign,
            text="应用到选中",
            style="Accent.TButton",
            command=self._apply_assignment,
        ).grid(row=1, column=2, sticky="ew")
        ttk.Button(assign, text="发送选中", command=self._send_selected_devices).grid(
            row=1, column=3, sticky="ew", padx=(8, 0)
        )
        assign.columnconfigure(1, weight=1)

    def _build_action_panel(self, parent: tk.Frame):
        content = self._panel_title(parent, "动作库", "快速广播同类动作，或用于给选中设备分配动作")

        controls = ttk.Frame(content, style="Surface.TFrame")
        controls.pack(fill=tk.X)
        ttk.Label(controls, text="机器人", style="Surface.TLabel").pack(side=tk.LEFT)
        robot_cb = ttk.Combobox(
            controls,
            textvariable=self.current_robot,
            values=list(ROBOTS.keys()),
            state="readonly",
            width=12,
        )
        robot_cb.pack(side=tk.LEFT, padx=(6, 12))
        robot_cb.bind("<<ComboboxSelected>>", lambda _e: self._load_actions())

        ttk.Label(controls, text="搜索动作", style="Surface.TLabel").pack(side=tk.LEFT)
        action_search = ttk.Entry(controls, textvariable=self.action_search)
        action_search.pack(side=tk.LEFT, fill=tk.X, expand=True, padx=(6, 0))
        action_search.bind("<KeyRelease>", lambda _e: self._load_actions())

        canvas_wrap = tk.Frame(content, bg=self.palette["surface"])
        canvas_wrap.pack(fill=tk.BOTH, expand=True, pady=(10, 0))
        canvas = tk.Canvas(
            canvas_wrap,
            highlightthickness=0,
            bg=self.palette["surface"],
            bd=0,
        )
        scrollbar = ttk.Scrollbar(canvas_wrap, orient=tk.VERTICAL, command=canvas.yview)
        self.action_frame = tk.Frame(canvas, bg=self.palette["surface"])
        self._action_canvas_window = canvas.create_window(
            (0, 0), window=self.action_frame, anchor="nw"
        )
        self.action_canvas = canvas
        self.action_frame.bind(
            "<Configure>", lambda _e: canvas.configure(scrollregion=canvas.bbox("all"))
        )
        canvas.bind(
            "<Configure>",
            lambda e: canvas.itemconfigure(self._action_canvas_window, width=e.width),
        )
        canvas.configure(yscrollcommand=scrollbar.set)
        canvas.pack(side=tk.LEFT, fill=tk.BOTH, expand=True)
        scrollbar.pack(side=tk.RIGHT, fill=tk.Y)

        def on_mousewheel(event):
            canvas.yview_scroll(int(-1 * (event.delta / 120)), "units")

        canvas.bind("<Enter>", lambda _e: canvas.bind_all("<MouseWheel>", on_mousewheel))
        canvas.bind("<Leave>", lambda _e: canvas.unbind_all("<MouseWheel>"))

    def _build_action_group_panel(self, parent: tk.Frame):
        content = self._panel_title(parent, "动作组库", "保存、检索、引用和发送编队预案")

        search_row = ttk.Frame(content, style="Surface.TFrame")
        search_row.pack(fill=tk.X)
        ttk.Label(search_row, text="检索", style="Surface.TLabel").pack(side=tk.LEFT)
        group_search = ttk.Entry(search_row, textvariable=self.group_search)
        group_search.pack(side=tk.LEFT, fill=tk.X, expand=True, padx=(6, 8))
        group_search.bind("<KeyRelease>", lambda _e: self._refresh_group_tree())
        ttk.Button(search_row, text="清空", command=self._clear_group_search).pack(side=tk.LEFT)

        form = ttk.Frame(content, style="Surface.TFrame")
        form.pack(fill=tk.X, pady=(10, 0))
        self._form_label(form, "号码", 0, 0)
        ttk.Entry(form, textvariable=self.group_number, width=8).grid(
            row=1, column=0, sticky="ew", padx=(0, 8)
        )
        self._form_label(form, "名称", 0, 1)
        ttk.Entry(form, textvariable=self.group_name).grid(
            row=1, column=1, sticky="ew"
        )
        form.columnconfigure(1, weight=1)

        buttons = ttk.Frame(content, style="Surface.TFrame")
        buttons.pack(fill=tk.X, pady=(10, 0))
        ttk.Button(
            buttons,
            text="保存当前编队",
            style="Accent.TButton",
            command=self._save_current_group,
        ).pack(side=tk.LEFT, fill=tk.X, expand=True)
        ttk.Button(buttons, text="引用动作组", command=self._load_selected_group).pack(
            side=tk.LEFT, fill=tk.X, expand=True, padx=(8, 0)
        )

        group_wrap = tk.Frame(content, bg=self.palette["surface"])
        group_wrap.pack(fill=tk.BOTH, expand=True, pady=(10, 0))
        columns = ("number", "name", "count")
        self.group_tree = ttk.Treeview(
            group_wrap, columns=columns, show="headings", selectmode="browse"
        )
        self.group_tree.heading("number", text="号码")
        self.group_tree.heading("name", text="名称")
        self.group_tree.heading("count", text="设备")
        self.group_tree.column("number", width=70, anchor=tk.CENTER)
        self.group_tree.column("name", width=210, anchor=tk.W)
        self.group_tree.column("count", width=70, anchor=tk.CENTER)
        self.group_tree.pack(fill=tk.BOTH, expand=True, side=tk.LEFT)
        self.group_tree.bind("<<TreeviewSelect>>", self._on_group_selected)
        self.group_tree.bind("<Double-1>", lambda _e: self._load_selected_group())

        scrollbar = ttk.Scrollbar(
            group_wrap, orient=tk.VERTICAL, command=self.group_tree.yview
        )
        self.group_tree.configure(yscrollcommand=scrollbar.set)
        scrollbar.pack(side=tk.RIGHT, fill=tk.Y)

        ttk.Label(content, textvariable=self.group_library_text, style="Muted.TLabel").pack(
            anchor=tk.W, pady=(8, 0)
        )
        detail = ttk.Label(
            content,
            textvariable=self.group_detail_text,
            style="Muted.TLabel",
            anchor=tk.W,
            justify=tk.LEFT,
            wraplength=300,
        )
        detail.pack(fill=tk.X, pady=(4, 0))

        bottom = ttk.Frame(content, style="Surface.TFrame")
        bottom.pack(fill=tk.X, pady=(10, 0))
        ttk.Button(
            bottom,
            text="发送动作组",
            style="Accent.TButton",
            command=self._send_selected_group,
        ).pack(side=tk.LEFT, fill=tk.X, expand=True)
        ttk.Button(
            bottom,
            text="删除",
            style="Danger.TButton",
            command=self._delete_selected_group,
        ).pack(side=tk.LEFT, fill=tk.X, expand=True, padx=(8, 0))

    def _form_label(self, parent, text: str, row: int, column: int):
        ttk.Label(parent, text=text, style="Muted.TLabel").grid(
            row=row, column=column, sticky=tk.W, pady=(0, 4)
        )

    # ----- Action loading ------------------------------------
    def _get_actions_for_robot(self, robot: str) -> list[dict]:
        return self.db.get_actions(robot)

    def _load_actions(self):
        robot = self.current_robot.get()
        actions = self._get_actions_for_robot(robot)
        query = self.action_search.get().strip().lower()
        if query:
            actions = [action for action in actions if self._action_matches(action, query)]

        for child in self.action_frame.winfo_children():
            child.destroy()
        self._action_buttons.clear()

        if not actions:
            tk.Label(
                self.action_frame,
                text="没有匹配的动作",
                bg=self.palette["surface"],
                fg=self.palette["muted"],
                font=("Microsoft YaHei", 10),
            ).grid(row=0, column=0, padx=8, pady=20, sticky="w")
            return

        groups: dict[int, list[dict]] = {}
        for action in actions:
            groups.setdefault(safe_int(action.get("type")), []).append(action)

        row = 0
        for group_type, group_actions in groups.items():
            tk.Label(
                self.action_frame,
                text=f"动作组 {group_type}",
                bg=self.palette["surface"],
                fg=self.palette["muted"],
                font=("Microsoft YaHei", 9, "bold"),
            ).grid(row=row, column=0, columnspan=3, sticky="ew", pady=(8, 4))
            row += 1

            for col in range(3):
                self.action_frame.columnconfigure(col, weight=1, uniform="action")

            col = 0
            for action in group_actions:
                label = action_title(action)
                btn = tk.Button(
                    self.action_frame,
                    text=label,
                    font=("Microsoft YaHei", 9),
                    height=3,
                    bg="#eef4ff",
                    fg=self.palette["ink"],
                    activebackground="#dbeafe",
                    activeforeground=self.palette["ink"],
                    relief=tk.FLAT,
                    bd=0,
                    wraplength=170,
                    cursor="hand2",
                    command=lambda a=action: self._send_quick_action(a),
                )
                btn.grid(row=row, column=col, padx=4, pady=4, sticky="nsew")
                self._action_buttons.append(btn)

                col += 1
                if col >= 3:
                    col = 0
                    row += 1

            if col > 0:
                row += 1

    def _action_matches(self, action: dict, query: str) -> bool:
        haystack = " ".join(
            str(action.get(key) or "")
            for key in ("id", "title", "title_en", "title_tw", "action", "type")
        ).lower()
        return query in haystack

    def _refresh_assignment_actions(self, selected_action: int | None = None):
        robot = self.assign_robot.get()
        actions = self._get_actions_for_robot(robot)
        options = [action_option(action) for action in actions]
        self._action_option_map = {
            option: action for option, action in zip(options, actions, strict=False)
        }
        self.assign_action_cb.configure(values=options)

        if selected_action is not None:
            for option, action in self._action_option_map.items():
                if safe_int(action.get("action")) == selected_action:
                    self.assign_action.set(option)
                    return
        if options and self.assign_action.get() not in options:
            self.assign_action.set(options[0])

    def _selected_assignment_action(self) -> dict | None:
        value = self.assign_action.get().strip()
        if value in self._action_option_map:
            return self._action_option_map[value]

        action_idx = safe_int(value.split("|", 1)[0], None)
        if action_idx is None:
            self._status("请输入动作号，或从动作列表选择")
            return None
        return {"action": action_idx, "type": 0, "title": f"动作 {action_idx}"}

    def _on_assign_robot_changed(self, _event=None):
        self._refresh_assignment_actions()

    # ----- Devices -------------------------------------------
    def _scan(self):
        if self.udp.is_scanning:
            return
        if not self.udp.start_scan():
            self.scan_btn.configure(state=tk.NORMAL, text="扫描设备")
            self.scan_status.set("")
            self._status("无法开始扫描，请检查端口 9025 是否被占用")
            return

        self.scan_btn.configure(state=tk.DISABLED, text="扫描中...")
        self.scan_status.set("正在扫描...")
        self._status("正在扫描设备 (UDP 广播)")

    def _clear_devices(self):
        self.udp.devices.clear()
        self.device_assignments.clear()
        for iid in self.device_tree.get_children():
            self.device_tree.delete(iid)
        self._refresh_counts()
        self._status("已清空设备列表")

    def _add_manual_device(self):
        ip = self.manual_ip.get().strip()
        device_id = self.manual_id.get().strip() or f"Manual_{ip}"
        if not ip:
            self._status("请先填写设备 IP")
            return
        self._upsert_device(ip, device_id)
        self.manual_ip.set("")
        self.manual_id.set("")
        self._status(f"已添加设备 {ip}")

    def _upsert_device(self, ip: str, found_device_id: str):
        key = device_key(ip, found_device_id)
        fallback_robot = self.current_robot.get()
        existing = self.device_assignments.get(key)
        if existing:
            self._update_device_tree_row(key, existing)
            return

        robot = infer_robot_from_device_id(found_device_id, fallback_robot)
        action = self.db.first_action(robot)
        entry = {
            "ip": ip,
            "device_id": found_device_id,
            "robot": robot,
            "action": safe_int(action.get("action")),
            "type": safe_int(action.get("type")),
            "title": action_title(action),
        }
        self.device_assignments[key] = entry
        self.device_tree.insert(
            "",
            tk.END,
            iid=key,
            values=self._device_tree_values(entry),
        )
        self._refresh_counts()

    def _device_tree_values(self, entry: dict) -> tuple[str, str, str, str]:
        title = entry.get("title") or f"动作 {entry.get('action', 0)}"
        return (
            entry.get("ip", ""),
            entry.get("device_id", ""),
            entry.get("robot", ""),
            f"{entry.get('action', 0)} - {title}",
        )

    def _update_device_tree_row(self, key: str, entry: dict):
        if self.device_tree.exists(key):
            self.device_tree.item(key, values=self._device_tree_values(entry))
        else:
            self.device_tree.insert(
                "",
                tk.END,
                iid=key,
                values=self._device_tree_values(entry),
            )
        self._refresh_counts()

    def _on_device_selected(self, _event=None):
        selected = self.device_tree.selection()
        if not selected:
            return
        entry = self.device_assignments.get(selected[0])
        if not entry:
            return
        self.assign_robot.set(entry.get("robot", "MechDog"))
        self._refresh_assignment_actions(safe_int(entry.get("action")))

    def _apply_assignment(self):
        selected = self.device_tree.selection()
        if not selected:
            self._status("请先选中一台或多台设备")
            return

        robot = self.assign_robot.get()
        action = self._selected_assignment_action()
        if not action:
            return

        title = action_title(action)
        for key in selected:
            entry = self.device_assignments.get(key)
            if not entry:
                continue
            entry.update(
                {
                    "robot": robot,
                    "action": safe_int(action.get("action")),
                    "type": safe_int(action.get("type")),
                    "title": title,
                }
            )
            self._update_device_tree_row(key, entry)
        self._status(f"已把 {title} 分配给 {len(selected)} 台设备")

    # ----- Sending -------------------------------------------
    def _send_quick_action(self, action: dict):
        robot = self.current_robot.get()
        cmd = build_command(robot, action)
        if self.udp.send_command_async(
            cmd,
            repeat=self._repeat_count(),
            delay_ms=self._delay_ms(),
        ):
            self._status(f"已广播 {action_title(action)} [{cmd}]")

    def _send_selected_devices(self):
        selected = self.device_tree.selection()
        assignments = [
            self._send_assignment_from_entry(self.device_assignments[key])
            for key in selected
            if key in self.device_assignments
        ]
        self._send_assignments([item for item in assignments if item], "选中设备")

    def _send_current_assignments(self):
        assignments = [
            self._send_assignment_from_entry(entry)
            for entry in self.device_assignments.values()
        ]
        self._send_assignments([item for item in assignments if item], "当前编队")

    def _send_selected_group(self):
        group = self._group_for_reference()
        if not group:
            self._status("没有找到可引用的动作组，请用号码、名称或关键词检索")
            return
        assignments = self._resolve_group_assignments(group)
        self._send_assignments(assignments, f"动作组 {group['number']} {group['name']}")

    def _send_assignments(self, assignments: list[dict], label: str):
        if not assignments:
            self._status("没有可发送的设备动作")
            return
        if self.udp.send_action_group(
            assignments,
            repeat=self._repeat_count(),
            delay_ms=self._delay_ms(),
        ):
            self._status(f"正在统一发送 {label}: {len(assignments)} 台设备")

    def _send_assignment_from_entry(self, entry: dict) -> dict | None:
        ip = (entry.get("ip") or "").strip()
        robot = entry.get("robot", "MechDog")
        if not ip or robot not in ROBOTS:
            return None

        action = {
            "action": safe_int(entry.get("action")),
            "type": safe_int(entry.get("type")),
            "title": entry.get("title", ""),
        }
        cmd = build_command(robot, action)
        title = action_title(action)
        return {
            "ip": ip,
            "cmd": cmd,
            "label": f"{ip} {robot} {title}",
            "device_id": entry.get("device_id", ""),
        }

    def _repeat_count(self) -> int:
        return max(1, safe_int(self.send_repeat.get(), DEFAULT_SEND_REPEAT))

    def _delay_ms(self) -> int:
        return max(0, safe_int(self.send_delay_ms.get(), DEFAULT_SEND_DELAY_MS))

    # ----- Action groups -------------------------------------
    def _next_group_number(self) -> str:
        if not self.action_groups:
            return "1"
        return str(max(safe_int(group.get("number")) for group in self.action_groups) + 1)

    def _refresh_group_tree(self):
        query = self.group_search.get().strip().lower()
        selected_number = None
        selected = self.group_tree.selection()
        if selected:
            selected_number = safe_int(selected[0], None)

        for iid in self.group_tree.get_children():
            self.group_tree.delete(iid)

        visible = []
        for group in sorted(self.action_groups, key=lambda g: safe_int(g.get("number"))):
            if query and not self._group_matches(group, query):
                continue
            number = safe_int(group.get("number"))
            visible.append(group)
            self.group_tree.insert(
                "",
                tk.END,
                iid=str(number),
                values=(
                    number,
                    group.get("name", f"动作组 {number}"),
                    len(group.get("assignments", [])),
                ),
            )

        if selected_number is not None and self.group_tree.exists(str(selected_number)):
            self._select_group_number(selected_number)
        elif len(visible) == 1:
            self._select_group_number(safe_int(visible[0].get("number")))
        else:
            self.group_tree.selection_remove(self.group_tree.selection())
            self._update_group_detail(None)

        self.group_library_text.set(
            f"{len(self.action_groups)} 个动作组，当前显示 {len(visible)} 个"
        )

    def _group_matches(self, group: dict, query: str) -> bool:
        fields = [
            str(group.get("number", "")),
            str(group.get("name", "")),
        ]
        for item in group.get("assignments", []):
            fields.extend(
                [
                    str(item.get("ip", "")),
                    str(item.get("device_id", "")),
                    str(item.get("robot", "")),
                    str(item.get("action", "")),
                    str(item.get("type", "")),
                    str(item.get("title", "")),
                ]
            )
        return query in " ".join(fields).lower()

    def _clear_group_search(self):
        self.group_search.set("")
        self._refresh_group_tree()

    def _save_current_group(self):
        number = safe_int(self.group_number.get(), None)
        if number is None:
            self._status("动作组号码必须是数字")
            return
        name = self.group_name.get().strip() or f"动作组 {number}"
        assignments = [
            self._group_assignment_from_entry(entry)
            for entry in self.device_assignments.values()
        ]
        assignments = [item for item in assignments if item]
        if not assignments:
            self._status("请先扫描或手动添加设备，再分配动作")
            return

        group = {"number": number, "name": name, "assignments": assignments}
        new_groups = []
        replaced = False
        for existing in self.action_groups:
            if safe_int(existing.get("number")) == number:
                new_groups.append(group)
                replaced = True
            else:
                new_groups.append(existing)
        if not replaced:
            new_groups.append(group)

        if not self.group_store.save(new_groups):
            self._status("保存动作组失败，请检查目录写入权限")
            return

        self.action_groups = self.group_store.load()
        self.group_search.set("")
        self._refresh_group_tree()
        self._select_group_number(number)
        self.group_number.set(str(number))
        self.group_name.set(name)
        self._refresh_counts()
        self._status(f"已保存并可检索: {number} - {name}")

    def _group_assignment_from_entry(self, entry: dict) -> dict | None:
        ip = (entry.get("ip") or "").strip()
        robot = entry.get("robot", "MechDog")
        if not ip or robot not in ROBOTS:
            return None
        return {
            "ip": ip,
            "device_id": entry.get("device_id", ""),
            "robot": robot,
            "action": safe_int(entry.get("action")),
            "type": safe_int(entry.get("type")),
            "title": entry.get("title", f"动作 {entry.get('action', 0)}"),
        }

    def _selected_group(self) -> dict | None:
        selected = self.group_tree.selection()
        if not selected:
            return None
        number = safe_int(selected[0], None)
        return self._find_group_by_number(number)

    def _group_for_reference(self) -> dict | None:
        number = safe_int(self.group_number.get(), None)
        if number is not None:
            group = self._find_group_by_number(number)
            if group:
                self._select_group_number(number)
                return group

        name = self.group_name.get().strip().lower()
        if name:
            group = self._find_group_by_name(name)
            if group:
                self._select_group_number(safe_int(group.get("number")))
                return group

        selected = self._selected_group()
        if selected:
            return selected

        query = self.group_search.get().strip().lower()
        matches = [
            group for group in self.action_groups if query and self._group_matches(group, query)
        ]
        if len(matches) == 1:
            self._select_group_number(safe_int(matches[0].get("number")))
            return matches[0]
        return None

    def _find_group_by_number(self, number: int | None) -> dict | None:
        if number is None:
            return None
        for group in self.action_groups:
            if safe_int(group.get("number")) == number:
                return group
        return None

    def _find_group_by_name(self, name: str) -> dict | None:
        for group in self.action_groups:
            if str(group.get("name", "")).strip().lower() == name:
                return group
        for group in self.action_groups:
            if name in str(group.get("name", "")).strip().lower():
                return group
        return None

    def _select_group_number(self, number: int):
        iid = str(number)
        if self.group_tree.exists(iid):
            self.group_tree.selection_set(iid)
            self.group_tree.focus(iid)
            self.group_tree.see(iid)
            self._update_group_detail(self._find_group_by_number(number))

    def _on_group_selected(self, _event=None):
        group = self._selected_group()
        if not group:
            self._update_group_detail(None)
            return
        self.group_number.set(str(group.get("number", "")))
        self.group_name.set(group.get("name", ""))
        self._update_group_detail(group)

    def _update_group_detail(self, group: dict | None):
        if not group:
            self.group_detail_text.set("选中动作组后会显示分配详情")
            return
        lines = [
            f"{group.get('number')} - {group.get('name')}，{len(group.get('assignments', []))} 台设备"
        ]
        for item in group.get("assignments", [])[:6]:
            lines.append(
                f"{item.get('ip')}  {item.get('robot')}  {item.get('action')} - {item.get('title')}"
            )
        if len(group.get("assignments", [])) > 6:
            lines.append("...")
        self.group_detail_text.set("\n".join(lines))

    def _load_selected_group(self):
        group = self._group_for_reference()
        if not group:
            self._status("没有找到可引用的动作组，请用号码、名称或关键词检索")
            return

        for assignment in group.get("assignments", []):
            ip = assignment.get("ip", "")
            dev_id = assignment.get("device_id", "") or f"Group_{ip}"
            key = device_key(ip, dev_id)
            entry = dict(assignment)
            action = self.db.find_action(
                entry.get("robot", "MechDog"),
                safe_int(entry.get("action")),
                safe_int(entry.get("type")),
            )
            entry["title"] = entry.get("title") or action_title(action)
            self.device_assignments[key] = entry
            self._update_device_tree_row(key, entry)

        number = safe_int(group.get("number"))
        self._select_group_number(number)
        self.group_number.set(str(group.get("number", "")))
        self.group_name.set(group.get("name", ""))
        self._refresh_counts()
        self._status(f"已引用动作组: {group.get('number')} - {group.get('name')}")

    def _delete_selected_group(self):
        group = self._group_for_reference()
        if not group:
            self._status("没有找到可删除的动作组")
            return
        name = group.get("name", f"动作组 {group.get('number')}")
        if not messagebox.askyesno("删除动作组", f"确定删除“{name}”？"):
            return
        number = safe_int(group.get("number"))
        new_groups = [
            item for item in self.action_groups if safe_int(item.get("number")) != number
        ]
        if not self.group_store.save(new_groups):
            self._status("删除动作组失败，请检查目录写入权限")
            return
        self.action_groups = self.group_store.load()
        self.group_number.set(self._next_group_number())
        self.group_name.set("")
        self._refresh_group_tree()
        self._refresh_counts()
        self._status(f"已删除 {name}")

    def _resolve_group_assignments(self, group: dict) -> list[dict]:
        known_by_id = {
            entry.get("device_id", ""): entry.get("ip", "")
            for entry in self.device_assignments.values()
            if entry.get("device_id")
        }
        known_by_ip = {
            entry.get("ip", ""): entry.get("ip", "")
            for entry in self.device_assignments.values()
            if entry.get("ip")
        }

        resolved = []
        for assignment in group.get("assignments", []):
            entry = dict(assignment)
            device_id_value = entry.get("device_id", "")
            stored_ip = entry.get("ip", "")
            if device_id_value in known_by_id:
                entry["ip"] = known_by_id[device_id_value]
            elif stored_ip in known_by_ip:
                entry["ip"] = known_by_ip[stored_ip]

            item = self._send_assignment_from_entry(entry)
            if item:
                resolved.append(item)
        return resolved

    def _refresh_counts(self):
        self.device_count_text.set(f"{len(self.device_assignments)} 台设备")
        self.group_count_text.set(f"{len(self.action_groups)} 个动作组")

    # ----- UDP callbacks and lifecycle -----------------------
    def _on_udp_event(self, event: str, payload):
        if event == "device_found":
            self._upsert_device(payload["ip"], payload["id"])
            self.scan_status.set(f"已发现 {len(self.device_assignments)} 台设备")
        elif event == "clear_devices":
            self.device_assignments.clear()
            for iid in self.device_tree.get_children():
                self.device_tree.delete(iid)
            self._refresh_counts()
        elif event == "scan_done":
            self.scan_btn.configure(state=tk.NORMAL, text="扫描设备")
            count = len(self.device_assignments)
            self.scan_status.set(f"扫描完成 - 发现 {count} 台设备")
            self._status(
                "扫描完成 - 未发现设备" if count == 0 else f"扫描完成 - 发现 {count} 台设备"
            )
        elif event == "command_done":
            self._status(
                f"发送完成 - {payload['target']} 重复 {payload['repeat']} 次"
            )
        elif event == "action_group_done":
            self._status(
                f"动作组发送完成 - {payload['count']} 台设备，重复 {payload['repeat']} 次"
            )
        elif event == "error":
            self.scan_btn.configure(state=tk.NORMAL, text="扫描设备")
            self.scan_status.set("")
            self._status(str(payload))

    def _poll_udp(self):
        if self._closed:
            return
        self.udp.process_callbacks()
        self.root.after(100, self._poll_udp)

    def _status(self, msg: str):
        self.status_bar.configure(text=f"  {msg}")

    def _on_close(self):
        self._closed = True
        self.udp.close()
        self.root.destroy()


def main():
    root = tk.Tk()

    default_font = ("Microsoft YaHei", 9)
    root.option_add("*Font", default_font)
    style = ttk.Style()
    style.configure(".", font=default_font)

    MainWindow(root)
    root.mainloop()


if __name__ == "__main__":
    main()
