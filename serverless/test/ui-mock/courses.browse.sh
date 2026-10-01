#!/usr/bin/env bash
# Real-browser check of the owner page's Courses tab against the local UI mock (no Neon/R2/auth).
#   node test/ui-mock/server.mjs 8799 &     then     B=<path to gstack browse> bash test/ui-mock/courses.browse.sh
# Prints one line per step; any "FAIL" line or non-zero exit is a failure.
set -euo pipefail
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"
st() { curl -s "$M/__mock/state"; }
py() { python -c "import json,sys; d=json.load(sys.stdin); $1"; }
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
load() { $B goto about:blank >/dev/null; $B goto "$M/admin/#courses" >/dev/null; sleep 1; }
banner() { $B js "document.getElementById('status').textContent"; }

curl -s "$M/__mock/reset" >/dev/null  # every run starts from an empty mock
$B goto "$M/admin/" >/dev/null
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
load
$B click 'xpath=//button[normalize-space()="Create as unpublished"]' >/dev/null
check "$($B js "document.querySelector('[data-error=title]').textContent")" "Enter a name (up to 140 characters)." "empty name shows a field error"
$B fill 'input[name="title"]' "UI Mock Package" >/dev/null
$B click 'xpath=//button[normalize-space()="Create as unpublished"]' >/dev/null; sleep 1
check "$($B js "document.querySelector('.form-message').textContent")" 'Created "UI Mock Package" (unpublished).' "course created"
$B fill 'textarea[name="description"]' "Mock description" >/dev/null
$B click 'xpath=//button[normalize-space()="Save details"]' >/dev/null; sleep 1
check "$(banner)" "Details saved." "details saved"
$B fill 'input[name="validityDays"]' 0 >/dev/null; $B fill 'input[name="price"]' abc >/dev/null
$B click 'xpath=//button[normalize-space()="Add plan"]' >/dev/null
check "$($B js "document.querySelector('[data-error=price]').textContent")" "Enter a price between ₹1 and ₹1,00,000." "invalid price shows a field error"
$B fill 'input[name="validityDays"]' 180 >/dev/null; $B fill 'input[name="price"]' 499 >/dev/null
$B js "const f=[...document.forms].find(f=>f.querySelector('[name=validityDays]')); f.requestSubmit(); f.requestSubmit(); 1" >/dev/null; sleep 2
check "$(st | py "print(sum(1 for c in d['courses'] if c['title']=='UI Mock Package' for p in c['plans']))")" "1" "double submit creates one plan"
$B fill 'xpath=//label[normalize-space()="New subject / book in this course"]/following-sibling::input' "Accounts" >/dev/null
$B click 'xpath=//button[normalize-space()="Add subject"]' >/dev/null; sleep 1
for ch in One Two; do
  $B fill 'xpath=//label[normalize-space()="New chapter / topic"]/following-sibling::input' "$ch" >/dev/null
  $B click 'xpath=//button[normalize-space()="Add chapter"]' >/dev/null; sleep 1
done
$B click 'xpath=(//ol/li)[2]//button[normalize-space()="↑"]' >/dev/null; sleep 1
check "$($B js "[...document.querySelectorAll('#view ol li')].map(l=>l.firstChild.textContent).join('>')")" "Two>One" "chapter reorder"
$B dialog-accept >/dev/null
$B click 'xpath=//button[normalize-space()="Publish"]' >/dev/null; sleep 1
check "$($B js "document.querySelector('#view .col-lg-8 .panel .badge').textContent")" "Published" "course published (editor badge)"
# The console buffer persists across page loads: count script errors only, not logged HTTP 4xx/5xx.
check "$($B console | grep -i '\[error\]' | grep -v 'Applying inline style violates' | grep -vc 'Failed to load resource' || true)" "0" "no script errors"

curl -s "$M/__mock/mode?role=student" >/dev/null; load
check "$($B js "document.getElementById('tabs').hidden")" "true" "non-owner: tabs hidden"
check "$($B js "document.querySelector('#view h2').textContent")" "Owner access required" "non-owner: access denied"
curl -s "$M/__mock/mode?role=owner&fail=1" >/dev/null; load
check "$(banner)" "The server had a problem. Reload to see the current state before trying again." "5xx: plain message"
curl -s "$M/__mock/mode?role=none&fail=0" >/dev/null; load; sleep 1
check "$($B url)" "$M/accounts/login/?error=session_ended" "401: sent to login"
curl -s "$M/__mock/mode?role=owner&fail=0" >/dev/null
echo "courses tab: all checks passed"
