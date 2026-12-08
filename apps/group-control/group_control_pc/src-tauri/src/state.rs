use std::{env, path::{Path, PathBuf}};

#[derive(Clone)]
pub struct ProjectPaths {
    database_dir: PathBuf,
    action_groups_path: PathBuf,
}

impl ProjectPaths {
    pub fn discover(resource_dir: Option<PathBuf>, app_data_dir: Option<PathBuf>) -> Self {
        let current = env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
        if let Some(root) = find_project_root(&current).or_else(find_root_from_executable) {
            return Self {
                database_dir: root.join("databases"),
                action_groups_path: root.join("action_groups.json"),
            };
        }

        if let Some(resource_dir) = resource_dir {
            if let Some(paths) = bundled_paths(&resource_dir, application_data_dir(app_data_dir.clone(), &current)) {
                return paths;
            }
        }

        Self {
            database_dir: current.join("databases"),
            action_groups_path: application_data_dir(app_data_dir, &current).join("action_groups.json"),
        }
    }

    pub fn database_dir(&self) -> PathBuf {
        self.database_dir.clone()
    }

    pub fn action_groups_path(&self) -> PathBuf {
        self.action_groups_path.clone()
    }
}

fn find_root_from_executable() -> Option<PathBuf> {
    let executable = env::current_exe().ok()?;
    find_project_root(executable.parent().unwrap_or(Path::new(".")))
}

fn find_project_root(path: &Path) -> Option<PathBuf> {
    path.ancestors()
        .find(|candidate| candidate.join("databases").is_dir())
        .map(Path::to_path_buf)
}

fn application_data_dir(app_data_dir: Option<PathBuf>, current: &Path) -> PathBuf {
    app_data_dir
        .or_else(|| env::var_os("APPDATA").map(|path| PathBuf::from(path).join("GroupControl Studio")))
        .unwrap_or_else(|| current.join(".groupcontrol-data"))
}

fn bundled_paths(resource_dir: &Path, app_data_dir: PathBuf) -> Option<ProjectPaths> {
    let database_dir = resource_dir.join("databases");
    database_dir.is_dir().then_some(ProjectPaths {
        database_dir,
        action_groups_path: app_data_dir.join("action_groups.json"),
    })
}

pub struct AppState {
    pub paths: ProjectPaths,
}

#[cfg(test)]
mod tests {
    use std::{fs, time::{SystemTime, UNIX_EPOCH}};

    #[test]
    fn bundled_resources_keep_groups_in_app_data() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock")
            .as_nanos();
        let root = std::env::temp_dir().join(format!("group-control-paths-{unique}"));
        let resources = root.join("resources");
        let app_data = root.join("app-data");
        fs::create_dir_all(resources.join("databases")).expect("resource database directory");

        let paths = super::bundled_paths(&resources, app_data.clone()).expect("bundled paths");
        assert_eq!(paths.database_dir(), root.join("resources").join("databases"));
        assert_eq!(paths.action_groups_path(), app_data.join("action_groups.json"));

        let _ = fs::remove_dir_all(root);
    }
}
