#!/usr/bin/env python3
"""cms-dev only. With the session mapping warmed, proves refusal still happens at once. Prints statuses only, never a cookie, nonce or token."""
import json,sys,time,http.cookiejar,urllib.request,urllib.error
sys.path.insert(0,sys.argv[2]); import neon_dev as n, psycopg
APP="https://cms-dev.finance-psu-guide.pages.dev"; U=json.load(open(sys.argv[1])); H={"User-Agent":"Mozilla/5.0 (d54)","Origin":APP,"Content-Type":"application/json"}; fails=0
env=n.load_env(); n.verify_branch(env)
def res(ok,s):
    global fails; fails+=0 if ok else 1; print(("PASS " if ok else "FAIL ")+s,flush=True)
class C:
    def __init__(s): s.jar=http.cookiejar.CookieJar(); s.op=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(s.jar)); s.nonce=None
    def call(s,path,data=None,nonce=None,cookie=None):
        h=dict(H)
        if nonce: h["x-psu-session"]=nonce
        op=s.op
        if cookie is not None: h["Cookie"]=cookie; op=urllib.request.build_opener()
        r=urllib.request.Request(APP+path,data=None if data is None else json.dumps(data).encode(),headers=h,method="POST" if data is not None else "GET")
        try:
            with op.open(r,timeout=20) as x: return x.status,x.read()
        except urllib.error.HTTPError as e: return e.code,e.read()
    def login(s,u):
        st,_=s.call("/api/auth/sign-in/email",{"email":u["email"],"password":u["password"]}); assert st==200,st
        st,b=s.call("/api/session/claim",{}); assert st==200,st; s.nonce=json.loads(b)["nonce"]
    def cookie(s): return "; ".join(f"{c.name}={c.value}" for c in s.jar if "neon-auth" in c.name)
R="/api/assets/readable"
def warm(c,k=12):
    x=[c.call(R,nonce=c.nonce)[0] for _ in range(k)]; time.sleep(0.2); return x
# Sign-out
a=C(); a.login(U[0]); w=warm(a); res(all(v==200 for v in w),f"sign-out test: {len(w)} warm reads return 200")
ck,nc=a.cookie(),a.nonce; st,_=a.call("/api/auth/sign-out",{}); print("INFO sign-out",st)
with psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"],connect_timeout=30) as db: print("INFO session rows for the user after sign-out",db.execute('select count(*) from neon_auth.session s join neon_auth."user" u on u.id=s."userId" where u.email=%s',(U[0]["email"],)).fetchone()[0])
v=[a.call(R,nonce=nc,cookie=ck)[0] for _ in range(12)]; res(all(x in(401,409) for x in v),f"after sign-out the old cookie and nonce are refused every time {sorted(set(v))}")
# Newer login
time.sleep(8); b=C(); b.login(U[1]); warm(b); ck,nc=b.cookie(),b.nonce; time.sleep(8); b2=C(); b2.login(U[1])
v=[b.call(R,nonce=nc,cookie=ck)[0] for _ in range(12)]; res(all(x==409 for x in v),f"a newer login displaces the old session every time {sorted(set(v))}")
v=[b2.call(R,nonce=b2.nonce)[0] for _ in range(6)]; res(all(x==200 for x in v),"the newest login keeps working")
# Expiry, wrong nonce, forged cookie
time.sleep(8); c=C(); c.login(U[2]); warm(c)
v=[c.call(R,nonce="00000000-0000-4000-8000-000000000000")[0] for _ in range(6)]; res(all(x in(401,409) for x in v),f"same cookie with a wrong nonce is refused {sorted(set(v))}")
with psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"],connect_timeout=30,autocommit=True) as db: k=db.execute('update neon_auth.session s set "expiresAt"=now()-interval \'1 minute\' from neon_auth."user" u where u.id=s."userId" and u.email=%s',(U[2]["email"],)).rowcount; print("INFO expired rows",k)
v=[c.call(R,nonce=c.nonce)[0] for _ in range(12)]; res(all(x==401 for x in v),f"an expired session is refused at once {sorted(set(v))}")
v=[C().call(R,nonce=b2.nonce,cookie="__Secure-neon-auth.session_token=forged.value")[0] for _ in range(4)]; res(all(x==401 for x in v),f"a forged cookie with a valid nonce is refused {sorted(set(v))}")
print(f"summary: {fails} FAIL"); sys.exit(1 if fails else 0)
