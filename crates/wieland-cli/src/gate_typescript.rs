use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use wieland_core::{
    Corpus, Detector, Enforceability, Language, Level, Module, Version, load_pack, oxlint_rules,
    tsconfig_flags,
};

use crate::gate::{Report, Scope, Violation, path_matches, scope_files};
use crate::tools;

const DEPENDENCY_GROUPS: [&str; 3] = ["dependencies", "devDependencies", "peerDependencies"];
const DEFAULT_TRUE: [&str; 1] = ["strict"];
const TS_EXTENSIONS: [&str; 4] = [".ts", ".tsx", ".mts", ".cts"];
const TSC_CODE_RULES: [(&str, &str); 1] = [("TS1294", "syn-erasable-only")];

pub fn check(rules_root: &Path, project: &Path, scope: &Scope) -> Result<Report, String> {
    let corpus = load_pack(rules_root, Language::Typescript)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("no TypeScript rules under {}", rules_root.display()))?;
    let modules = module_corpora(rules_root, project)?;
    let packs: Vec<&Corpus> = std::iter::once(&corpus).chain(&modules).collect();
    let rules: Vec<Detector> = packs.iter().flat_map(|c| oxlint_rules(c)).collect();
    let flags = tsconfig_flags(&corpus);
    let titles: HashMap<String, (String, String)> = packs
        .iter()
        .flat_map(|c| &c.rules)
        .map(|r| {
            (
                r.id.clone(),
                (
                    r.title.clone(),
                    wieland_core::frontmatter::section_body(&r.body, "Rule").unwrap_or_default(),
                ),
            )
        })
        .collect();
    let files = scope_files(scope).map(|list| {
        list.into_iter()
            .filter(|f| is_typescript(f))
            .collect::<Vec<_>>()
    });

    let per_edit = tools::editing();
    let mut report = Report {
        checked: rules.len() + flags.len(),
        ..Report::default()
    };
    let tsc = tools::project_tsc(project)?;
    let mut configs = Vec::new();
    for config in tsconfigs(project)? {
        let rel = config
            .strip_prefix(project)
            .unwrap_or(&config)
            .display()
            .to_string();
        let resolved = show_config(&tsc, project, &rel)?;
        configs.push(Config {
            has_references: resolved.get("references").is_some(),
            file: rel.clone(),
        });
        for flag in &flags {
            if !flag_is_true(&resolved, &flag.name) {
                push(
                    &mut report,
                    flag.level,
                    Violation {
                        file: rel.clone(),
                        line: 1,
                        rule_id: flag.rule_id.clone(),
                        title: format!(
                            "{} (compilerOptions.{} is not true)",
                            flag.title, flag.name
                        ),
                        statement: flag.statement.clone(),
                    },
                );
            }
        }
        if per_edit {
            continue;
        }
        for error in type_errors(&tsc, project, &rel)? {
            if let Some(list) = &files {
                if !list.iter().any(|f| path_matches(f, &error.file)) {
                    continue;
                }
            }
            report.blocking.push(map_tsc_error(error, &titles));
        }
    }

    if files.as_ref().is_none_or(|list| !list.is_empty()) {
        let linted = lint(project, &rules, files.as_deref(), per_edit)?;
        for (level, violation) in linted.findings {
            push(&mut report, level, violation);
        }
        if per_edit {
            let edited = files.as_deref().unwrap_or_default();
            let errors =
                judged_by_their_own_config(&tsc, project, &configs, edited, linted.type_errors)?;
            for error in errors {
                report.blocking.push(map_tsc_error(error, &titles));
            }
        }
    }
    for list in [&mut report.blocking, &mut report.advice] {
        list.sort_by(|a, b| a.file.cmp(&b.file).then(a.line.cmp(&b.line)));
    }
    Ok(report)
}

fn module_corpora(rules_root: &Path, project: &Path) -> Result<Vec<Corpus>, String> {
    let Some(manifest) = nearest_manifest(project) else {
        return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for module in Module::ALL {
        if uses_module(&manifest, module) {
            out.extend(load_pack(rules_root, module).map_err(|e| e.to_string())?);
        }
    }
    for corpus in &mut out {
        fit_to_versions(corpus, &manifest, |package| {
            installed_version(project, package)
        });
    }
    Ok(out)
}

fn installed_version(project: &Path, package: &str) -> Option<Version> {
    let path = project
        .ancestors()
        .map(|dir| dir.join("node_modules").join(package).join("package.json"))
        .find(|p| p.is_file())?;
    let manifest: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
    manifest.get("version")?.as_str()?.parse().ok()
}

fn fit_to_versions(
    corpus: &mut Corpus,
    manifest: &serde_json::Value,
    installed: impl Fn(&str) -> Option<Version>,
) {
    corpus.rules.retain_mut(|rule| {
        let Some(package) = rule.package.as_deref() else {
            return true;
        };
        if listed_ranges(manifest, package).next().is_none() {
            return false;
        }
        let Some(version) = installed(package) else {
            return true;
        };
        if rule.fixed_in.is_some_and(|fixed| version >= fixed) {
            return false;
        }
        if rule.checked_up_to.is_some_and(|checked| version > checked) {
            rule.enforceability = Enforceability::Check;
            rule.title = format!("{} (not checked on {package} {version})", rule.title);
        }
        true
    });
}

fn listed_ranges<'a>(
    manifest: &'a serde_json::Value,
    package: &'a str,
) -> impl Iterator<Item = &'a str> {
    DEPENDENCY_GROUPS
        .into_iter()
        .filter_map(move |group| manifest.get(group)?.get(package)?.as_str())
}

fn nearest_manifest(project: &Path) -> Option<serde_json::Value> {
    let path = project
        .ancestors()
        .map(|dir| dir.join("package.json"))
        .find(|p| p.is_file())?;
    let mut manifest = read_json(&path)?;
    if let Some(lender) = path.parent().and_then(lender_of) {
        add_borrowed(&mut manifest, &lender);
    }
    Some(manifest)
}

/// A folder whose `node_modules` is a link uses the packages of another project without listing them itself.
fn lender_of(folder: &Path) -> Option<serde_json::Value> {
    let link = folder.join("node_modules");
    if !link.is_symlink() {
        return None;
    }
    read_json(&link.canonicalize().ok()?.parent()?.join("package.json"))
}

fn add_borrowed(manifest: &mut serde_json::Value, lender: &serde_json::Value) {
    let borrowed: Vec<(String, serde_json::Value)> = DEPENDENCY_GROUPS
        .iter()
        .filter_map(|group| lender.get(group)?.as_object())
        .flatten()
        .filter(|(package, _)| listed_ranges(manifest, package).next().is_none())
        .map(|(package, range)| (package.clone(), range.clone()))
        .collect();
    let Some(own) = manifest.as_object_mut() else {
        return;
    };
    let list = own
        .entry(DEPENDENCY_GROUPS[0])
        .or_insert_with(|| serde_json::json!({}));
    if let Some(list) = list.as_object_mut() {
        list.extend(borrowed);
    }
}

fn read_json(path: &Path) -> Option<serde_json::Value> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

pub fn uses_module(manifest: &serde_json::Value, module: Module) -> bool {
    module.packages().iter().any(|(name, since)| {
        listed_ranges(manifest, name)
            .any(|range| major_version(range).is_none_or(|major| major >= *since))
    })
}

fn major_version(range: &str) -> Option<u64> {
    let digits: String = range
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(char::is_ascii_digit)
        .collect();
    digits.parse().ok()
}

fn push(report: &mut Report, level: Level, violation: Violation) {
    match level {
        Level::Error => report.blocking.push(violation),
        Level::Warn => report.advice.push(violation),
    }
}

pub fn is_typescript(path: &str) -> bool {
    !path.ends_with(".d.ts") && TS_EXTENSIONS.iter().any(|ext| path.ends_with(ext))
}

fn tsconfigs(project: &Path) -> Result<Vec<PathBuf>, String> {
    let entries =
        std::fs::read_dir(project).map_err(|e| format!("reading {}: {e}", project.display()))?;
    let mut out: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("tsconfig") && n.ends_with(".json"))
        })
        .collect();
    out.sort();
    Ok(out)
}

struct Config {
    file: String,
    has_references: bool,
}

const DEFAULT_CONFIG: &str = "tsconfig.json";

/// The linter checks every file against `tsconfig.json`, also one that only `tsconfig.test.json` or
/// `tsconfig.tools.json` includes, and then reports its imports as unknown. Such a file is checked with its own configs
/// instead. A file no config includes is not checked by `tsc` at a commit either, so its errors are dropped, unless a
/// config could not be read or `tsconfig.json` refers to configs elsewhere.
fn judged_by_their_own_config(
    tsc: &Path,
    project: &Path,
    configs: &[Config],
    edited: &[String],
    found: Vec<TscError>,
) -> Result<Vec<TscError>, String> {
    let (default, others): (Vec<&Config>, Vec<&Config>) =
        configs.iter().partition(|c| c.file == DEFAULT_CONFIG);
    let Some(default) = default.first() else {
        return Ok(found);
    };
    if others.is_empty() && found.is_empty() {
        return Ok(found);
    }
    let Some(known) = files_of(tsc, project, &default.file)? else {
        return Ok(found);
    };
    let strangers: HashSet<PathBuf> = edited
        .iter()
        .map(|file| resolved_path(project, file))
        .filter(|file| !known.contains(file))
        .collect();
    if strangers.is_empty() {
        return Ok(found);
    }
    let mut homeless = strangers.clone();
    let mut in_doubt = default.has_references;
    let mut own_errors: Vec<TscError> = Vec::new();
    for config in others {
        let Some(included) = files_of(tsc, project, &config.file)? else {
            in_doubt = true;
            continue;
        };
        let own: HashSet<&PathBuf> = strangers.intersection(&included).collect();
        if own.is_empty() {
            continue;
        }
        homeless.retain(|file| !own.contains(file));
        for error in type_errors(tsc, project, &config.file)? {
            if own.contains(&resolved_path(project, &error.file)) && !own_errors.contains(&error) {
                own_errors.push(error);
            }
        }
    }
    let mut errors: Vec<TscError> = found
        .into_iter()
        .filter(|error| {
            let file = resolved_path(project, &error.file);
            !strangers.contains(&file) || (in_doubt && homeless.contains(&file))
        })
        .collect();
    errors.extend(own_errors);
    Ok(errors)
}

fn files_of(tsc: &Path, project: &Path, config: &str) -> Result<Option<HashSet<PathBuf>>, String> {
    let output = crate::tools::tool_command(tsc)
        .args(["-p", config, "--listFilesOnly"])
        .current_dir(project)
        .output()
        .map_err(|e| format!("running {}: {e}", tsc.display()))?;
    Ok(output.status.success().then(|| {
        String::from_utf8_lossy(&output.stdout)
            .lines()
            .map(|line| resolved_path(project, line.trim()))
            .collect()
    }))
}

fn resolved_path(project: &Path, file: &str) -> PathBuf {
    let path = project.join(file);
    path.canonicalize().unwrap_or(path)
}

fn show_config(tsc: &Path, project: &Path, config: &str) -> Result<serde_json::Value, String> {
    let output = crate::tools::tool_command(tsc)
        .args(["-p", config, "--showConfig"])
        .current_dir(project)
        .output()
        .map_err(|e| format!("running {}: {e}", tsc.display()))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    serde_json::from_str(&stdout).map_err(|_| {
        format!(
            "tsc --showConfig {config} did not print JSON: {}{}",
            stdout.trim(),
            String::from_utf8_lossy(&output.stderr).trim()
        )
    })
}

fn flag_is_true(resolved: &serde_json::Value, flag: &str) -> bool {
    match resolved
        .get("compilerOptions")
        .and_then(|o| o.get(flag))
        .and_then(serde_json::Value::as_bool)
    {
        Some(value) => value,
        None => DEFAULT_TRUE.contains(&flag),
    }
}

#[derive(PartialEq)]
pub struct TscError {
    pub file: String,
    pub line: u64,
    pub code: String,
    pub message: String,
}

fn type_errors(tsc: &Path, project: &Path, config: &str) -> Result<Vec<TscError>, String> {
    let build_info = tools::cache_file("tsbuildinfo", &format!("{}|{config}", project.display()))?;
    let output = crate::tools::tool_command(tsc)
        .args([
            "-p",
            config,
            "--noEmit",
            "--pretty",
            "false",
            "--incremental",
        ])
        .arg("--tsBuildInfoFile")
        .arg(&build_info)
        .current_dir(project)
        .output()
        .map_err(|e| format!("running {}: {e}", tsc.display()))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let errors: Vec<TscError> = stdout.lines().filter_map(parse_tsc_line).collect();
    if !output.status.success() && errors.is_empty() {
        return Err(format!("tsc -p {config} failed: {}", stdout.trim()));
    }
    Ok(errors)
}

pub fn parse_tsc_line(line: &str) -> Option<TscError> {
    let (location, rest) = line.split_once("): error ")?;
    let (file, position) = location.rsplit_once('(')?;
    let line_no = position.split(',').next()?.parse().ok()?;
    let (code, message) = rest.split_once(": ")?;
    Some(TscError {
        file: file.to_string(),
        line: line_no,
        code: code.to_string(),
        message: message.to_string(),
    })
}

fn map_tsc_error(error: TscError, titles: &HashMap<String, (String, String)>) -> Violation {
    let mapped = TSC_CODE_RULES
        .iter()
        .find(|(code, _)| *code == error.code)
        .and_then(|(_, rule)| titles.get(*rule).map(|t| (rule.to_string(), t)));
    match mapped {
        Some((rule_id, (title, statement))) => Violation {
            file: error.file,
            line: error.line,
            rule_id,
            title: format!("{title} ({}: {})", error.code, error.message),
            statement: statement.clone(),
        },
        None => Violation {
            file: error.file,
            line: error.line,
            rule_id: format!("tsc {}", error.code),
            title: error.message,
            statement: String::new(),
        },
    }
}

#[derive(Default)]
struct Linted {
    findings: Vec<(Level, Violation)>,
    type_errors: Vec<TscError>,
}

fn lint(
    project: &Path,
    rules: &[Detector],
    files: Option<&[String]>,
    type_check: bool,
) -> Result<Linted, String> {
    if rules.is_empty() && !type_check {
        return Ok(Linted::default());
    }
    let dir = tools::scratch_dir("gate-ts")?;
    let config = tools::oxlint_config(&dir, rules)?;
    let mut cmd = tools::oxlint_command()?;
    cmd.arg("--type-aware");
    if type_check {
        cmd.arg("--type-check");
    }
    cmd.arg("-c")
        .arg(&config)
        .args(["--format", "json"])
        .current_dir(project);
    if rules.iter().any(|d| d.module.is_some()) {
        cmd.args(["--ignore-pattern", "**/node_modules/**"]);
    }
    match files {
        Some(list) => {
            cmd.args(list);
        }
        None => {
            cmd.arg(".");
        }
    }
    let output = cmd.output().map_err(|e| format!("running oxlint: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let report: serde_json::Value = serde_json::from_str(&stdout).map_err(|_| {
        format!(
            "oxlint did not print JSON (broken config or install): {}{}",
            stdout.trim(),
            String::from_utf8_lossy(&output.stderr).trim()
        )
    })?;
    let by_name: HashMap<&str, &Detector> = rules.iter().map(|d| (d.name.as_str(), d)).collect();
    let mut out = Linted::default();
    for diagnostic in report
        .get("diagnostics")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
    {
        let code = diagnostic
            .get("code")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("");
        let file = diagnostic
            .get("filename")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("<unknown>")
            .to_string();
        let line = diagnostic
            .get("labels")
            .and_then(|l| l.get(0))
            .and_then(|l| l.get("span"))
            .and_then(|s| s.get("line"))
            .and_then(serde_json::Value::as_u64)
            .unwrap_or(0);
        if let Some(tsc_code) = type_check_code(code) {
            let message = diagnostic
                .get("message")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("")
                .to_string();
            out.type_errors.push(TscError {
                file,
                line,
                code: tsc_code,
                message,
            });
            continue;
        }
        let Some(name) = oxlint_rule_name(code) else {
            continue;
        };
        let Some(detector) = by_name.get(name.as_str()) else {
            continue;
        };
        let detail = diagnostic
            .get("message")
            .and_then(serde_json::Value::as_str)
            .filter(|_| detector.module.is_some());
        out.findings.push((
            detector.level,
            Violation {
                file,
                line,
                rule_id: detector.rule_id.clone(),
                title: match detail {
                    Some(message) => {
                        format!("{} ({})", detector.title, without_lost_link(message))
                    }
                    None => detector.title.clone(),
                },
                statement: detector.statement.clone(),
            },
        ));
    }
    Ok(out)
}

fn without_lost_link(message: &str) -> String {
    message.replace(" Use  instead", "")
}

pub fn type_check_code(code: &str) -> Option<String> {
    let inner = code.strip_prefix("typescript(")?.strip_suffix(')')?;
    let digits = inner.strip_prefix("TS")?;
    if digits.is_empty() || !digits.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some(inner.to_string())
}

pub fn oxlint_rule_name(code: &str) -> Option<String> {
    let (plugin, rest) = code.split_once('(')?;
    let rule = rest.strip_suffix(')')?;
    Some(format!("{plugin}/{rule}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn type_check_codes_are_tsc_codes() {
        assert_eq!(
            type_check_code("typescript(TS2345)"),
            Some("TS2345".to_string())
        );
        assert_eq!(type_check_code("typescript(no-floating-promises)"), None);
        assert_eq!(type_check_code("eslint(no-debugger)"), None);
    }

    #[test]
    fn maps_oxlint_code_to_rule_name() {
        assert_eq!(
            oxlint_rule_name("typescript(no-floating-promises)"),
            Some("typescript/no-floating-promises".to_string())
        );
        assert_eq!(oxlint_rule_name("garbage"), None);
    }

    #[test]
    fn parses_tsc_error_line() {
        let error = parse_tsc_line(
            "src/a.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.",
        )
        .expect("parses");
        assert_eq!(error.file, "src/a.ts");
        assert_eq!(error.line, 3);
        assert_eq!(error.code, "TS2322");
        assert!(error.message.starts_with("Type 'string'"));
    }

    #[test]
    fn typescript_extensions() {
        assert!(is_typescript("a/b.ts"));
        assert!(is_typescript("a/b.tsx"));
        assert!(is_typescript("a/b.mts"));
        assert!(is_typescript("a/b.cts"));
        assert!(!is_typescript("a/b.d.ts"));
        assert!(!is_typescript("a/b.js"));
    }

    #[test]
    fn borrowed_packages_count_as_listed() {
        let mut own = serde_json::json!({"dependencies": {"pixi.js": "^7.4.2"}});
        add_borrowed(
            &mut own,
            &serde_json::json!({"dependencies": {"pixi.js": "^8.24.0"}, "devDependencies": {"@pixi/3d": "0.2.1"}}),
        );
        assert_eq!(
            own,
            serde_json::json!({"dependencies": {"pixi.js": "^7.4.2", "@pixi/3d": "0.2.1"}})
        );
        let mut empty = serde_json::json!({"name": "trial"});
        add_borrowed(
            &mut empty,
            &serde_json::json!({"dependencies": {"pixi.js": "^8.24.0"}}),
        );
        assert!(uses_module(&empty, Module::Pixi));
    }

    #[test]
    fn a_module_needs_its_library_in_the_manifest() {
        let uses = |manifest: serde_json::Value| uses_module(&manifest, Module::Pixi);
        assert!(uses(
            serde_json::json!({"dependencies": {"pixi.js": "^8.24.0"}})
        ));
        assert!(uses(
            serde_json::json!({"devDependencies": {"pixi.js": "latest"}})
        ));
        assert!(uses(
            serde_json::json!({"dependencies": {"@pixi/3d": "~0.2.1"}})
        ));
        assert!(!uses(
            serde_json::json!({"dependencies": {"pixi.js": "^7.4.2"}})
        ));
        assert!(!uses(
            serde_json::json!({"dependencies": {"@pixi/sound": "5.2.0"}})
        ));
        assert!(!uses(
            serde_json::json!({"dependencies": {"vite": "^8.0.0"}})
        ));
        assert!(!uses(serde_json::json!({"name": "pixi.js"})));
    }

    #[test]
    fn a_rule_about_a_bug_follows_the_installed_version() {
        let corpus = || {
            let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../rules");
            let mut corpus = load_pack(&root, Module::Pixi)
                .expect("rules load")
                .expect("the module has rules");
            corpus.rules.retain(|r| r.id == "pixi-keep-view-root");
            let rule = &mut corpus.rules[0];
            rule.package = Some("@pixi/3d".to_string());
            rule.checked_up_to = "0.2.1".parse().ok();
            rule.fixed_in = "0.4.0".parse().ok();
            corpus
        };
        let listed = serde_json::json!({"dependencies": {"@pixi/3d": "^0.2.1"}});
        let after = |manifest: &serde_json::Value, version: Option<&str>| {
            let mut corpus = corpus();
            fit_to_versions(&mut corpus, manifest, |_| version?.parse().ok());
            let rules = oxlint_rules(&corpus);
            rules.first().map(|d| (d.level, d.title.clone()))
        };
        let title = corpus().rules[0].title.clone();
        let as_written = Some((Level::Error, title.clone()));
        assert_eq!(after(&listed, Some("0.2.1")), as_written);
        assert_eq!(after(&listed, Some("0.2.0")), as_written);
        assert_eq!(after(&listed, None), as_written);
        assert_eq!(
            after(&listed, Some("0.10.0-beta.1")),
            None,
            "0.10 is newer than 0.4"
        );
        assert_eq!(
            after(&listed, Some("0.3.0")),
            Some((
                Level::Warn,
                format!("{title} (not checked on @pixi/3d 0.3.0)")
            ))
        );
        assert_eq!(after(&listed, Some("0.4.0")), None);
        let only_2d = serde_json::json!({"dependencies": {"pixi.js": "^8.24.0"}});
        assert_eq!(after(&only_2d, Some("0.2.1")), None);
    }

    #[test]
    fn a_replacement_the_linter_lost_is_not_announced() {
        assert_eq!(
            without_lost_link("`beginFill` is deprecated. since 8.0.0 Use  instead"),
            "`beginFill` is deprecated. since 8.0.0"
        );
        assert_eq!(
            without_lost_link("`a` is deprecated. Use b instead"),
            "`a` is deprecated. Use b instead"
        );
    }

    #[test]
    fn strict_defaults_to_true() {
        let resolved = serde_json::json!({"compilerOptions": {}});
        assert!(flag_is_true(&resolved, "strict"));
        assert!(!flag_is_true(&resolved, "noUncheckedIndexedAccess"));
        let off = serde_json::json!({"compilerOptions": {"strict": false}});
        assert!(!flag_is_true(&off, "strict"));
    }
}
