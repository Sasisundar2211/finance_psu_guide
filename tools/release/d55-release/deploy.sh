#!/usr/bin/env bash
# PRODUCTION application deploy for one release of issue #27. Never touches the database. Each release is exactly one step
# after the one production runs, so the order D55 -> D54 -> D56 -> D57 cannot be skipped.
#   RELEASE=D55 WT=<clean worktree> PY=<python with psycopg> bash deploy.sh            # guards and build, deploys NOTHING
#   RELEASE=D55 WT=... PY=... bash deploy.sh --deploy                                  # same, then typed confirmation, then deploy
set -euo pipefail
TOOL=$(cd "$(dirname "$0")" && pwd); source "$TOOL/lib_gates.sh"
RELEASE=${RELEASE:?D55, D54, D56, D57, D59, D60 or D61}; WT=${WT:?}; PY=${PY:?}; MODE=${1:-}
DATA_API=https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech/neondb/rest/v1
EV=$(dirname "$TOOL")/logs-d55; mkdir -p "$EV"
case "$RELEASE" in
  D55) SHA=69b49f7f8d4410966628282b5cab3620522419cb; BASE=179930878598792389833ad85f07d57bdbc8270a; LEDGER="applied: 21; pending: 0"
       SCOPE='^serverless/(public/|test/)|^docs/DECISIONS.md$'; SERVER=none; FREE=no;;
  D54) SHA=ecf935f7b95df1e16615c7d107768b4e0d088005; BASE=69b49f7f8d4410966628282b5cab3620522419cb; LEDGER="applied: 21; pending: 0"
       SCOPE='^serverless/(lib/cms/(handler|neon-adapters|session-mapping-cache)\.js|test/|loadtest/)|^docs/DECISIONS.md$'; SERVER=session; FREE=no;;
  D56) SHA=c89aa40f92a2869df42e4c9b65d1aa4b6db6854e; BASE=ecf935f7b95df1e16615c7d107768b4e0d088005; LEDGER="applied: 22; pending: 0"
       SCOPE='^serverless/(public/|test/|lib/cms/neon-adapters\.js$|db/(migrations|rollback)/0023_|db/tests/test_0023_|scripts/test_neon_prod\.py$)|^docs/(DECISIONS|API).md$'; SERVER=entitlement; FREE=yes;;
  D59) SHA=4ce86e6c5f870f4245e2f96d72ed91eaabaa224a; BASE=5d9eba30edb1c3876e5815f30b3e8ecfcd9597ec; LEDGER="applied: 24; pending: 0"
       SCOPE='^serverless/(lib/(checkout|razorpay-reconcile)\.js$|lib/cms/neon-adapters\.js$|functions/api/(checkout|razorpay)/reconcile\.js$|public/static/js/learn\.js$|db/(migrations|rollback)/0025_|db/tests/test_0025_|test/)|^docs/(DECISIONS|API)\.md$|^CLAUDE\.md$|^\.github/workflows/payment-reconcile\.yml$'
       PAYOK='^serverless/(lib/(checkout|razorpay-reconcile)\.js|functions/api/(checkout|razorpay)/reconcile\.js|test/(checkout|razorpay-reconcile)\.test\.js|db/migrations/0025_payment_reconcile\.sql|db/rollback/0025_payment_reconcile\.down\.sql)$|^\.github/workflows/payment-reconcile\.yml$'; SERVER=payments; FREE=yes;;
  D57) SHA=c7f57661482866517ab88d1f7bb5b93f5da1c48c; BASE=1b669c1c9addb08e18cf2efb8acd4f0a8c0ed40b; LEDGER="applied: 23; pending: 0"
       SCOPE='^serverless/(public/admin/ui/students\.js$|test/|lib/cms/validation\.mjs$|db/(migrations|rollback)/0024_|db/tests/test_0024_)|^docs/DECISIONS.md$'; SERVER=directory; FREE=yes;;
  D61) SHA=a1226ce0f67a3296d16d9c6737742e0bf4051e9b; BASE=c7f57661482866517ab88d1f7bb5b93f5da1c48c; LEDGER="applied: 23; pending: 0"
       SCOPE='^serverless/(lib/(auth-proxy|d32)\.js$|public/admin/ui/students\.js$|test/(phone-auth|admin-modules)\.test\.js$)|^docs/DECISIONS\.md$'
       PAYOK='^serverless/lib/auth-proxy\.js$'; SERVER=sms-limiter; FREE=yes;;  # D61: the auth proxy's send-otp limiter only, named here
  # D60 descends from D56 but replaces d961010, an unguarded deploy built on D54 (DECISIONS.md D60-3).
  D60) SHA=1b669c1c9addb08e18cf2efb8acd4f0a8c0ed40b; BASE=c89aa40f92a2869df42e4c9b65d1aa4b6db6854e; PREV=d961010; LEDGER="applied: 22; pending: 0"
       SCOPE='^serverless/(public/|test/)|^docs/DECISIONS.md$'; SERVER=none; FREE=yes;;
  *) echo "unknown release"; exit 1;;
esac
PREV=${PREV:-${BASE:0:7}}
die() { echo "REFUSED: $*" >&2; exit 1; }; step() { echo "[$(date +%H:%M:%S)] $*"; }
order() { if [ "$MODE" = "--deploy" ]; then die "$*"; else echo "   DRY RUN ONLY, a --deploy would refuse: $*"; fi; }

step "0 remote CI on $SHA"
ci=$(gh run list --repo Sasisundar2211/finance_psu_guide --commit "$SHA" --workflow serverless-ci --json conclusion,databaseId --jq '[.[]|select(.conclusion=="success")|.databaseId]|first // empty') || die "gh run list failed"
[ -n "$ci" ] || die "no successful serverless-ci run on $SHA"; echo "   OK: serverless-ci success, run $ci"

step "1 clean worktree at $SHA, one step after $(git -C "$WT" rev-parse --short "$BASE")"
cd "$WT" || die "worktree missing"; [ "$(git rev-parse HEAD)" = "$SHA" ] || die "HEAD is not $SHA"; [ -z "$(git status --porcelain)" ] || die "worktree not clean"
git merge-base --is-ancestor "$BASE" "$SHA" || die "$SHA does not descend from the previous release"; cd serverless

step "1b scope"
changed=$(git diff --name-only "$BASE" "$SHA")
other=$(grep -vE "$SCOPE" <<<"$changed" || true); [ -z "$other" ] || die "file outside this release's reviewed scope: $other"
[ -z "$(git diff --name-only "$BASE" "$SHA" -- wrangler.toml)" ] || die "wrangler.toml changed"
# Payment files are refused unless this release names each one (D59 only); the webhook, verify-payment and auth proxy never.
pay=$(grep -iE 'checkout|razorpay|payment|webhook|/api/auth/|auth-proxy|sms\.js|learn-checkout' <<<"$changed" | grep -vE '^serverless/(db/tests|test|loadtest)/' | grep -vE "${PAYOK:-^$}" || true); [ -z "$pay" ] || die "release touches payment or auth proxy files outside its reviewed list: $pay"
grep -qE 'razorpay-webhook\.js|api/razorpay/webhook\.js|checkout/(create-order|verify-payment)\.js|0010_orders|0011_renewal' <<<"$changed" && die "the webhook, order creation, callback check and payment grant must not change"
[[ "$RELEASE" =~ ^D(55|60)$ ]] && [ -n "$(git diff --name-only "$BASE" "$SHA" -- db functions lib)" ] && die "$RELEASE must be static files only"
[ "$RELEASE" = D54 ] && [ -n "$(git diff --name-only "$BASE" "$SHA" -- db functions public)" ] && die "D54 must be Worker session code only"
if [ "$RELEASE" = D59 ]; then grep -q 'RAZORPAY_ALLOW_LIVE = "false"' wrangler.toml || die "D59 never enables LIVE"; fi
echo "   OK: only this release's reviewed paths ($SERVER server change); no payment file outside its own list; no auth proxy, SMS or config change"

step "1c production ledger (READ ONLY)"
plan=$(cd scripts && "$PY" neon_prod.py --production plan 2>&1) || die "plan: $plan"
grep -q "$LEDGER" <<<"$plan" && echo "   OK: $LEDGER" || order "ledger is '$(tail -1 <<<"$plan" | cut -c1-70)', this release needs '$LEDGER' (run its migration gate first)"

step "1d release order"
deps=$(npx wrangler pages deployment list --project-name finance-psu-guide --environment production 2>/dev/null)
current=$(grep -m1 -E 'Production +│ main +│' <<<"$deps" | awk -F'│' '{gsub(/ /,"",$5); print $5}')
[ "$current" = "$PREV" ] && echo "   OK: production source is $current" || order "production source is '$current', this release must follow $PREV"
grep -m1 -E 'Production +│ main +│' <<<"$deps" | cut -c1-90 > "$EV/rollback-target-$RELEASE.txt"; rollback=$(awk -F'│' '{gsub(/ /,"",$2); print $2}' "$EV/rollback-target-$RELEASE.txt"); echo "   rollback target deployment: $rollback"

step "2 LIVE stays off; secrets by name; plans"
toml=$(sed 's/#.*$//' wrangler.toml | sed -n '/^\[vars\]/,$p'); g=$(live_off_toml_gate "$toml") || die "${g#REFUSED: }"; echo "   $g"
grep -qE '^ *SMS_PROVIDER' <<<"$toml" && die "SMS_PROVIDER must stay unset until real delivery is verified"
names=$(npx wrangler pages secret list --project-name finance-psu-guide --env production 2>/dev/null | sed -n 's/^ *- \([A-Z0-9_]*\):.*/\1/p' | sort | tr '\n' ' '); g=$(secret_names_gate "$names") || die "${g#REFUSED: }"; echo "   $g"
plans=$("$PY" -B "$TOOL/../d48-release/prod_plans_count.py" 2>&1 | tail -1); g=$(no_plans_gate "$plans") || die "${g#REFUSED: }"; echo "   $g"

step "3 install, test, build for production, collection off"
npm ci --no-audit --no-fund >/dev/null 2>&1 || die "npm ci"
a=$(npm audit --omit=dev 2>&1 | tail -1); grep -q 'found 0 vulnerabilities' <<<"$a" || die "npm audit: $a"
LOG="$EV/vitest-$RELEASE.txt"; NO_COLOR=1 FORCE_COLOR=0 npx vitest run > "$LOG" 2>&1 || { tail -20 "$LOG"; die "vitest"; }; grep -E "Tests +[0-9]+ passed" "$LOG" || die "vitest summary"
env -u PUBLIC_ANALYTICS_COLLECTION PUBLIC_NEON_DATA_API_URL="$DATA_API" npm run build >/dev/null || die "build"
node scripts/build-pages.mjs --check >/dev/null || die "pages check"
grep -qF "$DATA_API" public/static/js/config.js || die "config.js lacks the production Data API URL"
grep -qF '"analyticsCollection":false' public/static/js/config.js || die "analyticsCollection must be false"
grep -qF "connect-src 'self' https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech" public/_headers || die "CSP connect-src is not production"
grep -q cloudflareinsights public/_headers && die "CSP must not allow the beacon"; grep -qE "unsafe-inline|unsafe-eval" public/_headers && die "CSP allows unsafe script or style"
grep -rqE "ep-twilight-voice|wandering-pine|cms-dev\.finance-psu-guide" public && die "development endpoint in build output"
grep -rqE "rzp_(test|live)_[A-Za-z0-9]{6}|RAZORPAY_KEY_SECRET|npg_|MSG91_AUTH_KEY=" public && die "secret-looking value in build output"
grep -q 'data-hero-text' public/index.html || die "hero text places are missing"
if [[ "$RELEASE" =~ ^D(57|59|60|61)$ ]]; then grep -q -- '--psu-blue: #1a3f86' public/static/css/site.css || die "blue palette is missing"; grep -rqiE 'ff6e42|psu-accent' public && die "orange palette is still in the build"
else grep -q -- '--psu-accent: #ff6e42' public/static/css/site.css || die "palette is missing"; fi
grep -q '<details class="phone-login mb-3" hidden>' public/accounts/login/index.html || die "phone login must stay hidden"; grep -q '<form id="phone-link-form" class="mb-3" novalidate hidden>' public/dashboard/index.html || die "phone link must stay hidden"
if [ "$FREE" = yes ]; then grep -q 'Explore Free AAI' public/index.html || die "free call to action missing"; else grep -q 'Explore Free AAI' public/index.html && die "no free call to action before the entitlement ships"; fi
grep -c 'Cache-Control: public' public/_headers | grep -qx 6 || die "expected exactly 6 public cache rules"
git -C .. status --porcelain | grep -vE ' serverless/public/(static/js/config\.js|_headers)$' | grep -q . && die "build changed other files"
echo "   OK: built for production"

CMD="npx wrangler pages deploy public --project-name finance-psu-guide --branch main --commit-hash $SHA --commit-message release-$RELEASE-$(date +%Y%m%d) --commit-dirty=true"
echo "deploy command: $CMD"; echo "rollback: promote deployment $rollback in Cloudflare Pages"
if [ "$MODE" != "--deploy" ]; then echo "dry run: nothing deployed"; exit 0; fi
read -r -p "Type exactly 'DEPLOY $RELEASE ${SHA:0:7} TO PRODUCTION': " ok
[ "$ok" = "DEPLOY $RELEASE ${SHA:0:7} TO PRODUCTION" ] || die "confirmation did not match; nothing deployed"
$CMD
