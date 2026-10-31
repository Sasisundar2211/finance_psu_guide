#!/usr/bin/env bash
# PRODUCTION deploy of D50 (public and owner UX), adapted from 02_deploy_d52.sh. Application only: no migration exists in this release.
#
#   SHA=<full commit> WT=<worktree> PY=<python> bash 02_deploy_d50.sh            # all guards + build, deploys NOTHING
#   SHA=<full commit> WT=<worktree> PY=<python> bash 02_deploy_d50.sh --deploy   # same, then typed confirmation, then deploy
set -euo pipefail
TOOL=$(cd "$(dirname "$0")" && pwd)
source "$TOOL/lib_gates.sh"
SHA=${SHA:?set SHA to the full release commit}
WT=${WT:?set WT to a clean worktree of the release commit}
PY=${PY:?set PY to a python with psycopg}
D48_SHA=a13a1d01b50d4f5409af9c0aa6c0d66a3a293da7      # production before this release (Pages 08d33704)
ROLLBACK_ID=08d33704                                   # D48, the rollback target
DATA_API=https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech/neondb/rest/v1
EV=$(dirname "$TOOL")/logs-d50; mkdir -p "$EV"
die() { echo "REFUSED: $*" >&2; exit 1; }
step() { echo "[$(date +%H:%M:%S)] $*"; }

step "0 remote CI on $SHA"
ci=$(gh run list --repo Sasisundar2211/finance_psu_guide --commit "$SHA" --workflow serverless-ci --json conclusion,databaseId \
     --jq '[.[]|select(.conclusion=="success")|.databaseId]|first // empty') || die "gh run list failed"
[ -n "$ci" ] || die "no successful serverless-ci run on $SHA"
echo "   OK: serverless-ci success, run $ci"

step "1 clean worktree at $SHA, built on deployed D48"
cd "$WT" || die "worktree $WT missing"
[ "$(git rev-parse HEAD)" = "$SHA" ] || die "HEAD is not $SHA"
[ -z "$(git status --porcelain)" ] || die "worktree not clean"
git merge-base --is-ancestor "$D48_SHA" "$SHA" || die "$SHA does not descend from D48 ${D48_SHA:0:7}"
cd serverless

step "1b scope vs production D48 ${D48_SHA:0:7}"
g=$(git diff --name-only "$D48_SHA" "$SHA" -- .. | d50_paths_gate) || die "${g#REFUSED: }"; echo "   $g"
g=$(git diff -U0 "$D48_SHA" "$SHA" -- public/static/js/psu-auth.js | d50_auth_gate) || die "${g#REFUSED: }"; echo "   $g"
g=$(git diff -U0 "$D48_SHA" "$SHA" -- public/static/js/learn.js public/static/js/pages.js | d50_sensitive_lines_gate) || die "${g#REFUSED: }"; echo "   $g"
g=$(git diff -U0 "$D48_SHA" "$SHA" -- 'public/*.html' 'public/**/*.html' | d50_html_gate) || die "${g#REFUSED: }"; echo "   $g"

step "1c production ledger through the release's own neon_prod.py (READ ONLY): no migration in this release"
plan=$(cd scripts && "$PY" neon_prod.py --production plan 2>&1) || die "neon_prod plan: $plan"
grep -qE "applied: 20; pending: 0" <<<"$plan" || die "unexpected ledger: $(tail -2 <<<"$plan")"
echo "   OK: applied 20, pending 0"

step "1d release order: production must be D48"
deps=$(npx wrangler pages deployment list --project-name finance-psu-guide --environment production 2>/dev/null)
current=$(grep -m1 -E 'Production +│ main +│' <<<"$deps" | awk -F'│' '{gsub(/ /,"",$5); print $5}')
[ "$current" = "${D48_SHA:0:7}" ] || die "current production source is '$current', expected D48 ${D48_SHA:0:7}"
echo "   OK: production is D48 $current"

step "2 wrangler.toml unchanged from D48, RAZORPAY_ALLOW_LIVE false"
[ -z "$(git diff "$D48_SHA" "$SHA" -- wrangler.toml)" ] || die "wrangler.toml differs from D48"
toml=$(sed 's/#.*$//' wrangler.toml | sed -n '/^\[vars\]/,$p')
g=$(live_off_toml_gate "$toml") || die "${g#REFUSED: }"
echo "   $g"

step "3 production secrets (names only), plans"
names=$(npx wrangler pages secret list --project-name finance-psu-guide --env production 2>/dev/null | sed -n 's/^ *- \([A-Z0-9_]*\):.*/\1/p' | sort | tr '\n' ' ')
g=$(secret_names_gate "$names") || die "${g#REFUSED: }"
echo "   $g"
plans=$("$PY" -B "$TOOL/../d48-release/prod_plans_count.py" 2>&1 | tail -1)
g=$(no_plans_gate "$plans") || die "${g#REFUSED: }"
echo "   $g"

step "4 install, test, build with the production Data API URL, collection OFF"
npm ci --no-audit --no-fund >/dev/null 2>&1 || die "npm ci"
a=$(npm audit --omit=dev 2>&1 | tail -1); grep -q 'found 0 vulnerabilities' <<<"$a" || die "npm audit: $a"
LOG="$EV/vitest.txt"
NO_COLOR=1 FORCE_COLOR=0 npx vitest run > "$LOG" 2>&1 || { tail -20 "$LOG"; die "vitest"; }
grep -E "Tests +[0-9]+ passed" "$LOG" || die "vitest summary not found"
env -u PUBLIC_ANALYTICS_COLLECTION PUBLIC_NEON_DATA_API_URL="$DATA_API" npm run build >/dev/null || die "build"
node scripts/build-pages.mjs --check >/dev/null || die "pages check"
grep -qF "$DATA_API" public/static/js/config.js || die "config.js lacks the production Data API URL"
grep -qF '"analyticsCollection":false' public/static/js/config.js || die "config.js does not say analyticsCollection:false"
cmp -s public/_headers "$(git rev-parse --show-toplevel)/../d48/serverless/public/_headers" || die "_headers (CSP and all rules) differs from deployed D48"
grep -qE "unsafe-inline|unsafe-eval" public/_headers && die "CSP allows unsafe script or style"
grep -rqE "ep-twilight-voice|wandering-pine|cms-dev\.finance-psu-guide" public && die "development endpoint found in build output"
grep -rqE "rzp_(test|live)_[A-Za-z0-9]{6}|RAZORPAY_KEY_SECRET|npg_" public && die "secret-looking value in build output"
grep -q 'RECENTLY_VIEWED_ENABLED = false' public/static/js/ux.js || die "recently viewed must stay off until the client approves it"
grep -q 'DARK_MODE_ENABLED = false' public/static/js/ux.js || die "dark mode must stay hidden until the client approves it"
[ -s public/static/js/ux.js ] || die "ux.js missing"
git -C .. status --porcelain | grep -q . && die "build changed tracked files"
echo "   OK: built for production with collection off, _headers identical to D48"

step "5 current production deployment (rollback target)"
grep -m1 -E 'Production +│ main +│' <<<"$deps" | tee "$EV/rollback-target.txt" | cut -c1-90
grep -q "$ROLLBACK_ID" "$EV/rollback-target.txt" || die "rollback target is not $ROLLBACK_ID"

CMD="npx wrangler pages deploy public --project-name finance-psu-guide --branch main --commit-hash $SHA --commit-message release-D50-ux-$(date +%Y%m%d) --commit-dirty=true"
echo "deploy command: $CMD"
[ "${1:-}" = "--deploy" ] || { echo "dry run: nothing deployed"; exit 0; }
read -r -p "Type exactly 'DEPLOY D50 ${SHA:0:7} TO PRODUCTION': " ok
[ "$ok" = "DEPLOY D50 ${SHA:0:7} TO PRODUCTION" ] || die "confirmation did not match; nothing deployed"
$CMD
echo "Deployed. Rollback: Cloudflare dashboard, Deployments, $ROLLBACK_ID, Rollback. No database change to undo."
