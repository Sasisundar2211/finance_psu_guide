# Pure gate functions for 02_deploy_d47.sh (sourced; also exercised by test_gates.sh). They read NAMES and PATHS only —
# never a secret value. Each prints one OK/REFUSED line and returns non-zero on refusal.

RAZORPAY_NAMES="RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET RAZORPAY_WEBHOOK_SECRET"
CORE_NAMES="D32_DEVICE_SECRET D32_KEY_SECRET NEON_AUTH_BASE_URL NEON_WORKER_DATABASE_URL"

# $1 = space-separated production secret NAMES (from `wrangler pages secret list`, values discarded).
# Approved inventory since 2026-10-20 13:01–13:12 IST: the 4 core names + all 3 Razorpay names, nothing else of note.
secret_names_gate() {
  local names=" $1 " s have=0 missing=""
  for s in $CORE_NAMES; do
    [[ $names == *" $s "* ]] || { echo "REFUSED: production secret $s missing"; return 1; }
  done
  for s in $RAZORPAY_NAMES; do
    if [[ $names == *" $s "* ]]; then have=$((have + 1)); else missing="$missing $s"; fi
  done
  [ "$have" = 3 ] || { echo "REFUSED: Razorpay secrets must be present all three together ($have/3; missing:$missing)"; return 1; }
  for s in $1; do
    case "$s" in
      RAZORPAY_KEY_ID|RAZORPAY_KEY_SECRET|RAZORPAY_WEBHOOK_SECRET) ;;
      RAZORPAY_*) echo "REFUSED: unexpected Razorpay secret $s (e.g. a RAZORPAY_ALLOW_LIVE override of wrangler.toml)"; return 1 ;;
      SMS_PROVIDER|MSG91_*) echo "REFUSED: SMS secret $s must be absent"; return 1 ;;
      ANALYTICS_COLLECTION|PUBLIC_ANALYTICS_COLLECTION) echo "REFUSED: $s must not be overridden by a secret"; return 1 ;;
    esac
  done
  echo "OK: 4 core secrets; Razorpay KEY_ID + KEY_SECRET + WEBHOOK_SECRET present together; no SMS; no overrides"
}

# stdin = `git diff --name-only BASE SHA`. D47 may touch only the technical-SEO files, its tests and the decision record.
d47_paths_gate() {
  local bad
  bad=$(grep -vE '^serverless/public/([a-z0-9/_-]+/)?(index|404)\.html$|^serverless/public/(sitemap\.xml|robots\.txt|favicon\.ico|favicon\.svg)$|^serverless/scripts/build-config\.mjs$|^serverless/test/(seo|build-config|site-content)\.test\.js$|^docs/DECISIONS\.md$' || true)
  [ -z "$bad" ] || { echo "REFUSED: D47 changes files outside its SEO scope:"; echo "$bad" | sed 's/^/   /'; return 1; }
  echo "OK: every changed path is an SEO page/asset, build-config.mjs, a D47 test or DECISIONS.md"
}

# stdin = `git diff -U0 BASE SHA -- '*.html' serverless/scripts/build-config.mjs`. Only the D47 head tags (HTML) and the
# pages.dev noindex rules (build-config) may be ADDED; nothing may be removed, so no script, CSP, checkout or analytics
# line can change.
d47_lines_gate() {
  local body bad
  body=$(grep -E '^[+-]' | grep -vE '^(\+\+\+|---) ')
  bad=$(grep -E '^-' <<<"$body" || true)
  [ -z "$bad" ] || { echo "REFUSED: D47 removes lines from pages/build-config:"; echo "$bad" | head -5 | sed 's/^/   /'; return 1; }
  bad=$(grep -E '^\+' <<<"$body" | grep -vE '^\+ *(<link rel="icon" href="/favicon\.(ico|svg)"[^>]*>|<link rel="canonical" href="https://financepsuguide\.com/[a-z0-9/-]*">|<meta name="description" content="[^"<>]*">)$' \
    | grep -vE '^\+(# .*|#|https://:project\.pages\.dev/\*|https://:version\.:project\.pages\.dev/\*|  X-Robots-Tag: noindex|)$' || true)
  [ -z "$bad" ] || { echo "REFUSED: D47 adds lines that are not SEO head tags or the pages.dev noindex rules:"; echo "$bad" | head -5 | sed 's/^/   /'; return 1; }
  echo "OK: only icon/canonical/description tags and the pages.dev noindex rules are added; nothing removed"
}

# $1 = production plan-row count (course + mock price plans, read-only). D47 loads the Razorpay secrets installed on
# 2026-10-20; it must not also make anything purchasable, so it deploys only while no plan exists.
no_plans_gate() {
  [[ $1 =~ ^[0-9]+$ ]] || { echo "REFUSED: production plan count unreadable ($1)"; return 1; }
  [ "$1" = 0 ] || { echo "REFUSED: production has $1 price plan(s); deploying D47 would activate checkout with the new Razorpay secrets — owner decides the release order"; return 1; }
  echo "OK: 0 production price plans — the loaded Razorpay secrets cannot take a payment"
}
