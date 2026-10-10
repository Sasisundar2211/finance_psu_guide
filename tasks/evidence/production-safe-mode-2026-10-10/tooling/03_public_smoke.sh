#!/usr/bin/env bash
# Safe-mode release (D38-13) production PUBLIC smoke (anonymous) on https://financepsuguide.com. Adapted from the RC6.2
# smoke; content expectations are the RC6.2 state (nothing in this release changes content).
#   bash 03_public_smoke.sh <draft asset id> <rollback deployment url> <release build dir (…/serverless/public)>
# No credentials. Writes: none that persist — the one checkout POST must be refused, and the one analytics beacon
# must be refused BEFORE any database work (404 COLLECTION_OFF).
set -u
SITE=https://financepsuguide.com; ASSET=$1; OLD=$2; BUILD=$3
UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140 psu-safe-mode-smoke'
pass=0; fail=0
check() { if [ "$1" = "$2" ]; then echo "PASS $3"; pass=$((pass+1)); else echo "FAIL $3 (got: $1, want: $2)"; fail=$((fail+1)); fi; }
code() { curl -s -o /dev/null -w '%{http_code}' -A "$UA" "$@"; }
get() { curl -s -A "$UA" "$@"; }
hdr() { curl -s -D - -o /dev/null -A "$UA" "$1" | tr -d '\r' | grep -i "^$2:" | head -1 | cut -d' ' -f2-; }
PY=/d/financepsuguide/.venv/Scripts/python.exe

CID=$(get $SITE/api/courses | $PY -c "import json,sys; c=[x for x in json.load(sys.stdin)['courses'] if 'AAI' in x['title']]; print(c[0]['id'] if c else '')")
for p in / /courses/ "/courses/detail/?id=$CID" /mock-tests/ /library/ /library/practice/ /blog/ /privacy-policy/ \
         /terms-and-conditions/ /refund-policy/ /accounts/login/ /accounts/signup/ /dashboard/ /admin/; do
  check "$(code "$SITE$p")" 200 "GET $p"
done
check "$(code $SITE/api/announcements)" 200 "GET /api/announcements"
check "$(get $SITE/api/courses | $PY -c "import json,sys; c=[x for x in json.load(sys.stdin)['courses'] if 'AAI' in x['title']][0]; print(sum(len(s['chapters']) for s in c['subjects']), sorted(c['counts']))")" \
  "30 ['chapters', 'mcqPdfs', 'mocks', 'notesPdfs', 'practiceQuestions', 'previousPapers', 'resources', 'studyPdfs', 'subjects']" "AAI course public: 30 chapters; count fields incl. previousPapers (PAPER_PDF capability)"
HOME_HTML=$(get $SITE/)
check "$(grep -c 'id="announce-strip" class="announce-strip"' <<<"$HOME_HTML")" 1 "announcement strip present"
check "$(grep -o 'href="https://wa.me/919010397696" target="_blank" rel="noopener noreferrer"' <<<"$HOME_HTML" | wc -l | tr -d ' ')" 3 "WhatsApp links on / (header, footer, CTA)"
check "$(get $SITE/accounts/login/ | grep -c 'id="google"')" 1 "login page: Google sign-in button"
check "$(get $SITE/accounts/signup/ | grep -c 'Sign up with Google')" 1 "signup page: Sign up with Google"
check "$(get $SITE/accounts/login/ | grep -c '<details class="phone-login mb-3" hidden>')" 1 "phone login stays hidden"
check "$(code $SITE/api/admin/catalog)" 401 "anonymous /api/admin/catalog"
check "$(code $SITE/api/admin/announcements)" 401 "anonymous /api/admin/announcements"
check "$(code $SITE/api/auth/token)" 401 "anonymous /api/auth/token"
check "$(code -X POST -H 'content-type: application/json' -H "Origin: $SITE" -d '{"targetType":"course","planId":"00000000-0000-4000-8000-000000000000"}' $SITE/api/checkout/create-order)" 503 "checkout fails closed without Razorpay credentials (503)"
check "$(code "$SITE/api/assets/$ASSET/pdf")" 404 "draft resource: anonymous PDF request refused"
# ---- D38 safe mode: dashboard served, nothing collected
check "$(code "$SITE/api/admin/analytics?from=2026-10-01&to=2026-10-07")" 401 "anonymous /api/admin/analytics"
check "$(get $SITE/admin/ | grep -c 'data-tab="analytics"')" 1 "/admin/ serves the Analytics tab"
check "$(get $SITE/static/js/config.js | grep -c '"analyticsCollection":false')" 1 "config.js: analyticsCollection false (no banner, no beacons)"
check "$(get $SITE/ | grep -c 'data-analytics-banner')" 0 "no consent banner markup on /"
check "$(get $SITE/dashboard/ | grep -c 'data-d38-collect hidden>')" 2 "dashboard: About-you + feedback panels shipped hidden"
check "$(get -X POST -H 'content-type: application/json' -H "Origin: $SITE" -d '{"sid":"0f8b2f3e-6f1a-4c2b-9d3e-1a2b3c4d5e6f","events":[{"t":"page_view","p":"/"}],"dev":"desktop","ref":"direct","auth":false}' -w ' %{http_code}' $SITE/api/analytics/collect | grep -o 'COLLECTION_OFF.* 404$' | sed 's/.* //')" 404 "valid beacon refused: 404 COLLECTION_OFF (no database work)"
check "$(get "$SITE/api/reviews?course=$CID" | $PY -c "import json,sys; print(json.load(sys.stdin)['count'])")" 0 "public reviews: none (none collected)"
# ---- release build served
check "$(hdr $SITE/ content-security-policy)" "$(hdr $OLD/ content-security-policy)" "CSP identical to the rollback deployment"
for f in static/js/learn.js static/js/pages.js static/js/config.js static/js/analytics.js static/css/site.css admin/ui/analytics.js; do
  check "$(get "$SITE/$f" | sha256sum | cut -c1-64)" "$(sha256sum "$BUILD/$f" | cut -c1-64)" "served $f = the release production build"
done
# ---- content unchanged since RC6.2 (D36-7)
AAI() { get $SITE/api/courses | $PY -c "import json,sys; c=[x for x in json.load(sys.stdin)['courses'] if 'AAI' in x['title']][0]; $1"; }
check "$(AAI "print([ch['title'] for s in c['subjects'] for ch in s['chapters'] if ch['title'].startswith('Topic 4')])")" "['Topic 4 — Auditing + Overheads']" "Topic 4 label"
check "$(AAI "print(sorted(ch['title'] for s in c['subjects'] for ch in s['chapters'] if ch['title'].endswith('Not specified')))")" \
  "['Topic 1 — Not specified', 'Topic 10 — Not specified', 'Topic 2 — Not specified']" "Topics 1, 2, 10 unchanged"
check "$(get $SITE/ | grep -c -E '130\+|previous-papers-')" "0" "homepage: no '130+ Previous Papers' claim"
echo "SAFE-MODE PUBLIC SMOKE: $([ $fail = 0 ] && echo PASS || echo FAIL) ($pass/$((pass+fail)))"
