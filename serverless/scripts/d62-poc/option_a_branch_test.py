"""D62-3 Option A acceptance on the ISOLATED Neon branch d62-option-a-20261111 (owner-authorized 2026-11-11, development
only). Never touches phase9-development, TEST or production: it refuses unless the branch/endpoint are the isolated ones.

The branch's Data API was re-provisioned with auth_provider=external, jwks_url=<dev preview>/api/session/jwks,
jwt_audience=psu-data-api. Neon's 201 is not taken as proof: section 0 shows the provider changed by behaviour.

    python option_a_branch_test.py <branch.json> <owner-uri file> <key file> <out file>
"""
import base64, json, os, subprocess, sys, time, urllib.error, urllib.request
from pathlib import Path
import psycopg

HERE = Path(__file__).resolve().parent
B = json.load(open(sys.argv[1]))
URI, KEYFILE, OUT = Path(sys.argv[2]).read_text().strip(), sys.argv[3], sys.argv[4]
assert B["branch_id"] == "br-shy-night-b3ur88rt" and B["endpoint_id"] == "ep-rapid-hall-b3bljx5w", "refusing: not the isolated branch"
assert B["endpoint_id"] in URI and "b3s29q3b" not in URI and "twilight-voice" not in URI, "refusing: connection is not the isolated endpoint"
DATA = B["data_api_url"].rstrip("/")
assert DATA.startswith(f"https://{B['endpoint_id']}.apirest."), "refusing: Data API is not the isolated endpoint"
ISS = B["jwks_url"].split("/api/")[0]
lines, fails = [], 0


def log(s):
    lines.append(s); print(s, flush=True)


def check(ok, what, detail=""):
    global fails
    fails += 0 if ok else 1
    log(f"{'PASS' if ok else 'FAIL'} {what}{f' ({detail})' if detail else ''}")


def http(method, url, headers=None, body=None):
    r = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body is not None else None,
                               headers={"content-type": "application/json", "accept": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(r, timeout=30) as res:
            raw = res.read().decode(); return res.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try: return e.code, json.loads(raw)
        except Exception: return e.code, raw[:160]
    except (urllib.error.URLError, ConnectionError, TimeoutError) as e:
        return 0, type(e).__name__


def tok(sub=None, raw=None, kid=None, keyfile=KEYFILE):
    req = {"keyfile": keyfile, "iss": ISS, "sub": sub, **({"raw": raw} if raw else {}), **({"kid": kid} if kid else {})}
    return subprocess.run(["node", str(HERE / "option_a_token.mjs")], input=json.dumps(req), capture_output=True, text=True, check=True).stdout


def claims(sub, **over):
    now = int(time.time())
    return {"iss": ISS, "aud": "psu-data-api", "sub": str(sub), "role": "authenticated", "iat": now, "exp": now + 120, **over}


def rpc(name, t, nonce=None, args=None):
    return http("POST", f"{DATA}/rpc/{name}", {"authorization": f"Bearer {t}", **({"x-psu-session": str(nonce)} if nonce else {})}, args or {})


def rows(path, t, nonce):
    return http("GET", f"{DATA}/{path}", {"authorization": f"Bearer {t}", "x-psu-session": str(nonce)})


code = lambda b: b.get("code") if isinstance(b, dict) else None
db = psycopg.connect(URI, autocommit=True)
made, a0 = [], {}


def phone(n):
    h = os.urandom(32)
    st, uid, sid, nonce, _ = db.execute("SELECT * FROM app_private.a0_sign_in(%s, %s, %s)", (f"sms|branchtest{n}", f"+91999990063{n}", h)).fetchone()
    assert st == "ok", st
    made.append(uid); a0[str(uid)] = h
    return str(uid), str(nonce)


def neon_student(provider):
    """An existing verified Neon Auth student with this provider, given a fresh claimed session on THIS branch copy."""
    r = db.execute("""SELECT u.id FROM neon_auth."user" u JOIN neon_auth.account a ON a."userId" = u.id
                       WHERE a."providerId" = %s AND u."emailVerified" AND NOT EXISTS (SELECT 1 FROM cms.owners o WHERE o.user_id = u.id)
                         AND NOT EXISTS (SELECT 1 FROM app_private.suspension x WHERE x.principal_id = u.id)
                         AND (%s = 'google' OR NOT EXISTS (SELECT 1 FROM neon_auth.account g WHERE g."userId" = u.id AND g."providerId" = 'google'))
                       ORDER BY u."createdAt" LIMIT 1""", (provider, provider)).fetchone()
    if not r: return None
    uid = r[0]
    sid = db.execute("""INSERT INTO neon_auth.session (id, token, "userId", "createdAt", "updatedAt", "expiresAt")
                        VALUES (gen_random_uuid(), md5(random()::text || clock_timestamp()::text), %s, now(), now(), now() + interval '1 hour') RETURNING id""", (uid,)).fetchone()[0]
    st, nonce = db.execute("SELECT status, nonce FROM app_private.claim_session(%s, %s, NULL)", (uid, sid)).fetchone()
    assert st == "ok", st
    return str(uid), str(nonce)


log(f"isolated branch {B['name']} ({B['branch_id']}, endpoint {B['endpoint_id']}), parent {B['parent']}")
log(f"Data API {DATA.split('/neondb')[0]}; provider external, JWKS {B['jwks_url']}, audience {B['jwt_audience']}")
try:
    A, nA = phone(1)
    P2, n2 = phone(2)
    G = neon_student("google")
    E = neon_student("credential")
    owner = db.execute("SELECT user_id FROM cms.owners ORDER BY 1 LIMIT 1").fetchone()
    log(f"accounts: 2 phone-only (throwaway), existing Google {'yes' if G else 'none on branch'}, existing e-mail {'yes' if E else 'none on branch'}, owner {'yes' if owner else 'none'}")

    log("== 0 the provider really changed (behaviour, not the 201)")
    for i in range(36):
        s, b = rpc("my_profile", tok(A), nA)
        if s == 200: break
        time.sleep(5)
    check(s == 200, "a Worker-signed token is ACCEPTED by the branch Data API", f"HTTP {s} after {i * 5}s {'' if s == 200 else b}")
    other = Path(KEYFILE).with_name("throwaway-other-key.json")
    subprocess.run(["node", "-e", "crypto.subtle.generateKey({name:'Ed25519'},true,['sign']).then(k=>crypto.subtle.exportKey('jwk',k.privateKey)).then(j=>process.stdout.write(JSON.stringify(j)))"],
                   stdout=open(other, "w"), check=True)
    os.chmod(other, 0o600)
    s, b = rpc("my_profile", tok(A, keyfile=str(other), kid=json.load(open(KEYFILE))["kid"]), nA)
    check(s == 401, "signature: same kid, different private key is REJECTED", f"HTTP {s}")
    other.unlink()

    log("== 1 issuer / audience / signature / expiry")
    s, b = rpc("my_profile", tok(raw=claims(A, iss="https://attacker.example")), nA)
    log(f"FINDING issuer: a token from OUR key with iss=https://attacker.example -> HTTP {s} "
        f"({'accepted: Neon does not check iss; trust rests on the private key, which only the Worker holds' if s == 200 else 'rejected'})")
    s, _ = rpc("my_profile", tok(raw=claims(A, aud="someone-else")), nA)
    check(s == 401, "audience: aud=someone-else is REJECTED", f"HTTP {s}")
    c = claims(A); c.pop("aud")
    s, _ = rpc("my_profile", tok(raw=c), nA)
    log(f"FINDING audience: a token from OUR key with NO aud -> HTTP {s} (Neon docs: tokens without aud are accepted; the Worker always sets aud)")
    t = tok(A); h, p, sig = t.split(".")
    forged = json.loads(base64.urlsafe_b64decode(p + "==")); forged["sub"] = P2
    p2 = base64.urlsafe_b64encode(json.dumps(forged).encode()).decode().rstrip("=")
    s, _ = rpc("my_profile", f"{h}.{p2}.{sig}", n2)
    check(s == 401, "signature: payload edited after signing (sub swapped) is REJECTED", f"HTTP {s}")
    s, _ = rpc("my_profile", tok(raw=claims(A, iat=int(time.time()) - 900, exp=int(time.time()) - 600)), nA)
    check(s == 401, "expiry: an expired token is REJECTED", f"HTTP {s}")

    log("== 2 nonce and RLS: every student sees only their own records")
    students = [("phone-only A", A, nA), ("phone-only B", P2, n2)] + ([("existing Google", *G)] if G else []) + ([("existing e-mail", *E)] if E else [])
    for label, uid, nonce in students:
        s, b = rows("profiles?select=user_id", tok(uid), nonce)
        check(s in (401, 403), f"{label}: direct table read is refused (by design no table grants; data only via checked functions)", f"HTTP {s}")
        want = db.execute('SELECT u.email FROM public.profiles p LEFT JOIN neon_auth."user" u ON u.id = p.user_id WHERE p.user_id = %s', (uid,)).fetchone()[0]
        s, b = rpc("my_profile", tok(uid), nonce)
        check(s == 200 and isinstance(b, list) and len(b) == 1 and b[0].get("email") == want,
              f"{label}: my_profile returns exactly its own profile ({'no e-mail' if want is None else 'its own e-mail'})", f"HTTP {s}")
        s, b = rpc("my_courses", tok(uid), nonce)
        check(s == 200 and isinstance(b, list), f"{label}: my_courses answers", f"HTTP {s}, {len(b) if isinstance(b, list) else '-'} course(s)")
    for (l1, u1, n1), (l2, u2, n2_) in zip(students, students[1:] + students[:1]):
        s, b = rpc("my_profile", tok(u1), n2_)
        check(code(b) == "PSU01", f"isolation: {l1}'s token with {l2}'s nonce is REFUSED", f"HTTP {s} {code(b)}")
    s, b = rpc("my_profile", tok(A))
    check(s != 200, "nonce: no x-psu-session is REFUSED", f"HTTP {s} {code(b)}")

    log("== 3 session revocation")
    db.execute("SELECT app_private.a0_sign_out(%s)", (a0[A],))
    s, b = rpc("my_profile", tok(A), nA)
    check(code(b) == "PSU01", "phone sign-out: the old token + nonce is REFUSED at once", f"HTTP {s} {code(b)}")
    if E:
        db.execute("SELECT app_private.d62_lock_out(%s, 'owner', 'branch test: revocation', %s)", (E[0], E[0]))
        s, b = rpc("my_profile", tok(E[0]), E[1])
        check(code(b) == "PSU01", "existing e-mail student suspended: the live token + nonce is REFUSED at once", f"HTTP {s} {code(b)}")
        s, b = db.execute("SELECT status, nonce FROM app_private.claim_session(%s, (SELECT id FROM neon_auth.session WHERE \"userId\" = %s ORDER BY \"createdAt\" DESC LIMIT 1), NULL)", (E[0], E[0])).fetchone()
        check(s == "suspended" and b is None, "a suspended account cannot claim a new session", s)

    log("== 4 owner privileges cannot come from a student token")
    tB = tok(P2)
    for fn in ("cms_actor", "cms_student_list", "cms_student_detail", "cms_student_suspend", "claim_session", "a0_sign_in", "d62_students"):
        s, b = rpc(fn, tB, n2)
        check(s in (401, 403, 404), f"student token cannot call {fn}", f"HTTP {s} {code(b)}")
    for path in ("principal?select=id", "suspension?select=principal_id"):
        s, b = rows(path, tB, n2)
        check(s != 200 or b == [], f"student token cannot read {path.split('?')[0]}", f"HTTP {s}")
    for role in ("neondb_owner", "psu_worker", "authenticator", "anonymous"):
        s, b = rows("profiles?select=user_id", tok(raw=claims(P2, role=role)), n2)
        n = len(b) if isinstance(b, list) else 0
        check(s != 200 or n <= 1, f"a key-signed token claiming role {role} gains no extra rows", f"HTTP {s}, {n} row(s)")
    if owner:
        on = db.execute("SELECT active_session_nonce FROM public.profiles WHERE user_id = %s", (owner[0],)).fetchone()
        s, b = rpc("cms_student_list", tok(str(owner[0])), on[0] if on and on[0] else n2, {"p_filter": "all", "p_query": "", "p_offset": 0})
        check(s in (401, 403, 404) or code(b) in ("PSU01", "42883", "PGRST202"), "even the owner's own sub cannot reach owner functions through the Data API", f"HTTP {s} {code(b)}")
except Exception as e:  # an aborted run is a failure, never a silent pass
    check(False, "run ABORTED before finishing", f"{type(e).__name__}: {str(e)[:160]}")
finally:
    for uid in made:
        db.execute("DELETE FROM public.principal WHERE id = %s", (uid,))
    log(f"cleanup: {len(made)} throwaway phone accounts deleted (the whole branch is disposable)")
    log(f"summary: {fails} FAIL")
    Path(OUT).write_text("\n".join(lines) + "\n")
