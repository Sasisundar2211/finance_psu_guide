#!/usr/bin/env bash
# Tests for lib_gates.sh: synthetic secret-NAME inventories (no values exist here) and synthetic + real D47 diffs.
#   bash test_gates.sh        (exit 0 = every case behaves as expected)
set -u
source "$(cd "$(dirname "$0")" && pwd)/lib_gates.sh"
WT=${WT:-/d/financepsuguide-d47-deploy}; BASE=37146d6; SHA=cebba2a
pass=0; fail=0
expect() {  # expect ok|refused "<case>" <command...>
  local want=$1 name=$2; shift 2
  local out; out=$("$@" 2>&1); local rc=$?
  if { [ "$want" = ok ] && [ $rc = 0 ]; } || { [ "$want" = refused ] && [ $rc != 0 ]; }; then
    pass=$((pass + 1)); echo "PASS [$want] $name — $out" | head -1
  else
    fail=$((fail + 1)); echo "FAIL [$want] $name — rc=$rc $out" | head -3
  fi
}
CORE="D32_DEVICE_SECRET D32_KEY_SECRET NEON_AUTH_BASE_URL NEON_WORKER_DATABASE_URL"
FULL="$CORE RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET RAZORPAY_WEBHOOK_SECRET"

echo "== secret-name inventories"
expect ok      "complete: core + all 3 Razorpay"                   secret_names_gate "$FULL"
expect ok      "complete, different order"                         secret_names_gate "RAZORPAY_WEBHOOK_SECRET $CORE RAZORPAY_KEY_SECRET RAZORPAY_KEY_ID"
expect refused "missing: no Razorpay names (pre-2026-10-20 state)" secret_names_gate "$CORE"
expect refused "partial: KEY_ID only"                              secret_names_gate "$CORE RAZORPAY_KEY_ID"
expect refused "partial: KEY_SECRET only"                          secret_names_gate "$CORE RAZORPAY_KEY_SECRET"
expect refused "partial: WEBHOOK_SECRET only"                      secret_names_gate "$CORE RAZORPAY_WEBHOOK_SECRET"
expect refused "partial: KEY_ID + KEY_SECRET (no webhook secret)"  secret_names_gate "$CORE RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET"
expect refused "partial: KEY_ID + WEBHOOK_SECRET"                  secret_names_gate "$CORE RAZORPAY_KEY_ID RAZORPAY_WEBHOOK_SECRET"
expect refused "partial: KEY_SECRET + WEBHOOK_SECRET"              secret_names_gate "$CORE RAZORPAY_KEY_SECRET RAZORPAY_WEBHOOK_SECRET"
expect refused "look-alike name RAZORPAY_KEY_ID_OLD, not KEY_ID"   secret_names_gate "$CORE RAZORPAY_KEY_ID_OLD RAZORPAY_KEY_SECRET RAZORPAY_WEBHOOK_SECRET"
expect refused "complete + RAZORPAY_ALLOW_LIVE override"           secret_names_gate "$FULL RAZORPAY_ALLOW_LIVE"
expect refused "complete + SMS_PROVIDER"                           secret_names_gate "$FULL SMS_PROVIDER"
expect refused "complete + MSG91_AUTH_KEY"                         secret_names_gate "$FULL MSG91_AUTH_KEY"
expect refused "complete + ANALYTICS_COLLECTION override"          secret_names_gate "$FULL ANALYTICS_COLLECTION"
expect refused "complete but a core secret missing"                secret_names_gate "${FULL/NEON_WORKER_DATABASE_URL/}"
expect refused "empty inventory (wrangler failed)"                 secret_names_gate ""

echo "== price plans"
expect ok      "0 plans"                   no_plans_gate 0
expect refused "1 plan"                    no_plans_gate 1
expect refused "unreadable count"          no_plans_gate "psycopg.OperationalError"

echo "== D47 scope, synthetic"
expect ok      "SEO paths"                 d47_paths_gate <<<$'serverless/public/sitemap.xml\nserverless/public/courses/index.html\nserverless/public/404.html\ndocs/DECISIONS.md'
expect refused "payment code path"         d47_paths_gate <<<$'serverless/public/sitemap.xml\nserverless/lib/checkout.js'
expect refused "webhook function"          d47_paths_gate <<<'serverless/functions/api/razorpay/webhook.js'
expect refused "migration"                 d47_paths_gate <<<'serverless/db/migrations/0021_x.sql'
expect refused "wrangler.toml"             d47_paths_gate <<<'serverless/wrangler.toml'
expect refused "browser JS (checkout/analytics)" d47_paths_gate <<<'serverless/public/static/js/pages.js'
expect ok      "added canonical"           d47_lines_gate <<<$'+++ b/x.html\n+    <link rel="canonical" href="https://financepsuguide.com/courses/">'
expect refused "added script tag in a page" d47_lines_gate <<<$'+++ b/x.html\n+    <script src="https://checkout.razorpay.com/v1/checkout.js"></script>'
expect refused "added analytics beacon"    d47_lines_gate <<<$'+++ b/x.html\n+<script defer src="https://static.cloudflareinsights.com/beacon.min.js"></script>'
expect refused "removed line (e.g. CSP)"   d47_lines_gate <<<$'--- a/b.mjs\n-  Content-Security-Policy: default-src self'
expect refused "added CSP header line"     d47_lines_gate <<<$'+++ b/b.mjs\n+  Content-Security-Policy: script-src *'

echo "== D47 scope, real diff $BASE..$SHA"
expect ok      "real D47 paths"            d47_paths_gate < <(git -C "$WT" diff --name-only $BASE $SHA)
expect ok      "real D47 added lines"      d47_lines_gate < <(git -C "$WT" diff -U0 $BASE $SHA -- '*.html' serverless/scripts/build-config.mjs)
expect refused "control: real payment commit diff 9c6c967..95f6a01" d47_paths_gate < <(git -C "$WT" diff --name-only 9c6c967 95f6a01)

echo "summary: $pass PASS, $fail FAIL"
[ $fail = 0 ]
