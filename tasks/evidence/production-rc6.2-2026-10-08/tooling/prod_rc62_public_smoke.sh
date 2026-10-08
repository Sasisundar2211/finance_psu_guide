#!/usr/bin/env bash
# RC6.2 production PUBLIC smoke (anonymous, read-only) on https://financepsuguide.com.
#   bash prod_rc6_public_smoke.sh <draft asset id> <rollback deployment url> <rc6 build dir (…/serverless/public)>
# No credentials, no writes (the one POST is an anonymous checkout that must be refused).
set -u
SITE=https://financepsuguide.com; ASSET=$1; OLD=$2; BUILD=$3
UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140 psu-rc6-smoke'
pass=0; fail=0
check() { if [ "$1" = "$2" ]; then echo "PASS $3"; pass=$((pass+1)); else echo "FAIL $3 (got: $1, want: $2)"; fail=$((fail+1)); fi; }
code() { curl -s -o /dev/null -w '%{http_code}' -A "$UA" "$@"; }
get() { curl -s -A "$UA" "$@"; }
hdr() { curl -s -D - -o /dev/null -A "$UA" "$1" | tr -d '\r' | grep -i "^$2:" | head -1 | cut -d' ' -f2-; }

CID=$(get $SITE/api/courses | python -c "import json,sys; c=[x for x in json.load(sys.stdin)['courses'] if 'AAI' in x['title']]; print(c[0]['id'] if c else '')")
for p in / /courses/ "/courses/detail/?id=$CID" /mock-tests/ /library/ /library/practice/ /blog/ /privacy-policy/ \
         /terms-and-conditions/ /refund-policy/ /accounts/login/ /accounts/signup/ /dashboard/ /admin/; do
  check "$(code "$SITE$p")" 200 "GET $p"
done
check "$(code $SITE/api/announcements)" 200 "GET /api/announcements"
check "$(get $SITE/api/announcements)" '{"announcements":[]}' "no active announcement (strip stays hidden)"
check "$(get $SITE/api/courses | python -c "import json,sys; c=[x for x in json.load(sys.stdin)['courses'] if 'AAI' in x['title']][0]; print(sum(len(s['chapters']) for s in c['subjects']), sorted(c['counts']))")" \
  "30 ['chapters', 'mcqPdfs', 'mocks', 'notesPdfs', 'practiceQuestions', 'previousPapers', 'resources', 'studyPdfs', 'subjects']" "AAI course public: 30 chapters; 0015 + 0016 count fields present"
HOME_HTML=$(get $SITE/)
check "$(grep -c 'id="announce-strip" class="announce-strip" aria-label="Latest exam updates" aria-live="polite" hidden' <<<"$HOME_HTML")" 1 "strip ships hidden"
check "$(grep -o 'href="https://wa.me/919010397696" target="_blank" rel="noopener noreferrer"' <<<"$HOME_HTML" | wc -l | tr -d ' ')" 3 "WhatsApp links on / (header, footer, CTA) to the support number"
check "$(sed -n '/papers-teaser/,/<\/section>/p' <<<"$HOME_HTML" | grep -c '<a ')" 0 "Previous Papers: placeholder text only (no link, no file)"
check "$(get $SITE/accounts/login/ | grep -c 'id="google"')" 1 "login page: Google sign-in button"
check "$(get $SITE/accounts/signup/ | grep -c 'Sign up with Google')" 1 "signup page: Sign up with Google"
check "$(get $SITE/accounts/login/ | grep -c '<details class="phone-login mb-3" hidden>')" 1 "phone login stays hidden"
check "$(get $SITE/dashboard/ | grep -c '<form id="phone-link-form" class="mb-3" novalidate hidden>')" 1 "phone link form stays hidden"
check "$(code $SITE/api/admin/catalog)" 401 "anonymous /api/admin/catalog"
check "$(code $SITE/api/admin/announcements)" 401 "anonymous /api/admin/announcements"
check "$(code $SITE/api/auth/token)" 401 "anonymous /api/auth/token"
check "$(code -X POST -H 'content-type: application/json' -H "Origin: $SITE" -d '{"targetType":"course","planId":"00000000-0000-4000-8000-000000000000"}' $SITE/api/checkout/create-order)" 503 "checkout fails safely without Razorpay credentials (503, before identity/DB)"
check "$(get -X POST -H 'content-type: application/json' -H "Origin: $SITE" -d '{"targetType":"course","planId":"00000000-0000-4000-8000-000000000000"}' $SITE/api/checkout/create-order | python -c "import json,sys; print(json.load(sys.stdin)['error'])")" PAYMENT_UNAVAILABLE "checkout error code PAYMENT_UNAVAILABLE"
check "$(code "$SITE/api/assets/$ASSET/pdf")" 404 "draft STUDY_PDF: anonymous PDF request refused (fail-closed 404 Document unavailable)"
check "$(get "$SITE/api/assets/$ASSET/pdf" | head -c 4 | grep -c '%PDF')" 0 "no PDF bytes to anonymous"
check "$(hdr $SITE/ content-security-policy)" "$(hdr $OLD/ content-security-policy)" "CSP identical to the RC5 rollback deployment"
for f in learn pages psu-auth nav config; do
  check "$(hdr $SITE/static/js/$f.js cache-control)" "public, max-age=0, must-revalidate" "cache-control /static/js/$f.js"
done
for f in static/js/learn.js static/js/pages.js static/js/config.js static/css/site.css admin/ui/announcements.js; do
  check "$(get "$SITE/$f" | sha256sum | cut -c1-64)" "$(sha256sum "$BUILD/$f" | cut -c1-64)" "served $f = the RC6 49f2c97 production build"
done
# ---- RC6.2 content classification (D36-7)
AAI() { get $SITE/api/courses | python -c "import json,sys; c=[x for x in json.load(sys.stdin)['courses'] if 'AAI' in x['title']][0]; $1"; }
check "$(AAI "k=c['counts']; print(k['mcqPdfs'], k['notesPdfs'], k['studyPdfs'], k['previousPapers'], k['resources'])")" "0 0 0 0 0" \
  "28 draft MCQ e-books are NOT counted publicly (mcqPdfs/notes/study/papers/resources all 0)"
check "$(AAI "print(sum(ch['mcqPdfs'] for s in c['subjects'] for ch in s['chapters']))")" "0" "no chapter reports a draft MCQ e-book"
check "$(AAI "print([ch['title'] for s in c['subjects'] for ch in s['chapters'] if ch['title'].startswith('Topic 4')])")" "['Topic 4 — Auditing + Overheads']" "Topic 4 label"
check "$(AAI "print(sorted(ch['title'] for s in c['subjects'] for ch in s['chapters'] if ch['title'].endswith('Not specified')))")" \
  "['Topic 1 — Not specified', 'Topic 10 — Not specified', 'Topic 2 — Not specified']" "Topics 1, 2, 10 unchanged"
check "$(get $SITE/api/courses | grep -o 'Topic 3 — Income Tax' | wc -l | tr -d ' ')" "1" "draft resource titles not exposed (only the chapter title 'Topic 3 — Income Tax' appears, once)"
check "$(get $SITE/ | grep -c -E '130\+|previous-papers-')" "0" "homepage: no '130+ Previous Papers' claim or artwork"
check "$(code $SITE/static/img/site/previous-papers-960.jpg)" "404" "the withdrawn '130+' artwork is not delivered"
check "$(AAI "print(len(c['plans']))")" "0" "AAI course has no price plan (none invented)"
check "$(get "$SITE/courses/detail/?id=$CID" | grep -c 'data-plan-id')" "0" "course detail ships no checkout control"
echo "RC6.2 PUBLIC SMOKE: $([ $fail = 0 ] && echo PASS || echo FAIL) ($pass/$((pass+fail)))"
