use crate::error::{CoreError, Result};
use crate::models::{CueProgram, DeviceRosterItem, Esp32Profile};
use serde::{de::DeserializeOwned, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct StudioPaths {
    pub data_dir: PathBuf,
    pub resources_dir: PathBuf,
}

impl StudioPaths {
    /// Discovers app data and bundled/dev resources directories cleanly.
    pub fn discover(explicit_resources: Option<PathBuf>, explicit_data: Option<PathBuf>) -> Result<Self> {
        let data_dir = match explicit_data {
            Some(p) => p,
            None => default_app_data_dir()?,
        };
        fs::create_dir_all(&data_dir)?;

        let resources_dir = match explicit_resources {
            Some(p) if p.exists() => p,
            _ => locate_resources_dir()?,
        };

        Ok(Self {
            data_dir,
            resources_dir,
        })
    }

    pub fn databases_dir(&self) -> PathBuf {
        self.resources_dir.join("databases")
    }

    pub fn servo_map_path(&self) -> PathBuf {
        self.resources_dir.join("tonybot").join("servo-map.json")
    }

    pub fn official_actions_dir(&self) -> PathBuf {
        self.resources_dir.join("tonybot").join("official-actions")
    }

    pub fn esp32_profiles_file(&self) -> PathBuf {
        self.data_dir.join("esp32_profiles.json")
    }

    pub fn fleet_roster_file(&self) -> PathBuf {
        self.data_dir.join("fleet_roster.json")
    }

    pub fn cue_programs_file(&self) -> PathBuf {
        self.data_dir.join("cue_programs.json")
    }
}

fn default_app_data_dir() -> Result<PathBuf> {
    if let Ok(xdg) = std::env::var("XDG_DATA_HOME") {
        if !xdg.trim().is_empty() {
            return Ok(PathBuf::from(xdg).join("hiwonder-studio"));
        }
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        if !appdata.trim().is_empty() {
            return Ok(PathBuf::from(appdata).join("HiwonderStudio"));
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        return Ok(PathBuf::from(home).join(".local/share/hiwonder-studio"));
    }
    Ok(std::env::current_dir()?.join(".hiwonder-studio-data"))
}

fn locate_resources_dir() -> Result<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("resources"));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join("resources"));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("resources"));
            if let Some(up) = dir.parent() {
                candidates.push(up.join("resources"));
                candidates.push(up.join("Resources").join("resources"));
            }
        }
    }
    // Compile-time fallback for dev & test runs from cargo workspace
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    if let Some(root) = manifest_dir
        .parent()
        .and_then(|p| p.parent())
        .and_then(|p| p.parent())
    {
        candidates.push(root.join("resources"));
    }

    for candidate in candidates {
        if candidate.join("databases").exists() {
            return Ok(candidate);
        }
    }

    Err(CoreError::NotFound(
        "Unable to locate bundled resources/databases directory".to_string(),
    ))
}

pub fn load_json_or_default<T: DeserializeOwned + Default>(path: &Path) -> Result<T> {
    if !path.exists() {
        return Ok(T::default());
    }
    let text = fs::read_to_string(path)?;
    if text.trim().is_empty() {
        return Ok(T::default());
    }
    Ok(serde_json::from_str(&text)?)
}

pub fn save_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    let body = serde_json::to_string_pretty(value)?;
    fs::write(&tmp, body)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

pub fn load_esp32_profiles(paths: &StudioPaths) -> Result<Vec<Esp32Profile>> {
    load_json_or_default(&paths.esp32_profiles_file())
}

pub fn save_esp32_profiles(paths: &StudioPaths, items: &[Esp32Profile]) -> Result<()> {
    save_json_atomic(&paths.esp32_profiles_file(), &items)
}

pub fn load_fleet_roster(paths: &StudioPaths) -> Result<Vec<DeviceRosterItem>> {
    load_json_or_default(&paths.fleet_roster_file())
}

pub fn save_fleet_roster(paths: &StudioPaths, items: &[DeviceRosterItem]) -> Result<()> {
    save_json_atomic(&paths.fleet_roster_file(), &items)
}

pub fn load_cue_programs(paths: &StudioPaths) -> Result<Vec<CueProgram>> {
    load_json_or_default(&paths.cue_programs_file())
}

pub fn save_cue_programs(paths: &StudioPaths, items: &[CueProgram]) -> Result<()> {
    save_json_atomic(&paths.cue_programs_file(), &items)
}

