#!/usr/bin/env bash
# Real-browser check of the owner page's Practice MCQs tab against the local UI mock (0009 shapes).
#   node test/ui-mock/server.mjs 8799 &     then     B=<gstack browse> bash test/ui-mock/practice.browse.sh
set -euo pipefail
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
jget() { python -c "import json,sys; print(json.load(sys.stdin)$1)"; }
st() { curl -s "$M/__mock/state" | python -c "import json,sys; d=json.load(sys.stdin); $1"; }
msg() { $B js "[...document.querySelectorAll('.form-message')].map(e=>e.textContent).filter(Boolean).pop()||document.getElementById('status').textContent"; }
q() { echo "xpath=//li[@data-question-id][.//strong[normalize-space()=\"$1\"]]"; }

curl -s "$M/__mock/reset" >/dev/null
S=$(curl -s -X POST -H 'content-type: application/json' "$M/api/admin/subjects" -d '{"title":"Accounts"}' | jget "['id']")
CH=$(curl -s -X POST -H 'content-type: application/json' "$M/api/admin/chapters" -d "{\"subjectId\":\"$S\",\"title\":\"Partnership\"}" | jget "['id']")
$B goto "$M/admin/" >/dev/null
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
$B goto about:blank >/dev/null; $B goto "$M/admin/#practice" >/dev/null; sleep 1
$B select 'select[name="chapterId"]' "$CH" >/dev/null; sleep 1
check "$($B js "document.querySelector('#view h3.h5')?.textContent")" "Questions (0)" "empty chapter lists no questions"

$B click 'xpath=//button[normalize-space()="Save as unpublished"]' >/dev/null
check "$($B js "['stem','options','correctIndex','explanation'].map(n=>document.querySelector('[data-error='+n+']').textContent?'y':'n').join('')")" "yyyy" "empty question: all field errors shown"

STEM="Goodwill is valued at how many years' purchase of average profit here?"
$B fill 'textarea[name="stem"]' "$STEM" >/dev/null
$B fill 'input[name="option0"]' "Two" >/dev/null
$B fill 'input[name="option2"]' "Three" >/dev/null     # option 2 left blank on purpose
$B click 'input[name="correctIndex"][value="2"]' >/dev/null
$B fill 'textarea[name="explanation"]' "Three years' purchase as stated in the question." >/dev/null
$B click 'xpath=//button[normalize-space()="Save as unpublished"]' >/dev/null; sleep 1
check "$(msg)" "Question saved (unpublished)." "question saved"
check "$(st "q=d['practice'][0]; print(q['options'], q['correctIndex'], q['state'], q['chapterId']=='$CH')")" "['Two', 'Three'] 1 draft True" "stored: blank option skipped, tick keeps its meaning, unpublished"

$B click "$(q "$STEM")//button[normalize-space()='Publish']" >/dev/null; sleep 1
check "$(st "print(d['practice'][0]['state'])")" "published" "published"
$B click "$(q "$STEM")//button[normalize-space()='Edit']" >/dev/null
$B fill 'textarea[name="explanation"]' "Edited explanation." >/dev/null
$B click 'xpath=//button[normalize-space()="Save changes"]' >/dev/null; sleep 1
check "$(st "print(d['practice'][0]['explanation'], d['practice'][0]['version'])")" "Edited explanation. 3" "edited with the version"
check "$($B js "!![...document.querySelectorAll('li[data-question-id] button')].find(b=>b.textContent==='Delete')")" "false" "an ever-published question offers no Delete"
$B dialog-accept >/dev/null
$B click "$(q "$STEM")//button[normalize-space()='Archive']" >/dev/null; sleep 1
check "$(st "print(d['practice'][0]['state'])")" "archived" "archived (never deleted)"

$B fill 'textarea[name="stem"]' "A draft that is never published" >/dev/null
$B fill 'input[name="option0"]' "Yes" >/dev/null; $B fill 'input[name="option1"]' "No" >/dev/null
$B click 'input[name="correctIndex"][value="0"]' >/dev/null
$B fill 'textarea[name="explanation"]' "Draft." >/dev/null
$B click 'xpath=//button[normalize-space()="Save as unpublished"]' >/dev/null; sleep 1
$B click "$(q "A draft that is never published")//button[normalize-space()='Delete']" >/dev/null; sleep 1
check "$(st "print(len(d['practice']))")" "1" "never-published draft deleted"
check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -v 'Applying inline style violates' | grep -vc 'could not load section' || true)" "0" "no script errors"
echo "practice tab: all checks passed"
