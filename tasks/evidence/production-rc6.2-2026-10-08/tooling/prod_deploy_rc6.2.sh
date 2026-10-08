#!/usr/bin/env bash
# PRODUCTION deploy of RC6.2 to Cloudflare Pages (operator script; production equivalent of deploy-cms-dev.sh).
#
#   bash prod_deploy_rc6.2.sh            # all guards + build, prints the deploy command, deploys NOTHING
#   bash prod_deploy_rc6.2.sh --deploy   # same, then typed confirmation, then `wrangler pages deploy --branch main`
#
# Guards (any failure stops before deploy):
#   1. clean temporary worktree D:/financepsuguide-rc6.2-deploy detached at EXACTLY a4fa24d29c40…, tree clean
#   2. wrangler.toml production section = CMS_BUCKET->finance-psu-content, CMS_R2_PREFIX=prod,
#      ALLOWED_ORIGINS=https://financepsuguide.com, RAZORPAY_ALLOW_LIVE=true; no SMS/MSG91
#   3. production secrets present = the 4 core ones; RAZORPAY_* and SMS_PROVIDER/MSG91_* ABSENT
#   4. npm ci; vitest; build with the PRODUCTION Data API URL; pages check; config.js + CSP carry the production
#      Data API origin and no development endpoint
# Preview is never touched (deploy goes to the production branch `main`).
set -euo pipefail
SHA=a4fa24d29c40d3acc6f0d90d1bc9a2b27f4ab497
WT=/d/financepsuguide-rc6.2-deploy
DATA_API=https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech/neondb/rest/v1
die() { echo "REFUSED: $*" >&2; exit 1; }
step() { echo "[$(date +%H:%M:%S)] $*"; }

step "1 clean worktree at RC6.2 $SHA"
[ -d "$WT" ] || git -C /d/financepsuguide-9b worktree add --detach "$WT" "$SHA" >/dev/null
cd "$WT"
[ "$(git rev-parse HEAD)" = "$SHA" ] || die "HEAD is not RC6.2"
[ -z "$(git status --porcelain)" ] || die "worktree not clean"
cd serverless

step "2 wrangler.toml production section"
toml=$(sed 's/#.*$//' wrangler.toml)
for want in 'ALLOWED_ORIGINS = "https://financepsuguide.com"' 'CMS_R2_PREFIX = "prod"' 'RAZORPAY_ALLOW_LIVE = "true"' 'bucket_name = "finance-psu-content"'; do
  grep -qF "$want" <<<"$toml" || die "wrangler.toml lacks: $want"
done
grep -qE 'SMS_PROVIDER|MSG91' <<<"$toml" && die "wrangler.toml configures SMS"
echo "   OK"

step "3 production secrets (names only)"
names=$(npx wrangler pages secret list --project-name finance-psu-guide --env production 2>/dev/null | sed -n 's/^ *- \([A-Z0-9_]*\):.*/\1/p' | sort | tr '\n' ' ')
echo "   production: $names"
for s in D32_DEVICE_SECRET D32_KEY_SECRET NEON_AUTH_BASE_URL NEON_WORKER_DATABASE_URL; do
  grep -qw "$s" <<<"$names" || die "production secret $s missing"
done
grep -qE 'RAZORPAY_|SMS_PROVIDER|MSG91_' <<<"$names" && die "Razorpay/SMS secrets must be ABSENT for this deploy"
echo "   OK: 4 core secrets; Razorpay + SMS absent"

step "4 install, test, build with the production Data API URL"
npm ci --no-audit --no-fund >/dev/null 2>&1 || die "npm ci"
npx vitest run > /tmp/rc6.2-prod-vitest.txt 2>&1 || { tail -20 /tmp/rc6.2-prod-vitest.txt; die "vitest"; }
grep -E "Tests +[0-9]+ passed" /tmp/rc6.2-prod-vitest.txt | sed 's/^/   /'
PUBLIC_NEON_DATA_API_URL="$DATA_API" npm run build >/dev/null || die "build"
node scripts/build-pages.mjs --check >/dev/null || die "pages check"
grep -qF "$DATA_API" public/static/js/config.js || die "config.js lacks the production Data API URL"
grep -qF "connect-src 'self' https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech" public/_headers || die "CSP connect-src is not production"
grep -rqE "ep-twilight-voice|wandering-pine|cms-dev\.finance-psu-guide" public && die "development endpoint found in build output"
grep -rqE "rzp_(test|live)_[A-Za-z0-9]{6}|RAZORPAY_KEY_SECRET|npg_" public && die "secret-looking value in build output"
git -C .. status --porcelain | grep -vE ' serverless/public/(static/js/config\.js|_headers)$' | grep -q . && die "build changed files other than config.js/_headers"
echo "   OK: built for production; only config.js and _headers regenerated"

CMD="npx wrangler pages deploy public --project-name finance-psu-guide --branch main --commit-hash $SHA --commit-message RC6.2-production-$(date +%Y%m%d) --commit-dirty=true"
echo "deploy command: $CMD"
[ "${1:-}" = "--deploy" ] || { echo "dry run: nothing deployed"; exit 0; }
read -r -p "Type exactly 'DEPLOY RC6.2 a4fa24d TO PRODUCTION': " ok
[ "$ok" = "DEPLOY RC6.2 a4fa24d TO PRODUCTION" ] || die "confirmation did not match; nothing deployed"
$CMD
