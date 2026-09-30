#!/usr/bin/env bash
# Real-browser check of the owner page's Practice MCQs tab against the local UI mock.
# The practice API arrives with migration 0009: the mock answers 404, which the page must report
# as "not available" — never as a success.
set -euo pipefail
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
jget() { python -c "import json,sys; print(json.load(sys.stdin)$1)"; }
PENDING="Not available in this development build yet: practice questions, mock tests and the blog need database migration 0009. Nothing was saved."

curl -s "$M/__mock/reset" >/dev/null
S=$(curl -s -X POST -H 'content-type: application/json' "$M/api/admin/subjects" -d '{"title":"Accounts"}' | jget "['id']")
CH=$(curl -s -X POST -H 'content-type: application/json' "$M/api/admin/chapters" -d "{\"subjectId\":\"$S\",\"title\":\"Partnership\"}" | jget "['id']")
$B goto "$M/admin/" >/dev/null
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
$B goto about:blank >/dev/null; $B goto "$M/admin/#practice" >/dev/null; sleep 1
$B select 'select[name="chapterId"]' "$CH" >/dev/null; sleep 1
check "$($B js "document.querySelector('#view .alert')?.textContent")" "$PENDING" "question list: not-available notice"

$B click 'xpath=//button[normalize-space()="Save question"]' >/dev/null
check "$($B js "['stem','options','correctIndex','explanation'].map(n=>document.querySelector('[data-error='+n+']').textContent?'y':'n').join('')")" "yyyy" "empty question: all field errors shown"

$B fill 'textarea[name="stem"]' "Goodwill is valued at how many years' purchase of average profit here?" >/dev/null
$B fill 'input[name="option0"]' "Two" >/dev/null
$B fill 'input[name="option2"]' "Three" >/dev/null     # option 2 left blank on purpose
$B click 'input[name="correctIndex"][value="2"]' >/dev/null
$B fill 'textarea[name="explanation"]' "Three years' purchase as stated in the question." >/dev/null
$B js "window.__sent=null; const f=window.fetch; window.fetch=(u,i)=>{ if(String(u).includes('/practice') && i && i.method==='POST') window.__sent=i.body; return f(u,i); }; 1" >/dev/null
$B click 'xpath=//button[normalize-space()="Save question"]' >/dev/null; sleep 1
check "$($B js "document.querySelector('.form-message').textContent")" "$PENDING" "save: reported as not available, not as saved"
check "$($B js "JSON.stringify((({options,correctIndex})=>({options,correctIndex}))(JSON.parse(window.__sent)))")" '{"options":["Two","Three"],"correctIndex":1}' "blank option skipped; ticked answer keeps its meaning"
check "$(curl -s "$M/__mock/state" | python -c "import json,sys; d=json.load(sys.stdin); print(sorted(k for k in d if k not in ('courses','subjects','chapters','assets','objects','students')))")" "[]" "nothing stored"
check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -vc 'could not load section' || true)" "0" "no script errors"
echo "practice tab: all checks passed"
