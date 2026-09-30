#!/usr/bin/env bash
# Real-browser check of the owner page's Students & access tab against the local UI mock.
set -euo pipefail
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
access() { curl -s "$M/__mock/state" | python -c "import json,sys; e=json.load(sys.stdin)['students'][0]['access']; print($1)"; }

curl -s "$M/__mock/reset" >/dev/null
curl -s -X POST -H 'content-type: application/json' "$M/api/admin/courses" -d '{"title":"Access Course","offeringKind":"generic"}' >/dev/null
C=$(curl -s "$M/__mock/state" | python -c "import json,sys; print(json.load(sys.stdin)['courses'][0]['id'])")
$B goto "$M/admin/" >/dev/null
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
$B goto about:blank >/dev/null; $B goto "$M/admin/#students" >/dev/null; sleep 1

$B fill 'input[name="q"]' "s" >/dev/null
$B click 'xpath=//button[normalize-space()="Search"]' >/dev/null
check "$($B js "document.querySelector('[data-error=q]').textContent")" "Type at least 2 characters." "short search refused next to the field"
$B fill 'input[name="q"]' "student.one" >/dev/null
$B click 'xpath=//button[normalize-space()="Search"]' >/dev/null; sleep 1
$B click 'xpath=//button[normalize-space()="View access"]' >/dev/null; sleep 1
check "$($B js "[...document.querySelectorAll('#view h2')].map(h=>h.textContent).find(t=>t.startsWith('Access for'))")" "Access for student.one@example.com" "student access view"

$B click 'xpath=//button[normalize-space()="Grant access"]' >/dev/null
check "$($B js "['courseId','reason'].map(n=>document.querySelector('[data-error='+n+']').textContent?'y':'n').join('')")" "yy" "grant without course/reason refused"
$B select 'select[name="courseId"]' "$C" >/dev/null
$B fill 'xpath=//form[.//button[normalize-space()="Grant access"]]//input[@name="reason"]' "Scholarship winner" >/dev/null
$B click 'xpath=//button[normalize-space()="Grant access"]' >/dev/null; sleep 1
check "$(access "e[0]['source'], e[0]['expiresAt'], e[0]['reason']")" "owner-grant None Scholarship winner" "granted as an owner grant with no end date"
check "$($B js "[...document.querySelectorAll('#view tbody tr')].map(r=>r.innerText.includes('Active')).join()")" "true" "grant shown as active"

$B click 'xpath=//button[normalize-space()="Change end date"]' >/dev/null
$B fill 'xpath=//form[.//button[normalize-space()="Save end date"]]//input[@name="expiresOn"]' "2099-12-31" >/dev/null
$B fill 'xpath=//form[.//button[normalize-space()="Save end date"]]//input[@name="reason"]' "Extended" >/dev/null
$B click 'xpath=//button[normalize-space()="Save end date"]' >/dev/null; sleep 1
check "$(access "e[0]['expiresAt'][:10] >= '2099-12-31'")" "True" "end date changed"

$B dialog-accept >/dev/null
$B click 'xpath=//button[normalize-space()="Revoke"]' >/dev/null
$B fill 'xpath=//form[.//button[normalize-space()="Revoke access"]]//input[@name="reason"]' "Refund processed" >/dev/null
$B click 'xpath=//button[normalize-space()="Revoke access"]' >/dev/null; sleep 1
check "$(access "bool(e[0]['revokedAt']), e[0]['revokeReason']")" "True Refund processed" "revoked with its reason"
check "$($B js "document.querySelector('#view tbody tr').innerText.includes('Revoked')")" "true" "shown as revoked"
check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -vc 'could not load section' || true)" "0" "no script errors"
echo "students tab: all checks passed"
