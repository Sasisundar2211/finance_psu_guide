#!/usr/bin/env bash
# Real-browser check of the owner page's Study resources tab against the local UI mock.
#   node test/ui-mock/server.mjs 8799 &   then   B=<gstack browse> F=<dir with notes.pdf, notes-v2.pdf, fail.pdf, notes.docx> bash test/ui-mock/resources.browse.sh
set -euo pipefail
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"; : "${F:?set F to the fixture directory}"
api() { curl -s -X "$1" -H 'content-type: application/json' "$M/api/admin$2" ${3:+-d "$3"}; }
jget() { python -c "import json,sys; print(json.load(sys.stdin)$1)"; }
st() { curl -s "$M/__mock/state"; }
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
row() { echo "xpath=//li[contains(@class,'list-group-item')][.//strong[normalize-space()=\"$1\"]]"; }
msg() { $B js "[...document.querySelectorAll('.form-message')].map(e=>e.textContent).filter(Boolean).pop()||document.getElementById('status').textContent"; }

curl -s "$M/__mock/reset" >/dev/null  # every run starts from an empty mock
C=$(api POST /courses '{"title":"Res Course","offeringKind":"generic"}' | jget "['id']")
S=$(api POST /subjects '{"title":"Accounts"}' | jget "['id']")
api POST "/courses/$C/subjects/$S" '{}' >/dev/null
CH=$(api POST /chapters "{\"subjectId\":\"$S\",\"title\":\"Partnership\"}" | jget "['id']")

$B goto "$M/admin/" >/dev/null
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
$B goto about:blank >/dev/null; $B goto "$M/admin/#resources" >/dev/null; sleep 1
$B select 'select[name="subjectId"]' "$S" >/dev/null; sleep 1
$B select 'select[name="where"]' "$CH" >/dev/null; sleep 1
upload() { # title kind file — D80 batch queue: one file at a time here, each with its own title and category
  $B upload 'input[name="files"]' "$3" >/dev/null; sleep 1
  $B fill 'input[name="title-0"]' "$1" >/dev/null
  $B select 'select[name="kind-0"]' "$2" >/dev/null
  $B click 'xpath=//button[normalize-space()="Upload all as unpublished"]' >/dev/null; sleep 1
}
$B upload 'input[name="files"]' "$F/notes.docx" >/dev/null; sleep 1
check "$($B js "document.querySelector('[data-queue-item] .badge').textContent")" "Choose a PDF file (.pdf)." "non-PDF refused on its queue row"
$B click 'xpath=//li[@data-queue-item]//button[normalize-space()="Remove"]' >/dev/null
for t in "STUDY_PDF:Partnership notes" "SUMMARY_PDF:Partnership summary" "MIND_MAP_PDF:Partnership mind map"; do upload "${t#*:}" "${t%%:*}" "$F/notes.pdf"; done
check "$(st | jget "['assets'][2]['kind']")" "MIND_MAP_PDF" "resource type preserved"
check "$(st | python -c "import json,sys; print(sorted(a['state'] for a in json.load(sys.stdin)['assets']))")" "['draft', 'draft', 'draft']" "uploads start unpublished"

R="$(row 'Partnership notes')"
$B click "$R//button[normalize-space()='Publish…']" >/dev/null
$B click "$R//button[normalize-space()='Publish now']" >/dev/null
check "$($B js "document.querySelector('[data-error=attest]').textContent")" "Tick the rights confirmation." "publish needs rights confirmation"
$B select "$R//select[@name='licenseKind']" owned >/dev/null
$B fill "$R//textarea[@name='evidence']" "Written by our faculty, ref F-1" >/dev/null
$B click "$R//input[@name='attest']" >/dev/null; $B click "$R//input[@name='editorialApproved']" >/dev/null
$B click "$R//button[normalize-space()='Publish now']" >/dev/null; sleep 1
check "$(msg)" '"Partnership notes" is published.' "published"
check "$($B js "[...document.querySelectorAll('li.list-group-item')].find(l=>l.querySelector('strong').textContent==='Partnership notes').querySelector('.badge').textContent")" "Published" "published badge visible"

R="$(row 'Partnership notes')"
$B click "$R//button[normalize-space()='Replace file…']" >/dev/null
$B upload "$R//input[@name='file']" "$F/notes-v2.pdf" >/dev/null
$B click "$R//button[normalize-space()='Upload replacement']" >/dev/null
check "$($B js "document.querySelector('[data-error=attest]').textContent")" "Tick the rights confirmation." "replacement needs rights re-confirmation"
rights() { $B select "$R//select[@name='licenseKind']" owned >/dev/null; $B fill "$R//textarea[@name='evidence']" "Updated by our faculty, ref F-2" >/dev/null; $B click "$R//input[@name='attest']" >/dev/null; }
rights; $B upload "$R//input[@name='file']" "$F/fail.pdf" >/dev/null
$B click "$R//button[normalize-space()='Upload replacement']" >/dev/null; sleep 1
check "$(msg)" "This item changed in the meantime. Reload and try again." "failed replacement reported"
check "$(st | python -c "import json,sys; d=json.load(sys.stdin); print([o['name'] for o in d['objects'] if o['current']][0])")" "notes.pdf" "failed replacement leaves the old file current"
check "$(st | jget "['assets'][0]['state']")" "published" "failed replacement leaves it published"
$B upload "$R//input[@name='file']" "$F/notes-v2.pdf" >/dev/null
$B click "$R//button[normalize-space()='Upload replacement']" >/dev/null; sleep 1
check "$(msg)" 'File replaced. Students now get the new file for "Partnership notes".' "replacement succeeded"
check "$(st | python -c "import json,sys; d=json.load(sys.stdin); print(len([o for o in d['objects'] if o['assetId']==d['assets'][0]['id']]), [o['name'] for o in d['objects'] if o['current'] and o['assetId']==d['assets'][0]['id']][0])")" "2 notes-v2.pdf" "old file kept as a version, new one current"
check "$(st | jget "['assets'][0]['state']")" "published" "stays published after replacement"

$B dialog-accept >/dev/null
$B click "$(row 'Partnership notes')//button[normalize-space()='Unpublish']" >/dev/null; sleep 1
check "$(st | jget "['assets'][0]['state']")" "draft" "unpublished"
check "$($B js "!![...document.querySelectorAll('li.list-group-item')].find(l=>l.querySelector('strong').textContent==='Partnership notes').querySelector('button')&&[...[...document.querySelectorAll('li.list-group-item')].find(l=>l.querySelector('strong').textContent==='Partnership notes').querySelectorAll('button')].some(b=>b.textContent==='Delete')")" "false" "ever-published item offers no delete"
$B click "$(row 'Partnership summary')//button[normalize-space()='Archive']" >/dev/null; sleep 1
check "$(st | jget "['assets'][1]['state']")" "archived" "archived"
$B click "$(row 'Partnership mind map')//button[normalize-space()='Delete']" >/dev/null; sleep 1
$B click 'xpath=//dialog[@open]//button[normalize-space()="Delete"]' >/dev/null; sleep 1   # D80 confirmation dialog
check "$(st | python -c "import json,sys; print(len(json.load(sys.stdin)['assets']))")" "2" "never-published draft deleted"
check "$($B console | grep -i '\[error\]' | grep -v 'Applying inline style violates' | grep -vc 'Failed to load resource' || true)" "0" "no script errors"
echo "resources tab: all checks passed"
