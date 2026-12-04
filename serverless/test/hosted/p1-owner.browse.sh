#!/usr/bin/env bash
# P1 hosted owner journey on cms-dev against the REAL Worker API, Neon (phase9-development) and R2.
# The owner signs in by hand in the headed browse window first; this script never sees a password.
#   B="<gstack browse> --headed" Q="<python> <scratch>/q.py" F=<fixture dir> TAG=<run tag> \
#     bash serverless/test/hosted/p1-owner.browse.sh courses|resources|papers|students
# Q runs read-only SQL on phase9-development only (neon_dev.verify_branch guard).
# Prints one line per step; any "FAIL" line or non-zero exit is a failure.
set -euo pipefail
APP=${APP:-https://cms-dev.finance-psu-guide.pages.dev}
: "${B:?}"; : "${Q:?}"; : "${TAG:?}"
COURSE="P1 Course $TAG"
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
q() { $Q "$@" | tr -d '\r'; }
load() { $B goto about:blank >/dev/null; $B goto "$APP/admin/#$1" >/dev/null; sleep 3; }
banner() { $B js "document.getElementById('status').textContent"; }
row() { echo "xpath=//li[contains(@class,'list-group-item')][.//strong[normalize-space()=\"$1\"]]"; }
msg() { $B js "[...document.querySelectorAll('.form-message')].map(e=>e.textContent).filter(Boolean).pop()||document.getElementById('status').textContent"; }
# Headed browse loads the gstack extension, whose content script injects inline CSS on every URL;
# our CSP blocks it ("Applying inline style violates ..."). The app itself has no inline styles.
noerr() { check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -v 'Applying inline style violates' | grep -vc 'could not load section' || true)" "0" "$1: no script errors"; }
course_id() { q "SELECT id FROM cms.courses WHERE title=%s" "$COURSE"; }
asset() { q "SELECT $2 FROM cms.assets WHERE title=%s" "$1"; }

courses() {
  load courses
  check "$($B js "document.getElementById('tabs').hidden")" "false" "owner sees the CMS tabs"
  $B fill 'input[name="title"]' "$COURSE" >/dev/null
  $B click 'xpath=//button[normalize-space()="Create as unpublished"]' >/dev/null; sleep 3
  check "$($B js "document.querySelector('.form-message').textContent")" "Created \"$COURSE\" (unpublished)." "course created"
  check "$(q "SELECT status FROM cms.courses WHERE title=%s" "$COURSE")" "draft" "DB: course stored unpublished"
  $B fill 'textarea[name="description"]' "P1 hosted description $TAG" >/dev/null
  $B click 'xpath=//button[normalize-space()="Save details"]' >/dev/null; sleep 3
  check "$(banner)" "Details saved." "details saved"
  check "$(q "SELECT description FROM cms.courses WHERE title=%s" "$COURSE")" "P1 hosted description $TAG" "DB: course edit stored"
  $B fill 'input[name="validityDays"]' 180 >/dev/null; $B fill 'input[name="price"]' 499 >/dev/null
  $B js "const f=[...document.forms].find(f=>f.querySelector('[name=validityDays]')); f.requestSubmit(); f.requestSubmit(); 1" >/dev/null; sleep 4
  check "$(q "SELECT count(*)||':'||min(validity_days)||':'||min(price_paise) FROM cms.price_plans WHERE course_id=%s" "$(course_id)")" "1:180:49900" "DB: one plan (double submit), 180 days, ₹499"
  $B fill 'xpath=//label[normalize-space()="New subject / book in this course"]/following-sibling::input' "P1 Accounts $TAG" >/dev/null
  $B click 'xpath=//button[normalize-space()="Add subject"]' >/dev/null; sleep 3
  for ch in One Two; do
    $B fill 'xpath=//label[normalize-space()="New chapter / topic"]/following-sibling::input' "P1 Chapter $ch" >/dev/null
    $B click 'xpath=//button[normalize-space()="Add chapter"]' >/dev/null; sleep 3
  done
  $B click 'xpath=(//ol/li)[2]//button[normalize-space()="↑"]' >/dev/null; sleep 3
  check "$(q "SELECT string_agg(c.title, '>' ORDER BY c.sort_order) FROM cms.chapters c JOIN cms.subjects s ON s.id=c.subject_id WHERE s.title=%s" "P1 Accounts $TAG")" "P1 Chapter Two>P1 Chapter One" "DB: subject + 2 chapters, reorder stored"
  check "$(q "SELECT count(*) FROM cms.course_subjects WHERE course_id=%s" "$(course_id)")" "1" "DB: subject linked to course"
  $B dialog-accept >/dev/null
  $B click 'xpath=//button[normalize-space()="Publish"]' >/dev/null; sleep 3
  check "$(q "SELECT status FROM cms.courses WHERE title=%s" "$COURSE")" "published" "DB: course published"
  n=0; for _ in $(seq 1 12); do n=$(curl -s "$APP/api/courses" | grep -c "$COURSE" || true); [ "$n" = 1 ] && break; sleep 10; done
  check "$n" "1" "public catalogue lists the published course (short edge cache)"
  noerr courses
}

# Owner preview through the real Worker + R2: prints "<status> <starts with %PDF> <has marker>".
preview() { $B js "(async()=>{const r=await PSU.apiFetch('/api/admin/assets/$1/preview'); const t=new TextDecoder('latin1').decode(await r.arrayBuffer()); return r.status+' '+t.startsWith('%PDF')+' '+t.includes('$2')})()"; }

resources() {
  local CH; CH=$(q "SELECT c.id FROM cms.chapters c JOIN cms.subjects s ON s.id=c.subject_id WHERE s.title=%s AND c.title='P1 Chapter One'" "P1 Accounts $TAG")
  load resources
  $B select 'select[name="subjectId"]' "$(q "SELECT id FROM cms.subjects WHERE title=%s" "P1 Accounts $TAG")" >/dev/null; sleep 2   # D79-1: subject first
  $B select 'select[name="where"]' "$CH" >/dev/null; sleep 2
  upload() { # title kind file — D80 batch queue, one file per call
    $B upload 'input[name="files"]' "$3" >/dev/null; sleep 2
    $B fill 'input[name="title-0"]' "$1" >/dev/null
    $B select 'select[name="kind-0"]' "$2" >/dev/null
    $B click 'xpath=//button[normalize-space()="Upload all as unpublished"]' >/dev/null; sleep 6
  }
  if [ -z "${RESUME:-}" ]; then  # RESUME=1: the uploads below already happened in this run
  $B upload 'input[name="files"]' "$F/notes.docx" >/dev/null; sleep 2
  check "$($B js "document.querySelector('[data-queue-item] .badge').textContent")" "Choose a PDF file (.pdf)." "non-PDF refused on its queue row"
  $B click 'xpath=//li[@data-queue-item]//button[normalize-space()="Remove"]' >/dev/null
  upload "P1 notes $TAG" STUDY_PDF "$F/notes.pdf"
  upload "P1 summary $TAG" SUMMARY_PDF "$F/summary.pdf"
  upload "P1 mind map $TAG" MIND_MAP_PDF "$F/mindmap.pdf"
  check "$(q "SELECT string_agg(kind||'/'||state||'/'||access_policy, ',' ORDER BY title) FROM cms.assets WHERE title IN (%s,%s,%s)" "P1 mind map $TAG" "P1 notes $TAG" "P1 summary $TAG")" \
        "MIND_MAP_PDF/draft/entitled,STUDY_PDF/draft/entitled,SUMMARY_PDF/draft/entitled" "DB: 3 types stored, unpublished + Entitled"
  check "$(q "SELECT count(*) FROM cms.assets WHERE title='P1 wrong file'")" "0" "DB: refused non-PDF stored nothing"
  fi
  local A; A=$(asset "P1 notes $TAG" id)
  check "$(q "SELECT byte_size FROM cms.asset_objects WHERE asset_id=%s" "$A")" "$(stat -c %s "$F/notes.pdf")" "DB: object row has the uploaded size"
  check "$(preview "$A" 'notes v1')" "200 true true" "R2: owner preview serves the uploaded PDF"

  local R; R="$(row "P1 notes $TAG")"
  $B click "$R//button[normalize-space()='Publish…']" >/dev/null
  $B click "$R//button[normalize-space()='Publish now']" >/dev/null
  check "$($B js "document.querySelector('[data-error=attest]').textContent")" "Tick the rights confirmation." "publish needs rights confirmation"
  $B select "$R//select[@name='licenseKind']" owned >/dev/null
  $B fill "$R//textarea[@name='evidence']" "P1 synthetic test file, ref P1-$TAG" >/dev/null
  $B click "$R//input[@name='attest']" >/dev/null; $B click "$R//input[@name='editorialApproved']" >/dev/null
  $B click "$R//button[normalize-space()='Publish now']" >/dev/null; sleep 4
  check "$(msg)" "\"P1 notes $TAG\" is published." "published"
  check "$(asset "P1 notes $TAG" state)" "published" "DB: published"

  R="$(row "P1 notes $TAG")"
  $B click "$R//button[normalize-space()='Replace file…']" >/dev/null
  $B upload "$R//input[@name='file']" "$F/notes-v2.pdf" >/dev/null
  $B click "$R//button[normalize-space()='Upload replacement']" >/dev/null
  check "$($B js "document.querySelector('[data-error=attest]').textContent")" "Tick the rights confirmation." "replacement needs rights re-confirmation"
  $B select "$R//select[@name='licenseKind']" owned >/dev/null
  $B fill "$R//textarea[@name='evidence']" "P1 synthetic replacement, ref P1-$TAG-2" >/dev/null
  $B click "$R//input[@name='attest']" >/dev/null
  $B click "$R//button[normalize-space()='Upload replacement']" >/dev/null; sleep 6
  check "$(msg)" "File replaced. Students now get the new file for \"P1 notes $TAG\"." "replacement succeeded"
  check "$(q "SELECT count(*)||':'||count(*) FILTER (WHERE replaced_at IS NULL) FROM cms.asset_objects WHERE asset_id=%s" "$A")" "2:1" "DB: old version kept, one current"
  check "$(asset "P1 notes $TAG" state)" "published" "DB: stays published after replacement"
  check "$(preview "$A" 'notes v2')" "200 true true" "R2: preview now serves the replacement"

  $B dialog-accept >/dev/null
  $B click "$(row "P1 notes $TAG")//button[normalize-space()='Unpublish']" >/dev/null; sleep 4
  check "$(asset "P1 notes $TAG" state)" "draft" "DB: unpublished"
  $B click "$(row "P1 summary $TAG")//button[normalize-space()='Archive']" >/dev/null; sleep 4
  check "$(asset "P1 summary $TAG" state)" "archived" "DB: archived"
  $B click "$(row "P1 mind map $TAG")//button[normalize-space()='Delete']" >/dev/null; sleep 1
  $B click 'xpath=//dialog[@open]//button[normalize-space()="Delete"]' >/dev/null; sleep 4   # D80 confirmation dialog
  check "$(q "SELECT count(*) FROM cms.assets WHERE title=%s" "P1 mind map $TAG")" "0" "DB: never-published draft deleted"
  # Leave the notes published for the student checks.
  R="$(row "P1 notes $TAG")"
  $B click "$R//button[normalize-space()='Publish…']" >/dev/null
  $B select "$R//select[@name='licenseKind']" owned >/dev/null
  $B fill "$R//textarea[@name='evidence']" "P1 synthetic test file, ref P1-$TAG-3" >/dev/null
  $B click "$R//input[@name='attest']" >/dev/null; $B click "$R//input[@name='editorialApproved']" >/dev/null
  $B click "$R//button[normalize-space()='Publish now']" >/dev/null; sleep 4
  check "$(asset "P1 notes $TAG" state)" "published" "DB: republished for student checks"
  noerr resources
}

papers() {
  local T="P1 paper $TAG"
  load papers
  $B fill 'input[name="title"]' "$T" >/dev/null
  $B fill 'input[name="year"]' "19" >/dev/null
  $B upload 'input[name="file"]' "$F/paper.pdf" >/dev/null
  $B click 'xpath=//button[normalize-space()="Upload as unpublished"]' >/dev/null; sleep 2
  check "$($B js "document.querySelector('[data-error=year]').textContent")" "Year must be between 1950 and 2100, or blank." "bad year shown next to the field"
  $B js "document.querySelector('#view form input[name=year]').value = ''; 1" >/dev/null
  $B click 'xpath=//button[normalize-space()="Upload as unpublished"]' >/dev/null; sleep 6
  local A; A=$(asset "$T" id)
  check "$(q "SELECT a.kind||'/'||a.state||'/'||a.access_policy||'/'||coalesce(m.company,'')||'/'||coalesce(m.exam_year::text,'-') FROM cms.assets a LEFT JOIN cms.paper_metadata m ON m.asset_id=a.id WHERE a.id=%s" "$A")" \
        "PAPER_PDF/draft/entitled//-" "DB: name-only paper, nothing invented, unpublished + Entitled"
  check "$(preview "$A" 'previous paper')" "200 true true" "R2: paper stored and previewable"
  local R; R="$(row "$T")"
  $B click "$R//button[normalize-space()='Edit details']" >/dev/null
  $B select "$R//select[@name='accessPolicy']" public >/dev/null
  $B fill "$R//input[@name='company']" "P1 Co" >/dev/null
  $B fill "$R//input[@name='year']" "2019" >/dev/null
  $B click "$R//button[normalize-space()='Save']" >/dev/null; sleep 4
  check "$(q "SELECT a.access_policy||'/'||m.company||'/'||m.exam_year FROM cms.assets a JOIN cms.paper_metadata m ON m.asset_id=a.id WHERE a.id=%s" "$A")" "public/P1 Co/2019" "DB: details + Public access saved"
  R="$(row "$T")"
  $B click "$R//button[normalize-space()='Publish…']" >/dev/null
  $B select "$R//select[@name='licenseKind']" owned >/dev/null
  $B fill "$R//textarea[@name='evidence']" "P1 synthetic paper, ref P1-$TAG-P" >/dev/null
  $B click "$R//input[@name='attest']" >/dev/null; $B click "$R//input[@name='editorialApproved']" >/dev/null
  $B click "$R//button[normalize-space()='Publish now']" >/dev/null; sleep 4
  check "$(asset "$T" state)" "published" "DB: paper published"
  R="$(row "$T")"
  $B select "$R//select[@aria-label]" "$(course_id)" >/dev/null
  $B click "$R//button[normalize-space()='Add']" >/dev/null; sleep 4
  check "$(q "SELECT count(*) FROM cms.course_assets WHERE asset_id=%s AND course_id=%s" "$A" "$(course_id)")" "1" "DB: paper added to the course"
  check "$($B js "document.getElementById('view').innerText.includes('In course: $COURSE')")" "true" "course shown on the paper row"
  check "$(curl -s -o /dev/null -w '%{http_code}' "$APP/api/assets/$A/pdf")" "200" "Public paper opens without login (real R2)"
  noerr papers
}

students() {
  local S="hardinmr96@gmail.com" ent
  ent() { q "SELECT e.source||'/'||coalesce(to_char(e.expires_at,'YYYY-MM-DD'),'none')||'/'||(e.revoked_at IS NOT NULL)||'/'||coalesce(e.reason,'')||'/'||coalesce(e.revoke_reason,'') FROM cms.entitlements e JOIN neon_auth.\"user\" u ON u.id=e.user_id WHERE lower(u.email)=%s AND e.course_id=%s" "$S" "$(course_id)"; }
  load students
  $B fill 'input[name="q"]' "h" >/dev/null
  $B click 'xpath=//button[normalize-space()="Search"]' >/dev/null
  check "$($B js "document.querySelector('[data-error=q]').textContent")" "Type at least 2 characters." "short search refused next to the field"
  $B fill 'input[name="q"]' "hardinmr96" >/dev/null
  $B click 'xpath=//button[normalize-space()="Search"]' >/dev/null; sleep 3
  $B click 'xpath=//button[normalize-space()="View access"]' >/dev/null; sleep 3
  check "$($B js "[...document.querySelectorAll('#view h2')].map(h=>h.textContent).find(t=>t.startsWith('Access for'))")" "Access for $S" "student access view"
  $B click 'xpath=//button[normalize-space()="Grant access"]' >/dev/null
  check "$($B js "['courseId','reason'].map(n=>document.querySelector('[data-error='+n+']').textContent?'y':'n').join('')")" "yy" "grant without course/reason refused"
  $B select 'select[name="courseId"]' "$(course_id)" >/dev/null
  $B fill 'xpath=//form[.//button[normalize-space()="Grant access"]]//input[@name="reason"]' "P1 hosted test grant" >/dev/null
  $B click 'xpath=//button[normalize-space()="Grant access"]' >/dev/null; sleep 4
  check "$(ent)" "owner-grant/none/false/P1 hosted test grant/" "DB: owner grant, no end date"
  $B click 'xpath=//button[normalize-space()="Change end date"]' >/dev/null
  $B fill 'xpath=//form[.//button[normalize-space()="Save end date"]]//input[@name="expiresOn"]' "2099-12-31" >/dev/null
  $B fill 'xpath=//form[.//button[normalize-space()="Save end date"]]//input[@name="reason"]' "P1 extended" >/dev/null
  $B click 'xpath=//button[normalize-space()="Save end date"]' >/dev/null; sleep 4
  check "$(ent | cut -d/ -f2 | cut -c1-4)" "2099" "DB: end date changed"
  $B dialog-accept >/dev/null
  $B click 'xpath=//button[normalize-space()="Revoke"]' >/dev/null
  $B fill 'xpath=//form[.//button[normalize-space()="Revoke access"]]//input[@name="reason"]' "P1 revoke test" >/dev/null
  $B click 'xpath=//button[normalize-space()="Revoke access"]' >/dev/null; sleep 4
  check "$(ent | cut -d/ -f3,5)" "true/P1 revoke test" "DB: revoked with its reason"
  check "$($B js "document.querySelector('#view tbody tr').innerText.includes('Revoked')")" "true" "shown as revoked"
  $B click 'xpath=//button[normalize-space()="Grant access"]' >/dev/null
  $B select 'select[name="courseId"]' "$(course_id)" >/dev/null
  $B fill 'xpath=//form[.//button[normalize-space()="Grant access"]]//input[@name="reason"]' "P1 re-grant for student checks" >/dev/null
  $B click 'xpath=//button[normalize-space()="Grant access"]' >/dev/null; sleep 4
  check "$(ent | cut -d/ -f3)" "false" "DB: re-granted (active) for the student checks"
  check "$(q "SELECT string_agg(action, ',' ORDER BY at) FROM cms.audit WHERE target='entitlement' AND target_id=%s" "$(course_id)")" "grant,adjust,revoke,grant" "audit: grant, adjust, revoke, re-grant recorded"
  noerr students
}

# Run while signed in as the STUDENT (hardinmr96@gmail.com), after `students` left an active grant.
student() {
  local N P SUM
  N=$(asset "P1 notes $TAG" id); P=$(asset "P1 paper $TAG" id); SUM=$(asset "P1 summary $TAG" id)
  get() { $B js "(async()=>{const r=await PSU.apiFetch('$1'); if(!r) return 'null'; const t=new TextDecoder('latin1').decode(await r.arrayBuffer()); return r.status+' '+t.startsWith('%PDF')+' '+t.includes('$2')})()"; }
  $B goto "$APP/dashboard/" >/dev/null; sleep 4
  check "$($B js "(async()=>{const r=await PSU.apiFetch('/api/assets/readable'); const j=await r.json(); return r.status+' '+JSON.stringify(j).includes('$N')})()")" "200 true" "student: entitled notes listed as readable"
  check "$(get "/api/assets/$N/pdf" 'notes v2')" "200 true true" "student: entitled notes open (current replacement file, real R2)"
  check "$(get "/api/assets/$P/pdf" 'previous paper')" "200 true true" "student: Public paper opens"
  check "$(get "/api/assets/$SUM/pdf" 'summary' | cut -d' ' -f1)" "404" "student: archived summary refused"
  for path in "/api/admin/catalog" "/api/admin/students?q=hardinmr96" "/api/admin/resources/$N/versions" "/api/admin/assets/$N/preview"; do
    check "$($B js "(async()=>{const r=await PSU.apiFetch('$path'); return String(r.status)})()")" "403" "student refused: GET $path"
  done
  check "$($B js "(async()=>{const r=await PSU.apiFetch('/api/admin/courses',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({title:'x',offeringKind:'generic'})}); return String(r.status)})()")" "403" "student refused: POST /api/admin/courses"
  load courses
  check "$($B js "document.getElementById('tabs').hidden")" "true" "student: owner page shows no CMS tabs"
  check "$(q "SELECT count(*) FROM cms.courses WHERE title='x'")" "0" "DB: student write created nothing"
  noerr student
}

# Owner again: P1 state unchanged, then one unpublished Entitled draft for the student refusal check.
owner_recheck() {
  load courses
  check "$($B js "document.getElementById('tabs').hidden")" "false" "owner: /admin/ tabs visible again"
  check "$(q "SELECT status FROM cms.courses WHERE title=%s" "$COURSE")" "published" "DB: course still published"
  check "$(q "SELECT string_agg(title||'='||state, ',' ORDER BY title) FROM cms.assets WHERE title LIKE %s" "P1 % $TAG")" \
        "P1 notes $TAG=published,P1 paper $TAG=published,P1 summary $TAG=archived" "DB: resources/paper state unchanged"
  check "$(q "SELECT (e.revoked_at IS NULL)::text FROM cms.entitlements e JOIN neon_auth.\"user\" u ON u.id=e.user_id WHERE lower(u.email)='hardinmr96@gmail.com' AND e.course_id=%s" "$(course_id)")" "true" "DB: student access still active"
  local CH; CH=$(q "SELECT c.id FROM cms.chapters c JOIN cms.subjects s ON s.id=c.subject_id WHERE s.title=%s AND c.title='P1 Chapter One'" "P1 Accounts $TAG")
  load resources
  $B select 'select[name="subjectId"]' "$(q "SELECT id FROM cms.subjects WHERE title=%s" "P1 Accounts $TAG")" >/dev/null; sleep 2   # D79-1: subject first
  $B select 'select[name="where"]' "$CH" >/dev/null; sleep 2
  $B fill 'xpath=//form[.//button[normalize-space()="Upload as unpublished"]]//input[@name="title"]' "P1 draft $TAG" >/dev/null
  $B select 'select[name="kind"]' STUDY_PDF >/dev/null
  $B upload 'input[name="file"]' "$F/summary.pdf" >/dev/null
  $B click 'xpath=//button[normalize-space()="Upload as unpublished"]' >/dev/null; sleep 6
  check "$(asset "P1 draft $TAG" "state||'/'||access_policy||'/'||(current_object_id IS NOT NULL)")" "draft/entitled/true" "DB: unpublished Entitled draft with a stored file"
  noerr owner_recheck
}

# Student again: the unpublished draft in the student's entitled chapter is refused.
student_unpublished() {
  local D; D=$(asset "P1 draft $TAG" id)
  $B goto "$APP/dashboard/" >/dev/null; sleep 4
  check "$($B js "(async()=>{const r=await PSU.apiFetch('/api/assets/$D/pdf'); return String(r.status)})()")" "404" "student: unpublished Entitled draft refused"
  check "$($B js "(async()=>{const r=await PSU.apiFetch('/api/assets/readable'); return String(JSON.stringify(await r.json()).includes('$D'))})()")" "false" "student: draft not listed as readable"
  check "$(curl -s -o /dev/null -w '%{http_code}' "$APP/api/assets/$D/pdf")" "404" "anonymous: draft refused"
}

"$1"
echo "$1: all checks passed"
