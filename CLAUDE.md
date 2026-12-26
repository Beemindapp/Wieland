# Wieland — Agent Operating Manual

You are working on **Wieland**: a framework that keeps one canonical corpus of coding rules per language (Rust, TypeScript, Go next) and forges it into every coding-agent format (Claude skill, Cursor rules, AGENTS.md, Copilot, MCP server, HTTPS endpoint, git hooks) plus a gate that blocks violations. Tagline: *rule corpus and gate for Rust, TypeScript and Go.*

This file is your contract. Read it fully before touching anything. Then read `spec/ARCHITECTURE.md` and `spec/ENFORCEMENT.md`. Then work the plan.

---

## Legal, licensing and ToS are the owner's call

- Licensing, ToS, copyright and any other legal question belong to the owner. Do not research them,
  do not answer them, and do not raise them as a risk, caveat or recommendation in a report.
- Build exactly what was requested. Do not add license headers, license files, attribution notices or
  legal text to code, docs or UI unasked, and do not drop, rename or gate a feature over a legal worry.

---

## Prime directive

Build Wieland by walking `ROADMAP.md` milestone by milestone, executing `TASKS.md` top to bottom. Do not skip ahead. Each task has an explicit **Done when** — a task is finished only when that condition is verified by running something, not by asserting it.

When the human opens a chat here and says "build the app," your job is: find the first unchecked task in `TASKS.md`, do it, verify it, check the box, and continue until the current milestone's exit criteria are met — then stop and report.

---

## What Wieland is (one screen)

- **Corpus** (`rules/*.md`): one Markdown file per rule, YAML frontmatter validated by `spec/schema/rule.schema.yaml`. This is the single source of truth. It must stay openable and understandable with zero tooling.
- **Compiler** (`wieland compile <target>`): a deterministic, LLM-free projection of the corpus into each harness's native artifact. Same corpus in → same bytes out.
- **Live layers** (secondary): an MCP server (`wieland-forge`) and a plain HTTPS GET endpoint serving the same corpus; the MCP `review` tool can run real clippy.
- **Enforcement**: hooks + a compiled `clippy.toml` deny-set that block violations.

The architecture was ruled on and confirmed **static-compile-first** (Option A). MCP/HTTPS are secondary, never primary. Do not invert this.

---

## KNOWN constraints (these bind every task)

1. **Static-compile-first.** Committed static files are the primary delivery. File-only harnesses are first-class, never a "fallback."
2. **Zero-dep center.** The corpus survives with no tooling. Tooling deps are added deliberately, one at a time, each justified against a task. `wieland-core` stays as lean as possible.
3. **The app is Rust.** Workspace in `crates/`. Idiomatic, `cargo clippy`-clean, `cargo fmt`-clean. Dogfood: Wieland's own crates must pass Wieland's own gate once the gate exists.
4. **Don't prompt what you can gate.** ~50% of rules map to a clippy/ast detector (hard-gate), ~20% are noisy heuristics (advise only), ~25–30% are design judgement (prompt only). See `spec/ENFORCEMENT.md`.
5. **Tier 2/3 requires a detector.** A rule cannot claim it is machine-checked or enforced without a non-empty `detect{}`. `validate_corpus` enforces this today.
6. **L0 core has a hard token budget (~5k).** The compiler must fail if `core.txt` exceeds it. No silent bloat.
7. **Drift gate before breadth.** Build `wieland compile --all --check` (recompile, fail on diff) BEFORE adding a second export target. Staleness is the one real failure mode.
8. **Build for KNOWN only.** Cursor / Copilot / Aider / Codex emitters are SPECULATIVE until a real consumer needs one. Note them; do not build them early.
9. **Age honestly.** Rules carry `rust_edition`, optional `msrv`, and `reviewed` date. Rust ships every 6 weeks with no LTS; stale rules get flagged.

If a constraint conflicts with simplicity or another constraint, state the conflict in one line and the chosen tradeoff. Never resolve it silently.

---

## How to work a task

1. Read the task and its **Done when**.
2. Implement the smallest change that satisfies it. Prefer the boring path: fewest deps, fewest new concepts.
3. Verify by executing: `cargo build`, `cargo test`, `cargo clippy -- -D warnings`, `cargo fmt --check`, or running `./target/debug/wieland ...` and observing output. Paste what you observed.
4. Check the box in `TASKS.md` and add a one-line note of what you verified.
5. Commit (see identity rule below). One task ≈ one commit unless tasks are trivially linked.

Definition of done for a milestone = every task checked AND the milestone's exit criteria in `ROADMAP.md` demonstrably pass.

---

## House rules (hard)

- **No code comments.** Rust source carries zero comments. Names and structure do the explaining. (Docs live in `spec/` and Markdown, not in `.rs` files.)
- **Commit identity:** author every commit as `AutismLLM <126010501+AutismLLM@users.noreply.github.com>`. Never as Claude. No Co-Authored-By trailer.
- **No slop.** Rule bodies and docs: no filler, no hedging, no invented clippy lints. Every `Do`/`Don't` must be real, compiling Rust. Every `detect.clippy` must name a lint that exists.
- **Verify, don't assert.** "It should work" is not done. Run it.
- **Ask before outward or irreversible actions** (publishing a skill, deploying the server, pushing). Local build/test/commit is fine to do autonomously.

---

## Map

```
wieland/
├── CLAUDE.md        you are here — the contract
├── README.md        human entry point
├── ROADMAP.md       milestones M0–M6 with exit criteria
├── TASKS.md         the granular, checkbox task list — your worklist
├── PLAN.md          sequencing rationale + the Fosite ruling that shaped it
├── rules/           THE CORPUS (Rust rules at the top level, `typescript/`, `go/`, `elixir/` per pack, `typescript/pixi/` per module)
├── spec/            the design contract — READ FIRST
│   ├── ARCHITECTURE.md   the one idea, tiers, data flow
│   ├── ENFORCEMENT.md    gate vs advise vs judge; why the prompt stays slim
│   ├── MERGE-PLAN.md     how vendor/ becomes rules/ (Fosite-corrected build order)
│   ├── schema/          rule.schema.yaml + EXAMPLE.rule.md
│   ├── taxonomy/        categories.yaml (the 26-category namespace)
│   ├── export/          COMPILE.md (compiler + target specs)
│   ├── mcp/             SPEC.md (wieland-forge)
│   ├── hooks/           SPEC.md (enforcement)
│   ├── research/        SPEC.md (HTTPS endpoint)
│   └── sources/         PROVENANCE.md (license + id mapping)
├── vendor/          raw merge inputs: rust-skills/ (265 rules), rust-guidelines/ (MS)
└── crates/          the Rust workspace (the app)
    ├── wieland-core/    lib: rule model, corpus load, validate
    ├── wieland-cli/     bin `wieland`: validate | compile | gate | check-examples
    └── wieland-mcp/     bin `wieland-mcp`: stdio MCP server + HTTP (`src/http.rs`)
```

Canonical paths: corpus root = `rules/`; compiled output = `dist/` (gitignored until we decide to commit exports); schema = `spec/schema/rule.schema.yaml`.

---

## Current state (update this line as milestones close)

**M6 complete — all milestones done.** `wieland-mcp` now serves a second door: a `tiny_http` HTTP layer (`src/http.rs`) sharing the same `Arc<Corpus>`. `wieland-mcp http [addr]` (default 127.0.0.1:8787) or set `WIELAND_HTTP` to run it beside the stdio MCP server in one process. Routes (GET): `/version` (corpus_sha + `corpus_tag`), `/categories.json`, `/bundle/core.txt` (live-rendered L0), `/rules/{id}` (raw md, 404 on miss). Plain HTTP; TLS at a reverse proxy. Release discipline: `corpus_tag = wieland-corpus-<sha12>`, git-tagged, reproducible via `checkout + compile --all --check`. 4 route tests (30 total). Speculative emitters stay unbuilt (constraint 8).

**Project state: M0–M6 all complete.** Corpus = 311 rules (rust-skills + Microsoft guidelines). One binary `wieland` (validate | compile | gate | check-examples) + one binary `wieland-mcp` (stdio MCP + HTTP). `ci/check.sh` (fmt+clippy+test+validate+drift+dogfood-gate+gate-integration) is the green gate.

**Post-M6 (2026-07-13):** Extracted to this standalone repo via `git subtree split` (which remotes are private and which are public: "Remotes and histories" below); work happens here now, not the monorepo. Changes since M6:
- **L0 filled to 10 always-on rules** (~4k tok): ownership (`own-borrow-over-clone`, `own-slice-over-vec`), errors (`err-result-over-panic`, `err-no-unwrap-prod`, `err-question-mark`), types (`type-newtype-validated`, `type-enum-states`, `type-option-nullable`), async (`async-no-lock-await`, `async-clone-before-await`). Budget raised 2k→5k (constraint 6). `err-no-unwrap-prod` is both L0 and in the deny-set.
- **Enforcement posture = graduated strictness** (strong foundation, relaxed periphery): 6 deny/gate rules → 11 clippy lints hard-block; the other 305 advise; hooks don't block. Validated end-to-end against throwaway crates and baked into CI as `ci/fixtures/gate-{bad,good}`.
- **Honesty:** `enforceability: gate` now requires a real `detect.clippy` lint (the gate never runs `ast_query`); `serde-deny-unknown-fields` downgraded `gate→check`, `tier 2→1`. No rule claims enforcement it can't deliver.
- **`wieland check-examples`** compile-checks every Do/Good ```rust block (heavy; in `ci/check-examples.sh`, not the fast path). Corpus is compile-clean: 275 clean / 5 fragments / 0 suspect across 280 blocks (it found + we fixed rustdoc hidden-line leaks in 3 rules).
- Release tag `wieland-corpus-90377841a0af`.

**Hooks shipped (2026-07-17):** `spec/hooks/SPEC.md` went concept → shipped. `wieland hook` = Claude Code PostToolUse adapter (JSON on stdin — `CLAUDE_FILE_PATHS` is empty in some harnesses; `.rs` filter; walks up to the enclosing `Cargo.toml`; runs the gate scoped to the edited file via the new `gate --file <paths>` scope; exit 2 blocks with rule-mapped violations; infra failures warn + exit 0, never block). `wieland install` copies the corpus to `~/.wieland/rules`; `rules_dir()` resolution is now `WIELAND_RULES` → `./rules` → `~/.wieland/rules`, so the binary works from any project. Validated live against Claude Code on a real Rust project (block + pass both observed).

**M7 TypeScript pack (2026-11-13):** `rules/typescript/` = 20 rules (9 gate, 5 check, 6 judge), own taxonomy `spec/taxonomy/categories-typescript.yaml`. Schema gained `language` (rust|typescript|go), `ts_version`/`go_version`, `detect.oxlint`/`tsconfig`/`golangci`; per-language gate honesty in `validate.rs`. `compile --all` renders every pack (`dist/typescript/…`: core, all, skill `wieland-typescript`, `oxlintrc.json` with all categories off, rulemap); Rust artifacts byte-identical. `wieland gate` picks the language by nearest manifest; TypeScript path = required flags via `tsc --showConfig` + `tsc --noEmit` + oxlint type-aware (pinned in `tools/typescript`, installed to `~/.wieland/tools/typescript`, found via `OXLINT_TSGOLINT_PATH`). `wieland hook` gates `.ts/.tsx/.mts/.cts`, blocking only on the edited file. `check-detectors` and `check-examples --pack typescript` run in `ci/check.sh`. Patch-notes skills live in `skills/` (public text; local notes in `~/.wieland/local/skills/`).

**M8 Go pack (2026-11-13):** `rules/go/` = 20 rules (10 gate, 5 check, 5 judge), taxonomy `categories-go.yaml`, plan `spec/GO-STACK.md`. Detector = golangci-lint v2.15.0 pinned (`go install` into `~/.wieland/tools/go/bin` by `ci/install.sh`). `dist/go/` = core, all, skill `wieland-go`, `golangci.yml` (`default: none`, `uniq-by-line: false`, errcheck excludes only `(io.ReadCloser).Close`), rulemap. Gate/hook pick Go by `go.mod`; a finding blocks when its linter belongs to a gate+deny rule, else advice. `check-detectors` compares golangci-lint's enabled set with the corpus; `check-examples --pack go` vets every Do block. Next: M9 agent adapters, M10 public release.

**M11 Elixir pack (2026-12-18):** `rules/elixir/` = 24 rules (13 gate, 5 check, 6 judge), taxonomy `categories-elixir.yaml`, plan `spec/ELIXIR-STACK.md`. Toolchain: Erlang/OTP 29.2 + Elixir 1.20.5 prebuilt from builds.hex.pm in `/opt/elixir-toolchain`, linked into `/usr/local/bin`. Two blocking layers in `gate_elixir.rs`: `mix compile --warnings-as-errors` (diagnostics parsed from output, exit code not trusted; reported as `[elixir compiler]`, includes 1.20 type warnings) + pinned Credo 1.7.19 escript (`tools/elixir/`, built by `ci/install.sh` into `~/.wieland/tools/elixir/credo`) with the allow-list `dist/elixir/deny-set/credo.exs`; three custom checks in the escript (`Wieland.Credo.NoUnsafeBinaryToTerm|NoCodeEval|NoBareSpawn`). Credo ignores unknown check names with a stderr line, so `check-detectors` reads stderr and also fails on any leaked default check. Gate/hook pick Elixir by `mix.exs`, hook gates `.ex/.exs`; the gate passes `ELIXIR_ERL_OPTIONS=+fnu`.

**M12 PixiJS module (2026-12-23):** first library module inside a pack. `rules/typescript/pixi/` = 35 rules (9 gate, 11 check, 15 judge), frontmatter `module: pixi`, category `pixi`, plan `spec/PIXI-MODULE.md`. `Pack { language, module }` in `rule.rs` replaces the bare language wherever packs are loaded, rendered or installed. Detectors = `tools/pixi/wieland-pixi.js` (oxlint JS plugin, embedded with `include_str!`, written next to the config per run) + `typescript/no-deprecated`. The gate loads the module when the nearest `package.json` lists `pixi.js` ≥ 8, `@pixi/3d` or `@pixi/sound` ≥ 6. `dist/typescript/pixi/deny-set/oxlintrc.json` extends the TypeScript config and works on its own. `check-examples --pack pixi` type-checks the Do blocks against real packages (`tools/pixi/package.json`, installed by `ci/check.sh`) and requires each Don't block to be reported by its own detector.

**Remotes and histories (2026-11-13):** `dev` (AutismLLM/Wieland-dev, private) carries the full development history; push `main` there. `origin` (AutismLLM/Wieland) and `beemindapp` (Beemindapp/Wieland) are public and carry snapshot commits only, starting from one clean commit. Never push `main` to them. **Push only with `ci/push.sh "<public snapshot message>"`**: it pushes `main` to `dev`, then runs `ci/publish-public.sh beemindapp,origin`, which adds one commit with HEAD's tree on top of the public `main` and pushes it to both, and finally checks that `dev`, `beemindapp` and `origin` all carry HEAD's tree, so the three never drift. The publish refuses when the two public repos point at different commits, and when HEAD matches the private-name pattern (`~/.wieland/local/private-pattern`, outside the repo because it names private projects; `WIELAND_PRIVATE_PATTERN` overrides). Keep private project names and machine paths out of tracked files.

**M9 wiring (2026-12-18):** global pre-commit live for every repo on this machine (`~/.config/git/hooks/dispatch` → `~/.wieland/hooks/pre-commit` → `gate --staged --fail-open`); per repo `git config wieland.precommit block|advise|off`, unset = block under ~/projects (the three busiest repos advise, two third-party clones off; temp repos elsewhere skipped). Per edit the hook does work proportional to the edit (TS: oxlint --type-check on the file, no project-wide tsc; Go: edited packages; every tool in a 2G/90 s systemd scope); the whole-program type check runs at commit (tsc --incremental, cache in ~/.cache/wieland); 180 s / 4 GB systemd scope; tool failures never block, they log to `~/.wieland/infra.log`. Codex hook in `~/.codex/hooks.json` trusted and verified live (a changed hook needs re-trust in the `codex` TUI). `~/.wieland/skip` lists paths the edit hook never gates (one ~1M-line TypeScript monorepo, Wieland's own `*-bad` fixtures). Cursor/Gemini CLI not used; Antigravity and standalone Pi later (TASKS M9.9).

**Project checks (2026-11-13):** a `wieland.yaml` in any directory above an edited file lists extra commands (`name`, `run`, `extensions`, `paths`); the hook runs the matching ones and a failure blocks as `[project:<name>]`; `gate --all` runs all, `gate --staged` the matching ones (`crates/wieland-core/src/project.rs`, `crates/wieland-cli/src/project_checks.rs`, fixtures `ci/fixtures/project-{bad,good}`).


## Time and estimates

Any duration you state comes from the `timeplan` skill, never from intuition. No number without a run:

```bash
T=~/.claude/skills/timeplan/timeplan.py
python3 $T estimate -m opus --out 20000 --tools "bash:6 read:20 edit:5"
python3 $T schedule plan.json --start 15:00
```

Two clocks, always labelled: agent time with its measured range, and the same work done by a person. When a job
ends, `python3 $T done <id> 12m`, so the next estimate is better. `python3 $T review` shows estimates against what
really happened, and `python3 $T learn "<one sentence>"` records a lesson the next planner reads.
