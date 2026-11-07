#!/usr/bin/env python3
"""cms-dev only, after a REAL Razorpay TEST payment. Proves from the database and the real Worker that the newest order of the buyer was
captured by Razorpay and granted exactly once, for exactly the plan's price. Prints statuses, the amount and timings; prints no
Razorpay id in full.   python verify_test_purchase.py <users.json: [owner, buyer, other]> <course id> <plan id>"""
import json, sys, http.cookiejar, urllib.request, urllib.error
sys.path.insert(0, 'scripts'); import neon_dev as n, psycopg
APP = "https://cms-dev.finance-psu-guide.pages.dev"; env = n.load_env(); n.verify_branch(env); fails = 0
U = json.load(open(sys.argv[1])); COURSE, PLAN = sys.argv[2], sys.argv[3]; buyer, other = U[1], U[2]
def res(ok, s):
    global fails; fails += 0 if ok else 1; print(("PASS " if ok else "FAIL ") + s, flush=True)
def db(q, *a):
    with psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"], connect_timeout=30) as c: return c.execute(q, a).fetchall()
uid = db('select id from neon_auth."user" where email=%s', buyer["email"])[0][0]
o = db("""select o.id, o.status, o.amount_paise, o.currency, o.course_plan_id::text, o.course_id::text, o.razorpay_order_id, o.razorpay_payment_id,
                 o.created_at, o.verified_at, p.price_paise from cms.orders o join cms.price_plans p on p.id=o.course_plan_id
          where o.user_id=%s order by o.created_at desc limit 1""", uid)
res(bool(o), "the buyer has an order"); o = o[0]
res(o[1] == "verified", f"the order is verified ({o[1]})")
res(o[2] == o[10] and o[3] == "INR", f"amount and currency are the plan's: {o[2]} {o[3]} (plan {o[10]})")
res(o[4] == PLAN and o[5] == COURSE, "the order is for exactly this plan and course")
res(str(o[6]).startswith("order_") and str(o[7]).startswith("pay_"), f"Razorpay order and payment recorded ({str(o[6])[:10]}…, {str(o[7])[:8]}…)")
res(o[9] is not None, f"verified {(o[9] - o[8]).total_seconds():.0f} s after the order was created")
e = db("select source, order_id, revoked_at, expires_at > now() from cms.entitlements where user_id=%s and course_id=%s", uid, COURSE)
res(e == [("payment", o[0], None, True)], f"exactly one active paid entitlement linked to this order: {[(x[0], x[2], x[3]) for x in e]}")
res(db("select count(*) from cms.orders where razorpay_payment_id=%s", o[7])[0][0] == 1, "the payment id is used by one order only")
res(db("select count(*) from cms.audit where target='order' and target_id=%s", o[0])[0][0] == 1, "one payment audit row for this order")
def session(u):
    jar = http.cookiejar.CookieJar(); op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar)); H = {"User-Agent": "Mozilla/5.0 (d59)", "Origin": APP, "Content-Type": "application/json"}
    def call(path, data=None, nonce=None):
        h = dict(H); h.update({"x-psu-session": nonce} if nonce else {})
        r = urllib.request.Request(APP + path, data=None if data is None else json.dumps(data).encode(), headers=h, method="POST" if data is not None else "GET")
        try:
            with op.open(r, timeout=30) as x: return x.status, x.read()
        except urllib.error.HTTPError as err: return err.code, err.read()
    st, _ = call("/api/auth/sign-in/email", {"email": u["email"], "password": u["password"]}); assert st == 200, st
    st, b = call("/api/session/claim", {}); nonce = json.loads(b)["nonce"]
    return lambda path: call(path, nonce=nonce)
pdf = db("""select a.id::text from cms.assets a left join cms.chapters ch on ch.id=a.chapter_id join cms.course_subjects cs on cs.subject_id=coalesce(a.subject_id,ch.subject_id)
            where cs.course_id=%s and a.state='published' limit 1""", COURSE)[0][0]
get = session(buyer); st, body = get(f"/api/assets/{pdf}/pdf"); res(st == 200 and body[:5] == b"%PDF-", f"the buyer reads the course PDF through the protected reader route: {st}")
get2 = session(other); st, _ = get2(f"/api/assets/{pdf}/pdf"); res(st == 404, f"another student is still refused: {st}")
print(f"summary: {fails} FAIL"); sys.exit(1 if fails else 0)
