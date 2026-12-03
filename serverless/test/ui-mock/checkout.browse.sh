#!/usr/bin/env bash
# Real-browser check of the P3 checkout UI against the local UI mock (Razorpay Checkout stubbed in the
# page: window.Razorpay records the options it was opened with). Proves the page:
#   - sends only { targetType, planId } (never an amount) and opens checkout with the SERVER's order;
#   - treats Checkout's success callback as NOT proof: no access until the (fake) verified webhook;
#   - shows access once the server says verified; course AND standalone mock; dismiss; Razorpay down.
set -euo pipefail
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
api() { curl -s -X "$1" -H 'content-type: application/json' "$M/api/admin$2" ${3:+-d "$3"}; }
id() { python -c "import json,sys; print(json.load(sys.stdin)['id'])"; }
st() { curl -s "$M/__mock/state" | python -c "import json,sys; d=json.load(sys.stdin); $1"; }
open() { $B goto about:blank >/dev/null; $B goto "$M$1" >/dev/null; sleep "${2:-2}"; $B js "document.querySelector('dialog.announce-popup')?.close(); 1" >/dev/null; }
stub() { $B js "window.__sent=[]; const f=window.fetch; window.fetch=(u,i)=>{ if(String(u).includes('/api/checkout/')) window.__sent.push(i&&i.body); return f(u,i); };
  window.__rzpOn={}; window.Razorpay=function(o){ this.open=()=>{ window.__rzp=o; }; this.on=(e,f)=>{ window.__rzpOn[e]=f; }; }; 1" >/dev/null; }
box() { $B js "document.querySelector('[data-checkout-status]').textContent"; }
btns() { $B js "[...document.querySelectorAll('tr[data-plan-id] button')].map(b=>b.textContent).join()"; }
starts() { $B js "[...document.querySelectorAll('#mock button')].filter(b=>/^Start /.test(b.textContent)).length"; }
mockexp() { st "import time,datetime as t; g=[x for x in d['mockGrants'] if x['mockId']=='$1']; print(len(g), round((t.datetime.fromisoformat(g[0]['expiresAt'].replace('Z','+00:00')).timestamp()-time.time())/86400))"; }
RULES='"classification":"exam-wise","durationMinutes":30,"marksCorrect":1,"negativeMarks":0,"unansweredMarks":0,"maxAttempts":null,"resultVisibility":"on_submit","solutionVisibility":"never","closeAt":null,"courseIds":[]'

curl -s "$M/__mock/reset" >/dev/null
C=$(api POST /courses '{"title":"Checkout Course","offeringKind":"generic"}' | id)
PLAN=$(api POST "/courses/$C/plans" '{"validityDays":180,"pricePaise":49900,"onSale":true}' | id)
api POST "/courses/$C/status" '{"version":1,"status":"published"}' >/dev/null
MK=$(api POST /mocks "{\"title\":\"Checkout Mock\",$RULES}" | id)
api POST "/mocks/$MK/questions" '{"stem":"Q","options":["a","b"],"correctIndex":0,"explanation":""}' >/dev/null
MPLAN=$(api POST "/mocks/$MK/plans" '{"validityDays":30,"pricePaise":9900,"onSale":true}' | id)
api POST "/mocks/$MK/status" '{"version":2,"status":"published"}' >/dev/null

# ---- signed out: no buy button, a login link
$B goto "$M/" >/dev/null; $B js "localStorage.clear(); sessionStorage.clear(); 1" >/dev/null
open "/courses/detail/?id=$C"
check "$($B js "document.querySelector('tr[data-plan-id] a')?.textContent")" "Log in to buy" "signed out: Log in to buy, no Buy button"

# ---- course purchase
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
open "/courses/detail/?id=$C"; stub
$B click "xpath=//tr[@data-plan-id='$PLAN']//button[normalize-space()='Buy']" >/dev/null; sleep 2
check "$($B js "JSON.stringify(JSON.parse(window.__sent[0]))")" "{\"targetType\":\"course\",\"planId\":\"$PLAN\"}" "the browser sends the plan only (no amount)"
check "$($B js "[window.__rzp.amount, window.__rzp.currency, window.__rzp.key, /^order_MOCK/.test(window.__rzp.order_id)].join('|')")" "49900|INR|rzp_test_UIMOCK|true" "checkout opened with the server's order, amount and test key"
RZ=$($B js "window.__rzp.order_id")
check "$($B js "typeof window.__rzpOn['payment.failed']")" "function" "payment.failed handler registered"
$B js "window.__rzp.handler({razorpay_order_id:'$RZ', razorpay_payment_id:'pay_FROM_BROWSER', razorpay_signature:'forged'}); 1" >/dev/null; sleep 3
check "$(box)" "This payment response could not be verified. If money was deducted, your access will appear automatically once Razorpay confirms the payment." "forged callback signature: refused on the page"
check "$($B js "JSON.parse(window.__sent[1]).razorpaySignature")" "forged" "callback sent to verify-payment"
check "$(st "print(d['students'][0]['access'])")" "[]" "forged callback: no access"
$B js "window.__rzp.handler({razorpay_order_id:'$RZ', razorpay_payment_id:'pay_FROM_BROWSER', razorpay_signature:'valid-ui-mock'}); 1" >/dev/null; sleep 7
check "$(box)" "Payment submitted. Confirming with the server — this usually takes a few seconds…" "valid callback signature alone: still confirming"
check "$(st "print(d['students'][0]['access'])")" "[]" "no access before the verified webhook"
curl -s "$M/__mock/pay?order=$RZ" >/dev/null; sleep 5
check "$($B js "document.querySelector('[data-checkout-status]').dataset.confirmed")" "true" "verified webhook → confirmed on the page"
check "$($B js "document.querySelector('[data-checkout-status] a').getAttribute('href')")" "/library/?course=$C" "confirmed: Start learning link to the course library"
open /my/courses/
check "$($B js "!!document.querySelector('#my-courses [data-course-id=\"$C\"]')")" "true" "purchased course appears in My Courses"
open "/courses/detail/?id=$C"
check "$($B js "[...document.querySelectorAll('#course a')].some(a=>a.textContent==='Continue Learning') && [...document.querySelectorAll('tr[data-plan-id] button')].map(b=>b.textContent).join()")" "Renew" "after purchase: Continue Learning, Renew (no Buy)"
check "$($B js "/You have access to this course until /.test(document.querySelector('#course').textContent)")" "true" "after purchase: end date shown"

# ---- D33 renewal while still active: the new period starts at the current end date (server-decided)
stub
$B click "xpath=//tr[@data-plan-id='$PLAN']//button[normalize-space()='Renew']" >/dev/null; sleep 2
check "$($B js "window.__rzp.amount")" "49900" "renewal: the server's current price"
RZR=$($B js "window.__rzp.order_id")
$B js "window.__rzp.handler({}); 1" >/dev/null
curl -s "$M/__mock/pay?order=$RZR" >/dev/null; sleep 5
check "$($B js "document.querySelector('[data-checkout-status]').dataset.confirmed")" "true" "renewal: confirmed after the verified webhook"
check "$(st "import time,datetime as t; e=d['students'][0]['access']; print(len(e), round((t.datetime.fromisoformat(e[0]['expiresAt'].replace('Z','+00:00')).timestamp()-time.time())/86400))")" "1 360" "renewal: one entitlement, 180 + 180 days"
open /my/courses/
check "$($B js "/Access until /.test(document.querySelector('#my-courses [data-course-id=\"$C\"]').textContent)")" "true" "My Courses shows the access end date"

# ---- standalone mock purchase, with a dismissed first try
open "/mock-tests/detail/?id=$MK"; stub
check "$(btns)" "Buy" "no entitlement: Buy, no Renew"
$B click "xpath=//tr[@data-plan-id='$MPLAN']//button[normalize-space()='Buy']" >/dev/null; sleep 2
$B js "window.__rzp.modal.ondismiss(); 1" >/dev/null
check "$(box)" "Payment was not completed. You can try again." "dismissed checkout: honest message"
check "$($B js "document.querySelector('tr[data-plan-id] button').disabled")" "false" "dismissed checkout: Buy enabled again"
$B click "xpath=//tr[@data-plan-id='$MPLAN']//button[normalize-space()='Buy']" >/dev/null; sleep 2
$B js "window.__rzpOn['payment.failed']({error:{description:'Card declined by the test bank.'}}); 1" >/dev/null
check "$(box)" "Payment failed. Card declined by the test bank. You can try again." "payment.failed: message with the provider reason"
check "$($B js "document.querySelector('tr[data-plan-id] button').disabled")" "false" "payment.failed: Buy enabled again"
check "$(st "print(len([x for x in d.get('mockGrants', []) if x['mockId']=='$MK']))")" "0" "payment.failed: nothing granted"
$B click "xpath=//tr[@data-plan-id='$MPLAN']//button[normalize-space()='Buy']" >/dev/null; sleep 2
check "$($B js "window.__rzp.amount")" "9900" "standalone mock: the server's price"
RZ2=$($B js "window.__rzp.order_id")
$B js "window.__rzp.handler({}); 1" >/dev/null
curl -s "$M/__mock/pay?order=$RZ2" >/dev/null; sleep 5
check "$($B js "document.querySelector('[data-checkout-status] a')?.getAttribute('href')")" "/mock-tests/detail/?id=$MK" "standalone mock confirmed: Take the test link"
open "/mock-tests/detail/?id=$MK" 3
check "$($B js "!![...document.querySelectorAll('#mock button')].find(b=>b.textContent==='Start test')")" "true" "purchased mock can be started"
open /my/mock-tests/
check "$($B js "!!document.querySelector('#my-mocks [data-mock-id=\"$MK\"]')")" "true" "purchased mock appears in My Mock Tests"

# ---- D33 standalone mock renewal (0013 accessSource / accessExpiresAt decide; the server still refuses)
open "/mock-tests/detail/?id=$MK" 3
check "$(btns)|$(starts)" "Renew|1" "active finite standalone: Renew next to (not instead of) Start test"
check "$($B js "/You have access to this test until /.test(document.querySelector('#mock').textContent)")" "true" "active finite standalone: end date shown"
stub
$B click "xpath=//tr[@data-plan-id='$MPLAN']//button[normalize-space()='Renew']" >/dev/null; sleep 2
check "$($B js "JSON.stringify(JSON.parse(window.__sent[0]))")" "{\"targetType\":\"mock_test\",\"planId\":\"$MPLAN\"}" "Renew: same create-order call, plan only"
check "$($B js "window.__rzp.amount")" "9900" "Renew: the existing checkout opens with the server's price"
RZM=$($B js "window.__rzp.order_id")
$B js "window.__rzp.handler({}); 1" >/dev/null
curl -s "$M/__mock/pay?order=$RZM" >/dev/null; sleep 5
check "$($B js "document.querySelector('[data-checkout-status]').dataset.confirmed")" "true" "mock renewal: confirmed after the verified webhook"
check "$(mockexp "$MK")" "1 60" "mock renewal: one entitlement, 30 + 30 days"

STU=$(st "print(d['students'][0]['id'])")
mk() { # title plan-json [course-ids-json] → "mockId planId" (the later courseIds key wins)
  local m p; m=$(api POST /mocks "{\"title\":\"$1\",$RULES,\"courseIds\":${3:-[]}}" | id)
  api POST "/mocks/$m/questions" '{"stem":"Q","options":["a","b"],"correctIndex":0,"explanation":""}' >/dev/null
  p=$(api POST "/mocks/$m/plans" "$2" | id)
  api POST "/mocks/$m/status" '{"version":2,"status":"published"}' >/dev/null
  echo "$m $p"
}
mgrant() { api POST "/students/$STU/mock-access" "{\"action\":\"grant\",\"mockId\":\"$1\",\"expiresAt\":$2,\"reason\":\"Test grant\"}" >/dev/null; }
read -r MP _ < <(mk "Permanent Mock" '{"validityDays":30,"pricePaise":9900,"onSale":true}'); mgrant "$MP" null
open "/mock-tests/detail/?id=$MP" 3
check "$(btns)|$(starts)" "|1" "permanent standalone: Start test, no Renew or Buy"
read -r MCI _ < <(mk "Course Mock" '{"validityDays":30,"pricePaise":9900,"onSale":true}' "[\"$C\"]")
open "/mock-tests/detail/?id=$MCI" 3
check "$(btns)|$(starts)" "|1" "course-included only: Start test, no standalone Renew"
read -r MX MXP < <(mk "Expired Mock" '{"validityDays":30,"pricePaise":9900,"onSale":true}'); mgrant "$MX" "\"$(date -u -d '-2 days' +%FT%TZ)\""
open "/mock-tests/detail/?id=$MX" 3
check "$(btns)|$(starts)" "Buy|0" "expired finite standalone: Buy again, no Start"
check "$($B js "/Your access to this test ended on /.test(document.querySelector('#mock').textContent)")" "true" "expired finite standalone: end date shown"
stub
$B click "xpath=//tr[@data-plan-id='$MXP']//button[normalize-space()='Buy']" >/dev/null; sleep 2
check "$($B js "window.__rzp.amount")" "9900" "expired: buying again opens the existing checkout"
read -r MO _ < <(mk "Off-sale Mock" '{"validityDays":30,"pricePaise":9900,"onSale":false}'); mgrant "$MO" "\"$(date -u -d '+5 days' +%FT%TZ)\""
open "/mock-tests/detail/?id=$MO" 3
check "$(btns)|$(starts)" "|1" "off-sale plan, finite standalone: no Renew"
read -r MO2 _ < <(mk "Off-sale Mock 2" '{"validityDays":30,"pricePaise":9900,"onSale":false}')
open "/mock-tests/detail/?id=$MO2" 3
check "$(btns)|$($B js "document.querySelectorAll('tr[data-plan-id]').length")" "|0" "off-sale plan, no entitlement: no purchase control"

# ---- Razorpay down: checkout never opens, nothing granted
C2=$(api POST /courses '{"title":"Second Course","offeringKind":"generic"}' | id)
PLAN2=$(api POST "/courses/$C2/plans" '{"validityDays":90,"pricePaise":29900,"onSale":true}' | id)
api POST "/courses/$C2/status" '{"version":1,"status":"published"}' >/dev/null
curl -s "$M/__mock/mode?razorpay=down" >/dev/null
open "/courses/detail/?id=$C2"; stub
$B click "xpath=//tr[@data-plan-id='$PLAN2']//button[normalize-space()='Buy']" >/dev/null; sleep 2
check "$(box)" "Online payment is not available right now. Please try again later." "Razorpay down: plain message"
check "$($B js "String(window.__rzp === undefined)")" "true" "Razorpay down: checkout never opened"
curl -s "$M/__mock/mode?razorpay=up" >/dev/null
check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -v 'Applying inline style violates' | grep -vc 'could not load section' || true)" "0" "no script errors"
echo "checkout UI: all checks passed"
