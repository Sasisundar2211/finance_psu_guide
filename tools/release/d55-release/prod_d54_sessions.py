#!/usr/bin/env python3
"""PRODUCTION D54 acceptance, two devices. HTTP only: sign-in, claim, protected reads, sign-out. No database write, no order.
Needs one ordinary verified STUDENT account the owner created for testing (never the owner account), in a JSON file outside
every repository: {"email": "...", "password": "..."}. Prints statuses only; never a cookie, nonce or password.
    python prod_d54_sessions.py <account.json>
Checks: device A works; device B logs in; A is displaced at once with 409 SESSION_CONFLICT (several times, so a remembered
mapping cannot hide it); B keeps working; B signs out and its old cookie and nonce are refused 401; forged cookie and wrong nonce refused."""
import json, sys, time, http.cookiejar, urllib.request, urllib.error
APP = "https://financepsuguide.com"; R = "/api/assets/readable"; fails = 0
acct = json.load(open(sys.argv[1]))
H = {"User-Agent": "Mozilla/5.0 (d54-acceptance)", "Origin": APP, "Content-Type": "application/json"}
def res(ok, s):
    global fails; fails += 0 if ok else 1; print(("PASS " if ok else "FAIL ") + s, flush=True)
class Device:
    def __init__(s): s.jar = http.cookiejar.CookieJar(); s.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(s.jar)); s.nonce = None
    def call(s, path, data=None, nonce=None, cookie=None):
        h = dict(H)
        if nonce or s.nonce: h["x-psu-session"] = nonce or s.nonce
        op = s.op
        if cookie is not None: h["Cookie"] = cookie; op = urllib.request.build_opener()
        r = urllib.request.Request(APP + path, data=None if data is None else json.dumps(data).encode(), headers=h, method="POST" if data is not None else "GET")
        try:
            with op.open(r, timeout=30) as x: return x.status, x.read()
        except urllib.error.HTTPError as e: return e.code, e.read()
    def login(s):
        st, _ = s.call("/api/auth/sign-in/email", {"email": acct["email"], "password": acct["password"]})
        if st == 429: print("INCONCLUSIVE: sign-in rate limited (429). Wait a few minutes and rerun unchanged."); sys.exit(3)
        assert st == 200, f"sign-in {st}"
        st, b = s.call("/api/session/claim", {}); assert st == 200, f"claim {st}"; s.nonce = json.loads(b)["nonce"]; return s
    def cookie(s): return "; ".join(f"{c.name}={c.value}" for c in s.jar if "neon-auth" in c.name)
a = Device().login(); v = [a.call(R)[0] for _ in range(6)]; res(all(x == 200 for x in v), f"device A reads protected data {sorted(set(v))}")
time.sleep(10); b = Device().login()
v = [a.call(R)[0] for _ in range(8)]; res(all(x == 409 for x in v), f"device A is displaced by device B's login every time {sorted(set(v))}")
v = [b.call(R)[0] for _ in range(4)]; res(all(x == 200 for x in v), f"device B, the newest login, keeps working {sorted(set(v))}")
v = [Device().call(R, nonce=b.nonce, cookie="__Secure-neon-auth.session_token=forged.value")[0] for _ in range(3)]; res(all(x == 401 for x in v), f"a forged cookie with B's nonce is refused {sorted(set(v))}")
v = [b.call(R, nonce="00000000-0000-4000-8000-000000000000")[0] for _ in range(3)]; res(all(x in (401, 409) for x in v), f"B's cookie with a wrong nonce is refused {sorted(set(v))}")
ck, nc = b.cookie(), b.nonce; st, _ = b.call("/api/auth/sign-out", {}); print(f"INFO device B sign-out {st}")
v = [Device().call(R, nonce=nc, cookie=ck)[0] for _ in range(8)]; res(all(x in (401, 409) for x in v), f"after sign-out B's old cookie and nonce are refused every time {sorted(set(v))}")
print(f"summary: {fails} FAIL"); sys.exit(1 if fails else 0)
