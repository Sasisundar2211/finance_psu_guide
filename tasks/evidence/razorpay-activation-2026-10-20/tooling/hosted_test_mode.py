"""Razorpay TEST-mode hosted checks on cms-dev (phase9-development ONLY). Prints no key, cookie, nonce or secret.

Covers what can be proven without a human at Razorpay's checkout: server-authoritative order creation through the real
Worker and the real Razorpay TEST Orders API, test-mode key, forged checkout signature, forged webhook, unknown plan,
cross-site request, and unpaid-student PDF denial. Payment completion (capture -> webhook -> entitlement) needs the
hand-run test checkout (test/hosted/p3.browse.sh). Throwaway accounts psu9b-e2e-pay-<run>-*@example.com are KEPT:
their orders reference them (ON DELETE RESTRICT) and payment records are never deleted.
"""
import json, re, secrets, sys
sys.path.insert(0, r"D:/financepsuguide-d47/serverless/scripts")
import psycopg  # noqa: E402
import neon_dev  # noqa: E402
import e2e_live as e  # noqa: E402

APP = "https://cms-dev.finance-psu-guide.pages.dev"
e.APP = APP
COURSE_PLAN_TITLE = "P3 Paid Course"
RUN = secrets.token_hex(3)
results = []


def check(name, ok, detail=""):
    results.append((name, ok))
    print(f"[{'PASS' if ok else 'FAIL'}] {name} — {detail}")


env = neon_dev.load_env()
neon_dev.verify_branch(env)
db = psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"], autocommit=True, connect_timeout=30)


def student(tag):
    b = e.Browser(tag)
    email = f"psu9b-e2e-pay-{RUN}-{tag}@example.com"
    st, _, _ = b.auth("sign-up/email", {"email": email, "password": e.PASSWORD, "name": f"Pay_{RUN}_{tag}",
                                        "callbackURL": f"{APP}/accounts/verify-email/"})
    assert st == 200, f"signup {st}"
    db.execute('UPDATE neon_auth."user" SET "emailVerified"=true WHERE email=%s AND email LIKE %s', (email, "psu9b-e2e-pay-%@example.com"))
    st, _, _ = b.auth("sign-in/email", {"email": email, "password": e.PASSWORD})
    assert st == 200, f"login {st}"
    st, _ = b.claim()
    assert st == 200, f"claim {st}"
    return b


def post(b, path, body, extra=None):
    return b.request("POST", f"{APP}{path}", body, {"x-psu-session": b.nonce, **(extra or {})})


courses = e.Browser("anon").request("GET", f"{APP}/api/courses")[1]["courses"]
course = next(c for c in courses if c["title"].startswith(COURSE_PLAN_TITLE))
cplan = course["plans"][0]
mocks = e.Browser("anon").request("GET", f"{APP}/api/mock-tests")[1]["mocks"]
mplan = next(m for m in mocks if m.get("plans"))["plans"][0]
print(f"run {RUN}: {APP}; course plan {cplan['pricePaise']} paise/{cplan['validityDays']}d; mock plan {mplan['pricePaise']} paise\n")

s = student("unpaid")

# 1. server-authoritative course order; the browser's amount/currency/user are ignored
st, d, _ = post(s, "/api/checkout/create-order", {"targetType": "course", "planId": cplan["id"],
                                                  "amountPaise": 1, "currency": "USD", "userId": "x"})
ok = st == 200 and d["amountPaise"] == cplan["pricePaise"] and d["currency"] == "INR"
check("course order: server price, INR (tampered amount/currency ignored)", ok, f"HTTP {st}; amount={d.get('amountPaise') if isinstance(d, dict) else d}")
check("Razorpay TEST Orders API returned a real order id", st == 200 and bool(re.fullmatch(r"order_[A-Za-z0-9]+", d.get("razorpayOrderId", ""))), "order_… (id not printed)")
check("cms-dev key is TEST mode", st == 200 and d.get("keyId", "").startswith("rzp_test_"), f"key prefix {d.get('keyId', '')[:9]}")
row = db.execute("SELECT status::text, amount_paise, currency, razorpay_order_id IS NOT NULL FROM cms.orders WHERE id=%s", (d["orderId"],)).fetchone()
check("order stored pending with the server amount and the Razorpay id attached", row == ("pending", cplan["pricePaise"], "INR", True), f"{row[:3]}")
check("no entitlement from creating an order", db.execute("SELECT count(*) FROM cms.entitlements WHERE order_id=%s", (d["orderId"],)).fetchone()[0] == 0, "0 rows")

# 2. standalone mock order, same path
st, dm, _ = post(s, "/api/checkout/create-order", {"targetType": "mock_test", "planId": mplan["id"]})
check("mock order: server price", st == 200 and dm.get("amountPaise") == mplan["pricePaise"], f"HTTP {st}")

# 3. refusals
st, x, _ = post(s, "/api/checkout/create-order", {"targetType": "course", "planId": "00000000-0000-4000-8000-000000000000"})
check("unknown plan refused", st == 404, f"HTTP {st} {x.get('error') if isinstance(x, dict) else ''}")
st, _, _ = s.request("POST", f"{APP}/api/checkout/create-order", {"targetType": "course", "planId": cplan["id"]},
                     {"x-psu-session": s.nonce, "Origin": "https://evil.example"})
check("cross-site create-order refused", st == 403, f"HTTP {st}")
st, _, _ = e.Browser("anon").request("POST", f"{APP}/api/checkout/create-order", {"targetType": "course", "planId": cplan["id"]}, {"Origin": APP})
check("anonymous create-order refused", st == 401, f"HTTP {st}")

# 4. forged checkout callback signature: false, and nothing granted
st, v, _ = post(s, "/api/checkout/verify-payment", {"razorpayOrderId": d["razorpayOrderId"], "razorpayPaymentId": "pay_ForgedTest0001",
                                                     "razorpaySignature": "0" * 64})
check("forged checkout signature -> signatureValid false", st == 200 and v.get("signatureValid") is False, f"HTTP {st}")
check("still no entitlement after a forged callback", db.execute("SELECT count(*) FROM cms.entitlements WHERE order_id=%s", (d["orderId"],)).fetchone()[0] == 0, "0 rows")

# 5. forged webhook (correct shape, wrong signature) -> 400 before parsing; order unchanged
body = json.dumps({"event": "payment.captured", "payload": {"payment": {"entity": {"id": "pay_ForgedTest0002", "order_id": d["razorpayOrderId"],
       "status": "captured", "amount": cplan["pricePaise"], "currency": "INR"}}}})
st, w, _ = e.Browser("razorpay").request("POST", f"{APP}/api/razorpay/webhook", json.loads(body), {"x-razorpay-signature": "f" * 64})
check("forged webhook -> 400 invalid_signature", st == 400 and w.get("error") == "invalid_signature", f"HTTP {st}")
check("order still pending after the forged webhook", db.execute("SELECT status::text FROM cms.orders WHERE id=%s", (d["orderId"],)).fetchone()[0] == "pending", "pending")

# 6. unpaid student cannot open a paid PDF of that course
aid = db.execute("SELECT a.id FROM cms.assets a JOIN cms.chapters ch ON ch.id=a.chapter_id JOIN cms.course_subjects cs ON cs.subject_id=ch.subject_id "
                 "WHERE cs.course_id=%s AND a.access_policy='entitled' AND a.state='published' LIMIT 1", (course["id"],)).fetchone()
if aid:
    st, _, _ = s.request("GET", f"{APP}/api/assets/{aid[0]}/pdf", None, {"x-psu-session": s.nonce})
    check("unpaid student refused the course's paid PDF", st in (401, 403, 404), f"HTTP {st}")
else:
    print("[INFO] no published entitled asset on the P3 course; PDF denial covered by test_cms_reader_access")

db.close()
fails = [n for n, ok in results if not ok]
print(f"\nsummary: {len(results) - len(fails)} PASS, {len(fails)} FAIL; accounts kept: psu9b-e2e-pay-{RUN}-*@example.com")
sys.exit(1 if fails else 0)
