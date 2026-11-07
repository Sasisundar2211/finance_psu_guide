#!/usr/bin/env bash
# PRODUCTION deploy of D53: dark mode, components, static caching, self-hosted Bootstrap, reader text for screen readers. Application only; no migration.
#
#   SHA=<full commit> WT=<worktree> PY=<python> bash 02_deploy_d53.sh            # all guards + build, deploys NOTHING
#   SHA=<full commit> WT=<worktree> PY=<python> bash 02_deploy_d53.sh --deploy   # same, then typed confirmation, then deploy
set -euo pipefail
TOOL=$(cd "$(dirname "$0")" && pwd)
source "$TOOL/lib_gates.sh"
SHA=${SHA:?set SHA to the full release commit}
WT=${WT:?set WT to a clean worktree of the release commit}
PY=${PY:?set PY to a python with psycopg}
BASE_SHA=65778156f1c91007cade48f8debe8a8dbc3574d5      # production before this release (D51, Pages e8fb7cc1)
ROLLBACK_ID=e8fb7cc1                                  # D51, the rollback target
DATA_API=https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech/neondb/rest/v1
SITE=https://financepsuguide.com
EV=$(dirname "$TOOL")/logs-d53; mkdir -p "$EV"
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
git merge-base --is-ancestor "$BASE_SHA" "$SHA" || die "$SHA does not descend from D51 ${BASE_SHA:0:7}"
cd serverless

step "1b scope vs production D51 ${BASE_SHA:0:7}"
changed=$(git diff --name-only "$BASE_SHA" "$SHA" -- .)
bad=$(grep -iE 'checkout|razorpay|payment|webhook|/api/auth|session|neon-auth|psu-auth|wrangler\.toml' <<<"$changed" | grep -vE '^serverless/(db/tests|test|scripts)/' || true)
[ -z "$bad" ] || die "release touches payment/auth/session/config files: $bad"
other=$(grep -vE '^serverless/(public/|partials/|test/|scripts/(build-config\.mjs|build_legal_pages\.py)$|loadtest/)' <<<"$changed" || true)
[ -z "$other" ] || die "file outside the reviewed scope: $other"
[ -z "$(git diff --name-only "$BASE_SHA" "$SHA" -- db functions lib wrangler.toml)" ] || die "database, server code or wrangler.toml changed"
echo "   OK: no payment/auth/session/config change; no database or server code change"

step "1c production ledger through the release's own neon_prod.py (READ ONLY)"
plan=$(cd scripts && "$PY" neon_prod.py --production plan 2>&1) || die "neon_prod plan: $plan"
grep -qE "applied: 21; pending: 0" <<<"$plan" || die "unexpected ledger: $(tail -2 <<<"$plan")"
echo "   OK: applied 21, pending 0"

step "1d release order: production must be D51"
deps=$(npx wrangler pages deployment list --project-name finance-psu-guide --environment production 2>/dev/null)
current=$(grep -m1 -E 'Production +│ main +│' <<<"$deps" | awk -F'│' '{gsub(/ /,"",$5); print $5}')
[ "$current" = "${BASE_SHA:0:7}" ] || die "current production source is '$current', expected D51 ${BASE_SHA:0:7}"
echo "   OK: production is D51 $current"

step "2 wrangler.toml unchanged from D51, RAZORPAY_ALLOW_LIVE false"
[ -z "$(git diff "$BASE_SHA" "$SHA" -- wrangler.toml)" ] || die "wrangler.toml differs from D51"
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
grep -qF "connect-src 'self' https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech" public/_headers || die "CSP connect-src is not production"
grep -q 'cloudflareinsights' public/_headers && die "CSP must not allow the Cloudflare beacon"
grep -qE "unsafe-inline|unsafe-eval" public/_headers && die "CSP allows unsafe script or style"
grep -rqE "ep-twilight-voice|wandering-pine|cms-dev\.finance-psu-guide" public && die "development endpoint found in build output"
grep -rqE "rzp_(test|live)_[A-Za-z0-9]{6}|RAZORPAY_KEY_SECRET|npg_" public && die "secret-looking value in build output"
grep -q 'data-hero-text' public/index.html || die "the HTML hero is missing"
grep -q 'id="pdf-text"' public/library/read/index.html || die "reader text region is missing"
grep -q 'DARK_MODE_ENABLED = true' public/static/js/ux.js || die "dark mode must be on, the client approved it"
grep -q 'RECENTLY_VIEWED_ENABLED = false' public/static/js/ux.js || die "recently viewed must stay off"
grep -rq 'cdn.jsdelivr.net' public --include=*.html && die "a page still loads from jsDelivr"
grep -q 'jsdelivr' public/_headers && die "the CSP still allows jsDelivr"
grep -c 'Cache-Control: public' public/_headers | grep -qx 6 || die "expected exactly 6 public cache rules"
grep -B1 'Cache-Control: public' public/_headers | grep -E '^/' | grep -vE '^/static/(fonts|img|css|js|vendor/(bootstrap-5\.3\.3|pdfjs-6\.3\.289))/\*$' && die "a public cache rule covers something else"
[ "$(openssl dgst -sha384 -binary public/static/vendor/bootstrap-5.3.3/bootstrap.min.css | base64)" = "QWTKZyjpPEjISv5WaRU9OFeRpok6YctnYmDr5pNlyT2bRjXh0JMhjY6hW+ALEwIH" ] || die "Bootstrap CSS differs from the published file"
[ "$(openssl dgst -sha384 -binary public/static/vendor/bootstrap-5.3.3/bootstrap.bundle.min.js | base64)" = "YvpcrYf0tY3lHB60NNkmXc5s9fDVZLESaAA55NDzOxhy9GkcIdslK1eN7N6jIeHz" ] || die "Bootstrap JS differs from the published file"
for f in static/fonts/poppins-latin-600-normal.woff2 static/fonts/poppins-latin-700-normal.woff2 static/fonts/OFL-Poppins.txt sitemap.xml robots.txt favicon.svg; do [ -s "public/$f" ] || die "public/$f missing"; done
git -C .. status --porcelain | grep -vE ' serverless/public/(static/js/config\.js|_headers)$' | grep -q . && die "build changed other files"
echo "   OK: built for production with collection off"

step "5 current production deployment (rollback target)"
grep -m1 -E 'Production +│ main +│' <<<"$deps" | tee "$EV/rollback-target.txt" | cut -c1-90
grep -q "$ROLLBACK_ID" "$EV/rollback-target.txt" || die "rollback target is not $ROLLBACK_ID"

CMD="npx wrangler pages deploy public --project-name finance-psu-guide --branch main --commit-hash $SHA --commit-message release-D53-dark-perf-$(date +%Y%m%d) --commit-dirty=true"
echo "deploy command: $CMD"
[ "${1:-}" = "--deploy" ] || { echo "dry run: nothing deployed"; exit 0; }
read -r -p "Type exactly 'DEPLOY D53 ${SHA:0:7} TO PRODUCTION': " ok
[ "$ok" = "DEPLOY D53 ${SHA:0:7} TO PRODUCTION" ] || die "confirmation did not match; nothing deployed"
$CMD
