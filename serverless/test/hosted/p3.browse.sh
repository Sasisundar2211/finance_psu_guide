#!/usr/bin/env bash
# P3 hosted Razorpay TEST MODE journey on cms-dev (real Worker, Neon phase9-development, Razorpay test).
# The person signs in by hand and completes Razorpay's TEST checkout by hand; this script never sees a
# password, a card, a key secret or the webhook secret.
#   TEST_STUDENT_EMAIL=<test student login> B="<gstack browse> --headed" Q="<python> <scratch>/q.py" TAG=<run tag> \
#     bash serverless/test/hosted/p3.browse.sh owner|course_open|course_check|mock_open|mock_check|amount
# Q = guarded read-only SQL on phase9-development.
set -euo pipefail
APP=${APP:-https://cms-dev.finance-psu-guide.pages.dev}
: "${B:?}"; : "${Q:?}"; : "${TAG:?}"
STUDENT=${TEST_STUDENT_EMAIL:?TEST_STUDENT_EMAIL is required (the test student login email; set it in the environment, never commit it)}
COURSE="P3 Paid Course $TAG"
MB=${MB:-P2 Standalone Mock 10011913}
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
q() { $Q "$@" | tr -d '\r'; }
load() { $B goto about:blank >/dev/null; $B goto "$APP$1" >/dev/null; sleep "${2:-4}"; }
banner() { $B js "document.getElementById('status').textContent"; }
noerr() { check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -v 'Applying inline style violates' | grep -vc 'could not load section' || true)" "0" "$1: no script errors"; }
cid() { q "SELECT id FROM cms.courses WHERE title=%s" "$COURSE"; }
mid() { q "SELECT id FROM cms.mock_tests WHERE title=%s" "$MB"; }
uid() { q "SELECT id FROM neon_auth.\"user\" WHERE lower(email)=%s" "$STUDENT"; }
orders() { q "SELECT count(*)||'/'||coalesce(string_agg(status||':'||amount_paise, ',' ORDER BY created_at), '') FROM cms.orders WHERE user_id=%s AND coalesce(course_id, mock_id)=%s" "$(uid)" "$1"; }

owner() {  # a published paid course the student does not own
  load /admin/#courses
  check "$($B js "document.getElementById('tabs').hidden")" "false" "owner: CMS tabs visible"
  if [ -z "$(cid)" ]; then  # re-run safe: create only once
  $B fill 'input[name="title"]' "$COURSE" >/dev/null
  $B click 'xpath=//button[normalize-space()="Create as unpublished"]' >/dev/null; sleep 4
  $B fill 'input[name="validityDays"]' 180 >/dev/null; $B fill 'input[name="price"]' 499 >/dev/null
  $B click 'xpath=//div[h3[normalize-space()="Prices and validity"]]//input[@name="onSale"]' >/dev/null
  $B click 'xpath=//button[normalize-space()="Add plan"]' >/dev/null; sleep 4
  $B dialog-accept >/dev/null
  $B click 'xpath=//button[normalize-space()="Publish"]' >/dev/null; sleep 4
  fi
  check "$(q "SELECT c.status||'/'||p.validity_days||'/'||p.price_paise||'/'||p.on_sale FROM cms.courses c JOIN cms.price_plans p ON p.course_id=c.id WHERE c.title=%s" "$COURSE")" \
        "published/180/49900/true" "DB: published course, ₹499 / 180 days on sale"
  check "$(q "SELECT status||'/'||(SELECT count(*) FROM cms.mock_price_plans p WHERE p.mock_id=m.id AND p.on_sale AND p.archived_at IS NULL) FROM cms.mock_tests m WHERE title=%s" "$MB")" \
        "published/1" "DB: standalone mock B still published with one on-sale plan"
  noerr owner
}

# Student: open checkout for the course (the person then pays with Razorpay's TEST card by hand).
course_open() {
  load "/courses/detail/?id=$(cid)" 5
  check "$($B js "document.querySelectorAll('tr[data-plan-id] button').length")" "1" "course detail: one Buy button"
  check "$(orders "$(cid)")" "0/" "no order before Buy"
  # The browser cannot set the amount: a direct request carrying a bogus amount/currency gets the DB price,
  # only checkout-safe fields, and a TEST key (only the rzp_test_ prefix is checked, never printed).
  local PLAN; PLAN=$(q "SELECT id FROM cms.price_plans WHERE course_id=%s" "$(cid)")
  R=$($B js "(async()=>{const r=await PSU.apiFetch('/api/checkout/create-order',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({targetType:'course',planId:'$PLAN',amountPaise:100,amount:1,currency:'USD'})}); const j=await r.json(); return [r.status, j.amountPaise, j.currency, Object.keys(j).sort().join(','), String(j.keyId).startsWith('rzp_test_'), /^order_/.test(j.razorpayOrderId)].join('|')})()")
  check "$R" "200|49900|INR|amountPaise,currency,keyId,orderId,razorpayOrderId,targetId,targetType,title,validityDays|true|true" \
        "bogus browser amount ignored: DB price ₹499 INR, checkout-safe fields only, test key"
  check "$(orders "$(cid)")" "1/created:49900" "DB: that order is at the DB price (left unpaid on purpose)"
  $B click 'xpath=//tr[@data-plan-id]//button[normalize-space()="Buy"]' >/dev/null; sleep 8
  check "$(orders "$(cid)")" "2/created:49900,created:49900" "DB: Buy created a second order at the DB price"
  check "$(q "SELECT count(*) FROM cms.entitlements WHERE user_id=%s AND course_id=%s" "$(uid)" "$(cid)")" "0" "no entitlement before payment"
  check "$($B js "!!document.querySelector('iframe.razorpay-checkout-frame, iframe[src*=\"razorpay\"]')")" "true" "Razorpay TEST checkout is open"
  noerr course_open
}

course_check() {
  local O; O=$(q "SELECT id FROM cms.orders WHERE user_id=%s AND course_id=%s AND status='verified'" "$(uid)" "$(cid)")
  check "$([ -n "$O" ] && echo yes)" "yes" "DB: course order verified by the real webhook"
  check "$(q "SELECT (razorpay_payment_id ~ '^pay_')::text||'/'||amount_paise||'/'||currency FROM cms.orders WHERE id=%s" "$O")" "true/49900/INR" "DB: Razorpay payment id stored, amount/currency = snapshot"
  check "$(orders "$(cid)")" "2/created:49900,verified:49900" "DB: the paid order verified; the unpaid one stays created"
  check "$(q "SELECT count(*)||'/'||min(source)||'/'||bool_and(order_id=%s)::text||'/'||bool_and(expires_at > now() + interval '179 days')::text FROM cms.entitlements WHERE user_id=%s AND course_id=%s" "$O" "$(uid)" "$(cid)")" \
        "1/payment/true/true" "DB: exactly one payment entitlement, linked to the order, 180 days"
  check "$(q "SELECT count(*) FROM cms.audit WHERE target='order' AND target_id=%s AND action='payment'" "$O")" "1" "audit: one payment record"
  check "$($B js "document.querySelector('[data-checkout-status]')?.dataset.confirmed")" "true" "page: confirmed only after the server verified"
  load /my/courses/
  check "$($B js "!!document.querySelector('#my-courses [data-course-id=\"$(cid)\"]')")" "true" "course appears in My Courses"
  load "/courses/detail/?id=$(cid)"
  check "$($B js "[...document.querySelectorAll('#course a')].some(a=>a.textContent==='Continue Learning')")" "true" "course detail now: Continue Learning"
}

mock_open() {
  load "/mock-tests/detail/?id=$(mid)" 5
  check "$($B js "document.getElementById('mock').innerText.includes('This test is not in your courses yet.')")" "true" "mock B not owned before purchase"
  local before; before=$(orders "$(mid)")
  $B click 'xpath=//tr[@data-plan-id]//button[normalize-space()="Buy"]' >/dev/null; sleep 8
  check "$(q "SELECT status||':'||amount_paise FROM cms.orders WHERE user_id=%s AND mock_id=%s ORDER BY created_at DESC LIMIT 1" "$(uid)" "$(mid)")" "created:9900" "DB: created mock order at the DB price (₹99)"
  check "$(q "SELECT count(*) FROM cms.mock_entitlements WHERE user_id=%s AND mock_id=%s AND revoked_at IS NULL" "$(uid)" "$(mid)")" "0" "no active mock entitlement before payment"
  check "$($B js "!!document.querySelector('iframe.razorpay-checkout-frame, iframe[src*=\"razorpay\"]')")" "true" "Razorpay TEST checkout is open"
}

mock_check() {
  local O; O=$(q "SELECT id FROM cms.orders WHERE user_id=%s AND mock_id=%s AND status='verified'" "$(uid)" "$(mid)")
  check "$([ -n "$O" ] && echo yes)" "yes" "DB: mock order verified by the real webhook"
  check "$(q "SELECT count(*)||'/'||min(source)||'/'||bool_and(order_id=%s)::text||'/'||bool_and(revoked_at IS NULL)::text FROM cms.mock_entitlements WHERE user_id=%s AND mock_id=%s" "$O" "$(uid)" "$(mid)")" \
        "1/payment/true/true" "DB: one mock entitlement row, now payment-sourced, linked to the order, active"
  load "/mock-tests/detail/?id=$(mid)" 5
  check "$($B js "!![...document.querySelectorAll('#mock button')].find(b=>/Start/.test(b.textContent))")" "true" "purchased mock can be started"
  load /my/mock-tests/
  check "$($B js "!!document.querySelector('#my-mocks [data-mock-id=\"$(mid)\"]')")" "true" "purchased mock in My Mock Tests"
}

"$1"
echo "$1: all checks passed"
