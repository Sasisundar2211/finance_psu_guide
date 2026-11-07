#!/usr/bin/env bash
# Regression test (2026-11-07): post_acceptance.sh must hash SERVED BYTES from a file, never "$(curl …)".
# Command substitution strips trailing newlines, so a byte-identical file hashed that way never matches git.
#   bash tools/release/tests/test_post_acceptance_hashing.sh [path/to/post_acceptance.sh]
set -euo pipefail
PA=${1:-$(cd "$(dirname "$0")/.." && pwd)/d55-release/post_acceptance.sh}
f=0; pass() { echo "PASS $*"; }; fail() { f=$((f+1)); echo "FAIL $*"; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
printf 'export const x = 1;\n' > "$tmp/a.js"                       # ends in a newline, like every source file
file_hash=$(shasum -a 256 "$tmp/a.js" | cut -c1-64)
subst_hash=$(printf '%s' "$(cat "$tmp/a.js")" | shasum -a 256 | cut -c1-64)
[ "$file_hash" != "$subst_hash" ] && pass "failure mode reproduced: command substitution changes the hash" || fail "could not reproduce the failure mode"
block=$(awk '/^if .*RELEASE.*D61/{f=1} f{print} f&&/^fi$/{exit}' "$PA")   # the D61 block, whatever releases share it
[ -n "$block" ] && pass "D61 block found" || fail "D61 block missing"
grep -qE 'curl [^|]*-o "\$js_file"' <<<"$block" && pass "served file is downloaded to a temporary file" || fail "served file is not downloaded to a file"
grep -qE 'shasum -a 256 "\$js_file"' <<<"$block" && pass "hash is taken from the file's bytes" || fail "hash is not taken from the file"
grep -qE 'printf .%s. "\$js" \| shasum|\$\(curl[^)]*\) *\| *shasum' <<<"$block" && fail "a substituted string is hashed" || pass "no substituted string is hashed"
grep -q 'curl -fLsS' <<<"$block" && pass "a failed fetch fails the check (curl -f)" || fail "fetch errors are not detected"
echo "summary: $f FAIL"; exit $f
