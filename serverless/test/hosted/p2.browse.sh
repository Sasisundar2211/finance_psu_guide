#!/usr/bin/env bash
# P2 hosted journey on cms-dev against the REAL Worker API, Neon (phase9-development), Data API and R2.
# The person signs in by hand in the headed browse window; this script never sees a password.
#   B="<gstack browse> --headed" Q="<python> <scratch>/q.py" TAG=<run tag> \
#     bash serverless/test/hosted/p2.browse.sh owner1|student1|owner2|student2|security
# Q runs read-only SQL on phase9-development only (neon_dev.verify_branch guard).
# Uses the P1 course (title "P1 Course $P1TAG", default 10011228) and its chapter "P1 Chapter One".
set -euo pipefail
APP=${APP:-https://cms-dev.finance-psu-guide.pages.dev}
: "${B:?}"; : "${Q:?}"; : "${TAG:?}"
P1TAG=${P1TAG:-10011228}
COURSE="P1 Course $P1TAG"
STUDENT=hardinmr96@gmail.com
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
q() { $Q "$@" | tr -d '\r'; }
load() { $B goto about:blank >/dev/null; $B goto "$APP$1" >/dev/null; sleep "${2:-3}"; $B js "document.querySelector('dialog.announce-popup')?.close(); 1" >/dev/null; }
msg() { $B js "[...document.querySelectorAll('.form-message')].map(e=>e.textContent).filter(Boolean).pop()||document.getElementById('status').textContent"; }
noerr() { check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -v 'Applying inline style violates' | grep -vc 'could not load section' || true)" "0" "$1: no script errors"; }
setv() { $B js "(()=>{const e=document.querySelector('#view form [name=$1]'); e.value='$2'; e.dispatchEvent(new Event('change',{bubbles:true})); return 1})()" >/dev/null; }
course_id() { q "SELECT id FROM cms.courses WHERE title=%s" "$COURSE"; }
chapter_id() { q "SELECT c.id FROM cms.chapters c JOIN cms.subjects s ON s.id=c.subject_id WHERE s.title=%s AND c.title='P1 Chapter One'" "P1 Accounts $P1TAG"; }
mock_id() { q "SELECT id FROM cms.mock_tests WHERE title=%s" "$1"; }
pq() { q "SELECT $2 FROM cms.practice_questions WHERE stem=%s" "$1"; }
MA="P2 Course Mock $TAG"; MB="P2 Standalone Mock $TAG"
qform() { echo "xpath=//form[.//h3[normalize-space()=\"$1\"]]"; }
fillq() { # form-heading stem correct
  local F; F=$(qform "$1")
  $B fill "$F//textarea[@name='stem']" "$2" >/dev/null
  for i in 0 1 2 3; do $B fill "$F//input[@name='option$i']" "$2 option $i" >/dev/null; done
  $B click "$F//input[@name='correctIndex'][@value='$3']" >/dev/null
}
rpc() { $B js "(async()=>{try{return JSON.stringify(await PSU.rpc('$1',$2))}catch(e){return 'ERR '+(e.code||'')+' '+(e.reason||e.message)}})()"; }

owner1() {
  load /admin/#practice
  check "$($B js "document.getElementById('tabs').hidden")" "false" "owner: CMS tabs visible"
  # ---- practice: create, edit, publish, archive, delete draft
  $B select 'select[name="chapterId"]' "$(chapter_id)" >/dev/null; sleep 2
  addp() { $B fill 'textarea[name="stem"]' "$1" >/dev/null; $B fill 'input[name="option0"]' "Right $TAG" >/dev/null; $B fill 'input[name="option1"]' "Wrong $TAG" >/dev/null
           $B click 'input[name="correctIndex"][value="0"]' >/dev/null; $B fill 'textarea[name="explanation"]' "Explained $TAG." >/dev/null
           $B click 'xpath=//button[normalize-space()="Save as unpublished"]' >/dev/null; sleep 3; }
  row() { echo "xpath=//li[@data-question-id][.//strong[normalize-space()=\"$1\"]]"; }
  addp "P2 practice keep $TAG"; addp "P2 practice archive $TAG"; addp "P2 practice draft $TAG"
  check "$(q "SELECT string_agg(state, ',' ORDER BY stem) FROM cms.practice_questions WHERE stem LIKE %s" "P2 practice % $TAG")" "draft,draft,draft" "DB: three practice questions saved unpublished on the chapter"
  check "$(q "SELECT count(*) FROM cms.practice_questions WHERE stem LIKE %s AND chapter_id=%s" "P2 practice % $TAG" "$(chapter_id)")" "3" "DB: chapter association"
  $B click "$(row "P2 practice keep $TAG")//button[normalize-space()='Edit']" >/dev/null
  $B fill 'textarea[name="explanation"]' "Edited explanation $TAG." >/dev/null
  $B click 'xpath=//button[normalize-space()="Save changes"]' >/dev/null; sleep 3
  check "$(pq "P2 practice keep $TAG" "explanation||'/'||version")" "Edited explanation $TAG./2" "DB: practice edited (version 2)"
  $B click "$(row "P2 practice keep $TAG")//button[normalize-space()='Publish']" >/dev/null; sleep 3
  $B click "$(row "P2 practice archive $TAG")//button[normalize-space()='Publish']" >/dev/null; sleep 3
  $B dialog-accept >/dev/null
  $B click "$(row "P2 practice archive $TAG")//button[normalize-space()='Archive']" >/dev/null; sleep 3
  $B click "$(row "P2 practice draft $TAG")//button[normalize-space()='Delete']" >/dev/null; sleep 3
  check "$(q "SELECT string_agg(stem||'='||state, ',' ORDER BY stem) FROM cms.practice_questions WHERE stem LIKE %s" "P2 practice % $TAG")" \
        "P2 practice archive $TAG=archived,P2 practice keep $TAG=published" "DB: published, archived (not deleted), never-published draft deleted"
  # A chapter in a subject linked to NO course, with one published question (cross-course refusal).
  $B js "(async()=>{const j=(r)=>r.json(); const post=(u,b)=>PSU.apiFetch(u,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(j);
    const s=await post('/api/admin/subjects',{title:'P2 Other subject $TAG'}); const c=await post('/api/admin/chapters',{subjectId:s.id,title:'P2 Other chapter $TAG'});
    const x=await post('/api/admin/practice',{chapterId:c.id,stem:'P2 practice other $TAG',options:['a','b'],correctIndex:0,explanation:'x'});
    await post('/api/admin/practice/'+x.id+'/state',{version:x.version,state:'published'}); return 1})()" >/dev/null; sleep 2
  check "$(pq "P2 practice other $TAG" state)" "published" "DB: a published question on a chapter outside the course"
  noerr practice

  # ---- mock A: course-linked, every rule, questions + order, publish/unpublish
  load /admin/#mocks
  $B fill 'input[name="title"]' "$MA" >/dev/null
  setv durationMinutes 30; setv marksCorrect 2; setv negativeMarks 0.5; setv unansweredMarks 0; setv maxAttempts 1
  setv resultVisibility on_submit; setv solutionVisibility on_submit
  $B click "input[name=\"course_$(course_id)\"]" >/dev/null
  $B click 'xpath=//button[normalize-space()="Create as unpublished"]' >/dev/null; sleep 4
  check "$(q "SELECT duration_minutes||'/'||marks_correct||'/'||negative_marks||'/'||unanswered_marks||'/'||max_attempts||'/'||result_visibility||'/'||solution_visibility||'/'||status FROM cms.mock_tests WHERE title=%s" "$MA")" \
        "30/2.00/0.50/0.00/1/on_submit/on_submit/draft" "DB: mock A created with every rule"
  check "$(q "SELECT count(*) FROM cms.course_mocks WHERE mock_id=%s AND course_id=%s" "$(mock_id "$MA")" "$(course_id)")" "1" "DB: mock A linked to the course"
  for spec in "Alpha $TAG:0" "Beta $TAG:1" "Gamma $TAG:2"; do
    fillq "Add a question" "${spec%:*}" "${spec##*:}"
    $B click 'xpath=//button[normalize-space()="Add question"]' >/dev/null; sleep 4
  done
  $B click 'xpath=//li[@data-question-id][3]//button[@aria-label="Move up question 3"]' >/dev/null; sleep 4
  check "$(q "SELECT string_agg(split_part(stem,' ',1), '>' ORDER BY sort_order) FROM cms.mock_questions WHERE mock_id=%s" "$(mock_id "$MA")")" "Alpha>Gamma>Beta" "DB: three questions, reordered"
  $B click 'xpath=//li[@data-question-id][1]//button[normalize-space()="Edit"]' >/dev/null
  $B fill "$(qform "Edit question 1")//textarea[@name='explanation']" "Alpha explained $TAG." >/dev/null
  $B click 'xpath=//button[normalize-space()="Save question"]' >/dev/null; sleep 4
  check "$(q "SELECT explanation FROM cms.mock_questions WHERE stem=%s" "Alpha $TAG")" "Alpha explained $TAG." "DB: question edited"
  setv durationMinutes 25
  $B click 'xpath=//button[normalize-space()="Save rules"]' >/dev/null; sleep 4
  check "$(q "SELECT duration_minutes FROM cms.mock_tests WHERE title=%s" "$MA")" "25" "DB: rules edited"
  $B dialog-accept >/dev/null
  $B click 'xpath=//div[@data-mock-editor]//button[normalize-space()="Publish"]' >/dev/null; sleep 4
  $B click 'xpath=//div[@data-mock-editor]//button[normalize-space()="Unpublish"]' >/dev/null; sleep 4
  check "$(q "SELECT status FROM cms.mock_tests WHERE title=%s" "$MA")" "draft" "DB: unpublished"
  $B click 'xpath=//div[@data-mock-editor]//button[normalize-space()="Publish"]' >/dev/null; sleep 4
  check "$(q "SELECT status FROM cms.mock_tests WHERE title=%s" "$MA")" "published" "DB: published again"

  # ---- mock B: standalone, owner-release results, no solutions, 1 minute, price plan
  load /admin/#mocks
  $B fill 'input[name="title"]' "$MB" >/dev/null
  setv durationMinutes 1; setv marksCorrect 1; setv negativeMarks 0; setv unansweredMarks 0; setv maxAttempts ""
  setv resultVisibility owner_release; setv solutionVisibility never
  $B click 'xpath=//button[normalize-space()="Create as unpublished"]' >/dev/null; sleep 4
  for spec in "Delta $TAG:3" "Epsilon $TAG:0"; do
    fillq "Add a question" "${spec%:*}" "${spec##*:}"
    $B click 'xpath=//button[normalize-space()="Add question"]' >/dev/null; sleep 4
  done
  $B fill 'xpath=//div[h3[normalize-space()="Prices and validity"]]//input[@name="validityDays"]' 30 >/dev/null
  $B fill 'xpath=//div[h3[normalize-space()="Prices and validity"]]//input[@name="price"]' 99 >/dev/null
  $B click 'xpath=//div[h3[normalize-space()="Prices and validity"]]//input[@name="onSale"]' >/dev/null
  $B click 'xpath=//button[normalize-space()="Add plan"]' >/dev/null; sleep 4
  $B click 'xpath=//div[@data-mock-editor]//button[normalize-space()="Publish"]' >/dev/null; sleep 4
  owner1b
}

# owner1, continued (split so a failed check after mock B's creation can be re-run without duplicates)
owner1b() {
  check "$(q "SELECT m.status||'/'||(m.max_attempts IS NULL)::text||'/'||m.result_visibility||'/'||m.solution_visibility||'/'||p.price_paise||'/'||p.on_sale FROM cms.mock_tests m JOIN cms.mock_price_plans p ON p.mock_id=m.id WHERE m.title=%s" "$MB")" \
        "published/true/owner_release/never/9900/true" "DB: mock B standalone, priced ₹99, published"
  n=0; for _ in $(seq 1 12); do n=$(curl -s "$APP/api/mock-tests" | grep -c "$MB" || true); [ "$n" = 1 ] && break; sleep 10; done
  check "$n" "1" "public /api/mock-tests lists mock B (edge cache ≤ 90 s)"
  check "$(curl -s "$APP/api/mock-tests" | grep -c 'correctIndex\|Alpha explained' || true)" "0" "public catalogue carries no keys or questions"

  # ---- blog: create, edit, publish, unpublish; one published post for the student
  load /admin/#blog
  for t in "P2 Published $TAG" "P2 Hidden $TAG"; do
    [ "$(q "SELECT count(*) FROM cms.blog_posts WHERE title=%s" "$t")" = "1" ] && continue   # re-run: already saved
    $B fill 'input[name="title"]' "$t" >/dev/null; $B fill 'textarea[name="body"]' "First para $TAG.

Second para." >/dev/null
    $B click 'xpath=//button[normalize-space()="Save as unpublished"]' >/dev/null; sleep 4
  done
  S1="p2-published-$(echo "$TAG" | tr 'A-Z' 'a-z')"; S2="p2-hidden-$(echo "$TAG" | tr 'A-Z' 'a-z')"
  $B click "xpath=//li[@data-slug='$S1']//button[normalize-space()='Edit']" >/dev/null
  $B fill 'textarea[name="excerpt"]' "Summary $TAG" >/dev/null
  $B click 'xpath=//button[normalize-space()="Save changes"]' >/dev/null; sleep 4
  $B click "xpath=//li[@data-slug='$S1']//button[normalize-space()='Publish']" >/dev/null; sleep 4
  $B click "xpath=//li[@data-slug='$S2']//button[normalize-space()='Publish']" >/dev/null; sleep 4
  $B dialog-accept >/dev/null
  $B click "xpath=//li[@data-slug='$S2']//button[normalize-space()='Unpublish']" >/dev/null; sleep 4
  check "$(q "SELECT string_agg(slug||'='||status||'/'||excerpt, ',' ORDER BY slug) FROM cms.blog_posts WHERE slug IN (%s,%s)" "$S2" "$S1")" \
        "$S2=draft/,$S1=published/Summary $TAG" "DB: blog edited, published; second post published then unpublished"

  # ---- standalone mock access for the student: grant, revoke, grant again
  load /admin/#students
  $B fill 'input[name="q"]' "hardinmr96" >/dev/null
  $B click 'xpath=//button[normalize-space()="Search"]' >/dev/null; sleep 3
  $B click 'xpath=//button[normalize-space()="View access"]' >/dev/null; sleep 4
  grantB() { $B select 'select[name="mockId"]' "$(mock_id "$MB")" >/dev/null
             $B fill 'xpath=//form[.//button[normalize-space()="Grant mock access"]]//input[@name="reason"]' "$1" >/dev/null
             $B click 'xpath=//button[normalize-space()="Grant mock access"]' >/dev/null; sleep 4; }
  grantB "P2 hosted grant $TAG"
  $B click "xpath=//li[@data-mock-id='$(mock_id "$MB")']//button[normalize-space()='Revoke']" >/dev/null
  $B fill 'xpath=//form[.//button[normalize-space()="Revoke mock access"]]//input[@name="reason"]' "P2 hosted revoke $TAG" >/dev/null
  $B click 'xpath=//button[normalize-space()="Revoke mock access"]' >/dev/null; sleep 4
  check "$(q "SELECT (e.revoked_at IS NOT NULL)::text||'/'||e.revoke_reason FROM cms.mock_entitlements e JOIN neon_auth.\"user\" u ON u.id=e.user_id WHERE lower(u.email)=%s AND e.mock_id=%s" "$STUDENT" "$(mock_id "$MB")")" "true/P2 hosted revoke $TAG" "DB: standalone access revoked with its reason"
  grantB "P2 hosted re-grant $TAG"
  check "$(q "SELECT (e.revoked_at IS NULL)::text||'/'||e.source FROM cms.mock_entitlements e JOIN neon_auth.\"user\" u ON u.id=e.user_id WHERE lower(u.email)=%s AND e.mock_id=%s" "$STUDENT" "$(mock_id "$MB")")" "true/owner-grant" "DB: standalone access granted again for the student journey"
  check "$(q "SELECT string_agg(action, ',' ORDER BY at) FROM cms.audit WHERE target='mock_entitlement' AND target_id=%s" "$(mock_id "$MB")")" "grant,revoke,grant" "audit: grant, revoke, grant"
  check "$(q "SELECT status FROM cms.courses WHERE title=%s" "$COURSE")" "published" "DB: course still published"
  noerr owner1
}

student1() {
  local CH MAID MBID; CH=$(chapter_id); MAID=$(mock_id "$MA"); MBID=$(mock_id "$MB")
  # ---- catalogue, detail, library, practice
  load /courses/ 4
  check "$($B js "[...document.querySelectorAll('[data-course-id] h2')].some(h=>h.textContent==='$COURSE')")" "true" "/courses/ lists the real published course"
  load "/courses/detail/?id=$(course_id)" 4
  check "$($B js "document.getElementById('course').innerText.includes('$MA')")" "true" "course detail lists the included mock test"
  check "$($B js "[...document.querySelectorAll('#course a')].some(a=>a.textContent==='Continue Learning')")" "true" "course detail: enrolled → Continue Learning"
  load /my/courses/ 4
  check "$($B js "!!document.querySelector('#my-courses [data-course-id=\"$(course_id)\"]')")" "true" "My Courses lists the course"
  load "/library/?course=$(course_id)" 5
  check "$($B js "!!document.querySelector('ul[data-chapter-id=\"$CH\"]')")" "true" "library follows the course outline"
  check "$($B js "[...document.querySelectorAll('ul[data-chapter-id=\"$CH\"] li')].some(li=>li.innerText.includes('Study material: P1 notes $P1TAG'))")" "true" "Study Material listed (P1 notes)"
  load "/library/practice/?chapter=$CH" 4
  check "$($B js "[...document.querySelectorAll('[data-question-id] h2')].map(h=>h.textContent.replace(/^\d+\. /,'')).join('|')")" "P2 practice keep $TAG" "practice: only the published question (archived/deleted absent)"
  $B click "xpath=//section[@data-question-id]//button[@data-option='1']" >/dev/null; sleep 1
  check "$($B js "document.querySelector('[data-question-id] [role=status]').innerText.includes('Not quite. The answer is A.')")" "true" "practice: immediate feedback"
  check "$($B js "document.querySelector('[data-question-id] [role=status]').innerText.includes('Edited explanation $TAG.')")" "true" "practice: explanation shown"
  OTHER=$(q "SELECT chapter_id FROM cms.practice_questions WHERE stem=%s" "P2 practice other $TAG")
  load "/library/practice/?chapter=$OTHER" 4
  check "$($B js "document.getElementById('message').textContent")" "Practice questions are for students of a course that includes this chapter." "cross-course practice refused (published question, not entitled)"
  check "$(rpc practice_questions "{p_chapter:'$OTHER'}")" "ERR 42501 not_entitled" "server refuses it (42501)"

  # ---- mocks: listing, course-linked attempt with the 120-second autosave, resume, submit
  load /mock-tests/ 4
  check "$($B js "['$MAID','$MBID'].every(id=>document.querySelector('[data-mock-id=\"'+id+'\"]'))")" "true" "/mock-tests/ lists both mocks"
  load "/mock-tests/detail/?id=$MAID" 5
  $B click 'xpath=//button[normalize-space()="Start test"]' >/dev/null; sleep 5
  check "$($B js "location.pathname")" "/mock-tests/attempt/" "course-linked mock: attempt started"
  ATT=$(q "SELECT id FROM cms.mock_attempts WHERE mock_id=%s ORDER BY started_at DESC LIMIT 1" "$MAID")
  check "$($B js "JSON.stringify([...document.querySelectorAll('fieldset[data-question-id] legend')].map(l=>l.textContent.split(' ')[1]))")" '["Alpha","Gamma","Beta"]' "questions in the owner's order"
  check "$($B js "document.body.innerText.includes('explained')")" "false" "no explanation/key on the running attempt page"
  $B click 'xpath=(//fieldset[@data-question-id])[1]//input[@value="0"]' >/dev/null   # Alpha correct (0)
  $B click 'xpath=(//fieldset[@data-question-id])[2]//input[@value="1"]' >/dev/null   # Gamma wrong (correct 2)
  check "$(q "SELECT checkpoint_seq FROM cms.mock_attempts WHERE id=%s" "$ATT")" "0" "before 120 s: nothing on the server yet (IndexedDB only)"
  echo "...  waiting 130 s for the periodic checkpoint (D21)"; sleep 130
  check "$(q "SELECT (checkpoint_seq >= 2)::text||'/'||(answers ? %s)::text FROM cms.mock_attempts WHERE id=%s" "$(q "SELECT id FROM cms.mock_questions WHERE stem=%s" "Alpha $TAG")" "$ATT")" "true/true" "120-second autosave stored the snapshot on the server"
  URL=$($B js "location.href")
  $B goto about:blank >/dev/null; $B goto "$URL" >/dev/null; sleep 5
  check "$($B js "[...document.querySelectorAll('fieldset[data-question-id] input:checked')].map(i=>i.value).join(',')")" "0,1" "resume after reload keeps the answers"
  $B dialog-accept >/dev/null
  $B click 'xpath=//button[normalize-space()="Submit test"]' >/dev/null; sleep 5
  check "$($B js "document.getElementById('score') === null && document.getElementById('attempt').innerText.includes('Your answers are saved.')")" "true" "saved submission without student marks display"
  check "$(q "SELECT correct_count||'/'||wrong_count||'/'||unanswered_count||'/'||score||'/'||finalized_by FROM cms.mock_attempts WHERE id=%s" "$ATT")" "1/1/1/1.50/student" "DB: 1 right, 1 wrong, 1 blank → 1.50"
  check "$($B js "document.getElementById('attempt').innerText.includes('Alpha explained $TAG.')")" "true" "solutions shown (on_submit rule)"
  load "/mock-tests/detail/?id=$MAID" 5
  check "$($B js "document.getElementById('mock').innerText.includes('You have used all 1 attempt for this test.')")" "true" "attempt limit reached: no new start"
  check "$(rpc mock_start "{p_mock:'$MAID'}")" "ERR PSU09 ATTEMPT_LIMIT" "server refuses a new attempt (limit)"

  # ---- standalone mock B: owner-release results hidden; 1-minute timeout; late checkpoint ignored
  load "/mock-tests/detail/?id=$MBID" 5
  $B click 'xpath=//button[normalize-space()="Start test"]' >/dev/null; sleep 5
  ATB=$(q "SELECT id FROM cms.mock_attempts WHERE mock_id=%s ORDER BY started_at DESC LIMIT 1" "$MBID")
  $B click 'xpath=(//fieldset[@data-question-id])[1]//input[@value="3"]' >/dev/null      # Delta correct (3)
  echo "...  waiting for the 1-minute deadline"; sleep 75
  check "$($B js "document.getElementById('attempt').innerText.includes('Test submitted')")" "true" "time up: the page submitted by itself"
  check "$($B js "document.body.innerText.includes('Results will be shown here when they are released.')")" "true" "owner-release: result hidden"
  check "$($B js "!!document.getElementById('score')")" "false" "owner-release: no score shown"
  check "$(q "SELECT (submitted_at <= deadline_at)::text FROM cms.mock_attempts WHERE id=%s" "$ATB")" "true" "DB: finalized no later than the server deadline"
  LATE=$(rpc mock_checkpoint "{p_attempt:'$ATB',p_seq:99,p_answers:{}}")
  check "$(echo "$LATE" | python -c "import json,sys; d=json.load(sys.stdin); print(d['status'], 'score' in d, 'review' in d)")" "finalized False False" "late checkpoint ignored; no score or key leaks"
  check "$(rpc mock_attempt "{p_attempt:'$ATB'}" | grep -c 'correctIndex' || true)" "0" "finished attempt: no key before release"

  # ---- blog
  load /blog/ 4
  S1="p2-published-$(echo "$TAG" | tr 'A-Z' 'a-z')"; S2="p2-hidden-$(echo "$TAG" | tr 'A-Z' 'a-z')"
  check "$($B js "!!document.querySelector('[data-slug=\"$S1\"]') && !document.querySelector('[data-slug=\"$S2\"]')")" "true" "/blog/ lists the published post only"
  load "/blog/post/?slug=$S1" 4
  check "$($B js "[...document.querySelectorAll('#post p')].map(p=>p.textContent).join('|')")" "First para $TAG.|Second para." "post detail"
  check "$(curl -s -o /dev/null -w '%{http_code}' "$APP/api/blog/$S2")" "404" "unpublished post: 404"
  load /my/mock-tests/ 4
  check "$($B js "['$MAID','$MBID'].every(id=>document.querySelector('#my-mocks [data-mock-id=\"'+id+'\"]'))")" "true" "My Mock Tests: course-linked + standalone"

  # ---- owner routes stay forbidden
  for path in "/api/admin/mocks" "/api/admin/mocks/$MAID" "/api/admin/practice?chapterId=$CH" "/api/admin/blog" "/api/admin/students/00000000-0000-4000-8000-000000000000/mocks"; do
    check "$($B js "(async()=>String((await PSU.apiFetch('$path')).status))()")" "403" "student refused: GET $path"
  done
  check "$($B js "(async()=>String((await PSU.apiFetch('/api/admin/mocks/$MAID/release',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({version:1})})).status))()")" "403" "student refused: POST release"
  check "$($B js "(async()=>String((await PSU.apiFetch('/api/admin/practice',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status))()")" "403" "student refused: POST practice"
  noerr student1
}

owner2() {
  load /admin/#mocks 4
  $B click "xpath=//li[@data-mock-id='$(mock_id "$MB")']//button[normalize-space()='Open']" >/dev/null; sleep 4
  $B dialog-accept >/dev/null
  if [ "$(q "SELECT (results_released_at IS NULL)::text FROM cms.mock_tests WHERE title=%s" "$MB")" = "true" ]; then  # re-run safe
    $B click 'xpath=//button[normalize-space()="Release results now"]' >/dev/null; sleep 4
  fi
  check "$(q "SELECT (results_released_at IS NOT NULL)::text FROM cms.mock_tests WHERE title=%s" "$MB")" "true" "DB: owner released mock B results"
  check "$($B js "document.querySelector('[data-mock-editor]').innerText.includes('Results released')")" "true" "owner page shows the release"
  load /admin/#students
  $B fill 'input[name="q"]' "hardinmr96" >/dev/null
  $B click 'xpath=//button[normalize-space()="Search"]' >/dev/null; sleep 3
  $B click 'xpath=//button[normalize-space()="View access"]' >/dev/null; sleep 4
  $B click "xpath=//li[@data-mock-id='$(mock_id "$MB")']//button[normalize-space()='Revoke']" >/dev/null
  $B fill 'xpath=//form[.//button[normalize-space()="Revoke mock access"]]//input[@name="reason"]' "P2 final revoke $TAG" >/dev/null
  $B click 'xpath=//button[normalize-space()="Revoke mock access"]' >/dev/null; sleep 4
  check "$(q "SELECT (e.revoked_at IS NOT NULL)::text FROM cms.mock_entitlements e JOIN neon_auth.\"user\" u ON u.id=e.user_id WHERE lower(u.email)=%s AND e.mock_id=%s" "$STUDENT" "$(mock_id "$MB")")" "true" "DB: standalone access revoked"
  noerr owner2
}

student2() {
  local MBID ATB; MBID=$(mock_id "$MB"); ATB=$(q "SELECT id FROM cms.mock_attempts WHERE mock_id=%s ORDER BY started_at DESC LIMIT 1" "$MBID")
  load "/mock-tests/attempt/?id=$ATB" 5
  check "$($B js "document.getElementById('score') === null && document.getElementById('attempt').innerText.includes('Your answers are saved.')")" "true" "saved submission without student marks display"
  check "$($B js "document.body.innerText.includes('Solutions')")" "false" "solutions stay hidden ('never')"
  check "$(rpc mock_attempt "{p_attempt:'$ATB'}" | grep -c 'correctIndex' || true)" "0" "no key in the released result (solutions never)"
  load "/mock-tests/detail/?id=$MBID" 5
  check "$($B js "document.getElementById('mock').innerText.includes('This test is not in your courses yet.')")" "true" "revoked: the test is no longer available to take"
  check "$(rpc mock_start "{p_mock:'$MBID'}")" "ERR 42501 not_entitled" "revoked: server refuses a new attempt"
  noerr student2
}

security() {  # no session needed
  for p in /api/admin/mocks /api/admin/blog "/api/admin/practice?chapterId=x" /api/admin/students/00000000-0000-4000-8000-000000000000/mocks; do
    check "$(curl -s -o /dev/null -w '%{http_code}' "$APP$p")" "401" "signed out: GET $p → 401"
  done
  check "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'origin: https://evil.example' -H 'content-type: application/json' -H 'x-psu-session: 00000000-0000-4000-8000-000000000000' -d '{}' "$APP/api/admin/mocks")" "403" "cross-site write refused"
  check "$(curl -s -o /dev/null -w '%{http_code}' "$APP/api/blog/not-a-real-post")" "404" "unknown post 404"
  check "$(curl -s -o /dev/null -w '%{http_code}' "$APP/api/blog/Bad%20Slug")" "404" "malformed slug 404"
  check "$(curl -s "$APP/api/mock-tests" | grep -c 'correctIndex\|"stem"\|explanation' || true)" "0" "public mock catalogue: no questions or keys"
  DA=$(sed -n 's/^PUBLIC_NEON_DATA_API_URL=//p' "$(dirname "$0")/../../.env.neon.development" | tr -d '\r')
  check "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{}' "$DA/rpc/mock_start")" "400" "Data API without a JWT refused (Neon: 400 missing credentials)"
}

"$1"
echo "$1: all checks passed"
