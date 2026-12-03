#!/usr/bin/env bash
# P3-C hosted acceptance on cms-dev: FUTURE CONTENT INHERITANCE (real Worker, Neon phase9-development, R2).
# Content the owner publishes AFTER a student's course entitlement is active reaches that student with no
# per-resource grant; unpaid, expired and revoked students are refused; unpublish removes and republish
# restores access; Public / Signed-in previous papers keep their own policies; nothing premium turns public.
# The person signs in by hand in the headed browse window; this script never sees a password.
#   B="<gstack browse> --headed" Q="<python> <scratch>/q.py" F=<fixture dir> TAG=<run tag> APP=<origin> \
#     bash serverless/test/hosted/p3c.browse.sh <step>
# Each account signs in by hand ONCE on cms-dev; its browser state is saved and re-loaded between steps
# (newest-session-wins is untouched: no account signs in twice). The runner confirms the identity first.
#   owner:       owner_create; owner_grant_short
#   UNPAID:      student unpaid → owner_revoke (owner) → student revoked
#   ACTIVE:      student active → owner_unpublish → student hidden → owner_republish → student active
#   EXPIRED (after the 4-minute grant ends): student expired
#   anon (no session) at any point after owner_create.
# Q = guarded read-only SQL on phase9-development.
set -euo pipefail
APP=${APP:-https://cms-dev.finance-psu-guide.pages.dev}
: "${B:?}"; : "${Q:?}"; : "${TAG:?}"
P1TAG=${P1TAG:-10011228}
COURSE="P1 Course $P1TAG"; SUBJECT="P1 Accounts $P1TAG"
MOCK="P3C Course Mock $TAG"; PQ="P3C practice $TAG"
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
q() { $Q "$@" | tr -d '\r'; }
load() { $B goto about:blank >/dev/null; $B goto "$APP$1" >/dev/null; sleep "${2:-3}"; $B js "document.querySelector('dialog.announce-popup')?.close(); 1" >/dev/null; }
msg() { $B js "[...document.querySelectorAll('.form-message')].map(e=>e.textContent).filter(Boolean).pop()||document.getElementById('status').textContent"; }
noerr() { check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -v 'Applying inline style violates' | grep -vc 'could not load section' || true)" "0" "$1: no script errors"; }
setv() { $B js "(()=>{const e=document.querySelector('#view form [name=$1]'); e.value='$2'; e.dispatchEvent(new Event('change',{bubbles:true})); return 1})()" >/dev/null; }
course_id() { q "SELECT id FROM cms.courses WHERE title=%s" "$COURSE"; }
chapter_id() { q "SELECT c.id FROM cms.chapters c JOIN cms.subjects s ON s.id=c.subject_id WHERE s.title=%s AND c.title='P1 Chapter One'" "$SUBJECT"; }
asset() { q "SELECT $2 FROM cms.assets WHERE title=%s" "$1"; }
uid() { q "SELECT id FROM neon_auth.\"user\" WHERE lower(email)=%s" "$1"; }
# Accounts: owner financepsuguide@ · active hardinmr96@ · unpaid→revoked sasisundhar2211@ · expired bsvss2628@
ACTIVE=hardinmr96@gmail.com; UNPAID=sasisundhar2211@gmail.com; EXPIRED=bsvss2628@gmail.com
row() { echo "xpath=//li[contains(@class,'list-group-item')][.//strong[normalize-space()=\"$1\"]]"; }
api() { $B js "(async()=>{const r=await PSU.apiFetch('$1',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify($2)}); return String(r.status)})()"; }
# title → kind|file|marker. Assets live in the course's subject (chapter) or, for the papers, on the course.
RES="material:STUDY_PDF notes:STUDY_PDF summary:SUMMARY_PDF mindmap:MIND_MAP_PDF"
T() { echo "P3C $1 $TAG"; }

publish_row() { # title — the P1 rights dialog
  local R; R="$(row "$1")"
  $B click "$R//button[normalize-space()='Publish…']" >/dev/null
  $B select "$R//select[@name='licenseKind']" owned >/dev/null
  $B fill "$R//textarea[@name='evidence']" "P3C synthetic file, ref P3C-$TAG" >/dev/null
  $B click "$R//input[@name='attest']" >/dev/null; $B click "$R//input[@name='editorialApproved']" >/dev/null
  $B click "$R//button[normalize-space()='Publish now']" >/dev/null; sleep 4
}

owner_create() {
  : "${F:?}"
  local HAR; HAR=$(uid $ACTIVE)
  check "$(q "SELECT (revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now()))::text FROM cms.entitlements WHERE user_id=%s AND course_id=%s" "$HAR" "$(course_id)")" "true" "precondition: active student's course entitlement is already active"
  check "$(q "SELECT count(*) FROM cms.assets WHERE title LIKE %s" "P3C % $TAG")" "0" "precondition: nothing from this run exists yet"
  # ---- study material, notes, summary, mind map in the course's chapter (inherited through the subject)
  load /admin/#resources
  $B select 'select[name="subjectId"]' "$(q "SELECT id FROM cms.subjects WHERE title=%s" "$SUBJECT")" >/dev/null; sleep 2   # D79-1: subject first
  $B select 'select[name="where"]' "$(chapter_id)" >/dev/null; sleep 2
  for spec in $RES; do
    $B fill 'xpath=//form[.//button[normalize-space()="Upload as unpublished"]]//input[@name="title"]' "$(T "${spec%%:*}")" >/dev/null
    $B select 'select[name="kind"]' "${spec##*:}" >/dev/null
    $B upload 'input[name="file"]' "$F/${spec%%:*}.pdf" >/dev/null
    $B click 'xpath=//button[normalize-space()="Upload as unpublished"]' >/dev/null; sleep 6
  done
  for spec in $RES; do publish_row "$(T "${spec%%:*}")"; done
  check "$(q "SELECT string_agg(kind||'/'||state||'/'||access_policy, ',' ORDER BY title) FROM cms.assets WHERE title LIKE %s AND kind <> 'PAPER_PDF'" "P3C % $TAG")" \
        "STUDY_PDF/published/entitled,MIND_MAP_PDF/published/entitled,STUDY_PDF/published/entitled,SUMMARY_PDF/published/entitled" "DB: material, notes, summary, mind map published + Entitled"
  # ---- three previous papers: Entitled (added to the course), Public, Signed-in
  load /admin/#papers
  for p in entitled:entitled public:public signedin:authenticated-free; do
    $B fill 'input[name="title"]' "$(T "paper-${p%%:*}")" >/dev/null
    $B select 'xpath=//form//select[@name="accessPolicy"]' "${p##*:}" >/dev/null
    $B upload 'input[name="file"]' "$F/paper-${p%%:*}.pdf" >/dev/null
    $B click 'xpath=//button[normalize-space()="Upload as unpublished"]' >/dev/null; sleep 6
    publish_row "$(T "paper-${p%%:*}")"
  done
  $B select "$(row "$(T paper-entitled)")//select[@aria-label]" "$(course_id)" >/dev/null
  $B click "$(row "$(T paper-entitled)")//button[normalize-space()='Add']" >/dev/null; sleep 4
  check "$(q "SELECT string_agg(title||'='||state||'/'||access_policy, ',' ORDER BY title) FROM cms.assets WHERE title LIKE %s AND kind='PAPER_PDF'" "P3C paper-% $TAG")" \
        "$(T paper-entitled)=published/entitled,$(T paper-public)=published/public,$(T paper-signedin)=published/authenticated-free" "DB: three papers published with their own policies"
  check "$(q "SELECT count(*) FROM cms.course_assets WHERE asset_id=%s AND course_id=%s" "$(asset "$(T paper-entitled)" id)" "$(course_id)")" "1" "DB: Entitled paper added to the course"
  # ---- practice MCQ on the course's chapter
  load /admin/#practice
  $B select 'select[name="chapterId"]' "$(chapter_id)" >/dev/null; sleep 2
  $B fill 'textarea[name="stem"]' "$PQ" >/dev/null; $B fill 'input[name="option0"]' "Right $TAG" >/dev/null; $B fill 'input[name="option1"]' "Wrong $TAG" >/dev/null
  $B click 'input[name="correctIndex"][value="0"]' >/dev/null; $B fill 'textarea[name="explanation"]' "Explained $TAG." >/dev/null
  $B click 'xpath=//button[normalize-space()="Save as unpublished"]' >/dev/null; sleep 3
  $B click "xpath=//li[@data-question-id][.//strong[normalize-space()=\"$PQ\"]]//button[normalize-space()='Publish']" >/dev/null; sleep 3
  check "$(q "SELECT state FROM cms.practice_questions WHERE stem=%s AND chapter_id=%s" "$PQ" "$(chapter_id)")" "published" "DB: practice MCQ published on the course's chapter"
  # ---- course-included mock test
  load /admin/#mocks
  $B fill 'input[name="title"]' "$MOCK" >/dev/null
  setv durationMinutes 10; setv marksCorrect 1; setv negativeMarks 0; setv unansweredMarks 0; setv maxAttempts ""
  setv resultVisibility on_submit; setv solutionVisibility never
  $B click "input[name=\"course_$(course_id)\"]" >/dev/null
  $B click 'xpath=//button[normalize-space()="Create as unpublished"]' >/dev/null; sleep 4
  local Fm; Fm='xpath=//form[.//h3[normalize-space()="Add a question"]]'
  $B fill "$Fm//textarea[@name='stem']" "P3C mock question $TAG" >/dev/null
  for i in 0 1 2 3; do $B fill "$Fm//input[@name='option$i']" "P3C option $i" >/dev/null; done
  $B click "$Fm//input[@name='correctIndex'][@value='1']" >/dev/null
  $B click 'xpath=//button[normalize-space()="Add question"]' >/dev/null; sleep 4
  $B dialog-accept >/dev/null
  $B click 'xpath=//div[@data-mock-editor]//button[normalize-space()="Publish"]' >/dev/null; sleep 4
  check "$(q "SELECT m.status||'/'||(SELECT count(*) FROM cms.course_mocks l WHERE l.mock_id=m.id AND l.course_id=%s)||'/'||(SELECT count(*) FROM cms.mock_price_plans p WHERE p.mock_id=m.id) FROM cms.mock_tests m WHERE m.title=%s" "$(course_id)" "$MOCK")" \
        "published/1/0" "DB: mock published, linked to the course, not sold standalone"
  check "$(q "SELECT (min(e.granted_at) < (SELECT min(created_at) FROM cms.assets WHERE title LIKE %s))::text FROM cms.entitlements e WHERE e.user_id=%s AND e.course_id=%s" "P3C % $TAG" "$HAR" "$(course_id)")" "true" "DB: every new item was created AFTER the student's entitlement"
  noerr owner_create
}

# Owner: a course grant for the expired-case student that ends in 4 minutes (the owner endpoint refuses past
# dates, so expiry is reached by waiting) — through the endpoint the Students tab uses.
owner_grant_short() {
  local END; END=$(date -u -d '+4 minutes' +%FT%TZ)
  load /admin/#students 2
  check "$(api "/api/admin/students/$(uid $EXPIRED)/access" "{action:'grant',courseId:'$(course_id)',expiresAt:'$END',reason:'P3C short grant $TAG'}")" "200" "owner: 4-minute grant for the expired-case student"
  echo "     expired-case access ends at $END — run 'student expired' after that"
}
# Owner: grant then revoke for the unpaid student (after its unpaid probe).
owner_revoke() {
  local FIN; FIN=$(uid $UNPAID)
  load /admin/#students 2
  check "$(api "/api/admin/students/$FIN/access" "{action:'grant',courseId:'$(course_id)',reason:'P3C grant $TAG'}")" "200" "owner: grant for the unpaid student"
  check "$(api "/api/admin/students/$FIN/access" "{action:'revoke',courseId:'$(course_id)',reason:'P3C revoke $TAG'}")" "200" "owner: revoke for the unpaid student"
  check "$(q "SELECT (revoked_at IS NOT NULL)::text FROM cms.entitlements WHERE user_id=%s AND course_id=%s" "$FIN" "$(course_id)")" "true" "DB: unpaid student now revoked"
}

# Student probes. $1 = expected access to the course content: yes | no.
probe() {
  local want=$1 who=$2 N id code
  $B goto "$APP/dashboard/" >/dev/null; sleep 4
  local readable; readable=$($B js "(async()=>{const r=await PSU.apiFetch('/api/assets/readable'); return JSON.stringify(await r.json())})()")
  for N in material notes summary mindmap paper-entitled; do
    id=$(asset "$(T "$N")" id)
    code=$($B js "(async()=>{const r=await PSU.apiFetch('/api/assets/$id/pdf'); if(!r) return 'null'; const t=new TextDecoder('latin1').decode(await r.arrayBuffer()); return r.status+(r.status===200?' '+t.includes('P3C $N marker'):'')})()")
    check "$code" "$([ "$want" = yes ] && echo '200 true' || echo 404)" "$who: $N $([ "$want" = yes ] && echo opens || echo refused)"
    check "$(echo "$readable" | grep -c "$id" || true)" "$([ "$want" = yes ] && echo 1 || echo 0)" "$who: $N $([ "$want" = yes ] && echo listed || echo 'not listed')"
  done
  for N in paper-public paper-signedin; do   # own policies, independent of the course
    id=$(asset "$(T "$N")" id)
    check "$($B js "(async()=>{const r=await PSU.apiFetch('/api/assets/$id/pdf'); return String(r.status)})()")" "200" "$who: $N opens (its own policy)"
  done
  check "$($B js "(async()=>{try{const d=await PSU.rpc('practice_questions',{p_chapter:'$(chapter_id)'}); return String(JSON.stringify(d).includes('$PQ'))}catch(e){return 'ERR '+e.code}})()")" \
        "$([ "$want" = yes ] && echo true || echo 'ERR 42501')" "$who: practice MCQ $([ "$want" = yes ] && echo 'visible' || echo refused)"
  check "$($B js "(async()=>{const d=await PSU.rpc('mock_test_detail',{p_mock:'$(q "SELECT id FROM cms.mock_tests WHERE title=%s" "$MOCK")'}); return d.access+'/'+d.accessSource})()")" \
        "$([ "$want" = yes ] && echo true/course || echo false/none)" "$who: course-included mock $([ "$want" = yes ] && echo 'open via the course' || echo refused)"
  noerr "$who"
}
student() {
  case "$1" in
    active)  probe yes active ;;
    unpaid)  check "$(q "SELECT count(*) FROM cms.entitlements WHERE user_id=%s AND course_id=%s" "$(uid $UNPAID)" "$(course_id)")" "0" "DB: unpaid student has never had this course"
             probe no unpaid ;;
    expired) check "$(q "SELECT (expires_at <= now() AND revoked_at IS NULL)::text FROM cms.entitlements WHERE user_id=%s AND course_id=%s" "$(uid $EXPIRED)" "$(course_id)")" "true" "DB: expired-case grant has ended (not revoked)"
             probe no expired ;;
    revoked) check "$(q "SELECT (revoked_at IS NOT NULL)::text FROM cms.entitlements WHERE user_id=%s AND course_id=%s" "$(uid $UNPAID)" "$(course_id)")" "true" "DB: unpaid student now revoked"
             probe no revoked ;;
    hidden)  # active student after owner_unpublish: unpublished items gone, the rest still open
      $B goto "$APP/dashboard/" >/dev/null; sleep 4
      local id; id=$(asset "$(T notes)" id)
      check "$($B js "(async()=>{const r=await PSU.apiFetch('/api/assets/$id/pdf'); return String(r.status)})()")" "404" "active: unpublished notes refused"
      id=$(asset "$(T material)" id)
      check "$($B js "(async()=>{const r=await PSU.apiFetch('/api/assets/$id/pdf'); return String(r.status)})()")" "200" "active: still-published material opens"
      check "$($B js "(async()=>{const d=await PSU.rpc('practice_questions',{p_chapter:'$(chapter_id)'}); return String(JSON.stringify(d).includes('$PQ'))})()")" "false" "active: unpublished practice MCQ gone"
      check "$($B js "(async()=>{try{await PSU.rpc('mock_test_detail',{p_mock:'$(q "SELECT id FROM cms.mock_tests WHERE title=%s" "$MOCK")'}); return 'visible'}catch(e){return e.code}})()")" "PSU04" "active: unpublished mock not available"
      ;;
  esac
  check "$(q "SELECT count(*) FROM cms.mock_entitlements x JOIN cms.mock_tests m ON m.id=x.mock_id WHERE m.title=%s" "$MOCK")" "0" "DB: no per-mock grant for the new mock"
  check "$(q "SELECT count(*)||'/'||(min(granted_at) < (SELECT min(created_at) FROM cms.assets WHERE title LIKE %s))::text FROM cms.entitlements WHERE user_id=%s AND course_id=%s" "P3C % $TAG" "$(uid $ACTIVE)" "$(course_id)")" "1/true" "DB: active student still has only the one course grant, made before the content"
}

mock_status() { # draft|published via the owner endpoint the Mocks tab uses
  local M V; M=$(q "SELECT id FROM cms.mock_tests WHERE title=%s" "$MOCK"); V=$(q "SELECT version FROM cms.mock_tests WHERE id=%s" "$M")
  check "$(api "/api/admin/mocks/$M/status" "{version:$V,status:'$1'}")" "200" "owner: mock → $1"
}

owner_unpublish() {
  load /admin/#resources
  $B select 'select[name="subjectId"]' "$(q "SELECT id FROM cms.subjects WHERE title=%s" "$SUBJECT")" >/dev/null; sleep 2   # D79-1: subject first
  $B select 'select[name="where"]' "$(chapter_id)" >/dev/null; sleep 2
  $B dialog-accept >/dev/null
  $B click "$(row "$(T notes)")//button[normalize-space()='Unpublish']" >/dev/null; sleep 4
  load /admin/#practice
  $B select 'select[name="chapterId"]' "$(chapter_id)" >/dev/null; sleep 2
  $B dialog-accept >/dev/null
  $B click "xpath=//li[@data-question-id][.//strong[normalize-space()=\"$PQ\"]]//button[normalize-space()='Unpublish']" >/dev/null; sleep 3
  mock_status draft
  check "$(q "SELECT (SELECT state FROM cms.assets WHERE title=%s)||'/'||(SELECT state FROM cms.practice_questions WHERE stem=%s)||'/'||(SELECT status FROM cms.mock_tests WHERE title=%s)" "$(T notes)" "$PQ" "$MOCK")" "draft/draft/draft" "DB: notes, practice MCQ and mock unpublished"
  noerr owner_unpublish
}

owner_republish() {
  load /admin/#resources
  $B select 'select[name="subjectId"]' "$(q "SELECT id FROM cms.subjects WHERE title=%s" "$SUBJECT")" >/dev/null; sleep 2   # D79-1: subject first
  $B select 'select[name="where"]' "$(chapter_id)" >/dev/null; sleep 2
  publish_row "$(T notes)"
  load /admin/#practice
  $B select 'select[name="chapterId"]' "$(chapter_id)" >/dev/null; sleep 2
  $B click "xpath=//li[@data-question-id][.//strong[normalize-space()=\"$PQ\"]]//button[normalize-space()='Publish']" >/dev/null; sleep 3
  mock_status published
  check "$(q "SELECT (SELECT state FROM cms.assets WHERE title=%s)||'/'||(SELECT state FROM cms.practice_questions WHERE stem=%s)||'/'||(SELECT status FROM cms.mock_tests WHERE title=%s)" "$(T notes)" "$PQ" "$MOCK")" "published/published/published" "DB: republished"
  noerr owner_republish
}

# No session: premium never public; Public paper is; Signed-in paper needs a sign-in.
anon() {
  local id N
  for N in material notes summary mindmap paper-entitled paper-signedin; do
    id=$(asset "$(T "$N")" id)
    check "$(curl -s -o /dev/null -w '%{http_code}' "$APP/api/assets/$id/pdf")" "401" "anonymous: $N refused (sign-in required, no file)"
  done
  id=$(asset "$(T paper-public)" id)
  check "$(curl -s "$APP/api/assets/$id/pdf" | grep -ac 'P3C paper-public marker')" "1" "anonymous: Public paper opens"
  check "$(curl -s "$APP/api/catalog" | grep -c 'storageKey\|storage_key\|r2/' || true)" "0" "public catalog carries no storage keys"
  check "$(curl -s "$APP/api/mock-tests" | grep -c 'correctIndex\|P3C mock question' || true)" "0" "public mock catalogue carries no questions or keys"
}

"$@"
echo "$*: all checks passed"
