#!/usr/bin/env bash
# Real-browser check of the owner page's bulk question import (client mock-test requirement
# 2026-10-05) against the local UI mock: dry run (nothing written), accepted / rejected / already-present
# counts with reasons, import through the normal owner API, re-import skips what is already there.
#   node test/ui-mock/server.mjs 8799 &     then     B=<gstack browse> bash test/ui-mock/import.browse.sh
set -euo pipefail
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
api() { curl -s -X "$1" -H 'content-type: application/json' "$M/api/admin$2" ${3:+-d "$3"}; }
id() { python -c "import json,sys; print(json.load(sys.stdin)['id'])"; }
st() { curl -s "$M/__mock/state" | python -c "import json,sys; d=json.load(sys.stdin); $1"; }
paste() { # CSV text (JSON-encoded) into the open import panel
  $B js "(()=>{const d=document.querySelector('details.import-panel'); d.open=true; const t=d.querySelector('textarea'); t.value=$1; t.dispatchEvent(new Event('input',{bubbles:true})); return 1})()" >/dev/null
}
report() { $B js "document.querySelector('details.import-panel [aria-live]').innerText.split('\n')[0]"; }
CSV_MOCK='"question,option_a,option_b,option_c,option_d,correct,explanation\nWhich account has a debit balance?,Capital,Drawings,Sales,Creditors,B,Drawings reduce capital.\n\"Cost, by element\",Material,,Labour,Overhead,C,\nBad answer key,a,b,c,d,G,x\n"'

curl -s "$M/__mock/reset" >/dev/null
MK=$(api POST /mocks '{"title":"Import Mock","description":"","classification":"exam-wise","durationMinutes":30,"marksCorrect":1,"negativeMarks":0.25,"unansweredMarks":0,"maxAttempts":null,"resultVisibility":"on_submit","solutionVisibility":"on_submit","closeAt":null,"courseIds":[]}' | id)
$B goto "$M/admin/" >/dev/null
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
$B goto about:blank >/dev/null; $B goto "$M/admin/#mocks" >/dev/null; sleep 1
$B click "xpath=//li[@data-mock-id='$MK']//button[normalize-space()='Open']" >/dev/null; sleep 1
check "$($B js "document.querySelectorAll('details.import-panel').length")" "1" "mock: import panel offered for an unlocked test"
paste "$CSV_MOCK"
$B click 'xpath=//button[normalize-space()="Check file (nothing is saved)"]' >/dev/null; sleep 1
check "$(report)" "2 ready to import · 1 rejected · 0 already present" "mock: dry-run counts"
check "$($B js "document.querySelector('details.import-panel .text-danger li').textContent")" "Line 4: The correct answer must be A–F (or 1–6)." "mock: rejected line with its reason"
check "$(st "print(len([m for m in d['mocks'] if m['id']=='$MK'][0]['questions']))")" "0" "mock: dry run wrote nothing"
$B click 'xpath=//details[contains(@class,"import-panel")]//button[normalize-space()="Import"]' >/dev/null; sleep 2
check "$(st "q=[m for m in d['mocks'] if m['id']=='$MK'][0]['questions']; print(len(q), [x['correctIndex'] for x in q], q[1]['options'])")" \
      "2 [1, 1] ['Material', 'Labour', 'Overhead']" "mock: imported with answers re-indexed past the blank option"
check "$(st "print([m for m in d['mocks'] if m['id']=='$MK'][0]['status'])")" "draft" "mock: stays unpublished after import"
paste "$CSV_MOCK"
$B click 'xpath=//button[normalize-space()="Check file (nothing is saved)"]' >/dev/null; sleep 1
check "$(report)" "0 ready to import · 1 rejected · 2 already present" "mock: re-import skips what is already there"

S=$(api POST /subjects '{"title":"Accounts"}' | id)
CH=$(api POST /chapters "{\"subjectId\":\"$S\",\"title\":\"Rectification\"}" | id)
$B goto about:blank >/dev/null; $B goto "$M/admin/#practice" >/dev/null; sleep 1
$B js "(()=>{const s=document.querySelector('#view select[name=chapterId]'); s.value='$CH'; s.dispatchEvent(new Event('change',{bubbles:true})); return 1})()" >/dev/null; sleep 1
paste '"question,a,b,correct,explanation\nSuspense account is opened when?,Trial balance disagrees,Never,A,To carry the difference.\nNo explanation given,x,y,B,\n"'
$B click 'xpath=//button[normalize-space()="Check file (nothing is saved)"]' >/dev/null; sleep 1
check "$(report)" "1 ready to import · 1 rejected · 0 already present" "practice: explanation required"
$B click 'xpath=//details[contains(@class,"import-panel")]//button[normalize-space()="Import"]' >/dev/null; sleep 2
check "$(st "q=[x for x in d['practice'] if x['chapterId']=='$CH']; print(len(q), q[0]['state'], q[0]['explanation'])")" \
      "1 draft To carry the difference." "practice: imported unpublished, wording unchanged"
echo "ALL IMPORT CHECKS PASSED"
