#!/usr/bin/env python3
"""cms-dev only. Refusal paths of the D59 reconcile endpoints, on the real Worker. Statuses only."""
import json, sys, uuid, http.cookiejar, urllib.request, urllib.error
APP = "https://cms-dev.finance-psu-guide.pages.dev"; U = json.load(open(sys.argv[1]))[1]; fails = 0
def res(ok, s):
    global fails; fails += 0 if ok else 1; print(("PASS " if ok else "FAIL ") + s, flush=True)
jar = http.cookiejar.CookieJar(); op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
def call(path, data=None, origin=APP, nonce=None, auth=None, opener=None):
    h = {"User-Agent": "Mozilla/5.0 (d59)", "Content-Type": "application/json"}
    if origin: h["Origin"] = origin
    if nonce: h["x-psu-session"] = nonce
    if auth: h["Authorization"] = auth
    r = urllib.request.Request(APP + path, data=None if data is None else json.dumps(data).encode(), headers=h, method="POST")
    try:
        with (opener or op).open(r, timeout=30) as x: return x.status, x.read()
    except urllib.error.HTTPError as e: return e.code, e.read()
anon = urllib.request.build_opener()
st, b = call("/api/razorpay/reconcile", {}, auth=None, opener=anon); res(st == 503 and b"not_configured" in b, f"sweep with no token configured on Preview refuses: {st} {b[:40]!r}")
st, b = call("/api/razorpay/reconcile", {}, auth="Bearer " + "x" * 48, opener=anon); res(st == 503, f"sweep with an invented token, nothing configured: {st}")
st, _ = call("/api/checkout/reconcile", {"orderId": str(uuid.uuid4())}, opener=anon); res(st == 401, f"own reconcile, anonymous: {st}")
st, _ = call("/api/checkout/reconcile", {"orderId": str(uuid.uuid4())}, origin="https://evil.example", opener=anon); res(st == 403, f"own reconcile, cross-site: {st}")
st, _ = call("/api/auth/sign-in/email", {"email": U["email"], "password": U["password"]}); assert st == 200, st
st, b = call("/api/session/claim", {}); n = json.loads(b)["nonce"]
st, _ = call("/api/checkout/reconcile", {"orderId": "not-a-uuid"}, nonce=n); res(st == 422, f"own reconcile, malformed order id: {st}")
st, b = call("/api/checkout/reconcile", {"orderId": str(uuid.uuid4())}, nonce=n); res(st == 200 and b"nothing_to_check" in b, f"own reconcile, an order that is not this student's: {st} {b[:40]!r}")
st, b = call("/api/checkout/reconcile", {"orderId": str(uuid.uuid4())}, nonce="00000000-0000-4000-8000-000000000000"); res(st in (401, 409), f"own reconcile, wrong session nonce: {st}")
print(f"summary: {fails} FAIL"); sys.exit(1 if fails else 0)
