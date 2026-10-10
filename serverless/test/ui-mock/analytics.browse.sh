#!/usr/bin/env bash
# Real-browser check of REQ-ANALYTICS-01 / D38 against the local UI mock (migration 0017 shapes): the owner Analytics
# tab (KPIs, filters, charts, empty states, activation notice, moderation), the course review panel (escaping,
# moderation before publication), the dashboard's optional About-you and feedback forms, and the opt-in banner
# (nothing sent before Accept; Decline sends nothing; preferences can be changed; only allow-listed fields).
#   node test/ui-mock/server.mjs 8799 &     then     B=<gstack browse> bash test/ui-mock/analytics.browse.sh
set -euo pipefail
export MSYS_NO_PATHCONV=1
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
api() { curl -s -X "$1" -H 'content-type: application/json' "$M/api/admin$2" ${3:+-d "$3"}; }
id() { python -c "import json,sys; print(json.load(sys.stdin)['id'])"; }
st() { curl -s "$M/__mock/state" | python -c "import json,sys; d=json.load(sys.stdin); $1"; }
open() { $B goto about:blank >/dev/null; $B goto "$M$1" >/dev/null; sleep "${2:-2}"; }
js() { $B js "$1"; }

curl -s "$M/__mock/reset" >/dev/null
C=$(api POST /courses '{"title":"AAI Finance Course Bundle","description":"Seed course.","offeringKind":"generic"}' | id)
api POST "/courses/$C/status" '{"version":1,"status":"published"}' >/dev/null
$B goto "$M/" >/dev/null
js "localStorage.clear(); localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null

# ---- A. collection OFF (default, like production until the policy is live)
open / 3
check "$(js "!!document.querySelector('[data-analytics-banner]')")" "false" "off: no consent banner"
check "$(js "document.querySelector('[data-analytics-prefs]').hidden")" "true" "off: preferences link hidden"
check "$(js "PSUAnalytics.enabled")" "false" "off: analytics script inert"
open "/admin/#analytics" 3
check "$(js "document.querySelector('[data-tab=analytics]').textContent")" "Analytics" "Analytics tab present"
check "$(js "document.querySelector('[data-collection=off] strong').textContent")" "Analytics collection awaiting consent/policy activation" "off: activation notice"
check "$(js "document.querySelectorAll('[data-kpi]').length")" "14" "14 KPI cards"
check "$(js "document.querySelector('[data-kpi=\"Visitors today\"] .kpi-value').textContent")" "—" "off: visitor KPI shows —, not an invented number"
check "$(js "document.querySelector('[data-kpi=\"Total verified students\"] .kpi-value').textContent")" "1" "existing data: verified students"
check "$(js "[...document.querySelectorAll('[data-section]')].map(s=>s.dataset.section).join('|')")" \
  "Overview|Traffic|Users|Content|Practice and mock tests|Payments|Reviews|Feedback|Demographics (optional, self-reported)" "all sections"
check "$(js "[...document.querySelectorAll('[data-demographic] p')].filter(p=>p.textContent==='No data yet').length")" "3" "demographics: No data yet"
check "$(js "document.querySelectorAll('[data-section=Users] svg.chart-svg').length")" "1" "registrations chart rendered"
check "$(js "!/Verified revenue/.test(document.querySelector('[data-section=Payments]').innerText)")" "true" "no revenue line without verified payments"
$B click 'xpath=//button[@data-preset="30"]' >/dev/null; sleep 2
check "$(js "document.querySelector('[data-preset=\"30\"]').className.includes('btn-primary')")" "true" "30-day filter applied"
$B fill 'input[name="from"]' "2026-10-10" >/dev/null; $B fill 'input[name="to"]' "2026-10-01" >/dev/null
$B click 'xpath=//button[normalize-space()="Apply custom range"]' >/dev/null; sleep 1
check "$(js "document.querySelector('.analytics-filters [role=status]').textContent")" "The start date must be on or before the end date." "custom range validated"
# D38-3 gate: nothing privacy-sensitive is asked for while collection is off (the database refuses it too, 0018)
open /dashboard/ 3
check "$(js "document.querySelector('#about-form').closest('section').hidden && document.querySelector('#feedback-form').closest('section').hidden")" "true" "off: About-you and feedback forms hidden"
check "$(st "print(d['students'][0].get('ageBracket'))")" "None" "off: no About-you answer stored"
open "/courses/detail/?id=$C" 3
check "$(js "document.querySelector('[data-reviews] p').textContent")" "No reviews yet." "off: published reviews still listed"
check "$(js "!document.querySelector('[data-reviews] form') && !/review this course/i.test(document.querySelector('[data-reviews]').innerText)")" "true" "off: no review form or review prompt"

# ---- B. student journeys (Data API RPCs) — collection ON (preview / after activation)
curl -s "$M/__mock/mode?analytics=on" >/dev/null
open "/courses/detail/?id=$C" 3
check "$(js "document.querySelector('[data-reviews] p').textContent")" "No reviews yet." "no reviews yet"
$B select '#review-rating' 4 >/dev/null
$B fill '#review-body' '<img src=x onerror=alert(1)> Clear notes' >/dev/null
$B click 'xpath=//button[normalize-space()="Submit review"]' >/dev/null; sleep 2
check "$(st "r=d['reviews'][0]; print(r['status'], r['rating'])")" "pending 4" "review stored pending moderation"
check "$(js "document.querySelector('[data-reviews] [role=status]').textContent")" "Thank you. Your review will appear after moderation." "student told it awaits moderation"
open /dashboard/ 3
check "$(js "document.querySelector('#about-form').closest('section').hidden || document.querySelector('#feedback-form').closest('section').hidden")" "false" "on: About-you and feedback forms offered"
$B select '#about-age' AGE_25_34 >/dev/null; $B select '#about-employment' PREFER_NOT_TO_SAY >/dev/null
$B click 'xpath=//button[normalize-space()="Save answers"]' >/dev/null; sleep 2
check "$(st "s=d['students'][0]; print(s['ageBracket'], s['employmentStatus'], s['examInterest'])")" "AGE_25_34 PREFER_NOT_TO_SAY None" "optional answers saved"
$B click 'xpath=//button[normalize-space()="Send feedback"]' >/dev/null; sleep 1
check "$(js "document.getElementById('feedback-status').textContent")" "Please write a message." "empty feedback refused"
$B select '#feedback-category' CONTENT >/dev/null; $B fill '#feedback-message' 'Topic 9 has a typo' >/dev/null
$B click 'xpath=//button[normalize-space()="Send feedback"]' >/dev/null; sleep 2
check "$(st "f=d['feedback'][0]; print(f['category'], f['status'])")" "CONTENT NEW" "feedback stored"

# ---- owner moderation
open "/admin/#analytics" 3
check "$(js "document.querySelector('[data-section=Reviews]').innerText.includes('<img src=x onerror=alert(1)> Clear notes') && !document.querySelector('[data-section=Reviews] img')")" "true" "owner sees review text escaped"
$B click 'xpath=//section[@data-section="Reviews"]//button[@data-action="published"]' >/dev/null; sleep 2
check "$(st "print(d['reviews'][0]['status'])")" "published" "owner published the review"
$B click 'xpath=//section[@data-section="Feedback"]//button[@data-action="RESOLVED"]' >/dev/null; sleep 2
check "$(st "print(d['feedback'][0]['status'])")" "RESOLVED" "owner resolved the feedback"
open "/courses/detail/?id=$C" 3
check "$(js "document.querySelector('[data-reviews] p').textContent")" "4.0 out of 5 · 1 review" "published review shown after moderation"
check "$(js "!document.querySelector('[data-reviews] ul img') && document.querySelector('[data-reviews] ul').innerText.includes('onerror')")" "true" "public review rendered as text, not markup"

# ---- C. collection ON (preview / after activation): opt-in only
js "localStorage.removeItem('psu.analytics.consent'); localStorage.removeItem('psu.analytics.sid'); 1" >/dev/null
open / 3
check "$(js "!!document.querySelector('[data-analytics-banner]') && !document.querySelector('[data-analytics-banner]').hidden")" "true" "on: banner asks once"
sleep 2
check "$(st "print(len(d.get('beacons', [])))")" "0" "nothing sent before a choice"
$B click 'xpath=//button[@data-analytics-decline]' >/dev/null; sleep 1
open "/courses/detail/?id=$C" 3
check "$(st "print(len(d.get('beacons', [])))")" "0" "Continue without analytics: nothing sent"
check "$(js "document.querySelector('[data-analytics-prefs]').hidden")" "false" "preferences link visible"
$B click 'xpath=//li[@data-analytics-prefs]/a' >/dev/null; sleep 1
$B click 'xpath=//button[@data-analytics-accept]' >/dev/null; sleep 3
open "/courses/detail/?id=$C" 4
js "dispatchEvent(new Event('pagehide')); 1" >/dev/null; sleep 2
check "$(st "print(sorted({e['t'] for x in d['beacons'] for e in x['events']}))")" "['course_view', 'page_view']" "after Accept: page and course views sent"
check "$(st "print(all(set(x) - {'at'} <= {'sid','events','dev','ref','auth','active'} and x['dev'] in ('mobile','tablet','desktop') for x in d['beacons']))")" "True" "beacons carry allow-listed fields only"
check "$(st "print(any(e.get('id') == '$C' for x in d['beacons'] for e in x['events']))")" "True" "course view carries the course id"
open "/admin/#analytics" 3
check "$(js "!!document.querySelector('[data-collection=off]')")" "false" "on: activation notice gone"
check "$(js "Number(document.querySelector('[data-kpi=\"Visitors today\"] .kpi-value').textContent) >= 1")" "true" "visitors counted"
check "$(js "document.querySelector('[data-section=Content]').innerText.includes('AAI Finance Course Bundle')")" "true" "top courses listed"

# ---- D. phone width + script errors
$B viewport 375x812 >/dev/null
open "/admin/#analytics" 3
check "$(js "document.documentElement.scrollWidth <= window.innerWidth")" "true" "375 px: Analytics tab has no horizontal scroll"
open / 3
check "$(js "document.documentElement.scrollWidth <= window.innerWidth")" "true" "375 px: homepage with banner has no horizontal scroll"
$B viewport 1280x800 >/dev/null
check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -v 'Applying inline style violates' | grep -vc 'could not load section' || true)" "0" "no script errors"
echo "analytics: all checks passed"
