use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use wieland_core::Language;

use crate::gate::{self, Scope};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Agent {
    Claude,
    Codex,
    Cursor,
    Gemini,
    Plain,
}

impl Agent {
    pub fn from_name(name: &str) -> Option<Agent> {
        match name {
            "claude" | "claude-code" => Some(Agent::Claude),
            "codex" => Some(Agent::Codex),
            "cursor" => Some(Agent::Cursor),
            "gemini" => Some(Agent::Gemini),
            "pi" | "plain" => Some(Agent::Plain),
            _ => None,
        }
    }
}

pub fn run(args: &[String]) -> ExitCode {
    let agent = args
        .iter()
        .position(|a| a == "--agent")
        .and_then(|i| args.get(i + 1))
        .and_then(|n| Agent::from_name(n))
        .unwrap_or(Agent::Claude);
    match gate_and_respond(args) {
        Some(code) => code,
        None => {
            if matches!(agent, Agent::Cursor | Agent::Gemini) {
                println!("{{}}");
            }
            ExitCode::SUCCESS
        }
    }
}

fn gate_and_respond(args: &[String]) -> Option<ExitCode> {
    let mut agent = Agent::Claude;
    let mut paths: Vec<PathBuf> = Vec::new();
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--agent" => {
                let Some(found) = iter.next().and_then(|n| Agent::from_name(n)) else {
                    eprintln!("wieland hook: --agent expects claude|codex|cursor|gemini|pi");
                    return None;
                };
                agent = found;
            }
            "--path" => {
                if let Some(path) = iter.next() {
                    paths.push(absolute(Path::new(path)));
                }
            }
            other => {
                eprintln!("wieland hook: unknown argument `{other}`; skipping");
                return None;
            }
        }
    }
    if paths.is_empty() {
        let mut input = String::new();
        if std::io::stdin().read_to_string(&mut input).is_err() {
            return None;
        }
        paths = edited_paths(&input);
    }
    let skip = skip_list();
    paths.retain(|p| !is_skipped(&absolute(p), &skip));
    if paths.is_empty() {
        return None;
    }
    let project_blocks = match crate::project_checks::for_paths(&paths) {
        Ok(found) => found,
        Err(err) => {
            eprintln!("wieland hook: {err}; skipping project checks");
            Vec::new()
        }
    };
    let sources: Vec<(PathBuf, Language)> = paths
        .into_iter()
        .filter_map(|p| {
            let language = language_of(&p.to_string_lossy())?;
            Some((p, language))
        })
        .collect();
    if sources.is_empty() {
        return respond(agent, &project_blocks, &[]);
    }
    let Some(rules_dir) = resolve_rules_dir() else {
        eprintln!(
            "wieland hook: no corpus found (set WIELAND_RULES or run `wieland install`); skipping"
        );
        return None;
    };
    crate::tools::limit_to_edit_budget();
    let mut outcome = check_sources(&rules_dir.to_string_lossy(), &sources);
    for problem in outcome.unchecked.iter().chain(&outcome.failures) {
        eprintln!("wieland hook: not checked: {problem}");
    }
    mark_old_lines(&mut outcome.blocking);
    outcome.blocking.extend(project_blocks);
    respond(agent, &outcome.blocking, &outcome.advice)
}

type LineRanges = Vec<(u64, u64)>;

/// An edit can break a line it did not touch, so an old line still blocks. The note keeps an agent from repairing a
/// fault that was there before as if the edit had caused it.
fn mark_old_lines(blocking: &mut [gate::Violation]) {
    let mut known: HashMap<String, Option<LineRanges>> = HashMap::new();
    for violation in blocking.iter_mut().filter(|v| v.line > 0) {
        let changed = known
            .entry(violation.file.clone())
            .or_insert_with(|| changed_lines(Path::new(&violation.file)));
        let is_old = changed.as_ref().is_some_and(|ranges| {
            !ranges
                .iter()
                .any(|(from, to)| (*from..=*to).contains(&violation.line))
        });
        if is_old {
            violation
                .title
                .push_str(" (this line is unchanged since the last commit)");
        }
    }
}

fn changed_lines(file: &Path) -> Option<LineRanges> {
    let folder = file.parent()?;
    let name = file.file_name()?;
    let git = |args: &[&str]| {
        std::process::Command::new("git")
            .args(args)
            .arg("--")
            .arg(name)
            .current_dir(folder)
            .output()
            .ok()
            .filter(|output| output.status.success())
    };
    git(&["ls-files", "--error-unmatch"])?;
    let diff = git(&["diff", "--unified=0", "--no-color", "--no-ext-diff", "HEAD"])?;
    Some(parse_changed_lines(&String::from_utf8_lossy(&diff.stdout)))
}

pub fn parse_changed_lines(diff: &str) -> LineRanges {
    diff.lines()
        .filter_map(|line| {
            let new_side = line.strip_prefix("@@ ")?.split(' ').nth(1)?;
            let (from, count) = new_side.strip_prefix('+').map(|range| {
                let (from, count) = range.split_once(',').unwrap_or((range, "1"));
                (from.parse::<u64>().ok(), count.parse::<u64>().ok())
            })?;
            let (from, count) = (from?, count?);
            (count > 0).then(|| (from, from + count - 1))
        })
        .collect()
}

pub fn skip_list() -> Vec<PathBuf> {
    let file = match std::env::var_os("WIELAND_SKIP") {
        Some(file) => PathBuf::from(file),
        None => match std::env::var_os("HOME") {
            Some(home) => Path::new(&home).join(".wieland").join("skip"),
            None => return Vec::new(),
        },
    };
    let home = std::env::var_os("HOME").map(PathBuf::from);
    std::fs::read_to_string(file)
        .map(|text| parse_skip_list(&text, home.as_deref()))
        .unwrap_or_default()
}

pub fn parse_skip_list(text: &str, home: Option<&Path>) -> Vec<PathBuf> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .map(|line| {
            line.trim_end_matches("/**")
                .trim_end_matches("/*")
                .trim_end_matches('/')
        })
        .filter(|line| !line.is_empty())
        .map(|line| match (line.strip_prefix("~/"), home) {
            (Some(rest), Some(home)) => home.join(rest),
            _ => PathBuf::from(line),
        })
        .collect()
}

pub fn is_skipped(path: &Path, skip: &[PathBuf]) -> bool {
    skip.iter().any(|prefix| {
        let text = prefix.to_string_lossy();
        match text.strip_suffix('*') {
            Some(stem) => path.to_string_lossy().starts_with(stem),
            None => path.starts_with(prefix),
        }
    })
}

fn absolute(path: &Path) -> PathBuf {
    if path.is_absolute() {
        return path.to_path_buf();
    }
    std::env::current_dir()
        .map(|cwd| cwd.join(path))
        .unwrap_or_else(|_| path.to_path_buf())
}

#[derive(Default)]
pub struct Outcome {
    pub blocking: Vec<gate::Violation>,
    pub advice: Vec<gate::Violation>,
    pub unchecked: Vec<String>,
    pub failures: Vec<String>,
}

pub type ProjectFiles = (PathBuf, Language, Vec<String>);

pub fn by_project(sources: &[(PathBuf, Language)]) -> (Vec<ProjectFiles>, Vec<String>) {
    let mut groups: Vec<ProjectFiles> = Vec::new();
    let mut unchecked = Vec::new();
    for (file, language) in sources {
        let text = file.to_string_lossy().into_owned();
        let Some(root) = enclosing_root(file, *language) else {
            unchecked.push(format!("{text}: no {} above it", manifest_for(*language)));
            continue;
        };
        match groups
            .iter_mut()
            .find(|(r, l, _)| *r == root && l == language)
        {
            Some((_, _, files)) => files.push(text),
            None => groups.push((root, *language, vec![text])),
        }
    }
    (groups, unchecked)
}

pub fn check_sources(rules_dir: &str, sources: &[(PathBuf, Language)]) -> Outcome {
    let (groups, unchecked) = by_project(sources);
    let mut outcome = Outcome {
        unchecked,
        ..Outcome::default()
    };
    for (root, language, files) in groups {
        let scope = Scope::Files(files.clone());
        let report = match gate::check_project(rules_dir, language, &root, &scope) {
            Ok(report) => report,
            Err(err) => {
                outcome
                    .failures
                    .push(format!("{} in {}: {err}", language.name(), root.display()));
                continue;
            }
        };
        for mut violation in report.blocking {
            violation.file = display_path(&root, &violation.file);
            if files.iter().any(|f| gate::path_matches(f, &violation.file)) {
                outcome.blocking.push(violation);
            } else {
                outcome.advice.push(violation);
            }
        }
        for mut violation in report.advice {
            violation.file = display_path(&root, &violation.file);
            outcome.advice.push(violation);
        }
    }
    outcome
}

fn display_path(root: &Path, file: &str) -> String {
    let path = Path::new(file);
    if path.is_absolute() {
        file.to_string()
    } else {
        root.join(path).to_string_lossy().into_owned()
    }
}

pub fn feedback_text(blocking: &[gate::Violation], advice: &[gate::Violation]) -> String {
    let mut out = String::new();
    if !blocking.is_empty() {
        out.push_str("Wieland blocked this edit. Fix these before continuing:\n");
        out.push_str(&gate::format_violations(blocking));
    }
    if !advice.is_empty() {
        out.push_str(&gate::format_advice(advice));
    }
    out
}

fn respond(
    agent: Agent,
    blocking: &[gate::Violation],
    advice: &[gate::Violation],
) -> Option<ExitCode> {
    if blocking.is_empty() && advice.is_empty() {
        return None;
    }
    let text = feedback_text(blocking, advice);
    let code = if blocking.is_empty() {
        ExitCode::SUCCESS
    } else {
        ExitCode::from(2)
    };
    Some(match agent {
        Agent::Claude | Agent::Codex => {
            eprint!("{text}");
            code
        }
        Agent::Cursor => {
            println!("{}", serde_json::json!({ "additional_context": text }));
            ExitCode::SUCCESS
        }
        Agent::Gemini => {
            println!(
                "{}",
                serde_json::json!({
                    "hookSpecificOutput": {
                        "hookEventName": "AfterTool",
                        "additionalContext": text
                    }
                })
            );
            ExitCode::SUCCESS
        }
        Agent::Plain => {
            print!("{text}");
            code
        }
    })
}

pub fn language_of(path: &str) -> Option<Language> {
    if path.ends_with(".rs") {
        return Some(Language::Rust);
    }
    if crate::gate_typescript::is_typescript(path) {
        return Some(Language::Typescript);
    }
    if path.ends_with(".go") {
        return Some(Language::Go);
    }
    if crate::gate_elixir::is_elixir(path) {
        return Some(Language::Elixir);
    }
    None
}

pub fn edited_paths(hook_json: &str) -> Vec<PathBuf> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(hook_json) else {
        return Vec::new();
    };
    let cwd = value
        .get("cwd")
        .and_then(|c| c.as_str())
        .map(PathBuf::from)
        .or_else(|| {
            value
                .get("workspace_roots")
                .and_then(|r| r.get(0))
                .and_then(|r| r.as_str())
                .map(PathBuf::from)
        });
    let input = match value.get("tool_input") {
        Some(serde_json::Value::String(text)) => serde_json::from_str(text).unwrap_or_default(),
        Some(other) => other.clone(),
        None => serde_json::Value::Null,
    };
    let mut raw: Vec<String> = Vec::new();
    for key in ["file_path", "path", "absolute_path"] {
        if let Some(found) = input.get(key).and_then(|v| v.as_str()) {
            raw.push(found.to_string());
            break;
        }
    }
    if raw.is_empty() {
        if let Some(found) = value.get("file_path").and_then(|v| v.as_str()) {
            raw.push(found.to_string());
        }
    }
    if raw.is_empty() {
        let patch = input
            .get("command")
            .or_else(|| input.get("patch"))
            .or_else(|| input.get("input"))
            .and_then(|v| v.as_str())
            .or_else(|| input.as_str());
        if let Some(patch) = patch {
            raw.extend(patch_paths(patch));
        }
    }
    raw.into_iter()
        .map(|file| {
            let path = PathBuf::from(&file);
            match (&cwd, path.is_absolute()) {
                (Some(dir), false) => dir.join(path),
                _ => path,
            }
        })
        .collect()
}

pub fn patch_paths(patch: &str) -> Vec<String> {
    let mut out = Vec::new();
    for line in patch.lines() {
        for prefix in ["*** Add File: ", "*** Update File: ", "*** Move to: "] {
            if let Some(path) = line.strip_prefix(prefix) {
                let path = path.trim().to_string();
                if !out.contains(&path) {
                    out.push(path);
                }
            }
        }
    }
    out
}

pub fn manifest_for(language: Language) -> &'static str {
    match language {
        Language::Rust => "Cargo.toml",
        Language::Typescript => "tsconfig.json",
        Language::Go => "go.mod",
        Language::Elixir => "mix.exs",
    }
}

pub fn enclosing_root(file: &Path, language: Language) -> Option<PathBuf> {
    let manifest = manifest_for(language);
    let mut dir = file.parent()?;
    loop {
        if dir.join(manifest).is_file() {
            return Some(dir.to_path_buf());
        }
        dir = dir.parent()?;
    }
}

pub fn resolve_rules_dir() -> Option<PathBuf> {
    if let Ok(dir) = std::env::var("WIELAND_RULES") {
        let path = PathBuf::from(dir);
        if path.is_dir() {
            return Some(path);
        }
    }
    let installed = installed_rules_dir()?;
    if installed.is_dir() {
        Some(installed)
    } else {
        None
    }
}

pub fn installed_rules_dir() -> Option<PathBuf> {
    let home = std::env::var("HOME").ok()?;
    Some(Path::new(&home).join(".wieland").join("rules"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn reads_the_changed_lines_of_a_diff() {
        let diff = "--- a/x.ts\n+++ b/x.ts\n@@ -3 +3,2 @@ function\n-old\n+@@ new\n+new\n@@ -9,2 +10,0 @@\n-gone\n@@ -20 +19 @@\n-a\n+b\n";
        assert_eq!(super::parse_changed_lines(diff), vec![(3, 4), (19, 19)]);
        assert!(super::parse_changed_lines("").is_empty());
    }

    #[test]
    fn files_are_grouped_by_their_own_language() {
        let dir =
            std::env::temp_dir().join(format!("wieland-two-manifests-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        for manifest in ["Cargo.toml", "tsconfig.json", "go.mod"] {
            std::fs::write(dir.join(manifest), "").expect("manifest");
        }
        let sources: Vec<_> = ["a.go", "b.ts", "c.rs", "d.go", "e.ex"]
            .iter()
            .map(|name| {
                let language = super::language_of(name).expect("known language");
                (dir.join(name), language)
            })
            .collect();
        let (groups, unchecked) = super::by_project(&sources);
        let found: Vec<_> = groups
            .iter()
            .map(|(root, language, files)| (root == &dir, language.name(), files.len()))
            .collect();
        assert_eq!(
            found,
            vec![(true, "go", 2), (true, "typescript", 1), (true, "rust", 1)]
        );
        assert_eq!(unchecked.len(), 1);
        assert!(unchecked[0].ends_with("e.ex: no mix.exs above it"));
        std::fs::remove_dir_all(&dir).expect("cleanup");
    }

    #[test]
    fn skip_list_matches_whole_path_components() {
        let skip = super::parse_skip_list(
            "# big repos\n\n/srv/monorepo/**\n~/scratch/\n/**\n",
            Some(std::path::Path::new("/home/u")),
        );
        assert_eq!(
            skip,
            vec![
                std::path::PathBuf::from("/srv/monorepo"),
                std::path::PathBuf::from("/home/u/scratch"),
            ]
        );
        let skipped = |p: &str| super::is_skipped(std::path::Path::new(p), &skip);
        assert!(skipped("/srv/monorepo/app/v1/apps/server/src/a.ts"));
        assert!(skipped("/home/u/scratch/main.rs"));
        assert!(!skipped("/srv/monorepo2/src/a.ts"));
        assert!(!skipped("/srv/wieland/src/main.rs"));
        let worktrees = super::parse_skip_list("/srv/app/wt-*\n", None);
        assert!(super::is_skipped(
            std::path::Path::new("/srv/app/wt-new/src/a.ts"),
            &worktrees
        ));
        assert!(!super::is_skipped(
            std::path::Path::new("/srv/app/v2/lib/a.ex"),
            &worktrees
        ));
    }

    use super::*;

    fn edited_source_file(hook_json: &str) -> Option<(PathBuf, Language)> {
        edited_paths(hook_json).into_iter().find_map(|p| {
            let language = language_of(&p.to_string_lossy())?;
            Some((p, language))
        })
    }

    #[test]
    fn extracts_absolute_rust_path() {
        let json = r#"{"tool_name":"Edit","tool_input":{"file_path":"/tmp/a/src/lib.rs"}}"#;
        assert_eq!(
            edited_source_file(json),
            Some((PathBuf::from("/tmp/a/src/lib.rs"), Language::Rust))
        );
    }

    #[test]
    fn joins_relative_path_with_cwd() {
        let json = r#"{"cwd":"/tmp/a","tool_input":{"file_path":"src/lib.rs"}}"#;
        assert_eq!(
            edited_source_file(json),
            Some((PathBuf::from("/tmp/a/src/lib.rs"), Language::Rust))
        );
    }

    #[test]
    fn ignores_non_rust_files() {
        let json = r#"{"tool_input":{"file_path":"/tmp/a/README.md"}}"#;
        assert_eq!(edited_source_file(json), None);
    }

    #[test]
    fn ignores_malformed_input() {
        assert_eq!(edited_source_file("not json"), None);
        assert_eq!(edited_source_file("{}"), None);
    }

    #[test]
    fn finds_crate_root_above_file() {
        let dir = std::env::temp_dir().join(format!("wieland-hook-test-{}", std::process::id()));
        let src = dir.join("src");
        std::fs::create_dir_all(&src).ok();
        std::fs::write(dir.join("Cargo.toml"), "[package]").ok();
        let file = src.join("main.rs");
        assert_eq!(enclosing_root(&file, Language::Rust), Some(dir.clone()));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn extracts_typescript_file_with_language() {
        let json = r#"{"tool_input":{"file_path":"/tmp/a/src/app.tsx"}}"#;
        assert_eq!(
            edited_source_file(json),
            Some((PathBuf::from("/tmp/a/src/app.tsx"), Language::Typescript))
        );
    }

    #[test]
    fn skips_declaration_files() {
        let json = r#"{"tool_input":{"file_path":"/tmp/a/src/env.d.ts"}}"#;
        assert_eq!(edited_source_file(json), None);
    }

    #[test]
    fn accepts_mts_and_cts() {
        for name in ["a.mts", "a.cts", "a.ts"] {
            let json = format!(r#"{{"tool_input":{{"file_path":"/tmp/{name}"}}}}"#);
            assert!(edited_source_file(&json).is_some(), "{name}");
        }
    }

    #[test]
    fn finds_tsconfig_root_above_file() {
        let dir = std::env::temp_dir().join(format!("wieland-hook-ts-{}", std::process::id()));
        let src = dir.join("src").join("deep");
        std::fs::create_dir_all(&src).ok();
        std::fs::write(dir.join("tsconfig.json"), "{}").ok();
        let file = src.join("a.ts");
        assert_eq!(
            enclosing_root(&file, Language::Typescript),
            Some(dir.clone())
        );
        assert_eq!(enclosing_root(&file, Language::Rust), None);
    }

    #[test]
    fn finds_go_mod_root_for_go_file() {
        let json = r#"{"tool_input":{"file_path":"/tmp/m/pkg/a.go"}}"#;
        assert_eq!(
            edited_source_file(json),
            Some((PathBuf::from("/tmp/m/pkg/a.go"), Language::Go))
        );
        let dir = std::env::temp_dir().join(format!("wieland-hook-go-{}", std::process::id()));
        let pkg = dir.join("pkg");
        std::fs::create_dir_all(&pkg).ok();
        std::fs::write(dir.join("go.mod"), "module m\n").ok();
        assert_eq!(
            enclosing_root(&pkg.join("a.go"), Language::Go),
            Some(dir.clone())
        );
    }

    #[test]
    fn reads_cursor_string_tool_input() {
        let json = r#"{"tool_name":"Write","tool_input":"{\"file_path\":\"/w/src/a.ts\"}"}"#;
        assert_eq!(edited_paths(json), vec![PathBuf::from("/w/src/a.ts")]);
    }

    #[test]
    fn reads_cursor_after_file_edit_top_level_path() {
        let json = r#"{"hook_event_name":"afterFileEdit","file_path":"/w/main.go","edits":[]}"#;
        assert_eq!(edited_paths(json), vec![PathBuf::from("/w/main.go")]);
    }

    #[test]
    fn reads_pi_style_path_key() {
        let json = r#"{"tool_name":"edit","tool_input":{"path":"src/lib.rs"},"cwd":"/w"}"#;
        assert_eq!(edited_paths(json), vec![PathBuf::from("/w/src/lib.rs")]);
    }

    #[test]
    fn reads_codex_apply_patch_paths() {
        let patch = "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** Add File: pkg/b.go\n+package b\n*** End Patch";
        let json = serde_json::json!({
            "tool_name": "apply_patch",
            "cwd": "/w",
            "tool_input": { "command": patch }
        })
        .to_string();
        assert_eq!(
            edited_paths(&json),
            vec![PathBuf::from("/w/src/a.ts"), PathBuf::from("/w/pkg/b.go")]
        );
    }

    #[test]
    fn agent_names() {
        assert_eq!(Agent::from_name("cursor"), Some(Agent::Cursor));
        assert_eq!(Agent::from_name("pi"), Some(Agent::Plain));
        assert_eq!(Agent::from_name("vim"), None);
    }

    #[test]
    fn no_crate_root_returns_none() {
        assert_eq!(
            enclosing_root(Path::new("/nonexistent/x/y.rs"), Language::Rust),
            None
        );
    }
}
