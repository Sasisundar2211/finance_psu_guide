#!/usr/bin/env bash
# PRODUCTION deploy of D47 (technical SEO) to Cloudflare Pages — operator script, adapted from
# production-0019-2026-10-15/tooling/02_deploy_release.sh. D47 is an application-only release: it never touches the
# database and is never combined with migration 0020 (separate, owner-gated).
#
#   SHA=<full D47 commit> bash 02_deploy_d47.sh            # all guards + build, prints the deploy command, deploys NOTHING
#   SHA=<full D47 commit> bash 02_deploy_d47.sh --deploy   # same, then typed confirmation, then `wrangler pages deploy --branch main`
#
# Guards (any failure stops before deploy):
#   1. clean worktree $WT detached at EXACTLY $SHA; the release adds no migration/rollback file vs production 37146d6
#   1b. production ledger recorded READ ONLY: exactly 20 applied, 0 pending (0020 applied 2026-10-25, 0021 2026-10-26)
#   2. wrangler.toml production section: bucket, prefix, origins, ANALYTICS_COLLECTION="off", and
#      RAZORPAY_ALLOW_LIVE="false" (security audit R1, owner decision 2026-10-26); the only diff vs 37146d6 in
#      wrangler.toml / checkout.test.js / release-config.test.js is the reviewed live-off patch (patch-id gate).
#      Release SHA since 2026-10-26: 2d9c6c9 = cebba2a (cms-dev-accepted D47) + that patch.
#   1c. D47 scope: only SEO pages/assets, build-config.mjs, D47 tests, DECISIONS.md; HTML/build-config diffs only ADD
#       the icon/canonical/description tags and the pages.dev noindex rules (no payment, checkout, CSP, analytics or db line)
#   3. production secret NAMES = the 4 core ones + RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET (all
#      three together, installed by the owner 2026-10-20); no other RAZORPAY_* (no RAZORPAY_ALLOW_LIVE override), no SMS,
#      no collection override. Values are never read.
#   3b. production has 0 price plans (READ ONLY): the deploy loads the Razorpay secrets but nothing is purchasable
#   4. npm ci; vitest; build with the PRODUCTION Data API URL and PUBLIC_ANALYTICS_COLLECTION UNSET; pages check;
#      collection off; CSP = production; D47 outputs present (sitemap, robots, favicons, pages.dev noindex rules)
#   5. records the current production deployment (rollback target) before deploying
set -euo pipefail
TOOL=$(cd "$(dirname "$0")" && pwd)
source "$TOOL/lib_gates.sh"
SHA=${SHA:?set SHA to the full D47 release commit}
BASE_SHA=37146d667f789036f97c8c82e3bfb071515dae96   # production before D47 (Pages 137d252e)
WT=${WT:-/d/financepsuguide-d47-deploy}
RELLEDGER=/d/financepsuguide-0021-release/serverless/scripts   # read-only ledger plan only (knows 0001..0021)
DATA_API=https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech/neondb/rest/v1
PY=/d/financepsuguide/.venv/Scripts/python.exe
EV=$(cd "$(dirname "$0")/.." && pwd)/logs; mkdir -p "$EV"
die() { echo "REFUSED: $*" >&2; exit 1; }
step() { echo "[$(date +%H:%M:%S)] $*"; }

step "1 clean worktree at $SHA"
cd "$WT" || die "worktree $WT missing (git worktree add --detach $WT $SHA)"
[ "$(git rev-parse HEAD)" = "$SHA" ] || die "HEAD is not $SHA"
[ -z "$(git status --porcelain)" ] || die "worktree not clean"
git merge-base --is-ancestor "$BASE_SHA" "$SHA" || die "$SHA does not descend from production $BASE_SHA"
git diff --name-only "$BASE_SHA" "$SHA" | grep -E '^serverless/db/' && die "D47 must not change serverless/db (migrations are a separate release)"
echo "   OK: application-only diff vs $BASE_SHA ($(git diff --name-only "$BASE_SHA" "$SHA" | wc -l) files)"
step "1c D47 scope (paths and added lines)"
g=$(git diff --name-only "$BASE_SHA" "$SHA" | d47_paths_gate) || die "${g#REFUSED: }"
echo "   $g"
g=$(git diff -U0 "$BASE_SHA" "$SHA" -- '*.html' serverless/scripts/build-config.mjs | d47_lines_gate) || die "${g#REFUSED: }"
echo "   $g"
cd serverless

step "1b production database ledger (READ ONLY record; D47 does not depend on it)"
plan=$(cd "$RELLEDGER" && "$PY" neon_prod.py --production plan 2>&1) || die "neon_prod plan: $plan"
grep -qE "applied: 20; pending: 0" <<<"$plan" || die "unexpected production ledger: $(tail -2 <<<"$plan")"
grep -E "^applied" <<<"$plan" | tee "$EV/02-ledger-before-d47.txt"

step "2 wrangler.toml production section (RAZORPAY_ALLOW_LIVE must be \"false\", audit R1 2026-10-26)"
toml=$(sed 's/#.*$//' wrangler.toml | sed -n '/^\[vars\]/,$p')
for want in 'ALLOWED_ORIGINS = "https://financepsuguide.com"' 'CMS_R2_PREFIX = "prod"' \
            'ANALYTICS_COLLECTION = "off"' 'bucket_name = "finance-psu-content"'; do
  grep -qF "$want" <<<"$toml" || die "wrangler.toml production section lacks: $want"
done
grep -qE 'SMS_PROVIDER|MSG91' <<<"$toml" && die "wrangler.toml configures SMS"
g=$(live_off_toml_gate "$toml") || die "${g#REFUSED: }"
echo "   $g"
# shellcheck disable=SC2086
g=$(git -C .. diff "$BASE_SHA" "$SHA" -- $LIVE_OFF_FILES | live_off_patch_gate) || die "${g#REFUSED: }"
echo "   $g"
echo "   OK (only the reviewed live-off change since $BASE_SHA; collection switch off)"

step "3 production secrets (names only; values are never read)"
names=$(npx wrangler pages secret list --project-name finance-psu-guide --env production 2>/dev/null | sed -n 's/^ *- \([A-Z0-9_]*\):.*/\1/p' | sort | tr '\n' ' ')
echo "   production: $names"
g=$(secret_names_gate "$names") || die "${g#REFUSED: }"
echo "   $g"

step "3b production price plans (READ ONLY)"
plans=$("$PY" -B "$TOOL/prod_plans_count.py" 2>&1 | tail -1)
g=$(no_plans_gate "$plans") || die "${g#REFUSED: }"
echo "   $g"

step "4 install, test, build with the production Data API URL, collection OFF"
npm ci --no-audit --no-fund >/dev/null 2>&1 || die "npm ci"
LOG="$EV/02-vitest-d47.txt"
NO_COLOR=1 FORCE_COLOR=0 npx vitest run > "$LOG" 2>&1 || { tail -20 "$LOG"; die "vitest"; }
summary=$(grep -E "Tests +[0-9]+ passed" "$LOG") || die "vitest passed but its summary line was not found ($LOG)"
echo "   $summary"
env -u PUBLIC_ANALYTICS_COLLECTION PUBLIC_NEON_DATA_API_URL="$DATA_API" npm run build >/dev/null || die "build"
node scripts/build-pages.mjs --check >/dev/null || die "pages check"
grep -qF "$DATA_API" public/static/js/config.js || die "config.js lacks the production Data API URL"
grep -qF '"analyticsCollection":false' public/static/js/config.js || die "config.js does not say analyticsCollection:false"
[ "$(grep -c 'data-d38-collect hidden>' public/dashboard/index.html)" = 2 ] || die "dashboard D38 panels are not shipped hidden"
grep -qF "connect-src 'self' https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech" public/_headers || die "CSP connect-src is not production"
grep -q 'cloudflareinsights' public/_headers && die "CSP must not allow the Cloudflare beacon"
grep -rqE "ep-twilight-voice|wandering-pine|cms-dev\.finance-psu-guide" public && die "development endpoint found in build output"
grep -rqE "rzp_(test|live)_[A-Za-z0-9]{6}|RAZORPAY_KEY_SECRET|npg_" public && die "secret-looking value in build output"
for f in sitemap.xml robots.txt favicon.ico favicon.svg; do [ -s "public/$f" ] || die "public/$f missing"; done
grep -qxF 'https://:project.pages.dev/*' public/_headers && grep -qxF 'https://:version.:project.pages.dev/*' public/_headers \
  || die "_headers lacks the pages.dev noindex rules"
grep -v '^#' public/_headers | grep -q 'financepsuguide\.com' && die "_headers rules must not name the custom domain"
git -C .. status --porcelain | grep -vE ' serverless/public/(static/js/config\.js|_headers)$' | grep -q . && die "build changed files other than config.js/_headers"
echo "   OK: built for production with collection off; D47 outputs present; only config.js and _headers regenerated"

step "5 current production deployment (rollback target)"
npx wrangler pages deployment list --project-name finance-psu-guide --environment production 2>/dev/null | sed -n '1,8p' \
  | tee "$EV/02-production-deployments-before-d47.txt"

CMD="npx wrangler pages deploy public --project-name finance-psu-guide --branch main --commit-hash $SHA --commit-message release-D47-seo-$(date +%Y%m%d) --commit-dirty=true"
echo "deploy command: $CMD"
[ "${1:-}" = "--deploy" ] || { echo "dry run: nothing deployed"; exit 0; }
read -r -p "Type exactly 'DEPLOY D47 ${SHA:0:7} TO PRODUCTION': " ok
[ "$ok" = "DEPLOY D47 ${SHA:0:7} TO PRODUCTION" ] || die "confirmation did not match; nothing deployed"
$CMD
