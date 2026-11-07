#!/usr/bin/env bash
# Post-deploy production checks for the D53 release, from the D48 verifier plus the D50 section. READ ONLY / non-mutating requests only:
# no sign-in, no order, no price plan, no CMS write.
#
#   bash 05_post_deploy_d47.sh            (from this tooling directory; needs wrangler login + python)
#
# 1. Cloudflare: production deployment is the D47 release and binds RAZORPAY_ALLOW_LIVE = "false" (check_live_flag.py)
# 2. Payment disable: anonymous same-origin create-order / verify-payment with well-formed ids. The handler validates
#    input, then the Razorpay key/flag gate, then the session: 503 PAYMENT_UNAVAILABLE = the bound key is refused (LIVE
#    key with the flag "false", or no key); 401 = a TEST key passed the gate and stopped at the session. No SQL runs
#    before either answer. Reported as the production key mode, without reading any secret.
# 3. SEO: sitemap.xml, robots.txt, favicons 200; one canonical + a description on key pages; pages.dev noindex
# 4. Security headers: CSP (no unsafe-inline/eval, no beacon), X-Frame-Options, nosniff, HSTS
# 5. Auth + protected content: login/signup pages 200; anonymous PDF and admin APIs 401; forged bearer 401
set -uo pipefail
TOOL=$(cd "$(dirname "$0")" && pwd)
W_TOOLS=$(dirname "$TOOL")
SITE=https://financepsuguide.com
UA="Mozilla/5.0 (post-deploy-check)"
WT=${WT:?set WT to the d51 worktree}
PY=${PY:?set PY to a python with psycopg}
SHA=${SHA:?set SHA to the deployed commit: the full 40 characters, or the first 7}
[[ "$SHA" =~ ^[0-9a-f]{7}$|^[0-9a-f]{40}$ ]] || { echo "SHA must be 7 or 40 lowercase hex characters"; exit 2; }
SHORT=${SHA:0:7}   # wrangler's deployment list shows only the first 7 characters of the source commit
# Defaults are the D53 release's own values, so its recorded evidence reruns unchanged. A later release passes its own.
ROLLBACK=${ROLLBACK:-e8fb7cc1-aa8f-4d32-b9ed-05c898a4d70a}   # the deployment production must be able to return to
EXPECT_ID=${EXPECT_ID:-}                                      # when set, the exact deployment that must be current
LEDGER=${LEDGER:-applied: 21; pending: 0}                    # the exact migration ledger line production must report
pass=0; fail=0
ok() { pass=$((pass + 1)); echo "PASS $*"; }
no() { fail=$((fail + 1)); echo "FAIL $*"; }
code() { curl -s -o /dev/null -m 20 -A "$UA" -w '%{http_code}' "$@"; }

echo "== 1 Cloudflare production binding"
if (cd "$WT/serverless" && "$PY" "$TOOL/check_live_flag.py" "$SHA"); then ok "deployment is $SHA and binds RAZORPAY_ALLOW_LIVE=\"false\""; else no "Cloudflare binding"; fi

echo "== 2 payment disable (anonymous, non-mutating)"
for ep in "create-order|{\"targetType\":\"course\",\"planId\":\"00000000-0000-4000-8000-000000000001\"}" \
          "verify-payment|{\"razorpayOrderId\":\"order_ABCDEFGHIJ1234\",\"razorpayPaymentId\":\"pay_ABCDEFGHIJ1234\",\"razorpaySignature\":\"x\"}"; do
  name=${ep%%|*}; body=${ep#*|}
  r=$(curl -s -m 20 -A "$UA" -w ' HTTP %{http_code}' -X POST "$SITE/api/checkout/$name" -H "Origin: $SITE" -H 'Content-Type: application/json' -d "$body")
  case "$r" in
    *"HTTP 503"*PAYMENT_UNAVAILABLE*|*PAYMENT_UNAVAILABLE*"HTTP 503"*) ok "$name 503 PAYMENT_UNAVAILABLE -> bound key refused (LIVE key with flag false, or no key)";;
    *"HTTP 401"*) ok "$name 401 -> gate passed: bound key is TEST (stopped at session; nothing purchasable, 0 plans)";;
    *) no "$name unexpected: $r";;
  esac
done

echo "== 3 SEO"
for p in /sitemap.xml /robots.txt /favicon.ico /favicon.svg; do c=$(code "$SITE$p"); [ "$c" = 200 ] && ok "$p 200" || no "$p $c"; done
for p in / /library/ /privacy-policy/ /refund-policy/; do
  html=$(curl -s -m 20 -A "$UA" "$SITE$p")
  n=$(grep -c 'rel="canonical" href="https://financepsuguide.com' <<<"$html"); d=$(grep -c '<meta name="description"' <<<"$html")
  [ "$n" = 1 ] && [ "$d" -ge 1 ] && ok "$p canonical=1 description" || no "$p canonical=$n description=$d"
done
xr=$(curl -sI -m 20 -A "$UA" https://finance-psu-guide.pages.dev/ | grep -i '^x-robots-tag' | tr -d '\r')
grep -qi noindex <<<"$xr" && ok "pages.dev $xr" || no "pages.dev X-Robots-Tag missing"

echo "== 4 security headers"
h=$(curl -sI -m 20 -A "$UA" "$SITE/" | tr -d '\r')
csp=$(grep -i '^content-security-policy:' <<<"$h")
[ -n "$csp" ] && ! grep -qiE "unsafe-inline|unsafe-eval|cloudflareinsights|jsdelivr" <<<"$csp" && ok "CSP present, no unsafe-inline/eval/beacon/jsDelivr" || no "CSP: $csp"
grep -qi '^x-frame-options: DENY' <<<"$h" && ok "X-Frame-Options DENY" || no "X-Frame-Options"
grep -qi '^x-content-type-options: nosniff' <<<"$h" && ok "nosniff" || no "nosniff"
grep -i '^strict-transport-security' <<<"$h" | sed 's/^/INFO /'

echo "== 5 auth and protected content (anonymous)"
for p in /accounts/login/ /accounts/signup/; do c=$(code "$SITE$p"); [ "$c" = 200 ] && ok "$p 200" || no "$p $c"; done
# A real published document id from the public catalog (ids are public; the bytes are not).
ASSET=$(curl -s -m 20 -A "$UA" "$SITE/api/catalog" | grep -oE '"id": ?"[0-9a-f-]{36}"' | head -1 | grep -oE '[0-9a-f-]{36}')
[ -n "$ASSET" ] && ok "catalog lists published documents" || no "no document id in /api/catalog"
c=$(code "$SITE/api/assets/$ASSET/pdf"); [ "$c" = 401 ] && ok "anonymous PDF 401 (real document)" || no "anonymous PDF $c"
c=$(code -H 'Authorization: Bearer forged.token.value' -H 'x-psu-session: PSU01-forged' "$SITE/api/assets/$ASSET/pdf"); [ "$c" = 401 ] && ok "forged bearer PDF 401" || no "forged PDF $c"  # gitleaks:allow (deliberately fake token, the check expects a 401)
for p in /api/admin/catalog /api/admin/students; do c=$(code "$SITE$p"); [ "$c" = 401 ] && ok "$p 401" || no "$p $c"; done

echo "== 6 D48 content and scope"
r=$(curl -s -m 20 -A "$UA" -w '\n%{http_code}' "$SITE/api/home"); c=${r##*$'\n'}; b=${r%$'\n'*}
[ "$c" = 200 ] && ok "/api/home 200" || no "/api/home $c"
"$PY" -c 'import json,sys;d=json.loads(sys.argv[1]);h=d.get("homepage");sys.exit(0 if isinstance(d,dict) and h=={} else 1)' "$b" 2>/dev/null && ok "/api/home homepage is {} (no owner overrides)" || no "/api/home homepage is not {}"
html=$(curl -s -m 20 -A "$UA" "$SITE/")
grep -q 'home-content.js' <<<"$html" && ok "homepage loads home-content.js" || no "homepage lacks home-content.js"
grep -q 'data-hero-text="line1"' <<<"$html" && grep -q 'hero-art-800' <<<"$html" && ok "homepage has the HTML hero and its picture" || no "HTML hero missing"
grep -q 'data-toggle-password' <<<"$(curl -s -m 20 -A "$UA" "$SITE/accounts/login/")" && ok "login has the Show password control (C51)" || no "login lacks the Show password control"
for f in admin/ui/homepage.js static/js/home-content.js static/js/config.js; do
  a=$(curl -s -m 20 -A "$UA" "$SITE/$f" | shasum -a 256 | cut -c1-64); l=$(shasum -a 256 < "$WT/serverless/public/$f" | cut -c1-64)
  [ "$a" = "$l" ] && ok "/$f matches the guarded build" || no "/$f differs from the guarded build"
done
c=$(code "$SITE/api/admin/homepage"); [ "$c" = 401 ] && ok "/api/admin/homepage 401" || no "/api/admin/homepage $c"

echo "== 7 every published document, anonymous"
ids=$(curl -s -m 20 -A "$UA" "$SITE/api/catalog" | grep -oE '"id": ?"[0-9a-f-]{36}"' | grep -oE '[0-9a-f-]{36}' | sort -u)
n=0; other=0; for i in $ids; do n=$((n + 1)); c=$(code "$SITE/api/assets/$i/pdf"); [ "$c" = 401 ] || other=$((other + 1)); done
[ "$n" = 26 ] && ok "catalog lists 26 documents" || no "catalog lists $n documents, expected 26"
[ "$other" = 0 ] && ok "all $n documents answer 401 anonymously" || no "$other of $n documents did not answer 401"

echo "== 8 Cloudflare identity and rollback readiness"
deps=$(cd "$WT/serverless" && npx wrangler pages deployment list --project-name finance-psu-guide --environment production 2>/dev/null)
row=$(grep -m1 -E 'Production +│ main +│' <<<"$deps"); id=$(awk -F'│' '{gsub(/ /,"",$2); print $2}' <<<"$row"); src=$(awk -F'│' '{gsub(/ /,"",$5); print $5}' <<<"$row")
echo "INFO current production deployment: $id source $src"
[ "$src" = "$SHORT" ] && ok "production source is $SHORT (abbreviated by wrangler)" || no "production source is $src, expected $SHORT"
[ -n "$id" ] && [[ "$id" != "$ROLLBACK"* && "$ROLLBACK" != "$id"* ]] && ok "current deployment $id is not the rollback target" || no "current deployment is the rollback target or unknown: $id"
if [ -n "$EXPECT_ID" ]; then [[ "$id" == "$EXPECT_ID"* ]] && ok "current deployment is the expected $EXPECT_ID" || no "current deployment is $id, expected $EXPECT_ID"; fi
grep -q "$ROLLBACK" <<<"$deps" && ok "rollback ${ROLLBACK:0:8} still listed" || no "rollback ${ROLLBACK:0:8} not listed"
c=$(code "https://${ROLLBACK:0:8}.finance-psu-guide.pages.dev/"); [ "$c" = 200 ] && ok "rollback URL 200" || no "rollback URL $c"

echo "== 9 production database unchanged (READ ONLY)"
plan=$(cd "$WT/serverless/scripts" && "$PY" neon_prod.py --production plan 2>&1); grep -qxF "$LEDGER" <<<"$plan" && ok "ledger $LEDGER" || no "ledger is '$(tail -1 <<<"$plan")', expected '$LEDGER'"
plans=$("$PY" -B "$W_TOOLS/d48-release/prod_plans_count.py" 2>&1 | tail -1); [ "$plans" = 0 ] && ok "0 price plans" || no "price plans: $plans"

echo "== D50 UX shell"
ux=$(curl -s -m 20 "$SITE/static/js/ux.js"); grep -q 'RECENTLY_VIEWED_ENABLED = false' <<<"$ux" && ok "ux.js live, recently viewed off" || no "ux.js missing or recently viewed on"
# Read the page first: with pipefail, grep -q closing the pipe early makes curl fail on a larger page.
for p in / /library/ /refund-policy/ /admin/; do page=$(curl -s -m 20 "$SITE$p"); grep -q '<script src="/static/js/ux.js"></script>' <<<"$page" && ok "$p loads ux.js" || no "$p does not load ux.js"; done
echo "== D53"
grep -q 'DARK_MODE_ENABLED = true' <<<"$ux" && ok "dark mode on" || no "dark mode not on"
for p in /static/css/site.css /static/fonts/poppins-latin-600-normal.woff2; do cc=$(curl -sI -m 20 "$SITE$p" | grep -i '^cache-control' | tr -d '\r'); grep -q 'public, max-age' <<<"$cc" && ok "$p $cc" || no "$p $cc"; done
cc=$(curl -sI -m 20 "$SITE/dashboard/" | grep -i '^cache-control' | tr -d '\r'); grep -qi 'no-store' <<<"$cc" && ok "/dashboard/ $cc" || no "/dashboard/ $cc"
cc=$(curl -sI -m 20 "$SITE/accounts/login/" | grep -i '^cache-control' | tr -d '\r'); grep -qi 'no-store' <<<"$cc" && ok "/accounts/login/ $cc" || no "/accounts/login/ $cc"
cc=$(curl -s -D - -o /dev/null -m 20 "$SITE/api/assets/$ASSET/pdf" | grep -i '^cache-control' | tr -d '\r'); grep -qi 'no-store' <<<"$cc" && ok "PDF route $cc" || no "PDF route '$cc'"
echo "summary: $pass PASS, $fail FAIL (owner steps run separately)"
[ "$fail" = 0 ]
