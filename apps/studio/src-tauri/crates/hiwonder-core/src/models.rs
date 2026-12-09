use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub enum RobotModel {
    Tonybot,
    MechDog,
    LeArm,
}

impl RobotModel {
    pub fn as_str(&self) -> &'static str {
        match self {
            RobotModel::Tonybot => "Tonybot",
            RobotModel::MechDog => "MechDog",
            RobotModel::LeArm => "LeArm",
        }
    }

    pub fn db_filename(&self) -> &'static str {
        match self {
            RobotModel::Tonybot => "Tonybot.db",
            RobotModel::MechDog => "MechDog.db",
            RobotModel::LeArm => "LeArm.db",
        }
    }

    pub fn from_device_id(id: &str) -> Option<Self> {
        let lower = id.to_ascii_lowercase();
        if lower.contains("mechdog") {
            Some(RobotModel::MechDog)
        } else if lower.contains("tonybot") {
            Some(RobotModel::Tonybot)
        } else if lower.contains("learm") {
            Some(RobotModel::LeArm)
        } else {
            None
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandSpec {
    pub id: i64,
    pub model: RobotModel,
    pub title: String,
    pub title_en: String,
    pub title_tw: String,
    pub action: i32,
    pub action_type: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredDevice {
    pub id: String,
    pub ip: String,
    pub model: Option<RobotModel>,
    pub raw_reply: String,
    pub rtt_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryPlan {
    pub copies: u8,
    pub delay_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCalibration {
    pub ip: String,
    pub target_model: RobotModel,
    pub probed: u8,
    pub replies: u8,
    pub reply_id: Option<String>,
    pub detected_model: Option<RobotModel>,
    pub median_rtt_ms: Option<u64>,
    pub status: String, // "ready" | "degraded" | "offline" | "device-mismatch"
    pub recommended_plan: DeliveryPlan,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceRosterItem {
    pub uid: String,
    pub alias: String,
    pub model: RobotModel,
    pub ip: String,
    pub esp32_id: Option<String>,
    pub serial_port_hint: Option<String>,
    pub group_tag: String,
    pub enabled: bool,
    pub last_calibration: Option<DeviceCalibration>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DispatchTarget {
    pub ip: String,
    pub alias: String,
    pub model: RobotModel,
    pub copies: u8,
    pub delay_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DispatchResult {
    pub ip: String,
    pub alias: String,
    pub payload: String,
    pub copies_sent: u8,
    pub ok: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CueStep {
    pub id: String,
    pub label: String,
    pub offset_ms: u64,
    pub action: i32,
    pub action_type: i32,
    pub target_group: String, // "ALL" or specific group_tag / alias
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_uids: Option<Vec<String>>,
    pub hold_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CueProgram {
    pub id: String,
    pub name: String,
    pub model: RobotModel,
    pub description: String,
    pub steps: Vec<CueStep>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CueStepExecutionLog {
    pub step_id: String,
    pub label: String,
    pub offset_ms: u64,
    pub dispatches: Vec<DispatchResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CueRunReport {
    pub program_id: String,
    pub program_name: String,
    pub aborted: bool,
    pub executed_steps: Vec<CueStepExecutionLog>,
    pub total_elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TcpDispatchResult {
    pub ip: String,
    pub alias: String,
    pub ok: bool,
    pub status: u8,
    pub pitch: f64,
    pub roll: f64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TcpCueStep {
    pub id: String,
    pub label: String,
    pub offset_ms: u64,
    pub target_group: String, // "ALL" or group_tag / alias
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_uids: Option<Vec<String>>,
    pub pose: Vec<u16>,       // 16 servo positions, 0..1000
    pub duration_ms: u16,
    pub action_group: Option<u8>, // play a stored MM32 action group instead of pose
    pub repeat: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hold_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TcpDiscoveredDevice {
    pub mac: String,
    pub ip: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartScannedDevice {
    pub ip: String,
    pub mac: Option<String>,
    pub device_id: Option<String>,
    pub model: Option<RobotModel>,
    pub supports_tcp: bool,
    pub supports_udp: bool,
    pub rtt_ms: u64,
    pub subnet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartScanReport {
    pub devices: Vec<SmartScannedDevice>,
    pub scanned_subnets: Vec<String>,
    pub elapsed_ms: u64,
    pub udp_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TcpActionReport {
    pub ip: String,
    pub alias: String,
    pub ack_ok: bool,
    pub status: u8,
    pub motion_detected: bool,
    pub max_delta: f64,
    pub samples: usize,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TcpCueProgram {
    pub id: String,
    pub name: String,
    pub steps: Vec<TcpCueStep>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TcpStepLog {
    pub step_id: String,
    pub label: String,
    pub offset_ms: u64,
    pub dispatches: Vec<TcpDispatchResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TcpRunReport {
    pub program_id: String,
    pub program_name: String,
    pub aborted: bool,
    pub steps: Vec<TcpStepLog>,
    pub total_elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Esp32Config {
    pub profile_name: String,
    pub robot_model: RobotModel,
    pub wifi_ssid: String,
    pub wifi_password: String,
    pub ble_prefix: String,
    pub startup_action: Option<i32>,
    pub prepend_action_19: bool,
    pub wait_stop_timeout_ms: u32,
    pub wifi_connect_wait_s: u32,
}

impl Default for Esp32Config {
    fn default() -> Self {
        Self {
            profile_name: "default-tonybot".to_string(),
            robot_model: RobotModel::Tonybot,
            wifi_ssid: "hiwonder1".to_string(),
            wifi_password: "hiwonder".to_string(),
            ble_prefix: "tonybot".to_string(),
            startup_action: Some(0),
            prepend_action_19: true,
            wait_stop_timeout_ms: 50000,
            wifi_connect_wait_s: 2,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Esp32Profile {
    pub id: String,
    pub config: Esp32Config,
    pub notes: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialPortInfoDto {
    pub port_name: String,
    pub port_type: String,
    pub vid: Option<u16>,
    pub pid: Option<u16>,
    pub manufacturer: Option<String>,
    pub product: Option<String>,
    pub serial_number: Option<String>,
    pub likely_esp32: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialProbeResult {
    pub port_name: String,
    pub baud_rate: u32,
    pub repl_ready: bool,
    pub platform: Option<String>,
    pub unique_id_hex: Option<String>,
    pub files: Vec<String>,
    pub transcript: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialUploadReport {
    pub port_name: String,
    pub remote_path: String,
    pub bytes_written: usize,
    pub verified_match: bool,
    pub remote_bytes: usize,
    pub transcript: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WiredPlaybackReport {
    pub port_name: String,
    pub action_name: String,
    pub total_frames: usize,
    pub frames_played: usize,
    pub elapsed_ms: u64,
    pub aborted: bool,
    pub transcript: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum RobTag {
    Plain,
    Eypt,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RobFrame {
    pub index: usize,
    pub duration_ms: u16,
    pub reserved_a: u16,
    pub reserved_b: u16,
    pub pose: [u16; 16],
    pub extra_channels: Vec<[u16; 3]>, // preserve exact roundtrip channels 16..40 or aux words
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RobAction {
    pub name: String,
    pub tag: RobTag,
    pub header_version: u16,
    pub header_reserved: u16,
    pub frames: Vec<RobFrame>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SafetySeverity {
    Error,
    Warning,
    Info,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafetyIssue {
    pub severity: SafetySeverity,
    pub frame_index: Option<usize>,
    pub servo_id: Option<u8>,
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafetyReport {
    pub safe: bool,
    pub frame_count: usize,
    pub total_duration_ms: u64,
    pub error_count: usize,
    pub warning_count: usize,
    pub issues: Vec<SafetyIssue>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServoMapEntry {
    pub id: u8,
    pub channel: usize,
    pub joint: String,
    pub label_zh: String,
    pub label_en: String,
    pub axis_type: String,
    pub neutral: u16,
    pub direction_sign: i8,
    pub motion_zh: String,
    pub group: String,
    pub mirror_id: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServoMapDocument {
    pub version: String,
    pub servos: Vec<ServoMapEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OfficialActionMeta {
    pub id: i32,
    pub name: String,
    pub slug: String,
    pub labels: HashMap<String, String>,
    pub category: String,
    pub frame_count: usize,
    pub total_duration: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OfficialActionIndex {
    pub total: usize,
    pub categories: Vec<serde_json::Value>,
    pub actions: Vec<OfficialActionMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OfficialActionFrame {
    pub index: usize,
    pub duration: u16,
    pub pose: [u16; 16],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OfficialActionFull {
    pub id: i32,
    pub name: String,
    pub slug: String,
    pub source_file: String,
    pub category: String,
    pub frame_count: usize,
    pub total_duration: u64,
    pub source_tag: String,
    pub frames: Vec<OfficialActionFrame>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpliceSegmentInput {
    pub action_slug: String,
    pub repeat: usize,
    pub speed_scale: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HidDeviceCandidate {
    pub path: String,
    pub vendor_id: Option<u16>,
    pub product_id: Option<u16>,
    pub product_name: Option<String>,
    pub manufacturer: Option<String>,
    pub hiwonder_hint: bool,
    pub experimental_note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HidPacketPreview {
    pub command_name: String,
    pub hex_bytes: String,
    pub raw_bytes: Vec<u8>,
    pub experimental_warning: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HidExperimentalResult {
    pub simulated_only: bool,
    pub written_bytes: usize,
    pub packet: HidPacketPreview,
    pub status_message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FlashBurnReport {
    pub group_id: u8,
    pub action_name: String,
    pub frame_count: usize,
    pub total_phases: usize,
    pub ok: bool,
    pub dry_run: bool,
    pub message: String,
    pub packets_sent: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServoOffsetItem {
    pub id: u8,
    pub offset: i8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServoPosItem {
    pub id: u8,
    pub position: u16,
}
