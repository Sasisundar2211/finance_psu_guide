#!/usr/bin/env bash
# Post-deploy production checks for the D47 live-off release (2d9c6c9). READ ONLY / non-mutating requests only:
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
SITE=https://financepsuguide.com
UA="Mozilla/5.0 (post-deploy-check)"
PY=${PY:-/d/financepsuguide/.venv/Scripts/python.exe}
SHA=2d9c6c9
pass=0; fail=0
ok() { pass=$((pass + 1)); echo "PASS $*"; }
no() { fail=$((fail + 1)); echo "FAIL $*"; }
code() { curl -s -o /dev/null -m 20 -A "$UA" -w '%{http_code}' "$@"; }

echo "== 1 Cloudflare production binding"
if (cd /d/financepsuguide-d47-live-off/serverless && "$PY" "$TOOL/check_live_flag.py" "$SHA"); then ok "deployment is $SHA and binds RAZORPAY_ALLOW_LIVE=\"false\""; else no "Cloudflare binding"; fi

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
[ -n "$csp" ] && ! grep -qiE "unsafe-inline|unsafe-eval|cloudflareinsights" <<<"$csp" && ok "CSP present, no unsafe-inline/eval/beacon" || no "CSP: $csp"
grep -qi '^x-frame-options: DENY' <<<"$h" && ok "X-Frame-Options DENY" || no "X-Frame-Options"
grep -qi '^x-content-type-options: nosniff' <<<"$h" && ok "nosniff" || no "nosniff"
grep -i '^strict-transport-security' <<<"$h" | sed 's/^/INFO /'

echo "== 5 auth and protected content (anonymous)"
for p in /accounts/login/ /accounts/signup/; do c=$(code "$SITE$p"); [ "$c" = 200 ] && ok "$p 200" || no "$p $c"; done
# A real published document id from the public catalog (ids are public; the bytes are not).
ASSET=$(curl -s -m 20 -A "$UA" "$SITE/api/catalog" | grep -oE '"id": ?"[0-9a-f-]{36}"' | head -1 | grep -oE '[0-9a-f-]{36}')
[ -n "$ASSET" ] && ok "catalog lists published documents" || no "no document id in /api/catalog"
c=$(code "$SITE/api/assets/$ASSET/pdf"); [ "$c" = 401 ] && ok "anonymous PDF 401 (real document)" || no "anonymous PDF $c"
c=$(code -H 'Authorization: Bearer forged.token.value' -H 'x-psu-session: PSU01-forged' "$SITE/api/assets/$ASSET/pdf"); [ "$c" = 401 ] && ok "forged bearer PDF 401" || no "forged PDF $c"
for p in /api/admin/catalog /api/admin/students; do c=$(code "$SITE$p"); [ "$c" = 401 ] && ok "$p 401" || no "$p $c"; done

echo "summary: $pass PASS, $fail FAIL (owner sign-in, owner access and PDF reading are checked by the owner in a browser)"
[ "$fail" = 0 ]
