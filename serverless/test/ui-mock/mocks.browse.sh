#!/usr/bin/env bash
# Real-browser check of the owner page's Mock tests tab against the local UI mock (0009 shapes):
# per-test rules, course link, questions (add / order / edit / delete), publish, price plan,
# result release, and the "students already took it" lock.
set -euo pipefail
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
st() { curl -s "$M/__mock/state" | python -c "import json,sys; d=json.load(sys.stdin); m=d['mocks'][0] if d.get('mocks') else None; $1"; }
msg() { $B js "[...document.querySelectorAll('.form-message')].map(e=>e.textContent).filter(Boolean).pop()||document.getElementById('status').textContent"; }
setv() { $B js "(()=>{const e=document.querySelector('#view form [name=$1]'); e.value='$2'; e.dispatchEvent(new Event('change',{bubbles:true})); return 1})()" >/dev/null; }
addq() { # stem correct-index
  $B fill 'xpath=//form[.//h3[normalize-space()="Add a question"]]//textarea[@name="stem"]' "$1" >/dev/null
  for i in 0 1 2 3; do $B fill "xpath=//form[.//h3[normalize-space()=\"Add a question\"]]//input[@name=\"option$i\"]" "$1 option $i" >/dev/null; done
  $B click "xpath=//form[.//h3[normalize-space()=\"Add a question\"]]//input[@name=\"correctIndex\"][@value=\"$2\"]" >/dev/null
  $B click 'xpath=//button[normalize-space()="Add question"]' >/dev/null; sleep 1
}

curl -s "$M/__mock/reset" >/dev/null
C=$(curl -s -X POST -H 'content-type: application/json' "$M/api/admin/courses" -d '{"title":"Mock Course","offeringKind":"generic"}' | python -c "import json,sys; print(json.load(sys.stdin)['id'])")
$B goto "$M/admin/" >/dev/null
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
$B goto about:blank >/dev/null; $B goto "$M/admin/#mocks" >/dev/null; sleep 1
check "$($B js "document.querySelector('#view h2.h5').textContent")" "Mock tests (0)" "empty list"
check "$($B js "['title','classification','durationMinutes','marksCorrect','negativeMarks','unansweredMarks','maxAttempts','resultVisibility','solutionVisibility','closeOn'].every(n=>document.querySelector('#view form [name='+n+']'))")" "true" "every per-test rule has a field"
setv solutionVisibility never
check "$($B js "document.querySelector('[name=closeOn]').closest('.mb-2').hidden")" "true" "closing date hidden when not needed"
setv durationMinutes 0; setv marksCorrect 0; setv negativeMarks -1; setv maxAttempts 0
$B click 'xpath=//button[normalize-space()="Create as unpublished"]' >/dev/null
check "$($B js "['title','durationMinutes','marksCorrect','negativeMarks','maxAttempts'].map(n=>document.querySelector('[data-error='+n+']').textContent?'y':'n').join('')")" "yyyyy" "invalid rules: errors next to each field"

$B fill 'input[name="title"]' "SPMCIL Mock 1" >/dev/null
setv durationMinutes 120; setv marksCorrect 1; setv negativeMarks 0.25; setv maxAttempts ""; setv resultVisibility owner_release
$B click "input[name=\"course_$C\"]" >/dev/null
$B click 'xpath=//button[normalize-space()="Create as unpublished"]' >/dev/null; sleep 2
check "$(st "print(m['title'], m['durationMinutes'], m['marksCorrect'], m['negativeMarks'], m['unansweredMarks'], m['maxAttempts'], m['resultVisibility'], m['solutionVisibility'], m['courseIds']==['$C'], m['status'])")" \
      "SPMCIL Mock 1 120 1 0.25 0 None owner_release never True draft" "created with every rule as entered + course link"

$B dialog-accept >/dev/null
$B click 'xpath=//div[@data-mock-editor]//button[normalize-space()="Publish"]' >/dev/null; sleep 1
check "$(msg)" "Add at least one question before publishing." "publish refused without questions"
addq "First question" 1
addq "Second question" 3
check "$(st "print([q['stem'] for q in m['questions']], m['questions'][1]['correctIndex'])")" "['First question', 'Second question'] 3" "two questions added with their answers"
$B click 'xpath=//li[@data-question-id][.//strong[normalize-space()="2. Second question"]]//button[@aria-label="Move up question 2"]' >/dev/null; sleep 1
check "$(st "print([q['stem'] for q in m['questions']])")" "['Second question', 'First question']" "questions reordered"
$B click 'xpath=//li[@data-question-id][.//strong[normalize-space()="2. First question"]]//button[normalize-space()="Edit"]' >/dev/null
$B fill 'xpath=//form[.//h3[normalize-space()="Edit question 2"]]//textarea[@name="explanation"]' "Because of rule 7." >/dev/null
$B click 'xpath=//button[normalize-space()="Save question"]' >/dev/null; sleep 1
check "$(st "print(m['questions'][1]['explanation'])")" "Because of rule 7." "question edited"

$B fill 'xpath=//div[h3[normalize-space()="Prices and validity"]]//input[@name="validityDays"]' 90 >/dev/null
$B fill 'xpath=//div[h3[normalize-space()="Prices and validity"]]//input[@name="price"]' 199 >/dev/null
$B click 'xpath=//div[h3[normalize-space()="Prices and validity"]]//input[@name="onSale"]' >/dev/null
$B click 'xpath=//button[normalize-space()="Add plan"]' >/dev/null; sleep 1
check "$(st "print([(p['validityDays'], p['pricePaise'], p['onSale']) for p in m['plans']])")" "[(90, 19900, True)]" "standalone price plan added"

$B click 'xpath=//div[@data-mock-editor]//button[normalize-space()="Publish"]' >/dev/null; sleep 1
check "$(st "print(m['status'])")" "published" "published"
$B click 'xpath=//button[normalize-space()="Release results now"]' >/dev/null; sleep 1
check "$(st "print(m['resultsReleasedAt'] is not None)")" "True" "results released (owner-release rule)"

# A student has taken the test (test hook): questions lock, wording stays editable.
curl -s "$M/__mock/attempted" >/dev/null
$B goto about:blank >/dev/null; $B goto "$M/admin/#mocks" >/dev/null; sleep 1
$B click 'xpath=//li[@data-mock-id]//button[normalize-space()="Open"]' >/dev/null; sleep 1
check "$($B js "!!document.querySelector('#view').innerText.match(/already taken this test/)")" "true" "attempted test: lock notice shown"
check "$($B js "[...document.querySelectorAll('#view button')].some(b=>b.textContent==='Add question'||b.textContent==='Delete')")" "false" "attempted test: no add/delete/reorder"
$B click 'xpath=//li[@data-question-id][1]//button[normalize-space()="Edit"]' >/dev/null
check "$($B js "[...document.querySelectorAll('#view form input[name^=option]')].every(i=>i.readOnly)")" "true" "attempted test: options read-only while editing wording"
check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -v 'Applying inline style violates' | grep -vc 'could not load section' || true)" "0" "no script errors"
echo "mocks tab: all checks passed"
