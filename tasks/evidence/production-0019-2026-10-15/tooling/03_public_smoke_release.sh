#!/usr/bin/env bash
# PRODUCTION PUBLIC smoke (anonymous) for the D41–D44 release (04b1a8a) on https://financepsuguide.com.
# Adapted from production-safe-mode-2026-10-10/tooling/03_public_smoke.sh (RC7): same route/auth/fail-closed/served-
# build checks; content expectations = D42/D43 homepage + Model Question Sets pages + D43 reader, with the 28 AAI
# resources STILL DRAFTS and the AAI layout NOT yet restructured (labels as RC6.2/RC7).
#   bash 03_public_smoke_release.sh <draft asset id> <rollback deployment url> <release build dir (…/serverless/public)> \
#        <new deployment url>
# No credentials. Persistent writes: none (the checkout POST and the analytics beacon must both be refused).
# HTML pages are hashed at the NEW DEPLOYMENT URL: on financepsuguide.com the zone's Cloudflare Email Address
# Obfuscation rewrites the footer mailto link and injects /cdn-cgi/…/email-decode.min.js (zone setting, also on RC7),
# so custom-domain HTML never equals the build byte for byte. JS/CSS are hashed on the custom domain itself.
set -u
SITE=https://financepsuguide.com; ASSET=$1; OLD=$2; BUILD=$3; NEW=$4
UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140 psu-release-smoke'
pass=0; fail=0
check() { if [ "$1" = "$2" ]; then echo "PASS $3"; pass=$((pass+1)); else echo "FAIL $3 (got: $1, want: $2)"; fail=$((fail+1)); fi; }
code() { curl -s -o /dev/null -w '%{http_code}' -A "$UA" "$@"; }
get() { curl -s -A "$UA" "$@"; }
hdr() { curl -s -D - -o /dev/null -A "$UA" "$1" | tr -d '\r' | grep -i "^$2:" | head -1 | cut -d' ' -f2-; }
PY=/d/financepsuguide/.venv/Scripts/python.exe
SID=00000000-0000-4000-8000-000000000000

CID=$(get $SITE/api/courses | $PY -c "import json,sys; c=[x for x in json.load(sys.stdin)['courses'] if 'AAI' in x['title']]; print(c[0]['id'] if c else '')")
for p in / /courses/ "/courses/detail/?id=$CID" /mock-tests/ /library/ /library/practice/ /library/read/ /blog/ \
         /model-question-sets/ /courses/aai-junior-executive/model-question-sets/ /privacy-policy/ \
         /terms-and-conditions/ /refund-policy/ /accounts/login/ /accounts/signup/ /dashboard/ /admin/; do
  check "$(code "$SITE$p")" 200 "GET $p"
done
check "$(code $SITE/api/announcements)" 200 "GET /api/announcements"

# ---- D42/D43 homepage: exactly four modules, in order, with the approved status
HOME_HTML=$(get $SITE/)
check "$(grep -oE 'data-module="[a-z-]+"' <<<"$HOME_HTML" | cut -d'"' -f2 | tr '\n' ' ')" \
      "previous-papers study-material model-question-sets mock-tests " "homepage: four modules in the approved order"
check "$(grep -c 'promo-badge-soon">Coming Soon' <<<"$HOME_HTML")" 3 "homepage: Previous Papers, Study Material, Mock Tests = Coming Soon"
check "$(grep -c 'promo-badge-live">Available' <<<"$HOME_HTML")" 1 "homepage: Model Question Sets = Available"
check "$(grep -c '<a class="promo-link" href="/model-question-sets/" data-module="model-question-sets">' <<<"$HOME_HTML")" 1 "homepage: only Model Question Sets links (Coming Soon cards are not links)"
check "$(grep -c 'promo-title">130+ Previous Papers' <<<"$HOME_HTML")" 1 "homepage: '130+ Previous Papers' only as the Coming Soon card title (D43-5)"
check "$(grep -c 'id="announce-strip" class="announce-strip"' <<<"$HOME_HTML")" 1 "announcement strip present"
check "$(grep -oE 'href="https://wa.me/[0-9]+" target="_blank" rel="noopener noreferrer"' <<<"$HOME_HTML" | wc -l | tr -d ' ')" 3 "WhatsApp links on / (header, footer, CTA)"
check "$(grep -c 'Model Set Questions' <<<"$HOME_HTML")" 0 "header has no 'Model Set Questions' entry (D42-2)"

# ---- Model Question Sets browsing (D42-3, D43-6): text-only pages, no promotional image
for p in /model-question-sets/ /courses/aai-junior-executive/model-question-sets/; do
  check "$(get "$SITE$p" | grep -cE '<img[^>]*(promo|Model Question Sets artwork|PSU Finance Model Question Sets)')" 0 "$p carries no promotional image"
done

# ---- D43 reader: no Print / Download controls; print + save shortcuts refused
READER=$(get $SITE/library/read/); READER_JS=$(get $SITE/static/js/reader.js)
check "$(grep -ciE '>\s*(print|download)\s*<|id="(print|download)' <<<"$READER")" 0 "reader page: no Print or Download control"
check "$(grep -cE 'window\.print\(|<a[^>]+download|createObjectURL' <<<"$READER_JS")" 0 "reader.js: no window.print(), download link or object URL"
check "$(grep -c 'key === "p" || key === "s"' <<<"$READER_JS")" 1 "reader.js: Ctrl/Cmd+P and Ctrl/Cmd+S refused while reading"

# ---- authentication pages + owner-only APIs
check "$(get $SITE/accounts/login/ | grep -c 'id="google"')" 1 "login page: Google sign-in button"
check "$(get $SITE/accounts/signup/ | grep -c 'Sign up with Google')" 1 "signup page: Sign up with Google"
check "$(get $SITE/accounts/login/ | grep -c '<details class="phone-login mb-3" hidden>')" 1 "phone login stays hidden"
check "$(code $SITE/api/admin/catalog)" 401 "anonymous /api/admin/catalog"
check "$(code $SITE/api/admin/announcements)" 401 "anonymous /api/admin/announcements"
check "$(code "$SITE/api/admin/students?filter=all")" 401 "anonymous /api/admin/students (D44 directory)"
check "$(code "$SITE/api/admin/students/$SID/details")" 401 "anonymous /api/admin/students/<id>/details (D44)"
check "$(code "$SITE/api/admin/analytics?from=2026-10-01&to=2026-10-07")" 401 "anonymous /api/admin/analytics"
check "$(code $SITE/api/auth/token)" 401 "anonymous /api/auth/token"
check "$(get $SITE/admin/ | grep -c 'data-tab="students"')" 1 "/admin/ serves the Students tab"
check "$(code -X POST -H 'content-type: application/json' -H "Origin: $SITE" -d '{"targetType":"course","planId":"00000000-0000-4000-8000-000000000000"}' $SITE/api/checkout/create-order)" 503 "checkout fails closed without Razorpay credentials (503)"

# ---- drafts stay private (no publication in this release step)
check "$(code "$SITE/api/assets/$ASSET/pdf")" 404 "draft AAI resource: anonymous PDF request refused"
check "$(get $SITE/api/catalog | $PY -c "import json,sys; d=json.load(sys.stdin); print(sum(1 for x in json.dumps(d).split('MCQ_PDF')) - 1)")" 0 "public catalogue lists no MCQ_PDF resource"
check "$(get $SITE/api/courses | $PY -c "import json,sys; c=[x for x in json.load(sys.stdin)['courses'] if 'AAI' in x['title']][0]; print(c['counts'].get('mcqPdfs'))")" 0 "AAI course: 0 published MCQ e-books"

# ---- D38 safe mode unchanged
check "$(get $SITE/static/js/config.js | grep -c '"analyticsCollection":false')" 1 "config.js: analyticsCollection false"
check "$(get $SITE/ | grep -c 'data-analytics-banner')" 0 "no consent banner markup on /"
check "$(get $SITE/dashboard/ | grep -c 'data-d38-collect hidden>')" 2 "dashboard: About-you + feedback panels shipped hidden"
check "$(get -X POST -H 'content-type: application/json' -H "Origin: $SITE" -d '{"sid":"0f8b2f3e-6f1a-4c2b-9d3e-1a2b3c4d5e6f","events":[{"t":"page_view","p":"/"}],"dev":"desktop","ref":"direct","auth":false}' -w ' %{http_code}' $SITE/api/analytics/collect | grep -o 'COLLECTION_OFF.* 404$' | sed 's/.* //')" 404 "valid beacon refused: 404 COLLECTION_OFF"

# ---- release build served; headers unchanged
check "$(hdr $SITE/ content-security-policy)" "$(hdr $OLD/ content-security-policy)" "CSP identical to the rollback deployment"
check "$(hdr $SITE/api/admin/catalog cache-control)" "private, no-store, max-age=0" "owner API responses private, no-store"
# Pages are fetched at their served URL (/x/) and compared with the built x/index.html (Pages 308-redirects /x/index.html).
for pg in "/:index.html" "/model-question-sets/:model-question-sets/index.html" "/library/read/:library/read/index.html"; do
  check "$(get "$NEW${pg%%:*}" | sha256sum | cut -c1-64)" "$(sha256sum "$BUILD/${pg#*:}" | cut -c1-64)" "deployment ${pg%%:*} = the release production build"
  check "$(get "$SITE${pg%%:*}" | grep -c 'cdn-cgi/l/email-protection')" "$(grep -c 'mailto:' "$BUILD/${pg#*:}")" "financepsuguide.com${pg%%:*} differs from it only by Cloudflare email obfuscation (mailto count)"
done
for f in static/js/learn.js static/js/pages.js static/js/reader.js static/js/config.js static/css/site.css \
         admin/ui/students.js admin/ui/analytics.js; do
  check "$(get "$SITE/$f" | sha256sum | cut -c1-64)" "$(sha256sum "$BUILD/$f" | cut -c1-64)" "served $f = the release production build"
done

# ---- AAI content NOT yet restructured (that is the separate, owner-confirmed publication step)
AAI() { get $SITE/api/courses | $PY -c "import json,sys; c=[x for x in json.load(sys.stdin)['courses'] if 'AAI' in x['title']][0]; $1"; }
check "$(AAI "print(sum(len(s['chapters']) for s in c['subjects']))")" 30 "AAI course: 30 chapters (pre-restructure)"
check "$(AAI "print([ch['title'] for s in c['subjects'] for ch in s['chapters'] if ch['title'].startswith('Topic 4')])")" "['Topic 4 — Auditing + Overheads']" "Topic 4 label unchanged (pre-restructure)"
echo "RELEASE PUBLIC SMOKE: $([ $fail = 0 ] && echo PASS || echo FAIL) ($pass/$((pass+fail)))"
