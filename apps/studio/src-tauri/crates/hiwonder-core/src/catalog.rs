use crate::error::{CoreError, Result};
use crate::models::{
    CommandSpec, OfficialActionFull, OfficialActionIndex, RobotModel, ServoMapDocument,
};
use crate::store::StudioPaths;
use rusqlite::{Connection, OpenFlags};
use std::fs;

pub fn load_commands_for_model(paths: &StudioPaths, model: RobotModel) -> Result<Vec<CommandSpec>> {
    let db_path = paths.databases_dir().join(model.db_filename());
    if !db_path.exists() {
        return Err(CoreError::NotFound(format!(
            "Command database not found: {}",
            db_path.display()
        )));
    }
    let conn = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let mut stmt = conn.prepare(
        "SELECT id, COALESCE(title, ''), COALESCE(title_en, ''), COALESCE(title_tw, ''), action, type FROM command ORDER BY id ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(CommandSpec {
            id: row.get(0)?,
            model,
            title: row.get(1)?,
            title_en: row.get(2)?,
            title_tw: row.get(3)?,
            action: row.get(4)?,
            action_type: row.get(5)?,
        })
    })?;

    let mut out = Vec::new();
    for item in rows {
        out.push(item?);
    }
    Ok(out)
}

pub fn load_servo_map(paths: &StudioPaths) -> Result<ServoMapDocument> {
    let path = paths.servo_map_path();
    let content = fs::read_to_string(&path).map_err(|e| {
        CoreError::NotFound(format!("Failed reading servo-map {}: {}", path.display(), e))
    })?;
    Ok(serde_json::from_str(&content)?)
}

pub fn load_official_action_index(paths: &StudioPaths) -> Result<OfficialActionIndex> {
    let path = paths.official_actions_dir().join("index.json");
    let content = fs::read_to_string(&path).map_err(|e| {
        CoreError::NotFound(format!(
            "Failed reading official-actions index {}: {}",
            path.display(),
            e
        ))
    })?;
    Ok(serde_json::from_str(&content)?)
}

pub fn load_official_action(paths: &StudioPaths, slug: &str) -> Result<OfficialActionFull> {
    if slug.contains("..") || slug.contains('/') || slug.contains('\\') {
        return Err(CoreError::Validation("Invalid action slug".to_string()));
    }
    let path = paths
        .official_actions_dir()
        .join("actions")
        .join(format!("{}.json", slug));
    let content = fs::read_to_string(&path).map_err(|e| {
        CoreError::NotFound(format!("Official action '{}' missing: {}", slug, e))
    })?;
    Ok(serde_json::from_str(&content)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_bundled_catalog_and_servo_map() {
        let paths = StudioPaths::discover(None, Some(std::env::temp_dir().join("hw-test-catalog"))).unwrap();
        let tony_cmds = load_commands_for_model(&paths, RobotModel::Tonybot).unwrap();
        assert!(!tony_cmds.is_empty());
        let mech_cmds = load_commands_for_model(&paths, RobotModel::MechDog).unwrap();
        assert!(!mech_cmds.is_empty());

        let servo_map = load_servo_map(&paths).unwrap();
        assert_eq!(servo_map.servos.len(), 16);

        let index = load_official_action_index(&paths).unwrap();
        assert!(index.total >= 200);
        let stand = load_official_action(&paths, "action-0-0").unwrap();
        assert_eq!(stand.id, 0);
        assert_eq!(stand.frames.len(), 1);
    }
}

