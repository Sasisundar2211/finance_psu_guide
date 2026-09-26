"""TEMPORARY E8 diagnostic, round 2 (phase9-development ONLY). Removes itself.

Separates four hypotheses for the intermittent NULL auth.uid():
  H1 extension initialisation — pg_session_jwt registers request.jwt.claims with
     GUC_NOT_WHILE_SEC_REST; if the library first loads inside a SECURITY DEFINER
     function, adopting the Data API's placeholder value may be refused (42501);
  H2 connection reuse (backend state carried between requests);
  H3 the custom x-psu-session header;
  H4 the first diagnostic's exception handling / savepoint rollback.

Probes return only: success/failure, SQLSTATE, a safe error category, role names,
booleans and the backend PID. Nothing else is printed. The `finally` block drops
every diagnostic object, verifies removal, compares a before/after snapshot of
policies, grants and worker attributes, and deletes the test account.
"""
import hashlib
import json
import random
import re
import secrets
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parent))
import neon_dev  # noqa: E402
from e2e_live import APP, Browser  # noqa: E402

PROBE_BODY = r"""
DECLARE
    loaded_before boolean := EXISTS (SELECT 1 FROM pg_settings WHERE name = 'pg_session_jwt.audit_log');
    v_uid uuid;
BEGIN
    BEGIN
        v_uid := auth.uid();   -- first auth.* call; the handler only re-raises the SAME error with context
    EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION USING ERRCODE = SQLSTATE, MESSAGE = SQLERRM,
            DETAIL = format('pid=%s loaded_before=%s', pg_backend_pid(), loaded_before);
    END;
    RETURN jsonb_build_object(
        'pid', pg_backend_pid(), 'current_user', current_user::text,
        'ext_loaded_before_call', loaded_before, 'uid_present', v_uid IS NOT NULL,
        'claims_set', coalesce(current_setting('request.jwt.claims', true), '') <> '');
END
"""

DIAG_SQL = f"""
BEGIN;
CREATE FUNCTION public.psu_diag2_inv_first() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $${PROBE_BODY}$$;

CREATE FUNCTION app_private.psu_diag2_def_impl() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $${PROBE_BODY}$$;
CREATE FUNCTION public.psu_diag2_def_first() RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$ SELECT app_private.psu_diag2_def_impl() $$;

-- H4: does a plain savepoint rollback remove request.jwt.claims? (no auth.* call before it)
CREATE FUNCTION public.psu_diag2_savepoint() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    before_ boolean := coalesce(current_setting('request.jwt.claims', true), '') <> '';
    after_ boolean;
    v_uid uuid;
BEGIN
    BEGIN PERFORM 1 / 0; EXCEPTION WHEN division_by_zero THEN NULL; END;
    after_ := coalesce(current_setting('request.jwt.claims', true), '') <> '';
    v_uid := auth.uid();
    RETURN jsonb_build_object('pid', pg_backend_pid(), 'current_user', current_user::text,
        'claims_set_before_savepoint', before_, 'claims_set_after_rollback', after_,
        'uid_present_after', v_uid IS NOT NULL);
END $$;

REVOKE ALL ON FUNCTION public.psu_diag2_inv_first(), app_private.psu_diag2_def_impl(),
    public.psu_diag2_def_first(), public.psu_diag2_savepoint() FROM PUBLIC, anonymous, psu_worker;
GRANT EXECUTE ON FUNCTION public.psu_diag2_inv_first(), app_private.psu_diag2_def_impl(),
    public.psu_diag2_def_first(), public.psu_diag2_savepoint() TO authenticated;
COMMIT;
"""

DROP_SQL = """
DROP FUNCTION IF EXISTS public.psu_diag2_inv_first();
DROP FUNCTION IF EXISTS public.psu_diag2_def_first();
DROP FUNCTION IF EXISTS app_private.psu_diag2_def_impl();
DROP FUNCTION IF EXISTS public.psu_diag2_savepoint();
"""

SNAPSHOT_SQL = """
SELECT jsonb_build_object(
  'policies', (SELECT jsonb_agg(to_jsonb(p) ORDER BY policyname) FROM pg_policies p WHERE schemaname IN ('public','app_private')),
  'rls', (SELECT jsonb_agg(jsonb_build_array(c.relname, c.relrowsecurity, c.relforcerowsecurity) ORDER BY c.relname)
          FROM pg_class c WHERE c.relnamespace IN ('public'::regnamespace, 'app_private'::regnamespace) AND c.relkind = 'r'),
  'table_acl', (SELECT jsonb_agg(jsonb_build_array(c.relname, c.relacl::text) ORDER BY c.relname)
                FROM pg_class c WHERE c.relnamespace IN ('public'::regnamespace, 'app_private'::regnamespace)),
  'function_acl', (SELECT jsonb_agg(jsonb_build_array(p.oid::regprocedure::text, p.prosecdef, p.proacl::text, p.proconfig) ORDER BY 1)
                   FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'app_private'::regnamespace)),
  'schema_acl', (SELECT jsonb_agg(jsonb_build_array(nspname, nspacl::text) ORDER BY nspname)
                 FROM pg_namespace WHERE nspname IN ('public','app_private','psu_meta')),
  'worker', (SELECT to_jsonb(r) FROM (SELECT rolcanlogin, rolsuper, rolinherit, rolcreaterole, rolcreatedb,
             rolbypassrls, rolreplication FROM pg_roles WHERE rolname = 'psu_worker') r),
  'worker_members', (SELECT count(*) FROM pg_auth_members WHERE member = 'psu_worker'::regrole))
"""


def scrub(message):
    """PostgreSQL error text with anything identifying removed; truncated."""
    m = re.sub(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", "<uuid>", message or "", flags=re.I)
    m = re.sub(r"[^\s@]+@[^\s@]+", "<email>", m)
    m = re.sub(r"[A-Za-z0-9_\-]{24,}", "<tok>", m)
    return m[:120]


def category(message):
    """Safe error category from a Data API error message (never echoes free text)."""
    m = message or ""
    param = re.search(r'parameter "([a-z_.]{1,40})"', m)
    p = f":{param.group(1)}" if param else ""
    for pat, cat in ((r"within security-definer function", "cannot_set_param_in_secdef"),
                     (r"security-restricted operation", "cannot_set_param_in_sec_restricted_op"),
                     (r"permission denied to set parameter", "perm_denied_set_param"),
                     (r"to examine", "perm_denied_examine_param"),
                     (r"permission denied for function", "perm_denied_function"),
                     (r"Token ID", "jwt_token_id"), (r"JWT", "jwt_other")):
        if re.search(pat, m, re.I):
            return cat + p
    return "other"


def main():
    env = neon_dev.load_env()
    neon_dev.verify_branch(env)
    auth_base = env["NEON_AUTH_BASE_URL"].rstrip("/")
    data_base = re.sub(r"/auth$", "/rest/v1", auth_base.replace(".neonauth.", ".apirest.", 1))
    db = psycopg.connect(env["NEON_MIGRATION_DATABASE_URL"], autocommit=True, connect_timeout=30)
    run = secrets.token_hex(3)
    email = f"psu9b-e2e-{run}-diag2@example.com"
    password = "Diag-" + secrets.token_urlsafe(12)
    snap = lambda: hashlib.sha256(json.dumps(db.execute(SNAPSHOT_SQL).fetchone()[0], sort_keys=True).encode()).hexdigest()
    before = snap()
    rows = []
    try:
        db.execute(DIAG_SQL)
        db.execute("NOTIFY pgrst, 'reload schema'")
        b = Browser("diag2")
        assert b.auth("sign-up/email", {"email": email, "password": password, "name": f"Diag2_{run}",
                                        "callbackURL": f"{APP}/accounts/verify-email/"})[0] == 200
        db.execute('UPDATE neon_auth."user" SET "emailVerified"=true WHERE email=%s', (email,))  # SIMULATED verification
        assert b.auth("sign-in/email", {"email": email, "password": password})[0] == 200
        st, _ = b.claim()
        assert st == 200 and b.nonce and b.jwt
        headers = {"A": {"x-psu-session": b.nonce}, "B": {}, "C": {"x-psu-test": "1"}}

        def call(case, probe, phase):
            h = {"Origin": APP, "Authorization": f"Bearer {b.jwt}", **headers[case]}
            st, data, _ = Browser("x").request("POST", f"{data_base}/rpc/{probe}", {}, h)
            row = {"phase": phase, "case": case, "probe": probe, "http": st}
            if st == 200 and isinstance(data, dict):
                row.update({k: v for k, v in data.items() if k in {
                    "pid", "current_user", "ext_loaded_before_call", "uid_present", "claims_set",
                    "claims_set_before_savepoint", "claims_set_after_rollback", "uid_present_after"}})
            elif isinstance(data, dict):
                row.update({"sqlstate": data.get("code"), "category": category(data.get("message")),
                            "msg": scrub(data.get("message"))})
                d = re.match(r"pid=(\d+) loaded_before=(true|false)$", str(data.get("details") or ""))
                if d:
                    row.update({"pid": int(d.group(1)), "ext_loaded_before_call": d.group(2) == "true"})
            rows.append(row)
            return row

        def fresh_backends():
            n = db.execute("""SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity
                              WHERE usename = 'authenticator' AND pid <> pg_backend_pid()""").fetchone()[0]
            time.sleep(1)
            return n

        # Wait for every Data API instance's schema cache: 8 consecutive resolutions per probe.
        probes = ("psu_diag2_inv_first", "psu_diag2_def_first", "psu_diag2_savepoint")
        deadline, streak = time.time() + 180, {p: 0 for p in probes}
        while time.time() < deadline and min(streak.values()) < 8:
            for p in probes:
                h = {"Origin": APP, "Authorization": f"Bearer {b.jwt}"}
                _, d2, _ = Browser("x").request("POST", f"{data_base}/rpc/{p}", {}, h)
                streak[p] = 0 if (isinstance(d2, dict) and d2.get("code") == "PGRST202") else streak[p] + 1
            time.sleep(1)
        print(f"schema cache warm-up: consecutive resolutions per probe = {streak}")

        # Phase 1: randomized repetition, 10 x (A,B,C) x (invoker-first, definer-first)
        plan = [(c, p) for c in "ABC" for p in ("psu_diag2_inv_first", "psu_diag2_def_first") for _ in range(10)]
        random.shuffle(plan)
        for c, p in plan:
            call(c, p, "1-random")

        # Phase 2: forced fresh Data API connections, then one probe type first (H1/H2)
        terminated = []
        for first in ("psu_diag2_def_first", "psu_diag2_inv_first", "psu_diag2_def_first", "psu_diag2_inv_first"):
            for case in "BA":
                terminated.append(fresh_backends())
                call(case, first, f"2-fresh-{first}-first")
                call(case, first, f"2-fresh-{first}-second")

        # Phase 3: savepoint rollback (H4)
        for c in "ABC" * 3:
            call(c, "psu_diag2_savepoint", "3-savepoint")

        # ------------------------------------------------ sanitized report
        print(f"backends terminated before fresh-connection probes: {terminated}\n")
        print("== phase 1 (randomized): outcome by case x probe")
        agg = defaultdict(Counter)
        for r in rows:
            if r["phase"] == "1-random":
                agg[(r["case"], r["probe"].replace("psu_diag2_", ""))][outcome(r)] += 1
        for k in sorted(agg):
            print(f"  case {k[0]} {k[1]:10} {dict(agg[k])}")
        print("\n== phase 1: outcome by extension-loaded-before-call (successful calls report it)")
        by_loaded = defaultdict(Counter)
        for r in rows:
            if r["phase"] == "1-random":
                by_loaded[(r["probe"].replace("psu_diag2_", ""), r.get("ext_loaded_before_call", "n/a (error)"))][outcome(r)] += 1
        for k in sorted(by_loaded, key=str):
            print(f"  {k[0]:10} loaded_before={k[1]!s:14} {dict(by_loaded[k])}")
        print("\n== distinct scrubbed error messages")
        for (sqlstate, msg), n in Counter((r.get("sqlstate"), r.get("msg")) for r in rows if r["http"] != 200).items():
            print(f"  {n:3} x {sqlstate}: {msg}")
        print("\n== phase 1: outcome by probe x extension-loaded-before-call (errors included)")
        by2 = defaultdict(Counter)
        for r in rows:
            if r["phase"] == "1-random":
                by2[(r["probe"].replace("psu_diag2_", ""), r.get("ext_loaded_before_call"))][outcome(r)] += 1
        for k in sorted(by2, key=str):
            print(f"  {k[0]:10} loaded_before={k[1]!s:6} {dict(by2[k])}")
        print("\n== phase 1: per backend PID, in call order")
        per_pid = defaultdict(list)
        for r in rows:
            if r["phase"] == "1-random" and "pid" in r:
                res = ("ok" if r.get("uid_present") else "NULL") if r["http"] == 200 else f"E{r.get('sqlstate')}"
                per_pid[r["pid"]].append(f"{r['case']}/{r['probe'][10:13]}:{res}"
                                         f"{'' if r['ext_loaded_before_call'] else '(fresh)'}")
        for pid, seq in per_pid.items():
            print(f"  pid {pid}: {' '.join(seq)}")
        print("\n== phase 2 (forced fresh connections)")
        for r in rows:
            if r["phase"].startswith("2-"):
                print(f"  {r['phase']:38} case {r['case']}: {outcome(r):40} pid={r.get('pid', '-')} "
                      f"loaded_before={r.get('ext_loaded_before_call', '-')} claims_set={r.get('claims_set', '-')}")
        print("\n== phase 3 (savepoint rollback)")
        for r in rows:
            if r["phase"] == "3-savepoint":
                print(f"  case {r['case']}: http {r['http']} claims before={r.get('claims_set_before_savepoint')} "
                      f"after rollback={r.get('claims_set_after_rollback')} uid_after={r.get('uid_present_after')} "
                      f"{('err ' + str(r.get('sqlstate')) + ' ' + r.get('category', '')) if r['http'] != 200 else ''}")
    finally:
        db.execute(DROP_SQL)
        left = db.execute("SELECT count(*) FROM pg_proc WHERE proname LIKE 'psu_diag%%'").fetchone()[0]
        after = snap()
        n = db.execute("DELETE FROM neon_auth.\"user\" WHERE email LIKE 'psu9b-e2e-%%@example.com'").rowcount
        print(f"\ncleanup: diagnostic functions remaining = {left}; test accounts deleted = {n}; "
              f"profiles on branch = {db.execute('SELECT count(*) FROM public.profiles').fetchone()[0]}")
        print(f"policies/grants/worker snapshot unchanged: {before == after}")
        db.close()


def outcome(r):
    if r["http"] == 200:
        return "uid_ok" if r.get("uid_present", r.get("uid_present_after")) else "uid_NULL"
    return f"ERROR {r.get('sqlstate')} {r.get('category')}"


if __name__ == "__main__":
    main()
