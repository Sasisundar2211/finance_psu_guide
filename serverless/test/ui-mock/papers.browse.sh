#!/usr/bin/env bash
# Real-browser check of the owner page's Previous papers tab against the local UI mock.
#   B=<gstack browse> F=<dir with notes.pdf> bash test/ui-mock/papers.browse.sh
set -euo pipefail
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"; : "${F:?set F to the fixture directory}"
st() { curl -s "$M/__mock/state"; }
paper() { st | python -c "import json,sys; a=[x for x in json.load(sys.stdin)['assets'] if x['title']==sys.argv[1]][0]; print($2)" "$1"; }
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
row() { echo "xpath=//li[contains(@class,'list-group-item')][.//strong[normalize-space()=\"$1\"]]"; }

curl -s "$M/__mock/reset" >/dev/null  # every run starts from an empty mock
T="AAI 2019 Finance $RANDOM"  # unique per run: the mock keeps state between runs
curl -s -X POST -H 'content-type: application/json' "$M/api/admin/courses" -d '{"title":"Papers Course","offeringKind":"generic"}' >/dev/null
$B goto "$M/admin/" >/dev/null
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
$B goto about:blank >/dev/null; $B goto "$M/admin/#papers" >/dev/null; sleep 1

$B fill 'input[name="title"]' "$T" >/dev/null
$B fill 'input[name="year"]' "19" >/dev/null
$B upload 'input[name="file"]' "$F/notes.pdf" >/dev/null
$B click 'xpath=//button[normalize-space()="Upload as unpublished"]' >/dev/null
check "$($B js "document.querySelector('[data-error=year]').textContent")" "Year must be between 1950 and 2100, or blank." "bad year shown next to the field"
$B js "document.querySelector('#view form input[name=year]').value = ''; 1" >/dev/null  # browse fill rejects ""
$B click 'xpath=//button[normalize-space()="Upload as unpublished"]' >/dev/null; sleep 1
check "$(paper "$T" "a['paper']")" "{'paperNumber': None, 'company': '', 'roleOrExam': '', 'year': None, 'examDate': None}" "name-only paper stores nothing invented"
check "$(paper "$T" "a['state'], a['accessPolicy'], a['kind']")" "draft entitled PAPER_PDF" "defaults: unpublished + Entitled"

R="$(row "$T")"
$B click "$R//button[normalize-space()='Edit details']" >/dev/null
$B select "$R//select[@name='accessPolicy']" public >/dev/null
$B fill "$R//input[@name='company']" "AAI" >/dev/null
$B fill "$R//input[@name='year']" "2019" >/dev/null
$B click "$R//button[normalize-space()='Save']" >/dev/null; sleep 1
check "$(paper "$T" "a['accessPolicy'], a['paper']['company'], a['paper']['year'], a['paper']['roleOrExam']")" "public AAI 2019 " "access set to Public; entered details only"

R="$(row "$T")"
$B click "$R//button[normalize-space()='Publish…']" >/dev/null
$B select "$R//select[@name='licenseKind']" owned >/dev/null
$B fill "$R//textarea[@name='evidence']" "Official public exam paper, ref P-1" >/dev/null
$B click "$R//input[@name='attest']" >/dev/null; $B click "$R//input[@name='editorialApproved']" >/dev/null
$B click "$R//button[normalize-space()='Publish now']" >/dev/null; sleep 1
check "$(paper "$T" "a['state'], a['accessPolicy']")" "published public" "published as Public"

R="$(row "$T")"
$B select "$R//select[@aria-label]" "$(st | python -c "import json,sys; print([c['id'] for c in json.load(sys.stdin)['courses'] if c['title']=='Papers Course'][0])")" >/dev/null
$B click "$R//button[normalize-space()='Add']" >/dev/null; sleep 1
check "$(paper "$T" "len(a['courseIds'])")" "1" "added to a course"
check "$($B js "document.getElementById('view').innerText.includes('In course: Papers Course')")" "true" "course shown on the paper row"
check "$($B console | grep -i '\[error\]' | grep -v 'Applying inline style violates' | grep -vc 'Failed to load resource' || true)" "0" "no script errors"
echo "papers tab: all checks passed"
