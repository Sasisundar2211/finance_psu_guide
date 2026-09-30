#!/usr/bin/env bash
# Real-browser check of the owner page's Mock tests tab against the local UI mock (0009 pending).
set -euo pipefail
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
PENDING="Not available in this development build yet: practice questions, mock tests and the blog need database migration 0009. Nothing was saved."
setv() { $B js "(()=>{const e=document.querySelector('#view form [name=$1]'); e.value='$2'; e.dispatchEvent(new Event('change',{bubbles:true})); return 1})()" >/dev/null; }

curl -s "$M/__mock/reset" >/dev/null
C=$(curl -s -X POST -H 'content-type: application/json' "$M/api/admin/courses" -d '{"title":"Mock Course","offeringKind":"generic"}' | python -c "import json,sys; print(json.load(sys.stdin)['id'])")
$B goto "$M/admin/" >/dev/null
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
$B goto about:blank >/dev/null; $B goto "$M/admin/#mocks" >/dev/null; sleep 1
check "$($B js "document.querySelector('#view .alert')?.textContent")" "$PENDING" "list: not-available notice"
check "$($B js "['title','classification','durationMinutes','marksCorrect','negativeMarks','unansweredMarks','maxAttempts','resultVisibility','solutionVisibility','closeOn'].every(n=>document.querySelector('#view form [name='+n+']'))")" "true" "every per-test rule has a field"
check "$($B js "document.querySelector('[name=closeOn]').closest('.mb-2').hidden")" "false" "closing date shown for 'after close'"
setv solutionVisibility never
check "$($B js "document.querySelector('[name=closeOn]').closest('.mb-2').hidden")" "true" "closing date hidden when not needed"

setv durationMinutes 0; setv marksCorrect 0; setv negativeMarks -1; setv maxAttempts 0
$B click 'xpath=//button[normalize-space()="Save mock test"]' >/dev/null
check "$($B js "['title','durationMinutes','marksCorrect','negativeMarks','maxAttempts'].map(n=>document.querySelector('[data-error='+n+']').textContent?'y':'n').join('')")" "yyyyy" "invalid rules: errors next to each field"

$B fill 'input[name="title"]' "SPMCIL Mock 1" >/dev/null
setv durationMinutes 120; setv marksCorrect 1; setv negativeMarks 0.25; setv maxAttempts ""
$B click "input[name=\"course_$C\"]" >/dev/null
$B js "window.__sent=null; const f=window.fetch; window.fetch=(u,i)=>{ if(String(u).includes('/mocks') && i && i.method==='POST') window.__sent=i.body; return f(u,i); }; 1" >/dev/null
$B click 'xpath=//button[normalize-space()="Save mock test"]' >/dev/null; sleep 1
check "$($B js "document.querySelector('.form-message').textContent")" "$PENDING" "save: reported as not available"
check "$($B js "(({durationMinutes,marksCorrect,negativeMarks,unansweredMarks,maxAttempts,solutionVisibility,courseIds})=>JSON.stringify({durationMinutes,marksCorrect,negativeMarks,unansweredMarks,maxAttempts,solutionVisibility,n:courseIds.length}))(JSON.parse(window.__sent))")" '{"durationMinutes":120,"marksCorrect":1,"negativeMarks":0.25,"unansweredMarks":0,"maxAttempts":null,"solutionVisibility":"never","n":1}' "configured rules and course link sent as entered"
check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -vc 'could not load section' || true)" "0" "no script errors"
echo "mocks tab: all checks passed"
