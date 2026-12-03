#!/usr/bin/env bash
# Real-browser check of the STUDENT pages (P2b) against the local UI mock: catalogue, course detail,
# library practice link, practice feedback, mock tests (list, detail, start, resume after reload,
# submit, result + solutions, attempt limit, server deadline), blog, My Courses / My Mock Tests.
#   node test/ui-mock/server.mjs 8799 &     then     B=<gstack browse> bash test/ui-mock/student.browse.sh
set -euo pipefail
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
api() { curl -s -X "$1" -H 'content-type: application/json' "$M/api/admin$2" ${3:+-d "$3"}; }
id() { python -c "import json,sys; print(json.load(sys.stdin)['id'])"; }
open() { $B goto about:blank >/dev/null; $B goto "$M$1" >/dev/null; sleep "${2:-2}"; $B js "document.querySelector('dialog.announce-popup')?.close(); 1" >/dev/null; }
txt() { $B js "document.querySelector('$1')?.innerText ?? ''"; }
RULES='"classification":"exam-wise","durationMinutes":30,"marksCorrect":2,"negativeMarks":0.5,"unansweredMarks":0,"resultVisibility":"on_submit","solutionVisibility":"on_submit","closeAt":null'
Q() { echo "{\"stem\":\"$1\",\"options\":[\"A$1\",\"B$1\",\"C$1\",\"D$1\"],\"correctIndex\":$2,\"explanation\":\"Because $1.\"}"; }

curl -s "$M/__mock/reset" >/dev/null
# ---- owner-side content (through the owner API of the fake)
C=$(api POST /courses '{"title":"Student Journey Course","description":"Para one.","offeringKind":"generic"}' | id)
HIDDEN=$(api POST /courses '{"title":"Unpublished Course","offeringKind":"generic"}' | id)
api POST "/courses/$C/plans" '{"validityDays":180,"pricePaise":49900,"onSale":true}' >/dev/null
S=$(api POST /subjects '{"title":"Accounts"}' | id)
CH=$(api POST /chapters "{\"subjectId\":\"$S\",\"title\":\"Partnership\"}" | id)
S2=$(api POST /subjects '{"title":"Elsewhere"}' | id)
CH2=$(api POST /chapters "{\"subjectId\":\"$S2\",\"title\":\"Not in my course\"}" | id)
api POST "/courses/$C/subjects/$S" '{}' >/dev/null
api POST "/courses/$C/status" '{"version":1,"status":"published"}' >/dev/null
PQ=$(api POST /practice "{\"chapterId\":\"$CH\",\"stem\":\"What is goodwill?\",\"options\":[\"An asset\",\"A liability\"],\"correctIndex\":0,\"explanation\":\"It is an intangible asset.\"}" | id)
api POST "/practice/$PQ/state" '{"version":1,"state":"published"}' >/dev/null
MK=$(api POST /mocks "{\"title\":\"Course Mock\",$RULES,\"maxAttempts\":1,\"courseIds\":[\"$C\"]}" | id)
api POST "/mocks/$MK/questions" "$(Q One 0)" >/dev/null
api POST "/mocks/$MK/questions" "$(Q Two 1)" >/dev/null
api POST "/mocks/$MK/status" '{"version":3,"status":"published"}' >/dev/null
SOLO=$(api POST /mocks "{\"title\":\"Standalone Mock\",$RULES,\"maxAttempts\":null,\"courseIds\":[]}" | id)
api POST "/mocks/$SOLO/questions" "$(Q Three 2)" >/dev/null
api POST "/mocks/$SOLO/plans" '{"validityDays":30,"pricePaise":9900,"onSale":true}' >/dev/null
api POST "/mocks/$SOLO/status" '{"version":2,"status":"published"}' >/dev/null
BP=$(api POST /blog '{"title":"Exam pattern 2026","slug":"exam-pattern-2026","excerpt":"What changed","body":"First para.\n\nSecond para."}' | id)
api POST "/blog/$BP/status" '{"version":1,"status":"published"}' >/dev/null
api POST /blog '{"title":"Draft post","slug":"draft-post","body":"Hidden."}' >/dev/null
STU=$(curl -s "$M/__mock/state" | python -c "import json,sys; print(json.load(sys.stdin)['students'][0]['id'])")
api POST "/students/$STU/access" "{\"action\":\"grant\",\"courseId\":\"$C\",\"reason\":\"Test grant\"}" >/dev/null

$B goto "$M/" >/dev/null
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); sessionStorage.clear(); indexedDB.deleteDatabase('psu-mock-attempts'); 1" >/dev/null

# ---- catalogue + detail
open /courses/
check "$($B js "[...document.querySelectorAll('[data-course-id] h2')].map(h=>h.textContent).join('|')")" "Student Journey Course" "catalogue lists published courses only"
check "$($B js "document.querySelector('[data-course-id]').innerText.includes('₹499 for 6 months')")" "true" "catalogue shows the DB price and validity"
open "/courses/detail/?id=$C"
check "$(txt '#page-title')" "Student Journey Course" "course detail title"
check "$($B js "document.getElementById('course').innerText.includes('Partnership')")" "true" "outline: subject → chapter"
check "$($B js "document.getElementById('course').innerText.includes('Course Mock')")" "true" "included mock tests listed"
check "$($B js "[...document.querySelectorAll('#course a')].some(a=>a.textContent==='Continue Learning' && a.getAttribute('href')==='/library/?course=$C')")" "true" "enrolled student: Continue Learning"
open "/courses/detail/?id=$HIDDEN"
check "$(txt '#message')" "This course is not available." "unpublished course detail is not available"

# ---- library for one course: outline order, Study material row, practice link
open "/library/?course=$C" 3
check "$($B js "!!document.querySelector('li[data-chapter-id=\"$CH\"]')")" "true" "library follows the course outline (chapter listed)"
check "$($B js "document.querySelector('#library').innerText.toLowerCase().includes('study material')")" "true" "Study material row listed"
check "$($B js "document.querySelector('li[data-chapter-id=\"$CH\"] a[href=\"/library/practice/?chapter=$CH\"]')?.textContent")" "Practice MCQs" "practice link per chapter"
check "$($B js "!!document.querySelector('li[data-chapter-id=\"$CH2\"]')")" "false" "chapters outside the course are not listed"

# ---- practice (immediate feedback, D23)
open "/library/practice/?chapter=$CH"
check "$(txt '#page-title')" "Practice: Partnership" "practice page for an entitled chapter"
$B click "xpath=//section[@data-question-id]//button[@data-option='1']" >/dev/null; sleep 1
check "$($B js "document.querySelector('[data-question-id] [role=status]').innerText.split('\n')[0]")" "Not quite. The answer is A." "wrong answer: immediate feedback with the right option"
check "$($B js "document.querySelector('[data-question-id] [role=status]').innerText.includes('It is an intangible asset.')")" "true" "explanation shown after answering"
check "$(txt '#tally')" "0 of 1 answered correctly (1 questions)" "tally"
open "/library/practice/?chapter=$CH2"
check "$(txt '#message')" "Practice questions are for students of a course that includes this chapter." "not-entitled chapter refused"

# ---- mock tests
open /mock-tests/
check "$($B js "document.querySelectorAll('[data-mock-id]').length")" "2" "both published mocks listed"
check "$($B js "document.querySelector('[data-mock-id=\"$SOLO\"]').innerText.includes('₹99 for 1 month')")" "true" "standalone price from the DB"
open "/mock-tests/detail/?id=$SOLO"
check "$($B js "!![...document.querySelectorAll('#mock button')].find(b=>/Start/.test(b.textContent))")" "false" "not entitled: no Start button"
check "$($B js "document.getElementById('mock').innerText.includes('This test is not in your courses yet.')")" "true" "not entitled: says so honestly"

open "/mock-tests/detail/?id=$MK"
$B click 'xpath=//button[normalize-space()="Start test"]' >/dev/null; sleep 3
check "$($B js "location.pathname")" "/mock-tests/attempt/" "start opens the attempt page"
check "$($B js "document.querySelectorAll('fieldset[data-question-id]').length")" "2" "two questions shown"
check "$($B js "/\d\d:\d\d left/.test(document.getElementById('clock').textContent)")" "true" "countdown running"
$B click 'xpath=(//fieldset[@data-question-id])[1]//input[@value="0"]' >/dev/null; sleep 1
URL=$($B js "location.href")
$B goto about:blank >/dev/null; $B goto "$URL" >/dev/null; sleep 3
check "$($B js "document.querySelector('fieldset[data-question-id] input[value=\"0\"]').checked")" "true" "answer survives a reload (IndexedDB copy)"
check "$(curl -s "$M/__mock/state" | python -c "import json,sys; a=json.load(sys.stdin)['attempts'][0]; print(a['checkpoints'] >= 1, a['seq'] >= 1)")" "True True" "leaving the page sent a server checkpoint (D21 keepalive)"
$B click 'xpath=(//fieldset[@data-question-id])[2]//input[@value="3"]' >/dev/null
$B dialog-accept >/dev/null
$B click 'xpath=//button[normalize-space()="Submit test"]' >/dev/null; sleep 3
check "$($B js "document.getElementById('score') === null && document.getElementById('attempt').innerText.includes('Your answers are saved.')")" "true" "submission saved without displaying marks"
check "$($B js "document.getElementById('attempt').innerText.includes('Because One.')")" "true" "solutions shown when the rule allows"
open "/mock-tests/detail/?id=$MK"
check "$($B js "document.getElementById('mock').innerText.includes('You have used all 1 attempt for this test.')")" "true" "attempt limit shown; no new start"

# ---- server deadline: a 4-second attempt submits itself; late answers never count
curl -s "$M/__mock/short-attempts?seconds=4" >/dev/null
api POST "/students/$STU/mock-access" "{\"action\":\"grant\",\"mockId\":\"$SOLO\",\"reason\":\"Deadline test\"}" >/dev/null
open "/mock-tests/detail/?id=$SOLO"
$B click 'xpath=//button[normalize-space()="Start test"]' >/dev/null; sleep 9
check "$($B js "document.getElementById('attempt').innerText.includes('Test submitted')")" "true" "time up: the page submitted by itself"
check "$($B js "document.getElementById('attempt').innerText.includes('time was up')")" "true" "finalized by the server at the deadline"

# ---- blog
open /blog/
check "$($B js "[...document.querySelectorAll('[data-slug] h2')].map(h=>h.textContent).join('|')")" "Exam pattern 2026" "blog lists published posts only"
open "/blog/post/?slug=exam-pattern-2026"
check "$($B js "[...document.querySelectorAll('#post p')].map(p=>p.textContent).join('|')")" "First para.|Second para." "post body in paragraphs"
open "/blog/post/?slug=draft-post"
check "$(txt '#message')" "This article is not available." "unpublished post is not available"

# ---- my pages + dashboard
open /my/mock-tests/
check "$($B js "document.querySelectorAll('#my-mocks [data-mock-id]').length")" "2" "My Mock Tests: course-linked + standalone"
open /my/courses/
check "$($B js "document.querySelector('#my-courses [data-course-id] a').getAttribute('href')")" "/library/?course=$C" "My Courses links to the course library"
open /dashboard/ 3
check "$($B js "document.getElementById('my-mocks').innerText.includes('Course Mock')")" "true" "dashboard: My Mock Tests panel"
check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -v 'Applying inline style violates' | grep -vc 'could not load section' || true)" "0" "no script errors"
echo "student pages: all checks passed"
