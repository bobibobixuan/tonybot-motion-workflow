use std::path::Path;

use rusqlite::Connection;

use crate::models::{ActionItem, Robot};

pub fn load_actions(database_dir: &Path, robot: Robot) -> Result<Vec<ActionItem>, String> {
    let path = database_dir.join(robot.database_name());
    let connection = Connection::open(&path)
        .map_err(|error| format!("无法打开 {}: {error}", path.display()))?;
    let mut statement = connection
        .prepare("SELECT id, title, title_en, title_tw, action, type FROM command ORDER BY type, id")
        .map_err(|error| format!("读取 {} 失败: {error}", path.display()))?;
    let rows = statement
        .query_map([], |row| {
            Ok(ActionItem {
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
