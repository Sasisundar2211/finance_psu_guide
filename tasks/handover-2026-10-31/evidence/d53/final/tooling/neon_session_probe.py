#!/usr/bin/env python3
"""cms-dev only. Measures the managed Neon Auth limit on get-session through the site's proxy.
One signed-in session, no other traffic. Each series stops at the first 429 and honours its retry hint before the next.
Prints counts, statuses, retry hints and cookie NAMES. Never a cookie value, token, or session body."""
import json,sys,time,http.cookiejar,urllib.request,urllib.error
APP="https://cms-dev.finance-psu-guide.pages.dev"
if len(sys.argv)<2: sys.exit("usage: probe users.json")
u=json.load(open(sys.argv[1]))
u=u["student"] if isinstance(u,dict) else u[0]
jar=http.cookiejar.CookieJar(); op=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
H={"User-Agent":"Mozilla/5.0 (d53-probe)","Origin":APP,"Content-Type":"application/json"}
def call(path,data=None):
    r=urllib.request.Request(APP+path,data=None if data is None else json.dumps(data).encode(),headers=H,method="POST" if data is not None else "GET")
    try:
        with op.open(r,timeout=20) as x: return x.status,dict(x.headers)
    except urllib.error.HTTPError as e: return e.code,dict(e.headers)
s,_=call("/api/auth/sign-in/email",{"email":u["email"],"password":u["password"]}); print("sign-in",s); 
print("cookie names",sorted(c.name for c in jar))
if s!=200: sys.exit(1)
def series(rate,maxn):
    t0=time.time(); n=0; nxt=t0
    while n<maxn:
        d=nxt-time.time()
        if d>0: time.sleep(d)
        nxt+=1/rate
        st,h=call("/api/auth/get-session"); n+=1
        if st!=200:
            hint=h.get("X-Retry-After") or h.get("x-retry-after") or h.get("Retry-After")
            print(f"rate {rate}/s: first non-200 at call {n}, after {time.time()-t0:.0f}s, status {st}, retry hint {hint}"); return int(hint or 60)
    print(f"rate {rate}/s: {n} calls over {time.time()-t0:.0f}s, all 200"); return 0
# Below any plausible ceiling first, then above it. Fresh window between series.
time.sleep(0)
w=series(1,75); time.sleep(max(w,65)+5)
for i in range(3):
    w=series(4,300); print(f"cool-down {w+5}s"); time.sleep(w+5)
