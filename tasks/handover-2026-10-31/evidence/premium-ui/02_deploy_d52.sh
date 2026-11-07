#!/usr/bin/env bash
# PRODUCTION deploy of D51 + D52 (HTML hero, premium visual system), adapted from 02_deploy_d48.sh. Application only.
# Migration 0022 is applied separately first, only with a verified backup manifest (neon_prod.py refuses without one).
#
#   SHA=<full commit> WT=<worktree> PY=<python> bash 02_deploy_d52.sh            # all guards + build, deploys NOTHING
#   SHA=<full commit> WT=<worktree> PY=<python> bash 02_deploy_d52.sh --deploy   # same, then typed confirmation, then deploy
#
# A dry run reports a missing 0022 as PENDING and continues; --deploy refuses until production is at 21 applied, 0 pending.
set -euo pipefail
TOOL=$(cd "$(dirname "$0")" && pwd)
source "$TOOL/lib_gates.sh"
SHA=${SHA:?set SHA to the full release commit}
WT=${WT:?set WT to a clean worktree of the release commit}
PY=${PY:?set PY to a python with psycopg}
D48_SHA=a13a1d01b50d4f5409af9c0aa6c0d66a3a293da7      # production before this release (Pages 08d33704)
MAIN_SHA=1c4acf3                                      # main when PR #15 branched
DIGEST_0022=98272025fdb4                              # reviewed migration 0022
DATA_API=https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech/neondb/rest/v1
SITE=https://financepsuguide.com
EV=$(dirname "$TOOL")/logs-d52; mkdir -p "$EV"
die() { echo "REFUSED: $*" >&2; exit 1; }
step() { echo "[$(date +%H:%M:%S)] $*"; }

step "0 remote CI on $SHA"
ci=$(gh run list --repo Sasisundar2211/finance_psu_guide --commit "$SHA" --workflow serverless-ci --json conclusion,databaseId \
     --jq '[.[]|select(.conclusion=="success")|.databaseId]|first // empty') || die "gh run list failed"
[ -n "$ci" ] || die "no successful serverless-ci run on $SHA"
echo "   OK: serverless-ci success, run $ci"

step "1 clean worktree at $SHA"
cd "$WT" || die "worktree $WT missing"
[ "$(git rev-parse HEAD)" = "$SHA" ] || die "HEAD is not $SHA"
[ -z "$(git status --porcelain)" ] || die "worktree not clean"
git merge-base --is-ancestor "$MAIN_SHA" "$SHA" || die "$SHA does not descend from main $MAIN_SHA"
cd serverless

step "1b scope vs production D48 ${D48_SHA:0:7}"
changed=$(git diff --name-only "$D48_SHA" "$SHA" -- .)
bad=$(grep -iE 'checkout|razorpay|payment|webhook|/api/auth|session|neon-auth|psu-auth|wrangler\.toml' <<<"$changed" | grep -vE '^serverless/(db/tests|test|scripts)/' || true)
[ -z "$bad" ] || die "release touches payment/auth/session/config files: $bad"
other=$(grep -vE '^serverless/(public/|partials/|test/|db/tests/|scripts/|package(-lock)?\.json$|lib/cms/(validation|service)\.mjs$|db/migrations/0022_|db/rollback/002[12]_)' <<<"$changed" || true)
[ -z "$other" ] || die "file outside the reviewed scope: $other"
sqlnew=$(git diff --name-status "$D48_SHA" "$SHA" -- db/migrations | awk '{print $1" "$2}')
[ "$sqlnew" = "A serverless/db/migrations/0022_homepage_hero_text.sql" ] || die "migrations differ from exactly one new 0022: $sqlnew"
d=$(shasum -a 256 db/migrations/0022_homepage_hero_text.sql | cut -c1-12)
[ "$d" = "$DIGEST_0022" ] || die "0022 digest is $d, reviewed $DIGEST_0022"
echo "   OK: no payment/auth/session/config change; only reviewed paths; one new migration, digest $d"

step "1c production ledger through the release's own neon_prod.py (READ ONLY)"
plan=$(cd scripts && "$PY" neon_prod.py --production plan 2>&1) || die "neon_prod plan: $plan"
if grep -qE "applied: 21; pending: 0" <<<"$plan"; then
  echo "   OK: applied 21, pending 0 (0022 is in production)"
elif grep -qE "applied: 20; pending: 1" <<<"$plan" && grep -q '0022_homepage_hero_text' <<<"$plan"; then
  [ "${1:-}" != "--deploy" ] || die "0022 is not applied: back up, rehearse and migrate first (D51-5)"
  echo "   PENDING: applied 20, pending 0022 only; a --deploy run refuses until it is applied"
else
  die "unexpected ledger: $(tail -2 <<<"$plan")"
fi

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

step "3 production secrets (names only), plans, hero slot"
names=$(npx wrangler pages secret list --project-name finance-psu-guide --env production 2>/dev/null | sed -n 's/^ *- \([A-Z0-9_]*\):.*/\1/p' | sort | tr '\n' ' ')
g=$(secret_names_gate "$names") || die "${g#REFUSED: }"
echo "   $g"
plans=$("$PY" -B "$TOOL/../d48-release/prod_plans_count.py" 2>&1 | tail -1)
g=$(no_plans_gate "$plans") || die "${g#REFUSED: }"
echo "   $g"
home=$(curl -s -m 20 "$SITE/api/home")
"$PY" -c 'import json,sys;sys.exit(0 if "hero" not in (json.loads(sys.argv[1]).get("homepage") or {}) else 1)' "$home" \
  || die "the hero slot has an owner override: check its image has no words in it (D51-5)"
echo "   OK: hero slot has no owner image or text"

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
grep -qF "connect-src 'self' https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech" public/_headers || die "CSP connect-src is not production"
grep -q 'cloudflareinsights' public/_headers && die "CSP must not allow the Cloudflare beacon"
grep -qE "unsafe-inline|unsafe-eval" public/_headers && die "CSP allows unsafe script or style"
grep -rqE "ep-twilight-voice|wandering-pine|cms-dev\.finance-psu-guide" public && die "development endpoint found in build output"
grep -rqE "rzp_(test|live)_[A-Za-z0-9]{6}|RAZORPAY_KEY_SECRET|npg_" public && die "secret-looking value in build output"
grep -q 'data-hero-text' public/index.html || die "the HTML hero is missing"
for f in static/fonts/poppins-latin-600-normal.woff2 static/fonts/poppins-latin-700-normal.woff2 static/fonts/OFL-Poppins.txt sitemap.xml robots.txt favicon.svg; do [ -s "public/$f" ] || die "public/$f missing"; done
git -C .. status --porcelain | grep -vE ' serverless/public/(static/js/config\.js|_headers)$' | grep -q . && die "build changed other files"
echo "   OK: built for production with collection off"

step "5 current production deployment (rollback target)"
grep -m1 -E 'Production +│ main +│' <<<"$deps" | tee "$EV/rollback-target.txt" | cut -c1-90

CMD="npx wrangler pages deploy public --project-name finance-psu-guide --branch main --commit-hash $SHA --commit-message release-D52-premium-ui-$(date +%Y%m%d) --commit-dirty=true"
echo "deploy command: $CMD"
[ "${1:-}" = "--deploy" ] || { echo "dry run: nothing deployed"; exit 0; }
read -r -p "Type exactly 'DEPLOY D52 ${SHA:0:7} TO PRODUCTION': " ok
[ "$ok" = "DEPLOY D52 ${SHA:0:7} TO PRODUCTION" ] || die "confirmation did not match; nothing deployed"
$CMD
