use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode};

use wieland_core::{Corpus, DenyLint, Language, deny_set};

use crate::gate_typescript;
use crate::hook::manifest_for;

pub enum Scope {
    All,
    Staged,
    Changed,
    Files(Vec<String>),
}

pub struct Violation {
    pub file: String,
    pub line: u64,
    pub rule_id: String,
    pub title: String,
    pub statement: String,
}

#[derive(Default)]
pub struct Report {
    pub blocking: Vec<Violation>,
    pub advice: Vec<Violation>,
    pub checked: usize,
    pub languages: Vec<Language>,
}

impl Report {
    fn merge(&mut self, other: Report) {
        self.blocking.extend(other.blocking);
        self.advice.extend(other.advice);
        self.checked += other.checked;
        self.languages.extend(other.languages);
    }
}

pub fn project_languages(start: &Path) -> Option<(Vec<Language>, PathBuf)> {
    start.ancestors().find_map(|dir| {
        let found: Vec<Language> = Language::ALL
            .into_iter()
            .filter(|language| dir.join(manifest_for(*language)).is_file())
            .collect();
        (!found.is_empty()).then(|| (found, dir.to_path_buf()))
    })
}

pub fn run(rules_dir: &str, args: &[String]) -> ExitCode {
    let mut scope = Scope::All;
    let mut fail_open = false;
    let mut files: Vec<String> = Vec::new();
    let mut collecting_files = false;
    for arg in args {
        if collecting_files && !arg.starts_with("--") {
            files.push(arg.clone());
            continue;
        }
        collecting_files = false;
        match arg.as_str() {
            "--all" => scope = Scope::All,
            "--staged" => scope = Scope::Staged,
            "--changed" => scope = Scope::Changed,
            "--file" => collecting_files = true,
            "--fail-open" => fail_open = true,
            other => {
                eprintln!(
                    "gate: unknown flag `{other}` (expected --all|--staged|--changed|--file <paths>|--fail-open)"
                );
                return ExitCode::FAILURE;
            }
        }
    }
    if !files.is_empty() {
        scope = Scope::Files(files);
    }

    if matches!(scope, Scope::Staged | Scope::Changed) {
        return run_git_scope(rules_dir, &scope, fail_open);
    }
    let cwd = match std::env::current_dir() {
        Ok(cwd) => cwd,
        Err(err) => return infra_failure(&format!("current directory: {err}"), fail_open),
    };
    let checked = match &scope {
        Scope::Files(files) => check_named_files(rules_dir, &cwd, files),
        _ => check_directory(rules_dir, &cwd),
    };
    match checked {
        Ok(mut report) => {
            match crate::project_checks::for_project(&cwd) {
                Ok(found) => report.blocking.extend(found),
                Err(err) => return infra_failure(&err, fail_open),
            }
            print_report(&report)
        }
        Err(err) => infra_failure(&err, fail_open),
    }
}

fn infra_failure(message: &str, fail_open: bool) -> ExitCode {
    eprintln!("gate: {message}");
    if !fail_open {
        return ExitCode::FAILURE;
    }
    eprintln!("gate: could not run the gate; not blocking (--fail-open)");
    log_infra_failure(message);
    ExitCode::SUCCESS
}

fn log_infra_failure(message: &str) {
    use std::io::Write;
    let Some(home) = std::env::var_os("HOME") else {
        return;
    };
    let dir = Path::new(&home).join(".wieland");
    let seconds = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or_default();
    let cwd = std::env::current_dir()
        .map(|d| d.display().to_string())
        .unwrap_or_default();
    let line = format!("{seconds} {cwd} gate: {}\n", message.replace('\n', " "));
    let appended = std::fs::create_dir_all(&dir).and_then(|()| {
        std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("infra.log"))?
            .write_all(line.as_bytes())
    });
    if let Err(err) = appended {
        eprintln!("gate: could not write ~/.wieland/infra.log: {err}");
    }
}

fn run_git_scope(rules_dir: &str, scope: &Scope, fail_open: bool) -> ExitCode {
    let top = git_files(&["rev-parse", "--show-toplevel"])
        .into_iter()
        .next()
        .map(PathBuf::from);
    let Some(top) = top else {
        return infra_failure("not inside a git repository", fail_open);
    };
    let skip = crate::hook::skip_list();
    let touched: Vec<PathBuf> = scope_files(scope)
        .unwrap_or_default()
        .into_iter()
        .map(|f| top.join(f))
        .filter(|p| p.is_file())
        .filter(|p| !crate::hook::is_skipped(p, &skip))
        .collect();
    let project_blocks = match crate::project_checks::for_paths(&touched) {
        Ok(found) => found,
        Err(err) => return infra_failure(&err, fail_open),
    };
    let sources: Vec<(PathBuf, Language)> = touched
        .into_iter()
        .filter_map(|p| {
            let language = crate::hook::language_of(&p.to_string_lossy())?;
            Some((p, language))
        })
        .collect();
    if sources.is_empty() && project_blocks.is_empty() {
        println!("gate: no Rust, TypeScript, Go or Elixir files in scope");
        return ExitCode::SUCCESS;
    }
    let mut outcome = crate::hook::check_sources(rules_dir, &sources);
    outcome.blocking.extend(project_blocks);
    for file in &outcome.unchecked {
        eprintln!("gate: not checked: {file}");
    }
    if !outcome.advice.is_empty() {
        eprint!("{}", format_advice(&outcome.advice));
    }
    if !outcome.blocking.is_empty() {
        eprint!("{}", format_violations(&outcome.blocking));
        for failure in &outcome.failures {
            eprintln!("gate: {failure}");
        }
        return ExitCode::FAILURE;
    }
    if !outcome.failures.is_empty() {
        return infra_failure(&outcome.failures.join("; "), fail_open);
    }
    println!(
        "gate: clean ({} file(s) checked)",
        sources.len() - outcome.unchecked.len()
    );
    ExitCode::SUCCESS
}

fn check_directory(rules_dir: &str, start: &Path) -> Result<Report, String> {
    let Some((languages, root)) = project_languages(start) else {
        let missing = format!(
            "no Cargo.toml, tsconfig.json, go.mod or mix.exs at or above {}",
            start.display()
        );
        let has_own_checks =
            wieland_core::find_project(start)?.is_some_and(|p| !p.file.checks.is_empty());
        if !has_own_checks {
            return Err(missing);
        }
        eprintln!("gate: {missing}; only the checks in wieland.yaml run");
        return Ok(Report::default());
    };
    let mut report = Report::default();
    for language in languages {
        report.merge(check_project(rules_dir, language, &root, &Scope::All)?);
    }
    Ok(report)
}

fn check_named_files(rules_dir: &str, cwd: &Path, files: &[String]) -> Result<Report, String> {
    let sources: Vec<(PathBuf, Language)> = files
        .iter()
        .filter_map(|f| Some((cwd.join(f), crate::hook::language_of(f)?)))
        .collect();
    let (groups, unchecked) = crate::hook::by_project(&sources);
    if let Some(first) = unchecked.first() {
        return Err(first.clone());
    }
    let mut report = Report::default();
    for (root, language, files) in groups {
        report.merge(check_project(
            rules_dir,
            language,
            &root,
            &Scope::Files(files),
        )?);
    }
    Ok(report)
}

pub fn check_project(
    rules_dir: &str,
    language: Language,
    root: &Path,
    scope: &Scope,
) -> Result<Report, String> {
    let mut report = match language {
        Language::Rust => {
            let (blocking, checked) = check(rules_dir, root, scope)?;
            Report {
                blocking,
                checked,
                ..Report::default()
            }
        }
        Language::Typescript => gate_typescript::check(Path::new(rules_dir), root, scope)?,
        Language::Go => crate::gate_go::check(Path::new(rules_dir), root, scope)?,
        Language::Elixir => crate::gate_elixir::check(Path::new(rules_dir), root, scope)?,
    };
    report.languages = vec![language];
    Ok(report)
}

pub fn print_report(report: &Report) -> ExitCode {
    if !report.advice.is_empty() {
        eprint!("{}", format_advice(&report.advice));
    }
    if report.blocking.is_empty() {
        match report.languages.as_slice() {
            [] => println!("gate: clean (no source files, only project checks)"),
            [Language::Rust] => {
                println!("gate: clean ({} deny-set lint(s) checked)", report.checked)
            }
            languages => {
                let names: Vec<&str> = languages.iter().map(|l| l.name()).collect();
                println!(
                    "gate: clean ({} {} detector(s) checked, {} advice)",
                    report.checked,
                    names.join(" + "),
                    report.advice.len()
                )
            }
        }
        ExitCode::SUCCESS
    } else {
        eprint!("{}", format_violations(&report.blocking));
        eprint!("{}", format_summary(&report.blocking, &report.advice));
        ExitCode::FAILURE
    }
}

pub fn format_summary(blocking: &[Violation], advice: &[Violation]) -> String {
    let mut out = String::new();
    for (label, list) in [("blocking", blocking), ("advice", advice)] {
        let mut counts: HashMap<&str, usize> = HashMap::new();
        for v in list {
            *counts.entry(v.rule_id.as_str()).or_default() += 1;
        }
        if counts.is_empty() {
            continue;
        }
        let mut sorted: Vec<(&str, usize)> = counts.into_iter().collect();
        sorted.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
        out.push_str(&format!("gate: {label} by rule:\n"));
        for (rule, count) in sorted {
            out.push_str(&format!("  {count:>6}  {rule}\n"));
        }
    }
    out
}

pub fn format_advice(advice: &[Violation]) -> String {
    let mut out = String::new();
    for v in advice {
        out.push_str(&format!(
            "{}:{}: advice [{}] {}\n",
            v.file, v.line, v.rule_id, v.title
        ));
    }
    out.push_str(&format!("gate: {} advice (does not block)\n", advice.len()));
    out
}

pub fn format_violations(violations: &[Violation]) -> String {
    let mut out = String::new();
    for v in violations {
        out.push_str(&format!(
            "{}:{}: [{}] {}\n",
            v.file, v.line, v.rule_id, v.title
        ));
        if !v.statement.is_empty() {
            out.push_str(&format!("    fix: {}\n", v.statement));
        }
    }
    out.push_str(&format!("gate: {} violation(s)\n", violations.len()));
    out
}

pub fn check(
    rules_dir: &str,
    project: &Path,
    scope: &Scope,
) -> Result<(Vec<Violation>, usize), String> {
    let corpus =
        Corpus::load(rules_dir).map_err(|err| format!("loading corpus at {rules_dir}: {err}"))?;
    let lints = deny_set(&corpus);
    if lints.is_empty() {
        return Ok((Vec::new(), 0));
    }
    let by_code: HashMap<String, &DenyLint> = lints
        .iter()
        .map(|d| (format!("clippy::{}", d.lint), d))
        .collect();

    let mut cmd = crate::tools::tool_command("cargo");
    cmd.current_dir(project);
    cmd.args(["clippy", "--message-format=json", "--quiet"]);
    cmd.arg("--");
    for entry in &lints {
        cmd.arg("-D").arg(format!("clippy::{}", entry.lint));
    }
    let output = cmd
        .output()
        .map_err(|err| format!("failed to run cargo clippy: {err}"))?;
    if output.status.code().is_none() {
        return Err(
            "cargo clippy was stopped before it finished (over the edit budget?); not gated"
                .to_string(),
        );
    }

    let scope_files = scope_files(scope);

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut violations: Vec<Violation> = Vec::new();
    for line in stdout.lines() {
        let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
            continue;
        };
        if value.get("reason").and_then(|r| r.as_str()) != Some("compiler-message") {
            continue;
        }
        let message = &value["message"];
        let Some(code) = message
            .get("code")
            .and_then(|c| c.get("code"))
            .and_then(|c| c.as_str())
        else {
            continue;
        };
        let Some(deny) = by_code.get(code) else {
            continue;
        };
        let (file, line_no) = primary_span(&message["spans"]);
        if let Some(files) = &scope_files {
            if !files.iter().any(|f| path_matches(f, &file)) {
                continue;
            }
        }
        violations.push(Violation {
            file,
            line: line_no,
            rule_id: deny.rule_id.clone(),
            title: deny.title.clone(),
            statement: deny.statement.clone(),
        });
    }
    Ok((violations, lints.len()))
}

fn primary_span(spans: &serde_json::Value) -> (String, u64) {
    let Some(array) = spans.as_array() else {
        return ("<unknown>".to_string(), 0);
    };
    let chosen = array
        .iter()
        .find(|s| s.get("is_primary").and_then(|p| p.as_bool()) == Some(true))
        .or_else(|| array.first());
    match chosen {
        Some(span) => (
            span.get("file_name")
                .and_then(|f| f.as_str())
                .unwrap_or("<unknown>")
                .to_string(),
            span.get("line_start").and_then(|l| l.as_u64()).unwrap_or(0),
        ),
        None => ("<unknown>".to_string(), 0),
    }
}

const PLAIN_NAMES: &[&str] = &["-c", "core.quotePath=false"];

pub fn scope_files(scope: &Scope) -> Option<Vec<String>> {
    match scope {
        Scope::All => None,
        Scope::Staged => Some(git_files(
            &[PLAIN_NAMES, &["diff", "--cached", "--name-only"]].concat(),
        )),
        Scope::Changed => Some(git_files(
            &[PLAIN_NAMES, &["diff", "--name-only", "HEAD"]].concat(),
        )),
        Scope::Files(files) => Some(files.clone()),
    }
}

fn git_files(args: &[&str]) -> Vec<String> {
    let Ok(output) = Command::new("git").args(args).output() else {
        return Vec::new();
    };
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect()
}

pub fn path_matches(changed: &str, violation: &str) -> bool {
    changed.ends_with(violation) || violation.ends_with(changed)
}

#[cfg(test)]
mod summary_tests {
    use super::*;

    fn finding(rule: &str) -> Violation {
        Violation {
            file: "a.ts".into(),
            line: 1,
            rule_id: rule.into(),
            title: String::new(),
            statement: String::new(),
        }
    }

    #[test]
    fn summary_counts_per_rule_most_first() {
        let blocking = vec![finding("b"), finding("a"), finding("b")];
        let advice = vec![finding("c")];
        assert_eq!(
            format_summary(&blocking, &advice),
            "gate: blocking by rule:\n       2  b\n       1  a\ngate: advice by rule:\n       1  c\n"
        );
    }
}
