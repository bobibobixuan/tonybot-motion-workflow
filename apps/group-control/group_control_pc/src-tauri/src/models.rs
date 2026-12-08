use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Robot {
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
    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "MechDog" => Ok(Self::MechDog),
            "Tonybot" => Ok(Self::Tonybot),
            "LeArm" => Ok(Self::LeArm),
            _ => Err(format!("不支持的机器人类型: {value}")),
        }
    }

    pub fn database_name(self) -> &'static str {
        match self {
            Self::MechDog => "MechDog.db",
            Self::Tonybot => "Tonybot.db",
            Self::LeArm => "LeArm.db",
        }
    }

    pub fn command(self, action_type: i32, action: i32) -> String {
        match self {
            Self::MechDog => format!("CMD|2|{action_type}|{action}|$"),
            Self::Tonybot | Self::LeArm => format!("CMD|2|{action}|$"),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionItem {
    pub id: i64,
    pub title: String,
    pub title_en: Option<String>,
    pub title_tw: Option<String>,
    pub action: i32,
    #[serde(rename = "type")]
    pub action_type: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceInfo {
    pub ip: String,
    #[serde(rename = "deviceId")]
    pub device_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceAssignment {
    pub ip: String,
    #[serde(default, rename = "device_id", alias = "deviceId")]
    pub device_id: String,
    #[serde(default)]
    pub robot: Robot,
    pub action: i32,
    #[serde(rename = "type", default, alias = "actionType")]
    pub action_type: i32,
    #[serde(default)]
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActionGroup {
    pub number: i32,
    pub name: String,
    #[serde(default)]
    pub assignments: Vec<DeviceAssignment>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionGroupsSave {
    pub groups: Vec<ActionGroup>,
    pub storage_path: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SendReport {
    pub sent: usize,
    pub failed: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalibrationEntry {
    pub ip: String,
    pub device_id: String,
    pub observed_device_id: Option<String>,
    pub probes: u32,
    pub replies: u32,
    pub median_rtt_ms: Option<u64>,
    pub copies: u32,
    pub copy_delay_ms: u64,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalibrationReport {
    pub entries: Vec<CalibrationEntry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalibratedSendReport {
    pub calibration: CalibrationReport,
    pub delivery: SendReport,
}
