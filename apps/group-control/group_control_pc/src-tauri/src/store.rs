use std::{fs::{self, OpenOptions}, io::Write, path::Path};

use serde::{Deserialize, Serialize};

use crate::models::ActionGroup;

#[derive(Debug, Serialize, Deserialize)]
struct Document {
    #[serde(default = "document_version")]
    version: u32,
    #[serde(default)]
    groups: Vec<ActionGroup>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum StoredGroups {
    Document(Document),
    Legacy(Vec<ActionGroup>),
}

fn document_version() -> u32 {
    1
}

pub fn load_groups(path: &Path) -> Result<Vec<ActionGroup>, String> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    let source = fs::read_to_string(path)
        .map_err(|error| format!("无法读取 {}: {error}", path.display()))?;
    let stored: StoredGroups = serde_json::from_str(&source)
        .map_err(|error| format!("动作组文件格式错误: {error}"))?;
    let mut groups = match stored {
        StoredGroups::Document(document) => document.groups,
        StoredGroups::Legacy(groups) => groups,
    };
    groups.retain(|group| !group.name.trim().is_empty());
    groups.sort_by_key(|group| group.number);
    Ok(groups)
}

pub fn save_groups(path: &Path, groups: &[ActionGroup]) -> Result<Vec<ActionGroup>, String> {
    let mut sorted = groups.to_vec();
    sorted.sort_by_key(|group| group.number);
    let source = serde_json::to_string_pretty(&Document {
        version: 1,
        groups: sorted,
    })
    .map_err(|error| format!("无法序列化动作组: {error}"))?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("无法创建动作组目录 {}: {error}", parent.display()))?;
    }
    let mut file = OpenOptions::new()
        .create(true)
        .truncate(true)
        .write(true)
        .open(path)
        .map_err(|error| format!("无法打开 {}: {error}", path.display()))?;
    file.write_all(format!("{source}\n").as_bytes())
        .map_err(|error| format!("无法写入 {}: {error}", path.display()))?;
    file.sync_all()
        .map_err(|error| format!("无法完成动作组落盘 {}: {error}", path.display()))?;
    drop(file);
    load_groups(path).map_err(|error| format!("动作组写入后校验失败: {error}"))
}

#[cfg(test)]
mod tests {
    use std::{fs, time::{SystemTime, UNIX_EPOCH}};

    use crate::models::{ActionGroup, DeviceAssignment, Robot};

    use super::save_groups;

    #[test]
    fn saves_and_reads_back_custom_group() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock")
            .as_nanos();
        let directory = std::env::temp_dir().join(format!("group-control-store-{unique}"));
        let path = directory.join("action_groups.json");
        let groups = vec![ActionGroup {
            number: 42,
            name: "校验组".to_owned(),
            assignments: vec![DeviceAssignment {
                ip: "192.168.3.42".to_owned(),
                device_id: "MechDog_42".to_owned(),
                robot: Robot::MechDog,
                action: 7,
                action_type: 1,
                title: "前进".to_owned(),
            }],
        }];

        let saved = save_groups(&path, &groups).expect("save succeeds");
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].number, 42);
        assert_eq!(saved[0].name, "校验组");
        assert_eq!(saved[0].assignments[0].device_id, "MechDog_42");

        let _ = fs::remove_dir_all(directory);
    }
}
