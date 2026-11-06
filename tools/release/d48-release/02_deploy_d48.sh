#!/usr/bin/env bash
# PRODUCTION deploy of D48 (owner-managed homepage + CMS CRUD fixes) to Cloudflare Pages — operator script, adapted
# from production-d47-2026-10-20/tooling/02_deploy_d47.sh. Application-only: migration 0021 was applied and verified
# separately (2026-10-26); this release only ships the code that uses it. Separate from D47 and from Razorpay activation.
#
#   SHA=<full release commit> bash 02_deploy_d48.sh            # all guards + build, prints the deploy command, deploys NOTHING
#   SHA=<full release commit> bash 02_deploy_d48.sh --deploy   # same, then typed confirmation, then `wrangler pages deploy --branch main`
#
# Release content vs production 37146d6: D47 SEO, D48 homepage CMS + /api/home, CMS CRUD fixes (ba33278 public resources
# listed; 01e1823 Neon Auth 5xx keeps the session), C51 password Show/Hide (PR #2), D49 "Read on Website" (PR #5).
# Guards (any failure stops before deploy):
#   0. remote CI: serverless-ci concluded success on exactly $SHA
#   1. clean worktree $WT at EXACTLY $SHA; $SHA descends from production 37146d6; its serverless/ tree differs from the
#      cms-dev-tested candidate e436698 (deployment 45d6f3c1) by EXACTLY the reviewed live-off patch (patch-id gate)
#   1b. the release's OWN neon_prod.py (READ ONLY) sees production at applied 20, pending 0: every migration file in the
#       release is applied in production with the same digest (0021 included), and nothing is pending
#   1c. no payment / auth / session / config path changed vs 37146d6 (checkout, Razorpay, webhooks, /api/auth, session
#       claim, neon-auth, psu-auth) except the live-off files, whose whole diff must be the reviewed patch
#   1d. release order: the current production deployment is the D47 live-off release 2d9c6c9 (D47 accepted first)
#   2. wrangler.toml production section as reviewed (bucket, prefix, origins, collection off) with
#      RAZORPAY_ALLOW_LIVE = "false" (security audit R1, owner decision 2026-10-26)
# Release SHA since 2026-10-26: a13a1d0 = b7b3862 (reviewed D48) + the live-off patch (same patch as PR #8 / 2d9c6c9).
#   3. production secret NAMES as reviewed (values never read); 3b. production has 0 price plans (READ ONLY)
#   4. npm ci; vitest; production build; pages check; collection off; production CSP; D47 + D48 outputs present
#   5. records the current production deployment (rollback target) before deploying
set -euo pipefail
TOOL=$(cd "$(dirname "$0")" && pwd)
source "$TOOL/lib_gates.sh"
SHA=${SHA:?set SHA to the full D48 release commit}
BASE_SHA=37146d667f789036f97c8c82e3bfb071515dae96      # production code before D47/D48 (Pages 137d252e)
D47_SHA=2d9c6c9faf678aa79af0e673e5ac4a46ab933c5a       # D47 live-off release = cebba2a + live-off patch (production first)
TESTED=e436698f049bde621d560f5a956e82afa6b4fd28        # cms-dev-tested candidate (main + PR #2 + PR #5)
WT=${WT:-/d/financepsuguide-d48-live-off}
DATA_API=https://ep-odd-hill-azmr9yq0.apirest.c-3.ap-southeast-1.aws.neon.tech/neondb/rest/v1
PY=${PY:?set PY to a python with psycopg}
EV=$(cd "$(dirname "$0")/.." && pwd)/logs; mkdir -p "$EV"
die() { echo "REFUSED: $*" >&2; exit 1; }
step() { echo "[$(date +%H:%M:%S)] $*"; }

step "0 remote CI on $SHA"
ci=$(gh run list --repo Sasisundar2211/finance_psu_guide --commit "$SHA" --workflow serverless-ci --json conclusion,databaseId \
     --jq '[.[]|select(.conclusion=="success")|.databaseId]|first // empty') || die "gh run list failed"
[ -n "$ci" ] || die "no successful serverless-ci run on $SHA"
echo "   OK: serverless-ci success, run $ci"

step "1 clean worktree at $SHA"
cd "$WT" || die "worktree $WT missing (git worktree add --detach $WT $SHA)"
[ "$(git rev-parse HEAD)" = "$SHA" ] || die "HEAD is not $SHA"
[ -z "$(git status --porcelain)" ] || die "worktree not clean"
git merge-base --is-ancestor "$BASE_SHA" "$SHA" || die "$SHA does not descend from production $BASE_SHA"
g=$(git diff "$TESTED" "$SHA" -- serverless | live_off_patch_gate) \
  || die "serverless/ vs the cms-dev-tested candidate $TESTED: ${g#REFUSED: }"
echo "   OK: serverless/ = the cms-dev-tested candidate ${TESTED:0:7} + only the reviewed live-off patch"
cd serverless

step "1b production ledger through the release's own neon_prod.py (READ ONLY)"
plan=$(cd scripts && "$PY" neon_prod.py --production plan 2>&1) || die "neon_prod plan: $plan"
grep -qE "applied: 20; pending: 0" <<<"$plan" || die "release migrations do not match production: $(tail -2 <<<"$plan")"
[ "$(ls db/migrations/*.sql | wc -l | tr -d " ")" = 20 ] || die "release does not carry exactly the 20 applied migration files"
grep -E "^applied" <<<"$plan" | tee "$EV/02-ledger-before-d48.txt"

step "1c no payment / auth / session / config change vs $BASE_SHA"
bad=$(git diff --name-only "$BASE_SHA" "$SHA" -- . | grep -iE 'checkout|razorpay|payment|webhook|/api/auth|session|neon-auth|psu-auth|wrangler\.toml' \
      | grep -vxF -e serverless/wrangler.toml -e serverless/test/checkout.test.js -e serverless/test/release-config.test.js || true)
[ -z "$bad" ] || die "release touches payment/auth/session/config files: $bad"
# shellcheck disable=SC2086
g=$(git -C .. diff "$BASE_SHA" "$SHA" -- $LIVE_OFF_FILES | live_off_patch_gate) || die "live-off files: ${g#REFUSED: }"
echo "   OK: no checkout, Razorpay, webhook, auth or session file changed; wrangler.toml + 2 tests = $g"

step "1d release order: production must be the D47 release"
deps=$(npx wrangler pages deployment list --project-name finance-psu-guide --environment production 2>/dev/null)
current=$(grep -m1 -E 'Production +│ main +│' <<<"$deps" | awk -F'│' '{gsub(/ /,"",$5); print $5}')
if [ "$current" = "${D47_SHA:0:7}" ]; then
  echo "   OK: production is D47 ${D47_SHA:0:7}"
elif [ "${1:-}" = "--deploy" ]; then
  die "current production source is '$current', expected D47 ${D47_SHA:0:7} (deploy and accept D47 first)"
else
  echo "   PENDING: production is '$current', not D47 ${D47_SHA:0:7} — a --deploy run refuses until D47 is in production"
fi

step "2 wrangler.toml production section (RAZORPAY_ALLOW_LIVE must be \"false\", audit R1 2026-10-26)"
toml=$(sed 's/#.*$//' wrangler.toml | sed -n '/^\[vars\]/,$p')
for want in 'ALLOWED_ORIGINS = "https://financepsuguide.com"' 'CMS_R2_PREFIX = "prod"' \
            'ANALYTICS_COLLECTION = "off"' 'bucket_name = "finance-psu-content"'; do
  grep -qF "$want" <<<"$toml" || die "wrangler.toml production section lacks: $want"
done
grep -qE 'SMS_PROVIDER|MSG91' <<<"$toml" && die "wrangler.toml configures SMS"
g=$(live_off_toml_gate "$toml") || die "${g#REFUSED: }"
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
LOG="$EV/02-vitest-d48.txt"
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
for f in sitemap.xml robots.txt favicon.ico favicon.svg admin/ui/homepage.js; do [ -s "public/$f" ] || die "public/$f missing"; done
[ -s functions/api/home.js ] || die "functions/api/home.js (GET /api/home mount) missing"
grep -qxF 'https://:project.pages.dev/*' public/_headers && grep -qxF 'https://:version.:project.pages.dev/*' public/_headers \
  || die "_headers lacks the pages.dev noindex rules"
grep -v '^#' public/_headers | grep -q 'financepsuguide\.com' && die "_headers rules must not name the custom domain"
git -C .. status --porcelain | grep -vE ' serverless/public/(static/js/config\.js|_headers)$' | grep -q . && die "build changed files other than config.js/_headers"
echo "   OK: built for production with collection off; D47 + D48 outputs present; only config.js and _headers regenerated"

step "5 current production deployment (rollback target)"
sed -n '1,8p' <<<"$deps" | tee "$EV/02-production-deployments-before-d48.txt"

CMD="npx wrangler pages deploy public --project-name finance-psu-guide --branch main --commit-hash $SHA --commit-message release-D48-homepage-$(date +%Y%m%d) --commit-dirty=true"
echo "deploy command: $CMD"
[ "${1:-}" = "--deploy" ] || { echo "dry run: nothing deployed"; exit 0; }
read -r -p "Type exactly 'DEPLOY D48 ${SHA:0:7} TO PRODUCTION': " ok
[ "$ok" = "DEPLOY D48 ${SHA:0:7} TO PRODUCTION" ] || die "confirmation did not match; nothing deployed"
$CMD
