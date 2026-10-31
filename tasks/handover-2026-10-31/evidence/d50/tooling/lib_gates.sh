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

# Security audit R1 (owner decision 2026-10-26): production ships RAZORPAY_ALLOW_LIVE = "false". The ONLY change allowed
# to these files is the reviewed patch (PR #8; cherry-picked as 2d9c6c9 on D47 and a13a1d0 on D48), identified by its
# stable patch-id, so no other payment, checkout or config line can ride along. Same functions as the D47 tooling
# (production-d47-2026-10-20/tooling/lib_gates.sh, tested by its test_gates.sh).
LIVE_OFF_PATCH_ID=fc880b8441c0366c1fafc5fbfc598224c35336aa
LIVE_OFF_FILES="serverless/wrangler.toml serverless/test/checkout.test.js serverless/test/release-config.test.js"

# stdin = a git diff restricted to $LIVE_OFF_FILES (or the whole serverless/ tree vs the tested candidate)
live_off_patch_gate() {
  local id
  id=$(git patch-id --stable | cut -d' ' -f1)
  [ "$id" = "$LIVE_OFF_PATCH_ID" ] || { echo "REFUSED: diff is not exactly the reviewed RAZORPAY_ALLOW_LIVE=false patch (patch-id ${id:-none})"; return 1; }
  echo "OK: diff is exactly the reviewed RAZORPAY_ALLOW_LIVE=false patch (${LIVE_OFF_PATCH_ID:0:12})"
}

# $1 = wrangler.toml production section ([vars] onward), comments stripped
live_off_toml_gate() {
  local lines
  lines=$(grep -E '^[[:space:]]*RAZORPAY_ALLOW_LIVE[[:space:]]*=' <<<"$1" || true)
  [ "$(grep -c . <<<"$lines")" = 1 ] || { echo "REFUSED: production must set RAZORPAY_ALLOW_LIVE exactly once"; return 1; }
  grep -qE '^RAZORPAY_ALLOW_LIVE = "false"[[:space:]]*$' <<<"$lines" || { echo "REFUSED: production RAZORPAY_ALLOW_LIVE is not \"false\" — LIVE activation is a separate release"; return 1; }
  echo "OK: production RAZORPAY_ALLOW_LIVE = \"false\" (LIVE keys refused, checkout 503)"
}

# D50: every changed path is on the reviewed list. stdin = `git diff --name-only BASE SHA`.
d50_paths_gate() {
  local bad
  bad=$(grep -vE '^serverless/public/static/js/(ux|learn|pages|psu-auth)\.js$|^serverless/public/static/css/site\.css$|^serverless/public/admin/(app|model)\.js$|^serverless/public/admin/ui/(blog|announcements|common|courses|resource-row|command-menu)\.js$|^serverless/public/([a-z0-9/_-]+/)?(index|404)\.html$|^serverless/partials/header\.html$|^serverless/test/ux\.test\.js$|^docs/DECISIONS\.md$|^tasks/d50-requirements-status-2026-10-31\.md$' || true)
  [ -z "$bad" ] || { echo "REFUSED: D50 changes files outside its scope:"; echo "$bad" | sed 's/^/   /'; return 1; }
  echo "OK: every changed path is a reviewed D50 UI file, test or record; no Worker, API, migration, config or dependency"
}
# stdin = `git diff -U0 BASE SHA -- serverless/public/static/js/psu-auth.js`. Sign-in code: only the draft clean-up may be added, nothing removed.
d50_auth_gate() {
  local body bad
  body=$(grep -E '^[+-]' | grep -vE '^(\+\+\+|---) ')
  bad=$(grep -E '^-' <<<"$body" || true)
  [ -z "$bad" ] || { echo "REFUSED: D50 removes sign-in code:"; echo "$bad" | head -5; return 1; }
  bad=$(grep -E '^\+' <<<"$body" | grep -vE '^\+ *((// D50-6:.*|function clearDrafts\(\) \{|try \{|for \(let i = sessionStorage\.length - 1; i >= 0; i -= 1\) \{|const key = sessionStorage\.key\(i\);|if \(key && key\.startsWith\("psu\.draft\."\)\) sessionStorage\.removeItem\(key\);|\}|\} catch \{ /\* storage blocked: nothing was stored \*/ \}|clearDrafts\(\);))?$' || true)
  [ -z "$bad" ] || { echo "REFUSED: D50 adds other sign-in code:"; echo "$bad" | head -5; return 1; }
  echo "OK: psu-auth.js gains only the draft clean-up"
}
# stdin = `git diff -U0 BASE SHA -- serverless/public/static/js/learn.js serverless/public/static/js/pages.js`. These files also hold checkout and access code.
d50_sensitive_lines_gate() {
  local bad
  bad=$(grep -E '^[+-]' | grep -vE '^(\+\+\+|---) ' | grep -iE 'razorpay|createOrder|verifyPayment|startCheckout|confirmOrder|apiFetch|PSU\.rpc|api\.rpc|/api/checkout|entitle|/api/assets/|/pdf' | grep -vE '/api/assets/readable' || true)
  [ -z "$bad" ] || { echo "REFUSED: D50 changes a payment or access line:"; echo "$bad" | head -5; return 1; }
  echo "OK: no payment, session, entitlement or PDF line changes in learn.js or pages.js"
}
# stdin = `git diff -U0 BASE SHA -- '*.html'`. Only the shared header script, the theme control and the list skeletons change.
d50_html_gate() {
  local body bad
  body=$(grep -E '^[+-]' | grep -vE '^(\+\+\+|---) ')
  bad=$(grep -E '^-' <<<"$body" | grep -vE '^- *<div id="(library|exam-folders|model-sets|courses|mocks|posts)" aria-live="polite"></div>$' || true)
  [ -z "$bad" ] || { echo "REFUSED: D50 removes page lines:"; echo "$bad" | head -5; return 1; }
  bad=$(grep -E '^\+' <<<"$body" | grep -vE '^\+ *(<script src="/static/js/ux\.js"></script>|<li class="nav-item">|</li>|<button class="btn btn-sm theme-toggle" type="button" id="theme-toggle" hidden><span aria-hidden="true">◐</span></button>|<div id="(library|exam-folders|model-sets|courses|mocks|posts)" aria-live="polite"><div class="skeleton-grid" aria-hidden="true">(<div class="skeleton-card"></div>){3}</div><p class="visually-hidden skeleton-note">Loading…</p></div>)$' || true)
  [ -z "$bad" ] || { echo "REFUSED: D50 adds other page lines:"; echo "$bad" | head -5; return 1; }
  echo "OK: pages change only by the ux.js tag, theme control and list skeletons"
}
