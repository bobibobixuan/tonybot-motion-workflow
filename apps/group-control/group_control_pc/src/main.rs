#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    fs,
    net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};

use crossbeam_channel::{unbounded, Receiver, Sender};
use eframe::egui::{
    self, Align, Color32, FontData, FontDefinitions, FontFamily, FontId, Frame, Layout, Margin,
    RichText, ScrollArea, Stroke, TextStyle, Vec2,
};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};

const UDP_PORT_RECV: u16 = 9025;
const UDP_PORT_SEND: u16 = 9027;
const DEFAULT_REPEAT: u32 = 8;
const DEFAULT_DELAY_MS: u64 = 25;

const BACKGROUND: Color32 = Color32::from_rgb(16, 19, 22);
const SURFACE: Color32 = Color32::from_rgb(24, 30, 34);
const SURFACE_RAISED: Color32 = Color32::from_rgb(31, 39, 43);
const BORDER: Color32 = Color32::from_rgb(61, 76, 72);
const TEXT: Color32 = Color32::from_rgb(244, 247, 246);
const MUTED: Color32 = Color32::from_rgb(163, 179, 172);
const ACCENT: Color32 = Color32::from_rgb(47, 208, 181);
const ACCENT_DARK: Color32 = Color32::from_rgb(22, 113, 98);
const AMBER: Color32 = Color32::from_rgb(243, 181, 98);
const DANGER: Color32 = Color32::from_rgb(230, 95, 91);

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
enum Robot {
    #[serde(rename = "MechDog")]
    MechDog,
    #[serde(rename = "Tonybot")]
    Tonybot,
    #[serde(rename = "LeArm")]
    LeArm,
}

impl Default for Robot {
    fn default() -> Self {
        Self::MechDog
    }
}

impl Robot {
    const ALL: [Self; 3] = [Self::MechDog, Self::Tonybot, Self::LeArm];

    fn label(self) -> &'static str {
        match self {
            Self::MechDog => "MechDog",
            Self::Tonybot => "Tonybot",
            Self::LeArm => "LeArm",
        }
    }

    fn database_name(self) -> &'static str {
        match self {
            Self::MechDog => "MechDog.db",
            Self::Tonybot => "Tonybot.db",
            Self::LeArm => "LeArm.db",
        }
    }

    fn accent(self) -> Color32 {
        match self {
            Self::MechDog => ACCENT,
            Self::Tonybot => AMBER,
            Self::LeArm => Color32::from_rgb(134, 175, 255),
        }
    }

    fn infer(device_id: &str, fallback: Self) -> Self {
        let id = device_id.to_ascii_lowercase();
        if id.contains("tony") {
            Self::Tonybot
        } else if id.contains("learm") || id.contains("arm") {
            Self::LeArm
        } else if id.contains("mech") || id.contains("dog") {
            Self::MechDog
        } else {
            fallback
        }
    }
}

#[derive(Debug, Clone)]
struct Action {
    id: i64,
    title: String,
    title_en: Option<String>,
    title_tw: Option<String>,
    action: i32,
    action_type: i32,
}

impl Action {
    fn display_title(&self) -> String {
        let chinese = self.title.trim();
        let english = self.title_en.as_deref().unwrap_or("").trim();
        if !chinese.is_empty() && !english.is_empty() {
            format!("{chinese} / {english}")
        } else if !chinese.is_empty() {
            chinese.to_owned()
        } else if !english.is_empty() {
            english.to_owned()
        } else {
            format!("动作 {}", self.action)
        }
    }

    fn matches(&self, query: &str) -> bool {
        if query.trim().is_empty() {
            return true;
        }
        let query = query.to_ascii_lowercase();
        let haystack = format!(
            "{} {} {} {} {} {}",
            self.id,
            self.title,
            self.title_en.as_deref().unwrap_or_default(),
            self.title_tw.as_deref().unwrap_or_default(),
            self.action,
            self.action_type
        )
        .to_ascii_lowercase();
        haystack.contains(&query)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ActionKey {
    action: i32,
    action_type: i32,
}

impl From<&Action> for ActionKey {
    fn from(action: &Action) -> Self {
        Self {
            action: action.action,
            action_type: action.action_type,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct DeviceAssignment {
    ip: String,
    #[serde(default)]
    device_id: String,
    #[serde(default)]
    robot: Robot,
    action: i32,
    #[serde(rename = "type", default)]
    action_type: i32,
    #[serde(default)]
    title: String,
}

impl DeviceAssignment {
    fn key(&self) -> String {
        format!("{}|{}", self.ip.trim(), self.device_id.trim())
    }

    fn command(&self) -> String {
        build_command(self.robot, self.action_type, self.action)
    }

    fn action_label(&self) -> String {
        if self.title.trim().is_empty() {
            format!("{} - 动作 {}", self.action, self.action)
        } else {
            format!("{} - {}", self.action, self.title)
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ActionGroup {
    number: i32,
    name: String,
    #[serde(default)]
    assignments: Vec<DeviceAssignment>,
}

impl ActionGroup {
    fn matches(&self, query: &str) -> bool {
        if query.trim().is_empty() {
            return true;
        }
        let query = query.to_ascii_lowercase();
        let mut text = format!("{} {}", self.number, self.name);
        for assignment in &self.assignments {
            text.push_str(&format!(
                " {} {} {} {} {} {}",
                assignment.ip,
                assignment.device_id,
                assignment.robot.label(),
                assignment.action,
                assignment.action_type,
                assignment.title
            ));
        }
        text.to_ascii_lowercase().contains(&query)
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct ActionGroupDocument {
    #[serde(default = "default_document_version")]
    version: u32,
    #[serde(default)]
    groups: Vec<ActionGroup>,
}

fn default_document_version() -> u32 {
    1
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum StoredGroups {
    Document(ActionGroupDocument),
    Legacy(Vec<ActionGroup>),
}

fn build_command(robot: Robot, action_type: i32, action: i32) -> String {
    match robot {
        Robot::MechDog => format!("CMD|2|{action_type}|{action}|$"),
        Robot::Tonybot | Robot::LeArm => format!("CMD|2|{action}|$"),
    }
}

fn load_actions(database_dir: &Path, robot: Robot) -> Result<Vec<Action>, String> {
    let path = database_dir.join(robot.database_name());
    let connection =
        Connection::open(&path).map_err(|error| format!("无法打开 {}: {error}", path.display()))?;
    let mut statement = connection
        .prepare(
            "SELECT id, title, title_en, title_tw, action, type
             FROM command ORDER BY type, id",
        )
        .map_err(|error| format!("读取 {} 失败: {error}", path.display()))?;
    let rows = statement
        .query_map([], |row| {
            Ok(Action {
                id: row.get(0)?,
                title: row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                title_en: row.get(2)?,
                title_tw: row.get(3)?,
                action: row.get(4)?,
                action_type: row.get(5)?,
            })
        })
        .map_err(|error| format!("查询 {} 失败: {error}", path.display()))?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("解析 {} 失败: {error}", path.display()))
}

fn load_action_groups(path: &Path) -> Result<Vec<ActionGroup>, String> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    let source = fs::read_to_string(path)
        .map_err(|error| format!("无法读取 {}: {error}", path.display()))?;
    let stored: StoredGroups =
        serde_json::from_str(&source).map_err(|error| format!("动作组文件格式错误: {error}"))?;
    let mut groups = match stored {
        StoredGroups::Document(document) => document.groups,
        StoredGroups::Legacy(groups) => groups,
    };
    groups.retain(|group| {
        !group.name.trim().is_empty()
            && group
                .assignments
                .iter()
                .all(|assignment| !assignment.ip.trim().is_empty())
    });
    groups.sort_by_key(|group| group.number);
    Ok(groups)
}

fn save_action_groups(path: &Path, groups: &[ActionGroup]) -> Result<(), String> {
    let mut groups = groups.to_vec();
    groups.sort_by_key(|group| group.number);
    let document = ActionGroupDocument { version: 1, groups };
    let json = serde_json::to_string_pretty(&document)
        .map_err(|error| format!("无法序列化动作组: {error}"))?;
    fs::write(path, format!("{json}\n"))
        .map_err(|error| format!("无法保存 {}: {error}", path.display()))
}

#[derive(Debug, Clone)]
struct OutgoingCommand {
    target: SocketAddr,
    command: String,
}

#[derive(Debug)]
enum UdpEvent {
    ClearDevices,
    DeviceFound { ip: String, device_id: String },
    ScanFinished,
    CommandFinished { target: String, repeat: u32 },
    GroupFinished { count: usize, repeat: u32 },
    Error(String),
}

struct UdpService {
    socket: Arc<UdpSocket>,
    events: Receiver<UdpEvent>,
    sender: Sender<UdpEvent>,
    scanning: Arc<AtomicBool>,
    sending: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
}

impl UdpService {
    fn new() -> Result<Self, String> {
        let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, UDP_PORT_RECV))
            .map_err(|error| format!("UDP 端口 {UDP_PORT_RECV} 初始化失败: {error}"))?;
        socket
            .set_broadcast(true)
            .map_err(|error| format!("无法开启 UDP 广播: {error}"))?;
        socket
            .set_read_timeout(Some(Duration::from_millis(250)))
            .map_err(|error| format!("无法设置 UDP 接收超时: {error}"))?;

        let socket = Arc::new(socket);
        let (sender, events) = unbounded();
        let scanning = Arc::new(AtomicBool::new(false));
        let sending = Arc::new(AtomicBool::new(false));
        let running = Arc::new(AtomicBool::new(true));
        let receive_socket = socket
            .try_clone()
            .map_err(|error| format!("无法创建 UDP 接收器: {error}"))?;
        let receive_sender = sender.clone();
        let receive_running = running.clone();

        thread::spawn(move || {
            let mut buffer = [0_u8; 512];
            while receive_running.load(Ordering::Acquire) {
                match receive_socket.recv_from(&mut buffer) {
                    Ok((size, address)) => {
                        let device_id = String::from_utf8_lossy(&buffer[..size])
                            .replace("|END", "")
                            .trim()
                            .to_owned();
                        if !device_id.is_empty() {
                            let _ = receive_sender.send(UdpEvent::DeviceFound {
                                ip: address.ip().to_string(),
                                device_id,
                            });
                        }
                    }
                    Err(error)
                        if error.kind() == std::io::ErrorKind::WouldBlock
                            || error.kind() == std::io::ErrorKind::TimedOut => {}
                    Err(error) => {
                        if receive_running.load(Ordering::Acquire) {
                            let _ = receive_sender
                                .send(UdpEvent::Error(format!("UDP 接收中断: {error}")));
                        }
                        break;
                    }
                }
            }
        });

        Ok(Self {
            socket,
            events,
            sender,
            scanning,
            sending,
            running,
        })
    }

    fn is_scanning(&self) -> bool {
        self.scanning.load(Ordering::Acquire)
    }

    fn start_scan(&self) -> Result<(), String> {
        if self.scanning.swap(true, Ordering::AcqRel) {
            return Err("扫描仍在进行中".to_owned());
        }
        let socket = self.socket.clone();
        let sender = self.sender.clone();
        let scanning = self.scanning.clone();
        let _ = sender.send(UdpEvent::ClearDevices);
        thread::spawn(move || {
            let payload = b"CMD|0|$";
            for _ in 0..100 {
                if let Err(error) = socket.send_to(payload, (Ipv4Addr::BROADCAST, UDP_PORT_SEND)) {
                    let _ = sender.send(UdpEvent::Error(format!("扫描广播失败: {error}")));
                    break;
                }
                thread::sleep(Duration::from_millis(50));
            }
            scanning.store(false, Ordering::Release);
            let _ = sender.send(UdpEvent::ScanFinished);
        });
        Ok(())
    }

    fn send_broadcast(&self, command: String, repeat: u32, delay_ms: u64) {
        let socket = self.socket.clone();
        let sender = self.sender.clone();
        thread::spawn(move || {
            for _ in 0..repeat.max(1) {
                if let Err(error) =
                    socket.send_to(command.as_bytes(), (Ipv4Addr::BROADCAST, UDP_PORT_SEND))
                {
                    let _ = sender.send(UdpEvent::Error(format!("动作广播失败: {error}")));
                    return;
                }
                if delay_ms > 0 {
                    thread::sleep(Duration::from_millis(delay_ms));
                }
            }
            let _ = sender.send(UdpEvent::CommandFinished {
                target: "广播".to_owned(),
                repeat: repeat.max(1),
            });
        });
    }

    fn send_group(
        &self,
        commands: Vec<OutgoingCommand>,
        repeat: u32,
        delay_ms: u64,
    ) -> Result<(), String> {
        if commands.is_empty() {
            return Err("没有可发送的设备动作".to_owned());
        }
        if self.sending.swap(true, Ordering::AcqRel) {
            return Err("上一组动作仍在发送中".to_owned());
        }
        let socket = self.socket.clone();
        let sender = self.sender.clone();
        let sending = self.sending.clone();
        thread::spawn(move || {
            let repeat = repeat.max(1);
            for _ in 0..repeat {
                for command in &commands {
                    if let Err(error) = socket.send_to(command.command.as_bytes(), command.target) {
                        let _ = sender.send(UdpEvent::Error(format!(
                            "向 {} 发送失败: {error}",
                            command.target.ip()
                        )));
                    }
                }
                if delay_ms > 0 {
                    thread::sleep(Duration::from_millis(delay_ms));
                }
            }
            sending.store(false, Ordering::Release);
            let _ = sender.send(UdpEvent::GroupFinished {
                count: commands.len(),
                repeat,
            });
        });
        Ok(())
    }
}

impl Drop for UdpService {
    fn drop(&mut self) {
        self.running.store(false, Ordering::Release);
    }
}

struct ControlApp {
    root: PathBuf,
    actions: BTreeMap<Robot, Vec<Action>>,
    groups: Vec<ActionGroup>,
    devices: BTreeMap<String, DeviceAssignment>,
    selected_devices: BTreeSet<String>,
    udp: Option<UdpService>,
    active_robot: Robot,
    selected_action: Option<ActionKey>,
    action_search: String,
    assignment_robot: Robot,
    group_search: String,
    group_number: String,
    group_name: String,
    selected_group_number: Option<i32>,
    manual_ip: String,
    manual_device_id: String,
    repeat: u32,
    delay_ms: u64,
    status: String,
    delete_group_number: Option<i32>,
}

impl ControlApp {
    fn new(root: PathBuf, context: &egui::Context) -> Self {
        configure_visuals(context);
        install_cjk_font(context);

        let mut actions = BTreeMap::new();
        let mut messages = Vec::new();
        let database_dir = root.join("databases");
        for robot in Robot::ALL {
            match load_actions(&database_dir, robot) {
                Ok(loaded) => {
                    actions.insert(robot, loaded);
                }
                Err(error) => {
                    actions.insert(robot, Vec::new());
                    messages.push(error);
                }
            }
        }

        let groups_path = root.join("action_groups.json");
        let groups = match load_action_groups(&groups_path) {
            Ok(groups) => groups,
            Err(error) => {
                messages.push(error);
                Vec::new()
            }
        };

        let udp = match UdpService::new() {
            Ok(udp) => Some(udp),
            Err(error) => {
                messages.push(error);
                None
            }
        };

        let active_robot = Robot::MechDog;
        let selected_action = actions
            .get(&active_robot)
            .and_then(|actions| actions.first())
            .map(ActionKey::from);
        let next_number = next_group_number(&groups);
        let status = if messages.is_empty() {
            "就绪：扫描设备后为每台机器人分配动作，或调用已保存的动作组。".to_owned()
        } else {
            messages.join(" | ")
        };

        Self {
            root,
            actions,
            groups,
            devices: BTreeMap::new(),
            selected_devices: BTreeSet::new(),
            udp,
            active_robot,
            selected_action,
            action_search: String::new(),
            assignment_robot: active_robot,
            group_search: String::new(),
            group_number: next_number.to_string(),
            group_name: String::new(),
            selected_group_number: None,
            manual_ip: String::new(),
            manual_device_id: String::new(),
            repeat: DEFAULT_REPEAT,
            delay_ms: DEFAULT_DELAY_MS,
            status,
            delete_group_number: None,
        }
    }

    fn group_path(&self) -> PathBuf {
        self.root.join("action_groups.json")
    }

    fn selected_action_data(&self) -> Option<&Action> {
        let key = self.selected_action?;
        self.actions
            .get(&self.active_robot)?
            .iter()
            .find(|action| action.action == key.action && action.action_type == key.action_type)
    }

    fn poll_udp(&mut self) {
        let mut queued_events = Vec::new();
        if let Some(udp) = &self.udp {
            while let Ok(event) = udp.events.try_recv() {
                queued_events.push(event);
            }
        }
        for event in queued_events {
            match event {
                UdpEvent::ClearDevices => {
                    self.devices.clear();
                    self.selected_devices.clear();
                    self.status = "正在扫描局域网设备...".to_owned();
                }
                UdpEvent::DeviceFound { ip, device_id } => {
                    self.upsert_device(ip, device_id);
                    self.status = format!("扫描中：已发现 {} 台设备", self.devices.len());
                }
                UdpEvent::ScanFinished => {
                    self.status = if self.devices.is_empty() {
                        "扫描完成：未发现设备。可手动添加设备 IP。".to_owned()
                    } else {
                        format!("扫描完成：发现 {} 台设备", self.devices.len())
                    };
                }
                UdpEvent::CommandFinished { target, repeat } => {
                    self.status = format!("动作已发送至{target}，重复 {repeat} 次");
                }
                UdpEvent::GroupFinished { count, repeat } => {
                    self.status = format!("动作组发送完成：{count} 台设备，重复 {repeat} 次");
                }
                UdpEvent::Error(error) => self.status = error,
            }
        }
    }

    fn upsert_device(&mut self, ip: String, device_id: String) {
        let key = format!("{}|{}", ip.trim(), device_id.trim());
        if self.devices.contains_key(&key) {
            return;
        }
        let robot = Robot::infer(&device_id, self.active_robot);
        let default_action = self.actions.get(&robot).and_then(|actions| actions.first());
        let assignment = DeviceAssignment {
            ip,
            device_id,
            robot,
            action: default_action.map(|action| action.action).unwrap_or(0),
            action_type: default_action.map(|action| action.action_type).unwrap_or(0),
            title: default_action
                .map(Action::display_title)
                .unwrap_or_else(|| "动作 0".to_owned()),
        };
        self.devices.insert(key, assignment);
    }

    fn start_scan(&mut self) {
        match &self.udp {
            Some(udp) => match udp.start_scan() {
                Ok(()) => self.status = "正在广播扫描命令...".to_owned(),
                Err(error) => self.status = error,
            },
            None => self.status = "UDP 未初始化，可能是端口 9025 已被占用。".to_owned(),
        }
    }

    fn add_manual_device(&mut self) {
        let ip = self.manual_ip.trim().to_owned();
        if ip.parse::<IpAddr>().is_err() {
            self.status = "请输入有效的设备 IP 地址。".to_owned();
            return;
        }
        let device_id = if self.manual_device_id.trim().is_empty() {
            format!("Manual_{ip}")
        } else {
            self.manual_device_id.trim().to_owned()
        };
        self.upsert_device(ip.clone(), device_id);
        self.manual_ip.clear();
        self.manual_device_id.clear();
        self.status = format!("已添加设备 {ip}");
    }

    fn select_device(&mut self, key: &str, additive: bool) {
        if additive {
            if !self.selected_devices.insert(key.to_owned()) {
                self.selected_devices.remove(key);
            }
        } else {
            self.selected_devices.clear();
            self.selected_devices.insert(key.to_owned());
        }
    }

    fn set_active_robot(&mut self, robot: Robot) {
        self.active_robot = robot;
        self.assignment_robot = robot;
        self.selected_action = self
            .actions
            .get(&robot)
            .and_then(|actions| actions.first())
            .map(ActionKey::from);
    }

    fn apply_action_to_selected(&mut self) {
        let Some(action) = self.selected_action_data().cloned() else {
            self.status = "请先从动作库选择动作。".to_owned();
            return;
        };
        if self.selected_devices.is_empty() {
            self.status = "请先选中至少一台设备。".to_owned();
            return;
        }
        let title = action.display_title();
        let count = self.selected_devices.len();
        for key in &self.selected_devices {
            if let Some(device) = self.devices.get_mut(key) {
                device.robot = self.assignment_robot;
                device.action = action.action;
                device.action_type = action.action_type;
                device.title = title.clone();
            }
        }
        self.status = format!("已将“{title}”分配给 {count} 台设备");
    }

    fn broadcast_selected_action(&mut self) {
        let Some(action) = self.selected_action_data() else {
            self.status = "请先从动作库选择动作。".to_owned();
            return;
        };
        let command = build_command(self.active_robot, action.action_type, action.action);
        let title = action.display_title();
        match &self.udp {
            Some(udp) => {
                udp.send_broadcast(command, self.repeat, self.delay_ms);
                self.status = format!("正在广播“{title}”，重复 {} 次", self.repeat);
            }
            None => self.status = "UDP 未初始化，无法发送。".to_owned(),
        }
    }

    fn send_selected_devices(&mut self) {
        let entries = self
            .selected_devices
            .iter()
            .filter_map(|key| self.devices.get(key).cloned())
            .collect::<Vec<_>>();
        self.send_assignments(entries, "选中设备");
    }

    fn send_current_formation(&mut self) {
        self.send_assignments(self.devices.values().cloned().collect(), "当前编队");
    }

    fn send_assignments(&mut self, entries: Vec<DeviceAssignment>, label: &str) {
        let mut commands = Vec::new();
        for entry in entries {
            match entry.ip.trim().parse::<IpAddr>() {
                Ok(ip) => commands.push(OutgoingCommand {
                    target: SocketAddr::new(ip, UDP_PORT_SEND),
                    command: entry.command(),
                }),
                Err(_) => self.status = format!("设备 {} 的 IP 无效，已跳过。", entry.device_id),
            }
        }
        if commands.is_empty() {
            if self.status.is_empty() {
                self.status = "没有可发送的设备动作。".to_owned();
            }
            return;
        }
        let count = commands.len();
        match &self.udp {
            Some(udp) => match udp.send_group(commands, self.repeat, self.delay_ms) {
                Ok(()) => {
                    self.status = format!(
                        "正在统一发送{label}：{count} 台设备，每台重复 {} 次",
                        self.repeat
                    )
                }
                Err(error) => self.status = error,
            },
            None => self.status = "UDP 未初始化，无法发送。".to_owned(),
        }
    }

    fn visible_groups(&self) -> Vec<&ActionGroup> {
        self.groups
            .iter()
            .filter(|group| group.matches(&self.group_search))
            .collect()
    }

    fn selected_group(&self) -> Option<&ActionGroup> {
        let number = self.selected_group_number?;
        self.groups.iter().find(|group| group.number == number)
    }

    fn group_for_reference(&self) -> Option<&ActionGroup> {
        if let Ok(number) = self.group_number.trim().parse::<i32>() {
            if let Some(group) = self.groups.iter().find(|group| group.number == number) {
                return Some(group);
            }
        }
        let name = self.group_name.trim().to_ascii_lowercase();
        if !name.is_empty() {
            if let Some(group) = self
                .groups
                .iter()
                .find(|group| group.name.to_ascii_lowercase() == name)
            {
                return Some(group);
            }
            if let Some(group) = self
                .groups
                .iter()
                .find(|group| group.name.to_ascii_lowercase().contains(&name))
            {
                return Some(group);
            }
        }
        if let Some(group) = self.selected_group() {
            return Some(group);
        }
        let matches = self.visible_groups();
        if matches.len() == 1 {
            Some(matches[0])
        } else {
            None
        }
    }

    fn select_group(&mut self, number: i32) {
        if let Some(group) = self.groups.iter().find(|group| group.number == number) {
            self.selected_group_number = Some(number);
            self.group_number = group.number.to_string();
            self.group_name = group.name.clone();
        }
    }

    fn save_current_group(&mut self) {
        let Ok(number) = self.group_number.trim().parse::<i32>() else {
            self.status = "动作组号码必须是整数。".to_owned();
            return;
        };
        if number < 0 {
            self.status = "动作组号码不能小于 0。".to_owned();
            return;
        }
        if self.devices.is_empty() {
            self.status = "请先添加设备并完成动作分配。".to_owned();
            return;
        }
        let name = if self.group_name.trim().is_empty() {
            format!("动作组 {number}")
        } else {
            self.group_name.trim().to_owned()
        };
        let group = ActionGroup {
            number,
            name: name.clone(),
            assignments: self.devices.values().cloned().collect(),
        };
        if let Some(index) = self.groups.iter().position(|item| item.number == number) {
            self.groups[index] = group;
        } else {
            self.groups.push(group);
        }
        self.groups.sort_by_key(|group| group.number);
        match save_action_groups(&self.group_path(), &self.groups) {
            Ok(()) => {
                self.selected_group_number = Some(number);
                self.group_number = number.to_string();
                self.group_name = name.clone();
                self.group_search.clear();
                self.status = format!("已保存并可检索：{number} - {name}");
            }
            Err(error) => self.status = error,
        }
    }

    fn load_group_to_formation(&mut self) {
        let Some(group) = self.group_for_reference().cloned() else {
            self.status = "没有找到动作组，请按号码、名称或关键词检索。".to_owned();
            return;
        };
        let count = group.assignments.len();
        for assignment in group.assignments {
            self.devices.insert(assignment.key(), assignment);
        }
        self.select_group(group.number);
        self.status = format!(
            "已引用动作组 {} - {}，载入 {count} 台设备",
            group.number, group.name
        );
    }

    fn send_saved_group(&mut self) {
        let Some(group) = self.group_for_reference().cloned() else {
            self.status = "没有找到动作组，请按号码、名称或关键词检索。".to_owned();
            return;
        };
        let online_by_id = self
            .devices
            .values()
            .filter(|device| !device.device_id.trim().is_empty())
            .map(|device| (device.device_id.clone(), device.ip.clone()))
            .collect::<HashMap<_, _>>();
        let online_by_ip = self
            .devices
            .values()
            .map(|device| (device.ip.clone(), device.ip.clone()))
            .collect::<HashMap<_, _>>();
        let entries = group
            .assignments
            .into_iter()
            .map(|mut assignment| {
                if let Some(ip) = online_by_id.get(&assignment.device_id) {
                    assignment.ip = ip.clone();
                } else if let Some(ip) = online_by_ip.get(&assignment.ip) {
                    assignment.ip = ip.clone();
                }
                assignment
            })
            .collect::<Vec<_>>();
        self.select_group(group.number);
        self.send_assignments(
            entries,
            &format!("动作组 {} - {}", group.number, group.name),
        );
    }

    fn delete_selected_group(&mut self) {
        let Some(number) = self.delete_group_number.take() else {
            return;
        };
        let Some(index) = self.groups.iter().position(|group| group.number == number) else {
            return;
        };
        let name = self.groups[index].name.clone();
        self.groups.remove(index);
        match save_action_groups(&self.group_path(), &self.groups) {
            Ok(()) => {
                self.selected_group_number = None;
                self.group_number = next_group_number(&self.groups).to_string();
                self.group_name.clear();
                self.status = format!("已删除动作组 {number} - {name}");
            }
            Err(error) => self.status = error,
        }
    }

    fn draw_device_panel(&mut self, ui: &mut egui::Ui) {
        section_heading(ui, "设备编队", "扫描、选择并分配每台机器人");
        ui.horizontal(|ui| {
            let scanning = self
                .udp
                .as_ref()
                .map(UdpService::is_scanning)
                .unwrap_or(false);
            if primary_button(
                ui,
                if scanning {
                    "扫描中"
                } else {
                    "扫描设备"
                },
                scanning,
            )
            .clicked()
                && !scanning
            {
                self.start_scan();
            }
            if secondary_button(ui, "清空", false).clicked() {
                self.devices.clear();
                self.selected_devices.clear();
                self.status = "已清空当前设备编队。".to_owned();
            }
        });
        ui.add_space(6.0);
        ui.label(RichText::new("手动添加").color(MUTED).size(12.0));
        ui.horizontal(|ui| {
            ui.add(
                egui::TextEdit::singleline(&mut self.manual_ip)
                    .hint_text("设备 IP")
                    .desired_width(115.0),
            );
            ui.add(
                egui::TextEdit::singleline(&mut self.manual_device_id)
                    .hint_text("设备 ID")
                    .desired_width(120.0),
            );
        });
        if secondary_button(ui, "添加设备", false).clicked() {
            self.add_manual_device();
        }
        ui.add_space(10.0);
        let device_count = self.devices.len();
        ui.horizontal(|ui| {
            ui.label(
                RichText::new(format!("设备列表  {device_count}"))
                    .color(TEXT)
                    .strong(),
            );
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                ui.label(
                    RichText::new(format!("已选 {}", self.selected_devices.len())).color(ACCENT),
                );
            });
        });
        ui.separator();
        let rows = self.devices.values().cloned().collect::<Vec<_>>();
        ScrollArea::vertical()
            .id_salt("device_list")
            .max_height(260.0)
            .show(ui, |ui| {
                if rows.is_empty() {
                    empty_state(ui, "等待设备扫描结果");
                }
                for device in rows {
                    let key = device.key();
                    let selected = self.selected_devices.contains(&key);
                    let fill = if selected {
                        ACCENT_DARK
                    } else {
                        SURFACE_RAISED
                    };
                    let response = ui.add_sized(
                        [ui.available_width(), 54.0],
                        egui::Button::new(
                            RichText::new(format!(
                                "{}\n{}  ·  {}",
                                device.ip,
                                device.device_id,
                                device.action_label()
                            ))
                            .color(TEXT)
                            .size(12.0),
                        )
                        .fill(fill)
                        .stroke(Stroke::new(1.0_f32, if selected { ACCENT } else { BORDER })),
                    );
                    let response =
                        response.on_hover_text(format!("机器人：{}", device.robot.label()));
                    if response.clicked() {
                        let additive =
                            ui.input(|input| input.modifiers.command || input.modifiers.ctrl);
                        self.select_device(&key, additive);
                    }
                    ui.add_space(4.0);
                }
            });
        ui.add_space(8.0);
        ui.separator();
        ui.label(RichText::new("批量分配").color(TEXT).strong());
        egui::ComboBox::from_id_salt("assignment_robot")
            .selected_text(self.assignment_robot.label())
            .show_ui(ui, |ui| {
                for robot in Robot::ALL {
                    ui.selectable_value(&mut self.assignment_robot, robot, robot.label());
                }
            });
        let selected_action = self
            .selected_action_data()
            .map(Action::display_title)
            .unwrap_or_else(|| "请从动作库选择动作".to_owned());
        ui.label(RichText::new(selected_action).color(MUTED).size(12.0));
        if primary_button(ui, "应用到选中设备", false).clicked() {
            self.apply_action_to_selected();
        }
        ui.horizontal(|ui| {
            if secondary_button(ui, "发送选中", false).clicked() {
                self.send_selected_devices();
            }
            if secondary_button(ui, "发送当前编队", false).clicked() {
                self.send_current_formation();
            }
        });
    }

    fn draw_action_panel(&mut self, ui: &mut egui::Ui) {
        section_heading(ui, "动作库", "选择动作后广播或分配给已选设备");
        ui.horizontal(|ui| {
            for robot in Robot::ALL {
                let selected = self.active_robot == robot;
                let response = ui.add(
                    egui::Button::new(RichText::new(robot.label()).color(if selected {
                        BACKGROUND
                    } else {
                        TEXT
                    }))
                    .fill(if selected {
                        robot.accent()
                    } else {
                        SURFACE_RAISED
                    })
                    .stroke(Stroke::new(
                        1.0_f32,
                        if selected { robot.accent() } else { BORDER },
                    )),
                );
                if response.clicked() {
                    self.set_active_robot(robot);
                }
            }
        });
        ui.add_space(7.0);
        ui.add(
            egui::TextEdit::singleline(&mut self.action_search)
                .hint_text("检索动作号、名称或类型")
                .desired_width(f32::INFINITY),
        );
        ui.add_space(8.0);
        let actions = self
            .actions
            .get(&self.active_robot)
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter(|action| action.matches(&self.action_search))
            .collect::<Vec<_>>();
        let mut grouped = BTreeMap::<i32, Vec<Action>>::new();
        for action in actions {
            grouped.entry(action.action_type).or_default().push(action);
        }
        ScrollArea::vertical()
            .id_salt("action_list")
            .max_height(440.0)
            .show(ui, |ui| {
                if grouped.is_empty() {
                    empty_state(ui, "没有匹配的动作");
                }
                for (action_type, entries) in grouped {
                    ui.add_space(4.0);
                    ui.label(
                        RichText::new(format!("动作类型 {action_type}"))
                            .color(MUTED)
                            .size(12.0)
                            .strong(),
                    );
                    ui.add_space(4.0);
                    for row in entries.chunks(2) {
                        ui.horizontal(|ui| {
                            for action in row {
                                let selected =
                                    self.selected_action == Some(ActionKey::from(action));
                                let response = ui.add_sized(
                                    [(ui.available_width() - 6.0) / 2.0, 54.0],
                                    egui::Button::new(
                                        RichText::new(format!(
                                            "{}\n#{}",
                                            action.display_title(),
                                            action.action
                                        ))
                                        .color(TEXT)
                                        .size(12.0),
                                    )
                                    .fill(if selected {
                                        ACCENT_DARK
                                    } else {
                                        SURFACE_RAISED
                                    })
                                    .stroke(Stroke::new(
                                        1.0_f32,
                                        if selected { ACCENT } else { BORDER },
                                    )),
                                );
                                if response.clicked() {
                                    self.selected_action = Some(ActionKey::from(action));
                                    self.status = format!("已选择动作：{}", action.display_title());
                                }
                            }
                            if row.len() == 1 {
                                ui.allocate_space(Vec2::new(
                                    (ui.available_width() - 6.0) / 2.0,
                                    54.0,
                                ));
                            }
                        });
                        ui.add_space(4.0);
                    }
                }
            });
        ui.add_space(8.0);
        ui.separator();
        if primary_button(ui, "广播所选动作", false).clicked() {
            self.broadcast_selected_action();
        }
        ui.label(
            RichText::new("广播适合同类机器人同步执行；编队发送会按设备 IP 下发各自动作。")
                .color(MUTED)
                .size(11.0),
        );
    }

    fn draw_group_panel(&mut self, ui: &mut egui::Ui) {
        section_heading(ui, "动作组库", "保存、检索并统一发送整套编舞");
        ui.horizontal(|ui| {
            ui.add(
                egui::TextEdit::singleline(&mut self.group_number)
                    .hint_text("编号")
                    .desired_width(72.0),
            );
            ui.add(
                egui::TextEdit::singleline(&mut self.group_name)
                    .hint_text("动作组名称")
                    .desired_width(f32::INFINITY),
            );
        });
        ui.horizontal(|ui| {
            if primary_button(ui, "保存当前编队", false).clicked() {
                self.save_current_group();
            }
            if secondary_button(ui, "引用动作组", false).clicked() {
                self.load_group_to_formation();
            }
        });
        ui.add_space(8.0);
        ui.add(
            egui::TextEdit::singleline(&mut self.group_search)
                .hint_text("检索编号、名称、IP、设备或动作")
                .desired_width(f32::INFINITY),
        );
        ui.add_space(8.0);
        let visible_groups = self
            .visible_groups()
            .into_iter()
            .cloned()
            .collect::<Vec<_>>();
        ui.horizontal(|ui| {
            ui.label(RichText::new("已保存动作组").color(TEXT).strong());
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                ui.label(
                    RichText::new(format!("{}/{}", visible_groups.len(), self.groups.len()))
                        .color(MUTED),
                );
            });
        });
        ui.separator();
        ScrollArea::vertical()
            .id_salt("group_list")
            .max_height(192.0)
            .show(ui, |ui| {
                if visible_groups.is_empty() {
                    empty_state(ui, "没有匹配的动作组");
                }
                for group in visible_groups {
                    let selected = self.selected_group_number == Some(group.number);
                    let response = ui.add_sized(
                        [ui.available_width(), 47.0],
                        egui::Button::new(
                            RichText::new(format!(
                                "#{:03}  {}\n{} 台设备",
                                group.number,
                                group.name,
                                group.assignments.len()
                            ))
                            .color(TEXT)
                            .size(12.0),
                        )
                        .fill(if selected {
                            ACCENT_DARK
                        } else {
                            SURFACE_RAISED
                        })
                        .stroke(Stroke::new(1.0_f32, if selected { ACCENT } else { BORDER })),
                    );
                    if response.clicked() {
                        self.select_group(group.number);
                    }
                    ui.add_space(4.0);
                }
            });
        ui.add_space(8.0);
        ui.separator();
        ui.label(RichText::new("编队预览").color(TEXT).strong());
        let detail = self
            .selected_group()
            .map(group_detail)
            .unwrap_or_else(|| "选中动作组后会显示设备与动作分配。".to_owned());
        ScrollArea::vertical()
            .id_salt("group_detail")
            .max_height(100.0)
            .show(ui, |ui| {
                ui.label(RichText::new(detail).color(MUTED).size(11.0));
            });
        ui.horizontal(|ui| {
            if primary_button(ui, "统一发送动作组", false).clicked() {
                self.send_saved_group();
            }
            let can_delete = self.group_for_reference().is_some();
            if danger_button(ui, "删除", !can_delete).clicked() && can_delete {
                self.delete_group_number = self.group_for_reference().map(|group| group.number);
            }
        });
    }

    fn draw_delete_dialog(&mut self, context: &egui::Context) {
        let Some(number) = self.delete_group_number else {
            return;
        };
        let name = self
            .groups
            .iter()
            .find(|group| group.number == number)
            .map(|group| group.name.clone())
            .unwrap_or_default();
        egui::Window::new("删除动作组")
            .collapsible(false)
            .resizable(false)
            .anchor(egui::Align2::CENTER_CENTER, Vec2::ZERO)
            .show(context, |ui| {
                ui.label(format!("确定删除 #{number} {name}？"));
                ui.add_space(8.0);
                ui.horizontal(|ui| {
                    if danger_button(ui, "确认删除", false).clicked() {
                        self.delete_selected_group();
                    }
                    if secondary_button(ui, "取消", false).clicked() {
                        self.delete_group_number = None;
                    }
                });
            });
    }
}

impl eframe::App for ControlApp {
    fn update(&mut self, context: &egui::Context, _frame: &mut eframe::Frame) {
        self.poll_udp();
        context.request_repaint_after(Duration::from_millis(100));

        egui::TopBottomPanel::top("app_header")
            .frame(
                Frame::new()
                    .fill(BACKGROUND)
                    .inner_margin(Margin::symmetric(22, 14)),
            )
            .show(context, |ui| {
                ui.horizontal(|ui| {
                    ui.vertical(|ui| {
                        ui.label(
                            RichText::new("ROBOT FLEET")
                                .color(ACCENT)
                                .size(13.0)
                                .strong(),
                        );
                        ui.label(RichText::new("编队控制台").color(TEXT).size(25.0).strong());
                    });
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        ui.label(
                            RichText::new(format!(
                                "UDP 9025 / 9027 · {}x / {} ms",
                                self.repeat, self.delay_ms
                            ))
                            .color(MUTED)
                            .size(12.0),
                        );
                    });
                });
            });

        egui::TopBottomPanel::top("command_bar")
            .frame(
                Frame::new()
                    .fill(SURFACE)
                    .inner_margin(Margin::symmetric(22, 10)),
            )
            .show(context, |ui| {
                ui.horizontal(|ui| {
                    ui.label(RichText::new("发送可靠性").color(TEXT).strong());
                    ui.add_space(6.0);
                    ui.label(RichText::new("重复").color(MUTED));
                    ui.add(
                        egui::DragValue::new(&mut self.repeat)
                            .range(1..=30)
                            .speed(1.0),
                    );
                    ui.label(RichText::new("间隔 ms").color(MUTED));
                    ui.add(
                        egui::DragValue::new(&mut self.delay_ms)
                            .range(0..=500)
                            .speed(1.0),
                    );
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        let online = self.devices.len();
                        ui.label(
                            RichText::new(format!("当前编队 {online} 台"))
                                .color(ACCENT)
                                .strong(),
                        );
                    });
                });
            });

        egui::TopBottomPanel::bottom("status_bar")
            .frame(
                Frame::new()
                    .fill(SURFACE)
                    .inner_margin(Margin::symmetric(22, 10)),
            )
            .show(context, |ui| {
                ui.label(RichText::new(&self.status).color(MUTED).size(12.0));
            });

        egui::CentralPanel::default()
            .frame(
                Frame::new()
                    .fill(BACKGROUND)
                    .inner_margin(Margin::symmetric(18, 14)),
            )
            .show(context, |ui| {
                ui.columns(3, |columns| {
                    panel_frame().show(&mut columns[0], |ui| self.draw_device_panel(ui));
                    panel_frame().show(&mut columns[1], |ui| self.draw_action_panel(ui));
                    panel_frame().show(&mut columns[2], |ui| self.draw_group_panel(ui));
                });
            });

        self.draw_delete_dialog(context);
    }
}

fn panel_frame() -> Frame {
    Frame::new()
        .fill(SURFACE)
        .stroke(Stroke::new(1.0_f32, BORDER))
        .corner_radius(8.0)
        .inner_margin(Margin::same(14))
}

fn section_heading(ui: &mut egui::Ui, title: &str, subtitle: &str) {
    ui.label(RichText::new(title).color(TEXT).size(17.0).strong());
    ui.label(RichText::new(subtitle).color(MUTED).size(11.0));
    ui.add_space(10.0);
}

fn empty_state(ui: &mut egui::Ui, text: &str) {
    ui.add_space(20.0);
    ui.with_layout(Layout::top_down_justified(Align::Center), |ui| {
        ui.label(RichText::new(text).color(MUTED).size(12.0));
    });
    ui.add_space(20.0);
}

fn primary_button(ui: &mut egui::Ui, label: &str, disabled: bool) -> egui::Response {
    ui.add_enabled(
        !disabled,
        egui::Button::new(RichText::new(label).color(BACKGROUND).strong())
            .fill(ACCENT)
            .stroke(Stroke::new(1.0_f32, ACCENT))
            .min_size(Vec2::new(0.0, 30.0)),
    )
}

fn secondary_button(ui: &mut egui::Ui, label: &str, disabled: bool) -> egui::Response {
    ui.add_enabled(
        !disabled,
        egui::Button::new(RichText::new(label).color(TEXT))
            .fill(SURFACE_RAISED)
            .stroke(Stroke::new(1.0_f32, BORDER))
            .min_size(Vec2::new(0.0, 30.0)),
    )
}

fn danger_button(ui: &mut egui::Ui, label: &str, disabled: bool) -> egui::Response {
    ui.add_enabled(
        !disabled,
        egui::Button::new(RichText::new(label).color(TEXT))
            .fill(Color32::from_rgb(109, 47, 47))
            .stroke(Stroke::new(1.0_f32, DANGER))
            .min_size(Vec2::new(0.0, 30.0)),
    )
}

fn group_detail(group: &ActionGroup) -> String {
    let mut lines = vec![format!(
        "#{:03} {} · {} 台设备",
        group.number,
        group.name,
        group.assignments.len()
    )];
    for assignment in group.assignments.iter().take(6) {
        lines.push(format!(
            "{}  {}  {}",
            assignment.ip,
            assignment.robot.label(),
            assignment.action_label()
        ));
    }
    if group.assignments.len() > 6 {
        lines.push("...".to_owned());
    }
    lines.join("\n")
}

fn next_group_number(groups: &[ActionGroup]) -> i32 {
    groups.iter().map(|group| group.number).max().unwrap_or(0) + 1
}

fn configure_visuals(context: &egui::Context) {
    let mut style = (*context.style()).clone();
    style.spacing.item_spacing = Vec2::new(8.0, 8.0);
    style.spacing.button_padding = Vec2::new(10.0, 6.0);
    style.visuals = egui::Visuals::dark();
    style.visuals.panel_fill = BACKGROUND;
    style.visuals.window_fill = SURFACE;
    style.visuals.extreme_bg_color = BACKGROUND;
    style.visuals.faint_bg_color = SURFACE_RAISED;
    style.visuals.widgets.noninteractive.bg_fill = SURFACE;
    style.visuals.widgets.inactive.bg_fill = SURFACE_RAISED;
    style.visuals.widgets.hovered.bg_fill = Color32::from_rgb(41, 53, 56);
    style.visuals.widgets.active.bg_fill = ACCENT_DARK;
    style.visuals.selection.bg_fill = ACCENT_DARK;
    style.visuals.selection.stroke = Stroke::new(1.0_f32, ACCENT);
    style.visuals.widgets.noninteractive.fg_stroke.color = TEXT;
    style.visuals.widgets.inactive.fg_stroke.color = TEXT;
    style.visuals.override_text_color = Some(TEXT);
    style.text_styles.insert(
        TextStyle::Heading,
        FontId::new(25.0, FontFamily::Proportional),
    );
    style
        .text_styles
        .insert(TextStyle::Body, FontId::new(14.0, FontFamily::Proportional));
    style.text_styles.insert(
        TextStyle::Button,
        FontId::new(13.0, FontFamily::Proportional),
    );
    context.set_style(style);
}

fn install_cjk_font(context: &egui::Context) {
    let candidates = [
        r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\msyh.ttf",
        r"C:\Windows\Fonts\msyhbd.ttc",
    ];
    for candidate in candidates {
        if let Ok(bytes) = fs::read(candidate) {
            let mut fonts = FontDefinitions::default();
            fonts.font_data.insert(
                "microsoft_yahei".to_owned(),
                Arc::new(FontData::from_owned(bytes)),
            );
            for family in [FontFamily::Proportional, FontFamily::Monospace] {
                fonts
                    .families
                    .entry(family)
                    .or_default()
                    .insert(0, "microsoft_yahei".to_owned());
            }
            context.set_fonts(fonts);
            break;
        }
    }
}

fn locate_project_root() -> PathBuf {
    let mut candidates = Vec::new();
    if let Ok(current) = std::env::current_dir() {
        candidates.push(current);
    }
    if let Ok(executable) = std::env::current_exe() {
        let mut current = executable.parent().map(Path::to_path_buf);
        for _ in 0..5 {
            let Some(path) = current else { break };
            candidates.push(path.clone());
            current = path.parent().map(Path::to_path_buf);
        }
    }
    candidates
        .into_iter()
        .find(|candidate| candidate.join("databases").is_dir())
        .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
}

fn main() -> eframe::Result<()> {
    let root = locate_project_root();
    let native_options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1460.0, 900.0])
            .with_min_inner_size([1080.0, 700.0])
            .with_title("编队控制台 · GroupControl PC"),
        ..Default::default()
    };
    eframe::run_native(
        "编队控制台 · GroupControl PC",
        native_options,
        Box::new(move |creation_context| {
            Ok(Box::new(ControlApp::new(root, &creation_context.egui_ctx)))
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commands_match_original_android_protocol() {
        assert_eq!(build_command(Robot::MechDog, 2, 17), "CMD|2|2|17|$");
        assert_eq!(build_command(Robot::Tonybot, 2, 17), "CMD|2|17|$");
        assert_eq!(build_command(Robot::LeArm, 2, 17), "CMD|2|17|$");
    }

    #[test]
    fn device_identifier_infers_robot_type() {
        assert_eq!(Robot::infer("TonyBot_03", Robot::MechDog), Robot::Tonybot);
        assert_eq!(Robot::infer("LeArm_A", Robot::MechDog), Robot::LeArm);
        assert_eq!(Robot::infer("MechDog_01", Robot::Tonybot), Robot::MechDog);
    }

    #[test]
    fn group_search_includes_assignment_fields() {
        let group = ActionGroup {
            number: 7,
            name: "开场队形".to_owned(),
            assignments: vec![DeviceAssignment {
                ip: "192.168.1.20".to_owned(),
                device_id: "Tony_01".to_owned(),
                robot: Robot::Tonybot,
                action: 9,
                action_type: 0,
                title: "挥手".to_owned(),
            }],
        };
        assert!(group.matches("Tony_01"));
        assert!(group.matches("挥手"));
        assert!(group.matches("192.168.1.20"));
    }

    #[test]
    fn missing_group_search_result_is_safe() {
        let groups = Vec::<ActionGroup>::new();
        let matches = groups
            .iter()
            .filter(|group| group.matches("不存在"))
            .collect::<Vec<_>>();
        let result = if matches.len() == 1 {
            Some(matches[0])
        } else {
            None
        };
        assert!(result.is_none());
    }
}
