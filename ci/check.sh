#!/usr/bin/env bash
set -euo pipefail

export WIELAND_SKIP=/dev/null

cd "$(dirname "$0")/.."

echo "== cargo fmt --check =="
cargo fmt --check

echo "== cargo clippy -D warnings =="
cargo clippy --all-targets -- -D warnings

echo "== cargo test =="
cargo test --quiet

echo "== wieland validate rules =="
cargo run --quiet -p wieland-cli -- validate rules

echo "== wieland validate rules/typescript =="
cargo run --quiet -p wieland-cli -- validate rules/typescript

echo "== wieland validate rules/typescript/pixi =="
cargo run --quiet -p wieland-cli -- validate rules/typescript/pixi

echo "== wieland validate rules/go =="
cargo run --quiet -p wieland-cli -- validate rules/go

echo "== wieland validate rules/elixir =="
cargo run --quiet -p wieland-cli -- validate rules/elixir

echo "== wieland check-detectors (every detector exists in the pinned tools) =="
cargo run --quiet -p wieland-cli -- check-detectors rules

echo "== check-detectors self-test (a fake oxlint rule, compiler option and golangci linter must fail) =="
seed="target/ci-seed"
mkdir -p "$seed/rule/typescript" "$seed/option/typescript"
cp rules/typescript/*.md "$seed/rule/typescript/"
cp rules/typescript/*.md "$seed/option/typescript/"
sed -i 's|typescript/no-explicit-any|typescript/no-explicit-anything|' "$seed/rule/typescript/type-no-explicit-any.md"
sed -i 's|  tsconfig: \[erasableSyntaxOnly\]|  tsconfig: [erasableSyntaxOnlyy]|' "$seed/option/typescript/syn-erasable-only.md"
mkdir -p "$seed/linter/go"
cp rules/go/*.md "$seed/linter/go/"
sed -i 's|golangci: \[nilnil\]|golangci: [nilnill]|' "$seed/linter/go/err-no-nil-nil.md"
mkdir -p "$seed/credo/elixir"
cp rules/elixir/*.md "$seed/credo/elixir/"
sed -i 's|Credo.Check.Warning.UnsafeToAtom|Credo.Check.Warning.UnsafeToAtomm|' "$seed/credo/elixir/sec-no-unsafe-to-atom.md"
mkdir -p "$seed/module/typescript/pixi"
cp rules/typescript/pixi/*.md "$seed/module/typescript/pixi/"
sed -i 's|wieland-pixi/init-options|wieland-pixi/init-optionss|' "$seed/module/typescript/pixi/pixi-init-options.md"
for case in rule option linter credo module; do
    if cargo run --quiet -p wieland-cli -- check-detectors "$seed/$case" >/dev/null 2>&1; then
        echo "FAIL: check-detectors accepted a seeded fake $case"
        exit 1
    fi
    echo "ok: seeded fake $case rejected"
done

echo "== check-examples --pack typescript (every TypeScript Do block type-checks) =="
cargo run --quiet -p wieland-cli -- check-examples --pack typescript

echo "== check-examples --pack pixi (Do blocks type-check against the pinned packages, detectors agree with the examples) =="
if ! cmp -s tools/pixi/package-lock.json tools/pixi/node_modules/.wieland-lock; then
    (cd tools/pixi && npm ci --include=dev --no-audit --no-fund --loglevel=error)
    cp tools/pixi/package-lock.json tools/pixi/node_modules/.wieland-lock
fi
cargo run --quiet -p wieland-cli -- check-examples --pack pixi

echo "== check-examples --pack go (every Go Do block passes go vet) =="
cargo run --quiet -p wieland-cli -- check-examples --pack go

echo "== check-examples --pack elixir (every Elixir Do block compiles with --warnings-as-errors) =="
cargo run --quiet -p wieland-cli -- check-examples --pack elixir

echo "== wieland compile --all --check (drift gate) =="
if [ ! -d dist ]; then
    echo "dist/ absent (fresh clone): compiling it once, then checking"
    cargo run --quiet -p wieland-cli -- compile --all
fi
cargo run --quiet -p wieland-cli -- compile --all --check

echo "== wieland gate --all (dogfood: Wieland passes its own deny-set) =="
cargo run --quiet -p wieland-cli -- gate --all

echo "== gate integration (foundation blocks bad code, passes good) =="
cargo build --quiet -p wieland-cli
root="$(pwd)"
wieland="$root/target/debug/wieland"
rules="$root/rules"

bad_out="$(cd ci/fixtures/gate-bad && WIELAND_RULES="$rules" "$wieland" gate --all 2>&1)" && bad_ok=0 || bad_ok=1
if [ "$bad_ok" -ne 1 ]; then
    echo "FAIL: gate passed on the known-bad fixture"
    echo "$bad_out"
    exit 1
fi
for rid in anti-unwrap-abuse anti-lock-across-await lint-deny-correctness; do
    if ! grep -q "$rid" <<<"$bad_out"; then
        echo "FAIL: expected rule '$rid' in gate output for gate-bad"
        echo "$bad_out"
        exit 1
    fi
done
echo "ok: gate-bad blocked ($(grep -c 'fix:' <<<"$bad_out") violations, expected rules present)"

if ! (cd ci/fixtures/gate-good && WIELAND_RULES="$rules" "$wieland" gate --all); then
    echo "FAIL: gate flagged the known-good fixture"
    exit 1
fi
echo "ok: gate-good clean"

echo "== TypeScript gate integration =="
ts_bad="$(cd ci/fixtures/gate-ts-bad && WIELAND_RULES="$rules" "$wieland" gate --all 2>&1)" && ts_bad_ok=0 || ts_bad_ok=1
if [ "$ts_bad_ok" -ne 1 ]; then
    echo "FAIL: gate passed on gate-ts-bad"
    echo "$ts_bad"
    exit 1
fi
for rid in cfg-strict-compiler-flags cfg-no-ts-suppression type-no-non-null-assertion type-no-explicit-any type-exhaustive-switch async-no-floating-promise; do
    if ! grep -q "\[$rid\]" <<<"$ts_bad"; then
        echo "FAIL: expected rule '$rid' in gate output for gate-ts-bad"
        echo "$ts_bad"
        exit 1
    fi
done
echo "ok: gate-ts-bad blocked ($(grep -c 'fix:' <<<"$ts_bad") violations, expected rules present)"

ts_file="$(cd ci/fixtures/gate-ts-bad && WIELAND_RULES="$rules" "$wieland" gate --file src/bad.ts 2>&1)" || true
if ! grep -q "\[async-no-floating-promise\]" <<<"$ts_file"; then
    echo "FAIL: gate --file src/bad.ts did not report the floating promise"
    echo "$ts_file"
    exit 1
fi
echo "ok: gate-ts-bad --file scope reports the file's violations"

if ! (cd ci/fixtures/gate-ts-good && WIELAND_RULES="$rules" "$wieland" gate --all); then
    echo "FAIL: gate flagged gate-ts-good"
    exit 1
fi
echo "ok: gate-ts-good clean"

echo "== hook integration (Rust) =="
fixtures="$root/ci/fixtures"
rs_hook="$(printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$fixtures/gate-bad/src/lib.rs" | WIELAND_RULES="$rules" "$wieland" hook 2>&1)" && rs_rc=0 || rs_rc=$?
if [ "$rs_rc" -ne 2 ] || ! grep -q "\[anti-unwrap-abuse\]" <<<"$rs_hook"; then
    echo "FAIL: hook did not block gate-bad/src/lib.rs with exit 2 (got $rs_rc)"
    echo "$rs_hook"
    exit 1
fi
echo "ok: hook blocks gate-bad/src/lib.rs (exit 2)"
if ! printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$fixtures/gate-good/src/lib.rs" | WIELAND_RULES="$rules" "$wieland" hook; then
    echo "FAIL: hook blocked gate-good"
    exit 1
fi
echo "ok: hook passes gate-good/src/lib.rs"

echo "== hook integration (TypeScript) =="
fixtures="$root/ci/fixtures"
hook_out="$(printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$fixtures/gate-ts-bad/src/bad.ts" | WIELAND_RULES="$rules" "$wieland" hook 2>&1)" && hook_rc=0 || hook_rc=$?
if [ "$hook_rc" -ne 2 ] || ! grep -q "\[async-no-floating-promise\]" <<<"$hook_out"; then
    echo "FAIL: hook did not block gate-ts-bad with exit 2 (got $hook_rc)"
    echo "$hook_out"
    exit 1
fi
echo "ok: hook blocks gate-ts-bad/src/bad.ts (exit 2)"
typed_out="$(printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$fixtures/gate-ts-bad/src/typed.ts" | WIELAND_RULES="$rules" "$wieland" hook 2>&1)" && typed_rc=0 || typed_rc=$?
if [ "$typed_rc" -ne 2 ] || ! grep -q "\[tsc TS2345\]" <<<"$typed_out"; then
    echo "FAIL: hook did not block the type error in gate-ts-bad/src/typed.ts per file (got $typed_rc)"
    echo "$typed_out"
    exit 1
fi
echo "ok: hook blocks the edited file's own type error without a project-wide tsc"
if ! printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$fixtures/gate-ts-good/src/good.ts" | WIELAND_RULES="$rules" "$wieland" hook; then
    echo "FAIL: hook blocked gate-ts-good"
    exit 1
fi
echo "ok: hook passes gate-ts-good/src/good.ts"
two="$root/$seed/two-configs"
rm -rf "$two" && mkdir -p "$seed" && cp -r "$fixtures/gate-ts-two-configs" "$two"
sed 's/add(1, 2)/add(1, "2")/' "$two/tests/add.test.ts" >"$two/tests/wrong.test.ts"
edit_two_configs() {
    printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$two/$1" | WIELAND_RULES="$rules" "$wieland" hook 2>&1
}
for file in tests/add.test.ts scratch/loose.ts; do
    if ! two_out="$(edit_two_configs "$file")"; then
        echo "FAIL: hook blocked $file, which tsconfig.json does not include"
        echo "$two_out"
        exit 1
    fi
done
two_out="$(edit_two_configs tests/wrong.test.ts)" && two_rc=0 || two_rc=$?
if [ "$two_rc" -ne 2 ] || ! grep -q "wrong.test.ts:5: \[tsc TS2345\]" <<<"$two_out" || grep -q "TS2307\|TS2591" <<<"$two_out"; then
    echo "FAIL: a test file was not checked with its own config (got $two_rc)"
    echo "$two_out"
    exit 1
fi
echo "ok: hook checks a test file with the config that includes it"
mkdir -p "$seed/no-systemd"
printf '#!/bin/sh\necho "Failed to connect to bus" >&2\nexit 1\n' >"$seed/no-systemd/systemd-run"
chmod +x "$seed/no-systemd/systemd-run"
boxed="$(PATH="$root/$seed/no-systemd:$PATH" edit_two_configs tests/wrong.test.ts)" && boxed_rc=0 || boxed_rc=$?
if [ "$boxed_rc" -ne 2 ] || ! grep -q "TS2345" <<<"$boxed"; then
    echo "FAIL: a shell that cannot reach systemd gets no check (got $boxed_rc)"
    echo "$boxed"
    exit 1
fi
echo "ok: the hook checks in a shell that cannot reach systemd, too"
old="$root/$seed/old-lines"
rm -rf "$old" && cp -r "$two" "$old"
git -C "$old" init -q && git -C "$old" add . && git -C "$old" -c user.name=ci -c user.email=ci@localhost -c core.hooksPath=/dev/null commit -qm start
printf '\nexport const sum: string = add(1, 2);\n' >>"$old/tests/wrong.test.ts"
old_out="$(printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$old/tests/wrong.test.ts" | WIELAND_RULES="$rules" "$wieland" hook 2>&1)" && old_rc=0 || old_rc=$?
if [ "$old_rc" -ne 2 ] || ! grep -q "wrong.test.ts:5: .*(this line is unchanged since the last commit)" <<<"$old_out" || ! grep "wrong.test.ts:8: " <<<"$old_out" | grep -qv "unchanged"; then
    echo "FAIL: old and new faults are not told apart (got $old_rc)"
    echo "$old_out"
    exit 1
fi
echo "ok: a fault on a line the edit did not touch is marked"

echo "== PixiJS module: gate and hook integration =="
pixi_bad="$(cd ci/fixtures/gate-pixi-bad && WIELAND_RULES="$rules" "$wieland" gate --all 2>&1)" && pixi_bad_ok=0 || pixi_bad_ok=1
if [ "$pixi_bad_ok" -ne 1 ]; then
    echo "FAIL: gate passed on gate-pixi-bad"
    echo "$pixi_bad"
    exit 1
fi
for rule in rules/typescript/pixi/*.md; do
    rid="$(basename "$rule" .md)"
    if grep -q '^enforceability: gate' "$rule"; then
        expected="src/scene.ts:[0-9]*: \[$rid\]"
    elif grep -q '^enforceability: check' "$rule"; then
        expected="src/scene.ts:[0-9]*: advice \[$rid\]"
    else
        continue
    fi
    if ! grep -q "$expected" <<<"$pixi_bad"; then
        echo "FAIL: expected '$expected' in gate output for gate-pixi-bad"
        echo "$pixi_bad"
        exit 1
    fi
done
if grep '^[^ ].*: \[' <<<"$pixi_bad" | grep -qv '\[pixi-'; then
    echo "FAIL: gate-pixi-bad is blocked by something other than the module"
    echo "$pixi_bad"
    exit 1
fi
for expected in "src/menu.ts:9: \\[pixi-listener-needs-event-mode\\]" "src/menu.ts:22: \\[pixi-shape-then-style\\]" "src/menu.ts:27: advice \\[pixi-no-global-mipmaps\\]" "src/menu.ts:28: advice \\[pixi-toon-highlight-off\\]" "src/menu.ts:29: advice \\[pixi-toon-highlight-off\\]" "src/lights.ts:"{4,5,14}": advice \\[pixi-hide-a-dark-light\\]" "src/masks.ts:"{4,5,6,7}": advice \\[pixi-only-a-sprite-masks-softly\\]" "src/masks.ts:12: \\[pixi-sprite-needs-a-texture\\]" "src/masks.ts:"{16,17,18,19}": \\[pixi-no-backward-gradient\\]"; do
    if ! grep -q "$expected" <<<"$pixi_bad"; then
        echo "FAIL: expected '$expected' in gate output for gate-pixi-bad"
        echo "$pixi_bad"
        exit 1
    fi
done
if grep -q 'src/menu.ts:7:' <<<"$pixi_bad"; then
    echo "FAIL: a listener with its own eventMode was reported"
    exit 1
fi
echo "ok: gate-pixi-bad reports every detectable rule of the module, blocking and advice"
pixi_good="$(cd ci/fixtures/gate-pixi-good && WIELAND_RULES="$rules" "$wieland" gate --all 2>&1)" && pixi_good_ok=1 || pixi_good_ok=0
if [ "$pixi_good_ok" -ne 1 ] || grep -q '\[pixi-' <<<"$pixi_good"; then
    echo "FAIL: the module reported something in gate-pixi-good"
    echo "$pixi_good"
    exit 1
fi
echo "ok: gate-pixi-good clean, no advice either (false-alarm cases included)"
rm -rf "$seed/no-pixi" "$seed/pixi-7"
cp -r ci/fixtures/gate-pixi-bad "$seed/no-pixi"
cp -r ci/fixtures/gate-pixi-bad "$seed/pixi-7"
printf '{ "name": "no-pixi", "private": true }\n' >"$seed/no-pixi/package.json"
printf '{ "name": "pixi-7", "private": true, "dependencies": { "pixi.js": "^7.4.2" } }\n' >"$seed/pixi-7/package.json"
for project in no-pixi pixi-7; do
    if ! quiet="$(printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$root/$seed/$project/src/scene.ts" | WIELAND_RULES="$rules" "$wieland" hook 2>&1)" || [ -n "$quiet" ]; then
        echo "FAIL: the module reached a project that does not use PixiJS 8 ($project)"
        echo "$quiet"
        exit 1
    fi
done
echo "ok: a project without PixiJS, or with PixiJS 7, hears nothing"
rm -rf "$seed/lender" "$seed/borrower"
mkdir -p "$seed/lender/node_modules"
cp ci/fixtures/gate-pixi-bad/package.json "$seed/lender/"
cp -r ci/fixtures/gate-pixi-bad "$seed/borrower"
printf '{ "name": "borrower", "private": true }\n' >"$seed/borrower/package.json"
ln -s ../lender/node_modules "$seed/borrower/node_modules"
borrower="$(printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$root/$seed/borrower/src/scene.ts" | WIELAND_RULES="$rules" "$wieland" hook 2>&1)" && borrower_rc=0 || borrower_rc=$?
if [ "$borrower_rc" -ne 2 ] || ! grep -q "\[pixi-init-options\]" <<<"$borrower" || ! grep -q "\[pixi-hide-a-dark-light\]" <<<"$borrower"; then
    echo "FAIL: the module stays off in a folder that borrows its packages through a link (got $borrower_rc)"
    echo "$borrower"
    exit 1
fi
echo "ok: a folder that borrows its packages through a link gets the module"
rm -rf "$seed/pixi-2d" "$seed/pixi-newer"
cp -r ci/fixtures/gate-pixi-bad "$seed/pixi-2d"
cp -r ci/fixtures/gate-pixi-bad "$seed/pixi-newer"
printf '{ "name": "pixi-2d", "private": true, "dependencies": { "pixi.js": "^8.24.0" } }\n' >"$seed/pixi-2d/package.json"
for package in @pixi/3d pixi.js; do
    mkdir -p "$seed/pixi-newer/node_modules/$package"
    printf '{ "name": "%s", "version": "99.0.0" }\n' "$package" >"$seed/pixi-newer/node_modules/$package/package.json"
done
bug_rules="$(grep -l '^checked_up_to:' rules/typescript/pixi/*.md | xargs -n1 basename -s .md)"
for project in pixi-2d pixi-newer; do
    printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$root/$seed/$project/src/scene.ts" | WIELAND_RULES="$rules" "$wieland" hook >"$seed/$project.out" 2>&1 || true
done
for rid in $bug_rules; do
    package="$(sed -n 's/^package: "\(.*\)"$/\1/p' "rules/typescript/pixi/$rid.md")"
    if { [ "$package" != pixi.js ] && grep -q "$rid" "$seed/pixi-2d.out"; } || ! grep -q '\[pixi-listener-needs-event-mode\]' "$seed/pixi-2d.out"; then
        echo "FAIL: $rid is about $package and must stay silent, and only it, where that package is not listed"
        cat "$seed/pixi-2d.out"
        exit 1
    fi
    if ! grep -q "advice \[$rid\] .*(not checked on $package 99.0.0)" "$seed/pixi-newer.out"; then
        echo "FAIL: $rid does not say that it was not checked on the installed version"
        cat "$seed/pixi-newer.out"
        exit 1
    fi
done
echo "ok: rules about an open bug ($(wc -w <<<"$bug_rules")) follow the package and its installed version"
pixi_hook="$(printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$fixtures/gate-pixi-bad/src/scene.ts" | WIELAND_RULES="$rules" "$wieland" hook 2>&1)" && pixi_rc=0 || pixi_rc=$?
if [ "$pixi_rc" -ne 2 ] || ! grep -q "\[pixi-listener-needs-event-mode\]" <<<"$pixi_hook"; then
    echo "FAIL: hook did not block gate-pixi-bad with exit 2 (got $pixi_rc)"
    echo "$pixi_hook"
    exit 1
fi
echo "ok: hook blocks gate-pixi-bad/src/scene.ts (exit 2)"
for file in scene no-false-alarms not-pixi; do
    if ! quiet="$(printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$fixtures/gate-pixi-good/src/$file.ts" | WIELAND_RULES="$rules" "$wieland" hook 2>&1)" || [ -n "$quiet" ]; then
        echo "FAIL: hook reported gate-pixi-good/src/$file.ts"
        echo "$quiet"
        exit 1
    fi
done
echo "ok: hook is silent on gate-pixi-good"
pixi_dist="$(cd ci/fixtures/gate-pixi-bad && OXLINT_TSGOLINT_PATH="$HOME/.wieland/tools/typescript/node_modules/.bin/tsgolint" "$HOME/.wieland/tools/typescript/node_modules/.bin/oxlint" --type-aware -c "$root/dist/typescript/pixi/deny-set/oxlintrc.json" --format json src/scene.ts || true)"
if ! python3 -c 'import json,sys; d=json.loads(sys.argv[1]); assert d["number_of_rules"] > 20 and any(x["code"] == "wieland-pixi(init-options)" for x in d["diagnostics"])' "$pixi_dist"; then
    echo "FAIL: dist/typescript/pixi/deny-set/oxlintrc.json does not work on its own"
    echo "$pixi_dist"
    exit 1
fi
echo "ok: the compiled config works on its own and includes the TypeScript rules"

echo "== Go gate and hook integration =="
go_bad="$(cd ci/fixtures/gate-go-bad && WIELAND_RULES="$rules" "$wieland" gate --all 2>&1)" && go_bad_ok=0 || go_bad_ok=1
if [ "$go_bad_ok" -ne 1 ]; then
    echo "FAIL: gate passed on gate-go-bad"
    echo "$go_bad"
    exit 1
fi
for rid in err-check-every-error err-no-nil-after-check err-wrap-with-w type-checked-type-assertion res-close-http-body ctx-request-with-context; do
    if ! grep -q "\[$rid\]" <<<"$go_bad"; then
        echo "FAIL: expected rule '$rid' in gate output for gate-go-bad"
        echo "$go_bad"
        exit 1
    fi
done
echo "ok: gate-go-bad blocked ($(grep -c 'fix:' <<<"$go_bad") violations, expected rules present)"
if ! (cd ci/fixtures/gate-go-good && WIELAND_RULES="$rules" "$wieland" gate --all); then
    echo "FAIL: gate flagged gate-go-good"
    exit 1
fi
echo "ok: gate-go-good clean"
hook_out="$(printf '{"tool_name":"Write","tool_input":{"file_path":"%s"}}' "$fixtures/gate-go-bad/bad.go" | WIELAND_RULES="$rules" "$wieland" hook 2>&1)" && hook_rc=0 || hook_rc=$?
if [ "$hook_rc" -ne 2 ] || ! grep -q "\[err-check-every-error\]" <<<"$hook_out"; then
    echo "FAIL: hook did not block gate-go-bad with exit 2 (got $hook_rc)"
    echo "$hook_out"
    exit 1
fi
echo "ok: hook blocks gate-go-bad/bad.go (exit 2)"
if ! printf '{"tool_name":"Write","tool_input":{"file_path":"%s"}}' "$fixtures/gate-go-good/good.go" | WIELAND_RULES="$rules" "$wieland" hook; then
    echo "FAIL: hook blocked gate-go-good"
    exit 1
fi
echo "ok: hook passes gate-go-good/good.go"

echo "== Go simulation template (templates/go-simulation on ci/fixtures/go-simulation) =="
sim_project="$root/$seed/go-simulation"
rm -rf "$sim_project"
cp -r ci/fixtures/go-simulation "$sim_project"
cp -r templates/go-simulation/. "$sim_project/"
sim_hook() {
    printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$sim_project/$1" | WIELAND_RULES="$rules" "$wieland" hook 2>&1
}
sim_out="$(sim_hook sim/rounds/rounds.go)" && sim_rc=0 || sim_rc=$?
for expected in "'math/rand/v2' is not allowed" "'time' is not allowed" "'example.com/app/api' is not allowed" "19:2: ruleguard: map order" "23:24: ruleguard: map order" "24:2: ruleguard: goroutines" "25:13: use of .float64" "26:2: ruleguard: floating point" "27:2: ruleguard: played is a package variable" "28:2: ruleguard: select"; do
    if [ "$sim_rc" -ne 2 ] || ! grep -q "$expected" <<<"$sim_out"; then
        echo "FAIL: the simulation template did not report '$expected' (exit $sim_rc)"
        echo "$sim_out"
        exit 1
    fi
done
echo "ok: hook blocks sim/rounds/rounds.go with every planted mistake"
for file in sim/totals/totals.go api/api.go lint/rules/sim.go; do
    if ! quiet="$(sim_hook "$file")" || [ -n "$quiet" ]; then
        echo "FAIL: the simulation template reported $file"
        echo "$quiet"
        exit 1
    fi
done
echo "ok: a repeatable simulation, a package outside sim/ and the rule file itself pass in silence"
web_out="$(sim_hook web/web.go)" && web_rc=0 || web_rc=$?
if [ "$web_rc" -ne 2 ] || ! grep -q "G112" <<<"$web_out" || ! grep -q "G114" <<<"$web_out"; then
    echo "FAIL: the template did not report the missing server timeouts (exit $web_rc)"
    echo "$web_out"
    exit 1
fi
echo "ok: a server without timeouts is blocked"
rm -r "$sim_project/sim/rounds" "$sim_project/web"
if ! rules_out="$(cd "$sim_project/lint/rules" && WIELAND_RULES="$rules" "$wieland" gate --all 2>&1)"; then
    echo "FAIL: the gate cannot check the template's own rules module, so a commit with it would go unchecked"
    echo "$rules_out"
    exit 1
fi
echo "ok: the gate can check the template's rules module"
echo 'func broken(' >>"$sim_project/lint/rules/sim.go"
if broken_out="$(sim_hook sim/totals/totals.go)" || ! grep -q "the check could not run" <<<"$broken_out"; then
    echo "FAIL: a broken rule file went unnoticed"
    echo "$broken_out"
    exit 1
fi
echo "ok: a broken rule file is reported instead of being answered from the cache"

echo "== glTF model template (templates/gltf-models) =="
if ! models_out="$(node --test ci/fixtures/gltf-models/check-models.test.mjs 2>&1)"; then
    echo "FAIL: the model check"
    echo "$models_out"
    exit 1
fi
echo "ok: $(sed -n 's/^# pass //p;s/^ℹ pass //p' <<<"$models_out") tests of the model check pass"

echo "== Elixir gate and hook integration =="
ex_bad="$(cd ci/fixtures/gate-elixir-bad && WIELAND_RULES="$rules" "$wieland" gate --all 2>&1)" && ex_bad_ok=0 || ex_bad_ok=1
if [ "$ex_bad_ok" -ne 1 ]; then
    echo "FAIL: gate passed on gate-elixir-bad"
    echo "$ex_bad"
    exit 1
fi
for rid in "elixir compiler" sec-no-unsafe-to-atom sec-no-unsafe-exec cfg-no-compile-time-env cfg-no-mix-env-in-runtime err-no-raise-inside-rescue data-no-unused-operation anti-no-dbg-or-inspect sec-safe-binary-to-term sec-no-code-eval otp-no-bare-spawn; do
    if ! grep -q "\[$rid\]" <<<"$ex_bad"; then
        echo "FAIL: expected '$rid' in gate output for gate-elixir-bad"
        echo "$ex_bad"
        exit 1
    fi
done
echo "ok: gate-elixir-bad blocked by both layers ($(grep -c '\[' <<<"$ex_bad") findings, expected rules present)"
if ! (cd ci/fixtures/gate-elixir-good && WIELAND_RULES="$rules" "$wieland" gate --all); then
    echo "FAIL: gate flagged gate-elixir-good"
    exit 1
fi
echo "ok: gate-elixir-good clean"
hook_out="$(printf '{"tool_name":"Write","tool_input":{"file_path":"%s"}}' "$fixtures/gate-elixir-bad/lib/bad.ex" | WIELAND_RULES="$rules" "$wieland" hook 2>&1)" && hook_rc=0 || hook_rc=$?
if [ "$hook_rc" -ne 2 ] || ! grep -q "\[sec-no-unsafe-to-atom\]" <<<"$hook_out" || ! grep -q "\[elixir compiler\]" <<<"$hook_out"; then
    echo "FAIL: hook did not block gate-elixir-bad with exit 2 and both layers (got $hook_rc)"
    echo "$hook_out"
    exit 1
fi
echo "ok: hook blocks gate-elixir-bad/lib/bad.ex (exit 2, both layers)"
if ! printf '{"tool_name":"Write","tool_input":{"file_path":"%s"}}' "$fixtures/gate-elixir-good/lib/good.ex" | WIELAND_RULES="$rules" "$wieland" hook; then
    echo "FAIL: hook blocked gate-elixir-good"
    exit 1
fi
echo "ok: hook passes gate-elixir-good/lib/good.ex"
cursor_ex="$(printf '{"tool_name":"Write","tool_input":"{\\"file_path\\":\\"%s\\"}"}' "$fixtures/gate-elixir-bad/lib/bad.ex" | WIELAND_RULES="$rules" "$wieland" hook --agent cursor)"
if ! python3 -c 'import json,sys; d=json.loads(sys.argv[1]); assert "[sec-no-code-eval]" in d["additional_context"]' "$cursor_ex"; then
    echo "FAIL: cursor adapter did not return the Elixir finding"
    echo "$cursor_ex"
    exit 1
fi
echo "ok: cursor adapter on Elixir -> additional_context"

echo "== Elixir module boundaries (Wieland.Credo.ModuleBoundaries) =="
credo_bin="$HOME/.wieland/tools/elixir/credo"
bounds="$(cd ci/fixtures/elixir-boundaries && LANG=C.UTF-8 "$credo_bin" --config-file .credo-boundaries.exs --strict --format flycheck 2>&1)" || true
expected="adapters/lib/llm/openai.ex:5 adapters/lib/llm/openai.ex:6 kernel/lib/agent.ex:3 kernel/lib/agent.ex:6 kernel/lib/envelope.ex:2 kernel/lib/envelope.ex:4 kernel/lib/envelope_codec.ex:2 kernel/lib/runner.ex:2 kernel/lib/runner_pool.ex:6 kernel/lib/runner_pool.ex:8 kernel/lib/unit.ex:2"
got="$(grep -oE '^[a-z_/]+\.ex:[0-9]+' <<<"$bounds" | LC_ALL=C sort | tr '\n' ' ' | sed 's/ $//')"
if [ "$got" != "$expected" ]; then
    echo "FAIL: boundary findings differ"
    echo "expected: $expected"
    echo "got:      $got"
    echo "$bounds"
    exit 1
fi
echo "ok: boundary fixture reports exactly the 11 planted violations (incl. alias as:, alias of alias)"
b_out="$(printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$fixtures/elixir-boundaries/kernel/lib/runner.ex" | WIELAND_RULES="$rules" "$wieland" hook 2>&1)" && b_rc=0 || b_rc=$?
if [ "$b_rc" -ne 2 ] || ! grep -q "runner.ex:2" <<<"$b_out" || grep -q "envelope.ex" <<<"$b_out"; then
    echo "FAIL: boundary project check did not block runner.ex on its own finding only (got $b_rc)"
    echo "$b_out"
    exit 1
fi
echo "ok: hook blocks runner.ex on its own boundary finding only"
if ! printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$fixtures/elixir-boundaries/adapters/lib/harness/codex.ex" | WIELAND_RULES="$rules" "$wieland" hook; then
    echo "FAIL: boundary project check blocked a clean adapter"
    exit 1
fi
echo "ok: hook passes a clean adapter"

echo "== several manifests in one folder (every language is still checked) =="
two="$root/$seed/two-manifests"
rm -rf "$two"
cp -r ci/fixtures/two-manifests "$two"
declare -A two_rules=([src/lib.rs]=anti-unwrap-abuse [web/show.ts]=type-no-explicit-any [cmd/drop.go]=err-check-every-error [lib/two_manifests.ex]=sec-no-unsafe-to-atom)
two_jobs=()
for file in "${!two_rules[@]}"; do
    (
        out="$(printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$two/$file" | WIELAND_RULES="$rules" "$wieland" hook 2>&1)" && rc=0 || rc=$?
        if [ "$rc" -ne 2 ] || ! grep -q "$file:[0-9]*: \[${two_rules[$file]}\]" <<<"$out"; then
            echo "FAIL: hook missed $file beside other manifests (exit $rc)"
            echo "$out"
            exit 1
        fi
    ) &
    two_jobs+=($!)
done
for job in "${two_jobs[@]}"; do wait "$job" || exit 1; done
echo "ok: hook blocks all four languages"
git -C "$two" init -q
git -C "$two" add -A
for mode in "--staged" "--file ${!two_rules[*]}" "--all"; do
    # shellcheck disable=SC2086
    two_out="$(cd "$two" && WIELAND_RULES="$rules" "$wieland" gate $mode 2>&1)" && two_rc=0 || two_rc=$?
    for file in "${!two_rules[@]}"; do
        if [ "$two_rc" -ne 1 ] || ! grep -q "$file:[0-9]*: \[${two_rules[$file]}\]" <<<"$two_out"; then
            echo "FAIL: gate $mode missed $file beside other manifests (exit $two_rc)"
            echo "$two_out"
            exit 1
        fi
    done
    echo "ok: gate ${mode%% *} reports all four languages"
done
printf 'package lost\n' >"$two/../lost.ex"
lost="$(printf '{"tool_name":"Edit","tool_input":{"file_path":"%s"}}' "$root/$seed/lost.ex" | WIELAND_RULES="$rules" "$wieland" hook 2>&1)" && lost_rc=0 || lost_rc=$?
if [ "$lost_rc" -ne 0 ] || ! grep -q "not checked: .*lost.ex: no mix.exs above it" <<<"$lost"; then
    echo "FAIL: a file without a manifest was skipped in silence (exit $lost_rc)"
    echo "$lost"
    exit 1
fi
rm "$root/$seed/lost.ex"
echo "ok: a file that no project covers is named on stderr"
sed -i 's/go 1.26/go nonsense/' "$two/go.mod"
if broken="$(cd "$two" && WIELAND_RULES="$rules" "$wieland" gate --staged --fail-open 2>&1)" || ! grep -q "\[anti-unwrap-abuse\]" <<<"$broken" || ! grep -q "gate: go in " <<<"$broken"; then
    echo "FAIL: one language's broken tool hid the findings of the others"
    echo "$broken"
    exit 1
fi
echo "ok: when one language cannot be checked, the others still block"

echo "== agent adapters (documented payloads per agent) =="
cursor_out="$(printf '{"tool_name":"Write","tool_input":"{\\"file_path\\":\\"%s\\"}"}' "$fixtures/gate-go-bad/bad.go" | WIELAND_RULES="$rules" "$wieland" hook --agent cursor)"
if ! python3 -c 'import json,sys; d=json.loads(sys.argv[1]); assert "[err-check-every-error]" in d["additional_context"]' "$cursor_out"; then
    echo "FAIL: cursor adapter did not return additional_context with the Go finding"
    echo "$cursor_out"
    exit 1
fi
echo "ok: cursor postToolUse -> additional_context"
codex_rc=0
python3 -c 'import json,sys; print(json.dumps({"tool_name":"apply_patch","cwd":sys.argv[1],"tool_input":{"command":"*** Begin Patch\n*** Update File: gate-ts-bad/src/bad.ts\n*** End Patch"}}))' "$fixtures" | WIELAND_RULES="$rules" "$wieland" hook --agent codex >/dev/null 2>&1 || codex_rc=$?
if [ "$codex_rc" -ne 2 ]; then
    echo "FAIL: codex adapter did not block an apply_patch to gate-ts-bad (got $codex_rc)"
    exit 1
fi
echo "ok: codex apply_patch -> exit 2"
gemini_out="$(printf '{"tool_name":"replace","tool_input":{"file_path":"%s"}}' "$fixtures/gate-bad/src/lib.rs" | WIELAND_RULES="$rules" "$wieland" hook --agent gemini)"
if ! python3 -c 'import json,sys; d=json.loads(sys.argv[1]); assert "[anti-unwrap-abuse]" in d["hookSpecificOutput"]["additionalContext"]' "$gemini_out"; then
    echo "FAIL: gemini adapter did not return additionalContext with the Rust finding"
    echo "$gemini_out"
    exit 1
fi
gemini_quiet="$(printf '{"tool_name":"write_file","tool_input":{"file_path":"/tmp/notes.md"}}' | "$wieland" hook --agent gemini)"
if [ "$gemini_quiet" != "{}" ]; then
    echo "FAIL: gemini adapter must print {} when there is nothing to report (got: $gemini_quiet)"
    exit 1
fi
echo "ok: gemini AfterTool -> additionalContext, {} when quiet"
pi_out="$(WIELAND_BIN="$wieland" WIELAND_RULES="$rules" node hooks/pi/stub-test.ts "$fixtures/gate-ts-bad/src/bad.ts")"
if ! python3 -c 'import json,sys; d=json.loads(sys.argv[1]); assert d["patch"]["isError"] is True and "[async-no-floating-promise]" in d["patch"]["content"][1]["text"]' "$pi_out"; then
    echo "FAIL: pi extension did not append the finding to the edit result"
    echo "$pi_out"
    exit 1
fi
echo "ok: pi tool_result extension appends findings"

echo "== project checks (wieland.yaml) =="
pc_out="$(printf '{"tool_name":"Write","tool_input":{"file_path":"%s"}}' "$fixtures/project-bad/src/note.md" | "$wieland" hook 2>&1)" && pc_rc=0 || pc_rc=$?
if [ "$pc_rc" -ne 2 ] || ! grep -q "\[project:no-forbidden\]" <<<"$pc_out"; then
    echo "FAIL: a failing project check did not block the edit (got $pc_rc)"
    echo "$pc_out"
    exit 1
fi
if ! printf '{"tool_name":"Write","tool_input":{"file_path":"%s"}}' "$fixtures/project-good/src/note.md" | "$wieland" hook; then
    echo "FAIL: a passing project check blocked the edit"
    exit 1
fi
echo "ok: project check blocks project-bad, passes project-good"
own="$(mktemp -d)"
trap 'rm -rf "$own"' EXIT
own_gate() { (cd "$own" && WIELAND_RULES="$rules" "$wieland" gate "$@" 2>&1); }
if own_out="$(own_gate --all)" || ! grep -q "no Cargo.toml" <<<"$own_out"; then
    echo "FAIL: gate --all in a folder with nothing to check has to say so"
    echo "$own_out"
    exit 1
fi
mkdir "$own/models"
printf 'x' >"$own/models/schön.bin"
printf 'checks:\n  - name: models\n    run: echo "got [$WIELAND_FILES]"; exit 1\n    extensions: [.bin]\n' >"$own/wieland.yaml"
git -C "$own" init -q
git -C "$own" add -A
for mode in --staged --all; do
    own_out="$(own_gate "$mode")" && own_rc=0 || own_rc=$?
    if [ "$own_rc" -ne 1 ] || ! grep -q "\[project:models\]" <<<"$own_out"; then
        echo "FAIL: gate $mode did not run a project check without any source file around (exit $own_rc)"
        echo "$own_out"
        exit 1
    fi
done
if ! grep -q "got \[models/schön.bin\]" <<<"$(own_gate --staged)"; then
    echo "FAIL: gate --staged did not hand the staged file to the project check"
    own_gate --staged || true
    exit 1
fi
sed -i 's/run: .*/run: "true"/' "$own/wieland.yaml"
if ! own_out="$(own_gate --all)" || ! grep -q "only project checks" <<<"$own_out" || ! own_gate --staged >/dev/null; then
    echo "FAIL: a passing project check without source files is not clean"
    echo "$own_out"
    exit 1
fi
echo "ok: project checks run for staged files of any kind and in a folder without a language manifest"

echo "== all checks passed =="
