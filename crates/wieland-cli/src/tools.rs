use std::path::{Path, PathBuf};
use std::process::Command;

pub fn tools_root() -> Option<PathBuf> {
    if let Ok(dir) = std::env::var("WIELAND_TOOLS") {
        return Some(PathBuf::from(dir));
    }
    let home = std::env::var("HOME").ok()?;
    Some(Path::new(&home).join(".wieland").join("tools"))
}

pub fn typescript_bin(name: &str) -> Result<PathBuf, String> {
    let root = tools_root().ok_or("HOME is not set")?;
    let path = root
        .join("typescript")
        .join("node_modules")
        .join(".bin")
        .join(name);
    if path.is_file() {
        Ok(path)
    } else {
        Err(format!(
            "{} not found (run ci/install.sh to install the pinned TypeScript tools)",
            path.display()
        ))
    }
}

pub fn project_tsc(project: &Path) -> Result<PathBuf, String> {
    let local = project.join("node_modules").join(".bin").join("tsc");
    if local.is_file() {
        return Ok(local);
    }
    typescript_bin("tsc")
}

static EDIT_BUDGET: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub fn limit_to_edit_budget() {
    EDIT_BUDGET.store(true, std::sync::atomic::Ordering::Relaxed);
}

pub fn editing() -> bool {
    EDIT_BUDGET.load(std::sync::atomic::Ordering::Relaxed)
}

fn budget_setting(name: &str, default: &str) -> String {
    std::env::var(name)
        .ok()
        .filter(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_else(|| default.to_string())
}

/// A sandboxed shell may run as root and still not reach systemd. Its tools then get a time limit only, because a check
/// without a memory cap is better than none.
fn can_cap_memory() -> bool {
    static ANSWER: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ANSWER.get_or_init(|| {
        runs_as_root_under_systemd()
            && Command::new("systemd-run")
                .args(["--scope", "--quiet", "--collect", "--slice=build.slice"])
                .args(["--", "true"])
                .output()
                .is_ok_and(|output| output.status.success())
    })
}

fn runs_as_root_under_systemd() -> bool {
    let root = std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|status| {
            status
                .lines()
                .find(|l| l.starts_with("Uid:"))
                .and_then(|l| l.split_whitespace().nth(2))
                .map(|euid| euid == "0")
        })
        .unwrap_or(false);
    root && Path::new("/run/systemd/system").is_dir()
}

pub fn tool_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut cmd = if editing() {
        let seconds = budget_setting("WIELAND_HOOK_TIMEOUT", "90");
        let memory = budget_setting("WIELAND_HOOK_MEMORY", "2G");
        if can_cap_memory() {
            let mut wrapped = Command::new("systemd-run");
            wrapped
                .args(["--scope", "--quiet", "--collect", "--slice=build.slice"])
                .args(["-p", &format!("MemoryMax={memory}")])
                .args(["-p", "MemorySwapMax=0"])
                .args(["-p", &format!("RuntimeMaxSec={seconds}")])
                .arg("--")
                .arg(program);
            wrapped
        } else {
            let mut wrapped = Command::new("timeout");
            wrapped.args(["-k", "2", &seconds]).arg(program);
            wrapped
        }
    } else {
        Command::new(program)
    };
    if let Some(path) = tool_path() {
        cmd.env("PATH", path);
    }
    cmd
}

pub fn cache_file(kind: &str, key: &str) -> Result<PathBuf, String> {
    use std::hash::{Hash, Hasher};
    let base = std::env::var_os("XDG_CACHE_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".cache")))
        .ok_or("HOME is not set")?;
    let dir = base.join("wieland").join(kind);
    std::fs::create_dir_all(&dir).map_err(|e| format!("creating {}: {e}", dir.display()))?;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    key.hash(&mut hasher);
    Ok(dir.join(format!("{:016x}", hasher.finish())))
}

fn tool_path() -> Option<std::ffi::OsString> {
    let current = std::env::var_os("PATH").unwrap_or_default();
    let mut dirs: Vec<PathBuf> = std::env::split_paths(&current).collect();
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let extra = [
        home.as_ref().map(|h| h.join(".cargo").join("bin")),
        home.as_ref().map(|h| h.join("go").join("bin")),
        Some(PathBuf::from("/usr/local/go/bin")),
    ];
    let before = dirs.len();
    for dir in extra.into_iter().flatten() {
        if dir.is_dir() && !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    if dirs.len() == before {
        return None;
    }
    std::env::join_paths(dirs).ok()
}

pub fn oxlint_command() -> Result<Command, String> {
    let oxlint = typescript_bin("oxlint")?;
    let tsgolint = typescript_bin("tsgolint")?;
    let mut cmd = tool_command(oxlint);
    cmd.env("OXLINT_TSGOLINT_PATH", tsgolint);
    Ok(cmd)
}

pub fn go_bin(name: &str) -> Result<PathBuf, String> {
    let root = tools_root().ok_or("HOME is not set")?;
    let path = root.join("go").join("bin").join(name);
    if path.is_file() {
        Ok(path)
    } else {
        Err(format!(
            "{} not found (run ci/install.sh to install the pinned Go tools)",
            path.display()
        ))
    }
}

pub fn elixir_bin(name: &str) -> Result<PathBuf, String> {
    let root = tools_root().ok_or("HOME is not set")?;
    let path = root.join("elixir").join(name);
    if path.is_file() {
        Ok(path)
    } else {
        Err(format!(
            "{} not found (run ci/install.sh to build the pinned Credo escript)",
            path.display()
        ))
    }
}

pub fn scratch_dir(name: &str) -> Result<PathBuf, String> {
    let base = std::env::var("CARGO_TARGET_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    let dir = base.join(format!("wieland-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| format!("creating {}: {e}", dir.display()))?;
    Ok(dir)
}

pub fn oxlint_config(dir: &Path, rules: &[wieland_core::Detector]) -> Result<PathBuf, String> {
    let config = dir.join("oxlintrc.json");
    write(&config, &wieland_core::compile_oxlintrc(rules))?;
    if wieland_core::needs_pixi_plugin(rules) {
        write(
            &dir.join(wieland_core::PIXI_PLUGIN_FILE),
            wieland_core::PIXI_PLUGIN,
        )?;
    }
    Ok(config)
}

pub fn write(path: &Path, contents: &str) -> Result<(), String> {
    std::fs::write(path, contents).map_err(|e| format!("writing {}: {e}", path.display()))
}
