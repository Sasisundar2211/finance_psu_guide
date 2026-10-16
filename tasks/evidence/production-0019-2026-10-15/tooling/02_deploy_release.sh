#!/usr/bin/env bash
# PRODUCTION deploy of the D41–D44 release (candidate 04b1a8a, after migration 0019) to Cloudflare Pages (operator script; production equivalent of
# deploy-cms-dev.sh, adapted from prod_deploy_rc6.2.sh).
#
#   bash 02_deploy.sh            # all guards + build, prints the deploy command, deploys NOTHING
#   bash 02_deploy.sh --deploy   # same, then typed confirmation, then `wrangler pages deploy --branch main`
#
# Guards (any failure stops before deploy):
#   1. clean worktree D:/financepsuguide-safe-mode-deploy detached at EXACTLY $SHA
#   2. wrangler.toml production section = CMS_BUCKET->finance-psu-content, CMS_R2_PREFIX=prod,
#      ALLOWED_ORIGINS=https://financepsuguide.com, RAZORPAY_ALLOW_LIVE=true, ANALYTICS_COLLECTION="off"; no SMS/MSG91
#   3. production secrets present = the 4 core ones; RAZORPAY_* and SMS_PROVIDER/MSG91_* ABSENT (payments stay
#      fail-closed: hosted/live Razorpay acceptance is still pending)
#   4. npm ci; vitest; build with the PRODUCTION Data API URL and PUBLIC_ANALYTICS_COLLECTION UNSET; pages check;
#      config.js says analyticsCollection:false; the dashboard ships both D38 panels hidden; no development endpoint
#   5. records the current production deployment (rollback target) before deploying
# Preview is never touched (deploy goes to the production branch `main`).
set -euo pipefail
SHA=${SHA:?set SHA to the full release commit (the gate-green safe-mode candidate)}
WT=${WT:-/d/financepsuguide-0019-deploy}   # release worktree; guard 1 still requires a clean tree detached at exactly $SHA
DATA_API=https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech/neondb/rest/v1
EV=$(cd "$(dirname "$0")/.." && pwd)/logs
die() { echo "REFUSED: $*" >&2; exit 1; }
step() { echo "[$(date +%H:%M:%S)] $*"; }

step "1 clean worktree at $SHA"
cd "$WT" || die "worktree $WT missing (run 00_setup_worktree.sh)"
[ "$(git rev-parse HEAD)" = "$SHA" ] || die "HEAD is not $SHA"
[ -z "$(git status --porcelain)" ] || die "worktree not clean"
cd serverless

step "1b production database: migration 0019 applied (ledger 18/18, nothing pending) — read-only"
plan=$(cd scripts && /d/financepsuguide/.venv/Scripts/python.exe neon_prod.py --production plan 2>&1) || die "neon_prod plan: $plan"
grep -q "applied: 18; pending: 0" <<<"$plan" || die "production ledger is not 18/18 (apply and verify 0019 first): $(tail -1 <<<"$plan")"
echo "   OK: ledger 18/18"

step "2 wrangler.toml production section"
toml=$(sed 's/#.*$//' wrangler.toml | sed -n '/^\[vars\]/,$p')
for want in 'ALLOWED_ORIGINS = "https://financepsuguide.com"' 'CMS_R2_PREFIX = "prod"' 'RAZORPAY_ALLOW_LIVE = "true"' \
            'ANALYTICS_COLLECTION = "off"' 'bucket_name = "finance-psu-content"'; do
  grep -qF "$want" <<<"$toml" || die "wrangler.toml production section lacks: $want"
done
grep -qE 'SMS_PROVIDER|MSG91' <<<"$toml" && die "wrangler.toml configures SMS"
echo "   OK (collection switch off)"

step "3 production secrets (names only)"
names=$(npx wrangler pages secret list --project-name finance-psu-guide --env production 2>/dev/null | sed -n 's/^ *- \([A-Z0-9_]*\):.*/\1/p' | sort | tr '\n' ' ')
echo "   production: $names"
for s in D32_DEVICE_SECRET D32_KEY_SECRET NEON_AUTH_BASE_URL NEON_WORKER_DATABASE_URL; do
  grep -qw "$s" <<<"$names" || die "production secret $s missing"
done
grep -qE 'RAZORPAY_|SMS_PROVIDER|MSG91_' <<<"$names" && die "Razorpay/SMS secrets must be ABSENT for this deploy"
grep -qw ANALYTICS_COLLECTION <<<"$names" && die "ANALYTICS_COLLECTION must not be overridden by a secret"
echo "   OK: 4 core secrets; Razorpay + SMS absent; no collection override"

step "4 install, test, build with the production Data API URL, collection OFF"
npm ci --no-audit --no-fund >/dev/null 2>&1 || die "npm ci"
# Plain-text log: with colour forced (some terminals) the summary is ANSI-wrapped, the grep below found nothing and
# `set -euo pipefail` ended the script silently (2026-10-16). The gate is still vitest's own exit code.
NO_COLOR=1 FORCE_COLOR=0 npx vitest run > /tmp/release-prod-vitest.txt 2>&1 || { tail -20 /tmp/release-prod-vitest.txt; die "vitest"; }
summary=$(grep -E "Tests +[0-9]+ passed" /tmp/release-prod-vitest.txt) || die "vitest passed but its summary line was not found (see /tmp/release-prod-vitest.txt)"
echo "   $summary"
env -u PUBLIC_ANALYTICS_COLLECTION PUBLIC_NEON_DATA_API_URL="$DATA_API" npm run build >/dev/null || die "build"
node scripts/build-pages.mjs --check >/dev/null || die "pages check"
grep -qF "$DATA_API" public/static/js/config.js || die "config.js lacks the production Data API URL"
grep -qF '"analyticsCollection":false' public/static/js/config.js || die "config.js does not say analyticsCollection:false"
[ "$(grep -c 'data-d38-collect hidden>' public/dashboard/index.html)" = 2 ] || die "dashboard D38 panels are not shipped hidden"
grep -qF "connect-src 'self' https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech" public/_headers || die "CSP connect-src is not production"
grep -rqE "ep-twilight-voice|wandering-pine|cms-dev\.finance-psu-guide" public && die "development endpoint found in build output"
grep -rqE "rzp_(test|live)_[A-Za-z0-9]{6}|RAZORPAY_KEY_SECRET|npg_" public && die "secret-looking value in build output"
git -C .. status --porcelain | grep -vE ' serverless/public/(static/js/config\.js|_headers)$' | grep -q . && die "build changed files other than config.js/_headers"
echo "   OK: built for production with collection off; only config.js and _headers regenerated"

step "5 current production deployment (rollback target)"
npx wrangler pages deployment list --project-name finance-psu-guide --environment production 2>/dev/null | sed -n '1,8p' \
  | tee "$EV/02-production-deployments-before.txt"

CMD="npx wrangler pages deploy public --project-name finance-psu-guide --branch main --commit-hash $SHA --commit-message release-D41-D44-$(date +%Y%m%d) --commit-dirty=true"
echo "deploy command: $CMD"
[ "${1:-}" = "--deploy" ] || { echo "dry run: nothing deployed"; exit 0; }
read -r -p "Type exactly 'DEPLOY RELEASE ${SHA:0:7} TO PRODUCTION': " ok
[ "$ok" = "DEPLOY RELEASE ${SHA:0:7} TO PRODUCTION" ] || die "confirmation did not match; nothing deployed"
$CMD
