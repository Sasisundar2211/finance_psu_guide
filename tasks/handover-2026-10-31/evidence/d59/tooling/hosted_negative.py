#!/usr/bin/env python3
"""cms-dev only. Negative payment and access controls that need no valid Razorpay key: forged and missing webhook signatures, a browser
callback with an invented signature, the callback never granting, and an unentitled student refused the paid course's PDF.
Usage: hosted_negative.py <users.json> <course id>. Prints statuses only."""
import json, sys, time, hmac, hashlib, uuid, http.cookiejar, urllib.request, urllib.error
sys.path.insert(0, 'scripts'); import neon_dev as n, psycopg
APP = "https://cms-dev.finance-psu-guide.pages.dev"; env = n.load_env(); n.verify_branch(env); fails = 0
U = json.load(open(sys.argv[1])); COURSE = sys.argv[2]; student = U[1]
def res(ok, s):
    global fails; fails += 0 if ok else 1; print(("PASS " if ok else "FAIL ") + s, flush=True)
def db(q, *a):
    with psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"], connect_timeout=30) as c: return c.execute(q, a).fetchall()
def raw(path, body, headers):
    r = urllib.request.Request(APP + path, data=body, headers={"User-Agent": "Mozilla/5.0 (d59)", **headers}, method="POST")
    try:
        with urllib.request.urlopen(r, timeout=30) as x: return x.status, x.read()
    except urllib.error.HTTPError as e: return e.code, e.read()
# A genuine-shaped captured event for an order that exists in dev, signed with a key we do not have
oid = db("select razorpay_order_id from cms.orders where status='verified' limit 1")[0][0]
before = db("select count(*) from cms.entitlements")[0][0], db("select count(*) from cms.orders where status='verified'")[0][0]
evt = json.dumps({"event": "payment.captured", "payload": {"payment": {"entity": {"id": "pay_" + uuid.uuid4().hex[:14], "order_id": oid, "status": "captured", "amount": 49900, "currency": "INR"}}}}).encode()
forged = hmac.new(b"not-the-webhook-secret", evt, hashlib.sha256).hexdigest()
st, b = raw("/api/razorpay/webhook", evt, {"Content-Type": "application/json", "X-Razorpay-Signature": forged}); res(st == 400 and b"invalid_signature" in b, f"webhook with a forged signature: {st} {b[:40]!r}")
st, b = raw("/api/razorpay/webhook", evt, {"Content-Type": "application/json"}); res(st == 400 and b"invalid_signature" in b, f"webhook with no signature: {st}")
st, b = raw("/api/razorpay/webhook", evt + b" ", {"Content-Type": "application/json", "X-Razorpay-Signature": "0" * 64}); res(st == 400, f"webhook with an all-zero signature and an altered body: {st}")
after = db("select count(*) from cms.entitlements")[0][0], db("select count(*) from cms.orders where status='verified'")[0][0]
res(after == before, f"no entitlement or verified order was created by those requests {before} -> {after}")
# Browser callback with an invented signature, as a signed-in student
jar = http.cookiejar.CookieJar(); op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar)); H = {"User-Agent": "Mozilla/5.0 (d59)", "Origin": APP, "Content-Type": "application/json"}
def call(path, data=None, nonce=None):
    h = dict(H); h.update({"x-psu-session": nonce} if nonce else {})
    r = urllib.request.Request(APP + path, data=None if data is None else json.dumps(data).encode(), headers=h, method="POST" if data is not None else "GET")
    try:
        with op.open(r, timeout=30) as x: return x.status, x.read()
    except urllib.error.HTTPError as e: return e.code, e.read()
st, _ = call("/api/auth/sign-in/email", {"email": student["email"], "password": student["password"]}); assert st == 200, st
st, b = call("/api/session/claim", {}); nonce = json.loads(b)["nonce"]
st, b = call("/api/checkout/verify-payment", {"razorpayOrderId": oid, "razorpayPaymentId": "pay_ABCDEFGHIJ1234", "razorpaySignature": "f" * 64}, nonce)
res(st in (200, 503) and b"true" not in b, f"browser callback with an invented signature is not accepted: {st} {b[:60]!r}")
res(db("select count(*) from cms.entitlements")[0][0] == before[0], "the browser callback granted nothing")
# The unentitled student and the paid course's PDF
pdf = db("""select a.id::text from cms.assets a left join cms.chapters ch on ch.id=a.chapter_id join cms.course_subjects cs on cs.subject_id=coalesce(a.subject_id,ch.subject_id)
            where cs.course_id=%s and a.state='published' limit 1""", COURSE)[0][0]
st, _ = call(f"/api/assets/{pdf}/pdf", nonce=nonce); res(st == 404, f"an unentitled student is refused the paid course's PDF: {st}")
st, _ = urllib.request.build_opener().open(urllib.request.Request(APP + f"/api/assets/{pdf}/pdf", headers={"User-Agent": "x"}), timeout=30).status if False else (None, None)
try: urllib.request.urlopen(urllib.request.Request(APP + f"/api/assets/{pdf}/pdf", headers={"User-Agent": "x"}), timeout=30); st = 200
except urllib.error.HTTPError as e: st = e.code
res(st == 401, f"anonymous is refused the PDF: {st}")
print(f"summary: {fails} FAIL"); sys.exit(1 if fails else 0)
