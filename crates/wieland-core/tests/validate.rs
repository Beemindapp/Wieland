use std::path::{Path, PathBuf};

use wieland_core::corpus::Corpus;
use wieland_core::{parse_rule, validate_corpus};

const VALID: &str = r#"---
id: own-example
title: Borrow instead of cloning when a read-only reference is enough
category: ownership
severity: warn
tier: 0
enforceability: judge
tags: [ownership]
applies_to:
  - ".clone()"
rust_edition: "2024"
msrv: null
detect:
  clippy: []
  grep: []
  ast_query: null
autofix: false
sources:
  - leonardomso/rust-skills#own-borrow-over-clone
supersedes: []
status: stable
reviewed: "2026-07-12"
---

## Rule
Borrow when you only need to read.

## Why
Cloning copies the whole value; a reference does not.

## Do
```rust
fn total(items: &[u32]) -> u32 {
    items.iter().sum()
}
```

## Don't
```rust
fn total(items: Vec<u32>) -> u32 {
    items.iter().sum()
}
```
"#;

fn rule_from(text: &str) -> wieland_core::Rule {
    parse_rule(Path::new("fixture.md"), text).expect("fixture frontmatter parses")
}

fn findings_for(text: &str) -> Vec<String> {
    let corpus = Corpus {
        root: PathBuf::from("fixture"),
        rules: vec![rule_from(text)],
    };
    validate_corpus(&corpus)
        .into_iter()
        .map(|f| f.message)
        .collect()
}

fn has(messages: &[String], needle: &str) -> bool {
    messages.iter().any(|m| m.contains(needle))
}

#[test]
fn valid_rule_has_no_findings() {
    assert!(findings_for(VALID).is_empty(), "{:?}", findings_for(VALID));
}

#[test]
fn missing_do_section_is_a_finding() {
    let text = VALID.replace(
        "## Do\n```rust\nfn total(items: &[u32]) -> u32 {\n    items.iter().sum()\n}\n```\n\n",
        "",
    );
    assert!(has(&findings_for(&text), "missing required `## Do`"));
}

#[test]
fn unknown_category_is_a_finding() {
    let text = VALID.replace("category: ownership", "category: nonsense");
    assert!(has(&findings_for(&text), "unknown category"));
}

#[test]
fn id_prefix_must_match_category() {
    let text = VALID.replace("id: own-example", "id: mem-example");
    assert!(has(&findings_for(&text), "must start with `own-`"));
}

#[test]
fn gate_without_detector_is_a_finding() {
    let text = VALID.replace("enforceability: judge", "enforceability: gate");
    assert!(has(
        &findings_for(&text),
        "enforceability=gate requires a detect.clippy lint"
    ));
}

#[test]
fn tier_two_without_detector_is_a_finding() {
    let text = VALID
        .replace("tier: 0", "tier: 2")
        .replace("enforceability: judge", "enforceability: check");
    assert!(has(
        &findings_for(&text),
        "tier 2/3 requires a non-empty detect"
    ));
}

#[test]
fn bad_status_is_a_finding() {
    let text = VALID.replace("status: stable", "status: shipped");
    assert!(has(&findings_for(&text), "status `shipped`"));
}

#[test]
fn bad_edition_is_a_finding() {
    let text = VALID.replace(r#"rust_edition: "2024""#, r#"rust_edition: "2020""#);
    assert!(has(&findings_for(&text), "rust_edition `2020`"));
}

#[test]
fn empty_sources_is_a_finding() {
    let text = VALID.replace(
        "sources:\n  - leonardomso/rust-skills#own-borrow-over-clone",
        "sources: []",
    );
    assert!(has(&findings_for(&text), "at least one provenance"));
}

#[test]
fn overlong_title_is_a_finding() {
    let long = "x".repeat(120);
    let text = VALID.replace(
        "title: Borrow instead of cloning when a read-only reference is enough",
        &format!("title: {long}"),
    );
    assert!(has(&findings_for(&text), "title exceeds 90 chars"));
}

#[test]
fn uppercase_id_is_a_finding() {
    let text = VALID.replace("id: own-example", "id: own-Example");
    assert!(has(&findings_for(&text), "must match"));
}

#[test]
fn duplicate_id_is_a_finding() {
    let corpus = Corpus {
        root: PathBuf::from("fixture"),
        rules: vec![rule_from(VALID), rule_from(VALID)],
    };
    let messages: Vec<String> = validate_corpus(&corpus)
        .into_iter()
        .map(|f| f.message)
        .collect();
    assert!(has(&messages, "duplicate id"));
}

#[test]
fn missing_frontmatter_fence_is_a_parse_error() {
    assert!(parse_rule(Path::new("f.md"), "## Rule\nno frontmatter here\n").is_err());
}

#[test]
fn unterminated_frontmatter_is_a_parse_error() {
    assert!(parse_rule(Path::new("f.md"), "---\nid: own-x\ntitle: hi\n").is_err());
}

#[test]
fn unknown_frontmatter_field_is_a_parse_error() {
    let text = VALID.replace("status: stable", "status: stable\nbogus_field: 1");
    assert!(parse_rule(Path::new("f.md"), &text).is_err());
}

#[test]
fn bad_severity_is_a_parse_error() {
    let text = VALID.replace("severity: warn", "severity: critical");
    assert!(parse_rule(Path::new("f.md"), &text).is_err());
}

#[test]
fn out_of_range_tier_is_a_parse_error() {
    let text = VALID.replace("tier: 0", "tier: 7");
    assert!(parse_rule(Path::new("f.md"), &text).is_err());
}

#[test]
fn missing_required_field_is_a_parse_error() {
    let text = VALID.replace(
        "title: Borrow instead of cloning when a read-only reference is enough\n",
        "",
    );
    assert!(parse_rule(Path::new("f.md"), &text).is_err());
}

const VALID_TS: &str = r#"---
id: async-example
title: Await or explicitly handle every promise
category: async
language: typescript
ts_version: "7.0"
severity: deny
tier: 3
enforceability: gate
detect:
  oxlint: [typescript/no-floating-promises]
sources: [wieland]
status: stable
reviewed: "2026-11-13"
---

## Rule
Await every promise.

## Why
A floating promise drops its rejection.

## Do
```ts
export async function run(save: () => Promise<void>): Promise<void> {
  await save();
}
```

## Don't
```ts
export function run(save: () => Promise<void>): void {
  save();
}
```
"#;

const VALID_GO: &str = r#"---
id: err-example
title: Check every returned error
category: errors
language: go
go_version: "1.26"
severity: deny
tier: 3
enforceability: gate
detect:
  golangci: [errcheck]
sources: [wieland]
status: stable
reviewed: "2026-11-13"
---

## Rule
Check every error.

## Why
A dropped error hides a failure.

## Do
```go
if err := f.Close(); err != nil {
	return err
}
```

## Don't
```go
f.Close()
```
"#;

#[test]
fn valid_typescript_rule_has_no_findings() {
    assert!(
        findings_for(VALID_TS).is_empty(),
        "{:?}",
        findings_for(VALID_TS)
    );
}

#[test]
fn valid_go_rule_has_no_findings() {
    assert!(
        findings_for(VALID_GO).is_empty(),
        "{:?}",
        findings_for(VALID_GO)
    );
}

#[test]
fn typescript_rule_without_ts_version_is_a_finding() {
    let text = VALID_TS.replace("ts_version: \"7.0\"\n", "");
    assert!(has(&findings_for(&text), "ts_version is required"));
}

#[test]
fn malformed_ts_version_is_a_finding() {
    let text = VALID_TS.replace("ts_version: \"7.0\"", "ts_version: \"seven\"");
    assert!(has(&findings_for(&text), "must look like MAJOR.MINOR"));
}

#[test]
fn go_rule_without_go_version_is_a_finding() {
    let text = VALID_GO.replace("go_version: \"1.26\"\n", "");
    assert!(has(&findings_for(&text), "go_version is required"));
}

#[test]
fn typescript_gate_without_its_detector_is_a_finding() {
    let text = VALID_TS.replace(
        "  oxlint: [typescript/no-floating-promises]\n",
        "  grep: [x]\n",
    );
    assert!(has(
        &findings_for(&text),
        "requires detect.oxlint or detect.tsconfig for a typescript rule"
    ));
}

#[test]
fn typescript_gate_on_tsconfig_flag_is_valid() {
    let text = VALID_TS.replace(
        "  oxlint: [typescript/no-floating-promises]",
        "  tsconfig: [strict]",
    );
    assert!(findings_for(&text).is_empty(), "{:?}", findings_for(&text));
}

#[test]
fn typescript_rule_with_clippy_is_a_finding() {
    let text = VALID_TS.replace(
        "  oxlint: [typescript/no-floating-promises]",
        "  oxlint: [typescript/no-floating-promises]\n  clippy: [unwrap_used]",
    );
    assert!(has(
        &findings_for(&text),
        "a typescript rule may not carry detect.clippy"
    ));
}

#[test]
fn rust_rule_with_oxlint_is_a_finding() {
    let text = VALID.replace(
        "  clippy: []",
        "  clippy: []\n  oxlint: [typescript/no-explicit-any]",
    );
    assert!(has(
        &findings_for(&text),
        "a rust rule may not carry detect.oxlint"
    ));
}

#[test]
fn go_gate_without_golangci_is_a_finding() {
    let text = VALID_GO.replace("  golangci: [errcheck]", "  grep: [x]");
    assert!(has(
        &findings_for(&text),
        "requires detect.golangci for a go rule"
    ));
}

#[test]
fn rust_category_on_typescript_rule_is_a_finding() {
    let text = VALID_TS
        .replace("category: async", "category: ownership")
        .replace("id: async-example", "id: own-example");
    assert!(has(
        &findings_for(&text),
        "unknown category `ownership` (not in taxonomy/categories-typescript.yaml)"
    ));
}

#[test]
fn rust_rule_with_ts_version_is_a_finding() {
    let text = VALID.replace("status: stable", "status: stable\nts_version: \"7.0\"");
    assert!(has(
        &findings_for(&text),
        "a Rust rule may not carry ts_version"
    ));
}

#[test]
fn unknown_language_is_a_parse_error() {
    let text = VALID_TS.replace("language: typescript", "language: python");
    assert!(parse_rule(Path::new("f.md"), &text).is_err());
}

#[test]
fn project_file_parses_and_matches() {
    let file = wieland_core::parse_project(
        "checks:\n  - name: ui\n    run: node tools/ui-check.mjs\n    extensions: [.ts, .css]\n    paths: [src/]\n",
    )
    .expect("parses");
    let check = &file.checks[0];
    assert_eq!(check.name, "ui");
    assert!(check.applies_to(Path::new("src/screens/play.ts")));
    assert!(check.applies_to(Path::new("src/ui/hex.css")));
    assert!(!check.applies_to(Path::new("tools/build.mjs")));
    assert!(!check.applies_to(Path::new("src/readme.md")));
}

#[test]
fn project_file_rejects_unknown_keys() {
    assert!(
        wieland_core::parse_project("checks:\n  - name: ui\n    run: x\n    bogus: 1\n").is_err()
    );
}

const VALID_ELIXIR: &str = r#"---
id: sec-example
title: Never turn outside text into new atoms
category: security
language: elixir
elixir_version: "1.20"
severity: deny
tier: 3
enforceability: gate
detect:
  credo: [Credo.Check.Warning.UnsafeToAtom]
sources: [wieland]
status: stable
reviewed: "2026-12-18"
---

## Rule
Map outside text to atoms through a lookup table.

## Why
Atoms are never garbage-collected.

## Do
```elixir
defmodule Example do
  def status("open"), do: :open
end
```

## Don't
```elixir
String.to_atom(input)
```
"#;

#[test]
fn valid_elixir_rule_has_no_findings() {
    assert!(
        findings_for(VALID_ELIXIR).is_empty(),
        "{:?}",
        findings_for(VALID_ELIXIR)
    );
}

#[test]
fn elixir_rule_without_elixir_version_is_a_finding() {
    let text = VALID_ELIXIR.replace("elixir_version: \"1.20\"\n", "");
    assert!(has(&findings_for(&text), "elixir_version is required"));
}

#[test]
fn elixir_gate_without_credo_is_a_finding() {
    let text = VALID_ELIXIR.replace("  credo: [Credo.Check.Warning.UnsafeToAtom]", "  grep: [x]");
    assert!(has(
        &findings_for(&text),
        "requires detect.credo for a elixir rule"
    ));
}

#[test]
fn elixir_rule_with_golangci_is_a_finding() {
    let text = VALID_ELIXIR.replace(
        "  credo: [Credo.Check.Warning.UnsafeToAtom]",
        "  credo: [Credo.Check.Warning.UnsafeToAtom]\n  golangci: [errcheck]",
    );
    assert!(has(
        &findings_for(&text),
        "a elixir rule may not carry detect.golangci"
    ));
}

#[test]
fn go_rule_with_elixir_version_is_a_finding() {
    let text = VALID_GO.replace(
        "go_version: \"1.26\"",
        "go_version: \"1.26\"\nelixir_version: \"1.20\"",
    );
    assert!(has(
        &findings_for(&text),
        "only an Elixir rule may carry elixir_version"
    ));
}

#[test]
fn rust_category_on_elixir_rule_is_a_finding() {
    let text = VALID_ELIXIR
        .replace("category: security", "category: ownership")
        .replace("id: sec-example", "id: own-example");
    assert!(has(
        &findings_for(&text),
        "unknown category `ownership` (not in taxonomy/categories-elixir.yaml)"
    ));
}

fn typescript_rule(id: &str, category: &str, module: &str) -> String {
    VALID
        .replace("id: own-example", &format!("id: {id}"))
        .replace(
            "category: ownership",
            &format!("category: {category}\nlanguage: typescript\nts_version: \"7.0\"{module}"),
        )
}

#[test]
fn a_module_rule_is_valid_in_its_own_category() {
    let findings = findings_for(&typescript_rule("pixi-example", "pixi", "\nmodule: pixi"));
    assert!(findings.is_empty(), "{findings:?}");
}

#[test]
fn a_module_rule_may_not_use_a_language_category() {
    let findings = findings_for(&typescript_rule("type-example", "types", "\nmodule: pixi"));
    assert!(findings.iter().any(|f| f.contains("must use category")));
}

#[test]
fn a_module_category_needs_the_module() {
    let findings = findings_for(&typescript_rule("pixi-example", "pixi", ""));
    assert!(findings.iter().any(|f| f.contains("reserved for")));
}

#[test]
fn a_module_rule_must_be_in_the_modules_language() {
    let findings =
        findings_for(&VALID.replace("category: ownership", "category: ownership\nmodule: pixi"));
    assert!(findings.iter().any(|f| f.contains("belongs to typescript")));
}

#[test]
fn version_limits_need_a_package_of_the_module() {
    let rule = |more: &str| {
        findings_for(&typescript_rule(
            "pixi-example",
            "pixi",
            &format!("\nmodule: pixi{more}"),
        ))
    };
    let whole = "\npackage: \"@pixi/3d\"\nchecked_up_to: \"0.2.1\"\nfixed_in: \"0.3.0\"";
    assert!(rule(whole).is_empty(), "{:?}", rule(whole));
    assert!(has(&rule("\nchecked_up_to: \"0.2.1\""), "need a package"));
    assert!(has(
        &rule("\npackage: \"left-pad\""),
        "is not one of the packages of module `pixi`"
    ));
}

#[test]
fn a_version_limit_is_a_whole_version() {
    for wrong in ["0.3", "next", "1.2.3.4"] {
        let text = typescript_rule(
            "pixi-example",
            "pixi",
            &format!("\nmodule: pixi\npackage: \"@pixi/3d\"\nfixed_in: \"{wrong}\""),
        );
        let error = parse_rule(Path::new("rule.md"), &text).expect_err(wrong);
        assert!(error.message.contains("is not a version like 1.2.3"));
    }
}
