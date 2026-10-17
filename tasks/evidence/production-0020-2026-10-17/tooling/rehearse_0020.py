"""Rehearse migration 0020 (D46 owner full access) on a restored copy of production (disposable container): the REAL
neon_prod.py of the release worktree applies 0020 and nothing else; then the rollback round trip is proven on the copy.

    python rehearse_0020.py <dsn of the restored copy> <project id>

Modelled on rehearse_0019.py. Stubs only what cannot run on a copy (Neon identity proof, backup precondition, Data API
refresh; the typed prompt is answered with the exact production line). Prints aggregate counts only — never an id,
e-mail, key or nonce. Exit 0 only if:
  - plan: applied 18, pending exactly 0020; migrate applies it; ledger verifies 19/19 by digest; re-plan pending 0;
  - DATA: every table's row count AND content digest is unchanged except psu_meta.applied_migrations (+1 row);
  - FUNCTIONS: across every function in every non-system schema, exactly the 5 intended bodies changed; for each,
    SECURITY DEFINER/INVOKER, volatility, search_path and ACL are identical to before; the 3 predicates stay INVOKER,
    my_courses / mock_test_detail stay DEFINER; all 5 pin search_path=pg_catalog, pg_temp;
  - ACCESS on the real production rows: exactly one owner; every NON-owner user's readable-asset set and takeable-mock
    set is identical before and after; anonymous readable set identical; the owner reads every visible asset, every
    published mock, and no unpublished asset (before 0020 the owner read none of the 'entitled' assets);
  - SESSION PATH (simulated on the copy inside ONE rolled-back transaction, as the Data API/Worker would call it): the
    owner's my_courses lists every published course with ownerAccess and no dates; cms_student_readable and
    cms_student_asset_key admit exactly the visible assets; a stale nonce is refused (PSU01); a non-owner's my_courses
    has no ownerAccess row;
  - ROLLBACK: 0020.down.sql + deleting the ledger row → EVERY function definition (text, security, config, ACL) equals
    the pre-0020 snapshot, every table digest equals the pre-0020 digest (no entitlement/order/data change), access
    matrix equals the pre-0020 one, plan shows exactly 0020 pending; re-apply with the real tool → ledger 19/19 and the
    definitions equal the first apply.
"""
import contextlib
import io
import json
import sys
import time
import urllib.parse
import uuid
from unittest import mock

import psycopg

SCRIPTS = r"D:/financepsuguide-0020-release/serverless/scripts"
sys.path.insert(0, SCRIPTS)
import neon_dev  # noqa: E402
import neon_prod  # noqa: E402

dsn, project = sys.argv[1], sys.argv[2]
env = {"PRODUCTION_PROJECT_ID": project}
files = sorted(neon_prod.MIGRATIONS.glob("*.sql"))
NEW = "0020_owner_full_access.sql"
DOWN = neon_prod.ROOT / "db" / "rollback" / "0020_owner_full_access.down.sql"
LEDGER = "psu_meta.applied_migrations"
CHANGED = {"app_private.cms_can_read(uuid,uuid)", "app_private.cms_can_practice(uuid,uuid)",
           "app_private.cms_can_take_mock(uuid,uuid)", "app_private.my_courses()", "app_private.mock_test_detail(uuid)"}
INVOKER = {"app_private.cms_can_read(uuid,uuid)", "app_private.cms_can_practice(uuid,uuid)",
           "app_private.cms_can_take_mock(uuid,uuid)"}
PINNED = ["search_path=pg_catalog, pg_temp"]
assert files[-1].name == NEW and len(files) == 19, [f.name for f in files][-3:]
assert DOWN.is_file(), DOWN

DIGEST = """SELECT n.nspname||'.'||c.relname,
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text,
  (xpath('/row/h/text()', query_to_xml(format('SELECT coalesce(md5(string_agg(md5(t::text), '''' ORDER BY md5(t::text))), ''empty'') AS h FROM %I.%I t', n.nspname, c.relname), false, true, '')))[1]::text
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%'
ORDER BY 1"""
FUNCS = """SELECT p.oid::regprocedure::text, pg_get_functiondef(p.oid), p.prosecdef, p.provolatile::text,
                  coalesce(p.proconfig, '{}'), coalesce(p.proacl::text, '')
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_%' AND p.prokind = 'f'"""
ACCESS = """SELECT u.id::text,
       (SELECT coalesce(string_agg(a.id::text, ',' ORDER BY a.id), '') FROM cms.assets a
         WHERE app_private.cms_can_read(u.id, a.id)),
       (SELECT coalesce(string_agg(m.id::text, ',' ORDER BY m.id), '') FROM cms.mock_tests m
         WHERE app_private.cms_can_take_mock(u.id, m.id))
FROM neon_auth."user" u"""


def run(fn, *a):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        fn(env, *a)
    return out.getvalue()


def q(sql, *args):
    with psycopg.connect(dsn, autocommit=True) as c:
        return (c.execute(sql, args) if args else c.execute(sql)).fetchall()  # no params: keep format()'s %I literal


def ex(sql):
    with psycopg.connect(dsn, autocommit=True) as c:
        c.execute(sql)


def digests():
    return {t: (n, h) for t, n, h in q(DIGEST)}


def funcs():
    return {sig: rest for sig, *rest in q(FUNCS)}


def access():
    users = {u: (r, m) for u, r, m in q(ACCESS)}
    anon = q("SELECT coalesce(string_agg(a.id::text, ',' ORDER BY a.id), '') FROM cms.assets a "
             "WHERE app_private.cms_can_read(NULL, a.id)")[0][0]
    return users, anon


def ids(s):
    return set(filter(None, s.split(",")))


def tool_apply(applied):
    p = run(neon_prod.cmd_plan)
    assert f"applied: {applied}; pending: 1" in p and f"+ {NEW}" in p, p
    out = run(neon_prod.cmd_migrate, "manifest-not-checked-on-copy.json")
    assert f"+ {NEW} applied" in out and "ledger verified: 19/19" in out, out
    ledger = dict(q(f"SELECT name, sha256 FROM {LEDGER}"))
    assert ledger == {f.name: neon_dev.migration_digest(f) for f in files}, "ledger digests differ"
    assert "pending: 0" in run(neon_prod.cmd_plan)


stubs = [mock.patch.object(neon_prod, "identify", lambda e: ("restored-copy", {"id": "copy", "name": "production"})),
         mock.patch.object(neon_prod, "check_backup", lambda *a: None),
         mock.patch.object(neon_prod, "refresh", lambda *a: None),
         mock.patch.object(neon_prod, "connect", lambda e: psycopg.connect(dsn, autocommit=True)),
         mock.patch("builtins.input", lambda prompt="": f"APPLY 1 TO {project}")]


def apply_with_tool(applied):
    with contextlib.ExitStack() as st:
        for s in stubs:
            st.enter_context(s)
        tool_apply(applied)


# ---------------------------------------------------------------- pre-0020 snapshot
owners = [r[0] for r in q("SELECT user_id::text FROM cms.owners")]
assert len(owners) == 1, f"expected exactly one owner, found {len(owners)}"
OWNER = owners[0]
visible = {r[0] for r in q("SELECT a.id::text FROM cms.assets a WHERE app_private.cms_is_visible(a.id)")}
unpublished = {r[0] for r in q("SELECT a.id::text FROM cms.assets a WHERE a.state <> 'published'")}
pub_mocks = {r[0] for r in q("SELECT id::text FROM cms.mock_tests WHERE status = 'published'")}
pub_courses = {r[0] for r in q("SELECT id::text FROM cms.courses WHERE status = 'published'")}
d0, f0 = digests(), funcs()
(u0, anon0) = access()
assert not q(f"SELECT EXISTS (SELECT 1 FROM {LEDGER} WHERE name = %s)", NEW)[0][0], "0020 already applied on the copy"
print(f"   copy: users={len(u0)} owners=1 visible assets={len(visible)} unpublished assets={len(unpublished)} "
      f"published mocks={len(pub_mocks)} published courses={len(pub_courses)} tables={len(d0)} functions={len(f0)}")
print(f"   pre-0020 owner: reads {len(ids(u0[OWNER][0]) & visible)}/{len(visible)} visible assets, "
      f"{len(ids(u0[OWNER][1]))}/{len(pub_mocks)} published mocks")

# ---------------------------------------------------------------- forward, with the real tool
apply_with_tool(18)
print("   0020 (tool): plan applied 18 / pending 1; applied; ledger 19/19 by digest; re-plan pending 0")

d1, f1 = digests(), funcs()
data_diff = {t for t in set(d0) | set(d1) if d0.get(t) != d1.get(t)}
assert data_diff == {LEDGER}, sorted(data_diff)
assert int(d1[LEDGER][0]) == int(d0[LEDGER][0]) + 1
print(f"   data: {len(d0)} tables, row counts and content digests identical except the ledger (+1)")

assert set(f0) == set(f1), "functions added or removed"
changed = {s for s in f0 if f0[s] != f1[s]}
assert changed == CHANGED, sorted(changed ^ CHANGED)
for s in CHANGED:
    (_, sec0, vol0, cfg0, acl0), (_, sec1, vol1, cfg1, acl1) = f0[s], f1[s]
    assert (sec0, vol0, cfg0, acl0) == (sec1, vol1, cfg1, acl1), (s, "contract changed")
    assert cfg1 == PINNED, (s, cfg1)
    assert sec1 == (s not in INVOKER), (s, "security mode")
print(f"   functions: {len(f0)} compared; exactly the 5 intended bodies changed; SECURITY mode, volatility, "
      "search_path (pinned) and ACL identical; predicates INVOKER, my_courses/mock_test_detail DEFINER")

u1, anon1 = access()
assert set(u1) == set(u0)
students_changed = [u for u in u0 if u != OWNER and u0[u] != u1[u]]
assert not students_changed, f"{len(students_changed)} non-owner users' access changed"
assert anon0 == anon1, "anonymous access changed"
own_r, own_m = ids(u1[OWNER][0]), ids(u1[OWNER][1])
assert own_r == visible, (len(own_r), len(visible))
assert not (own_r & unpublished)
assert own_m == pub_mocks
granted = sum(1 for u in u0 if u != OWNER and ids(u0[u][0]))
print(f"   access: {len(u0) - 1} non-owner users identical before/after ({granted} with readable assets); anonymous "
      f"identical ({len(ids(anon1))} public); owner now {len(own_r)}/{len(visible)} visible, 0 unpublished, "
      f"{len(own_m)}/{len(pub_mocks)} mocks")

# ---------------------------------------------------------------- session path, one rolled-back transaction
ex("ALTER ROLE authenticator LOGIN SUPERUSER PASSWORD 'rehearsal-local-only'")   # disposable container only
try:
    parts = urllib.parse.urlsplit(dsn)
    auth_dsn = parts._replace(netloc=f"authenticator:rehearsal-local-only@{parts.hostname}:{parts.port}").geturl()
    with psycopg.connect(auth_dsn) as c:   # one transaction, rolled back below
        def as_user(uid):
            sid = c.execute('SELECT id FROM neon_auth.session WHERE "userId" = %s ORDER BY "createdAt" DESC LIMIT 1',
                            (uid,)).fetchone()
            assert sid, "no Neon Auth session row to simulate"
            sid = sid[0]
            c.execute('UPDATE neon_auth.session SET "expiresAt" = now() + interval \'1 hour\' WHERE id = %s', (sid,))
            nonce = str(uuid.uuid4())
            n = c.execute("UPDATE public.profiles SET active_session_id = %s, active_session_nonce = %s WHERE user_id = %s",
                          (sid, nonce, uid)).rowcount
            assert n == 1, "no profile row"
            c.execute("SELECT set_config('request.jwt.claims', %s, true), set_config('request.headers', %s, true)",
                      (json.dumps({"sub": str(uid), "role": "authenticated", "exp": int(time.time()) + 900}),
                       json.dumps({"x-psu-session": nonce})))
            return sid, nonce

        sid, nonce = as_user(OWNER)
        mc = c.execute("SELECT app_private.my_courses()").fetchone()[0]
        assert {x["id"] for x in mc} == pub_courses, (len(mc), len(pub_courses))
        assert all(x["ownerAccess"] and x["grantedAt"] is None and x["expiresAt"] is None for x in mc)
        listed = set().union(*(set(x["assetIds"]) for x in mc)) if mc else set()
        readable = set(c.execute("SELECT app_private.cms_student_readable(%s, %s, %s)", (OWNER, sid, nonce)).fetchone()[0])
        assert readable == visible and listed <= visible
        keys = c.execute("SELECT count(*) FILTER (WHERE app_private.cms_student_asset_key(%s, %s, %s, a.id) IS NOT NULL) "
                         "FROM cms.assets a", (OWNER, sid, nonce)).fetchone()[0]
        assert keys == len(visible), (keys, len(visible))
        for m in pub_mocks:
            d = c.execute("SELECT app_private.mock_test_detail(%s)", (m,)).fetchone()[0]
            assert d["access"] is True and d["accessSource"] == "owner", d["accessSource"]
        c.execute("SAVEPOINT stale")
        try:
            c.execute("SELECT app_private.cms_student_asset_key(%s, %s, %s, %s)",
                      (OWNER, sid, str(uuid.uuid4()), next(iter(visible))))
            raise AssertionError("stale nonce was accepted")
        except psycopg.Error as e:
            assert e.sqlstate == "PSU01", e.sqlstate
            c.execute("ROLLBACK TO SAVEPOINT stale")
        print(f"   session path (owner): my_courses {len(mc)}/{len(pub_courses)} published courses, ownerAccess, no dates, "
              f"{len(listed)} assets listed; readable {len(readable)}/{len(visible)}; asset keys {keys}/{len(visible)}; "
              f"mock_test_detail owner on {len(pub_mocks)} mocks; stale nonce PSU01")
        others = [u for u in u0 if u != OWNER and c.execute(
            'SELECT EXISTS (SELECT 1 FROM neon_auth.session s WHERE s."userId" = %s) '
            'AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = %s)', (u, u)).fetchone()[0]]
        checked = 0
        for u in others[:25]:
            as_user(u)
            rows = c.execute("SELECT app_private.my_courses()").fetchone()[0]
            held = {r[0] for r in c.execute("SELECT course_id::text FROM cms.entitlements WHERE user_id = %s AND revoked_at "
                                            "IS NULL AND (expires_at IS NULL OR expires_at > now())", (u,))}
            assert {x["id"] for x in rows} == held and not any(x["ownerAccess"] for x in rows)
            checked += 1
        print(f"   session path (students): {checked} non-owner users' my_courses = exactly their active grants, "
              "no ownerAccess rows")
        c.rollback()
finally:
    ex("ALTER ROLE authenticator NOLOGIN NOSUPERUSER")
assert digests() == d1, "the simulated session transaction left a change"

# ---------------------------------------------------------------- rollback round trip
with psycopg.connect(dsn, autocommit=True) as c:
    c.execute(DOWN.read_text(encoding="utf-8"))
    c.execute(f"DELETE FROM {LEDGER} WHERE name = %s", (NEW,))
f2, d2 = funcs(), digests()
assert f2 == f0, sorted(s for s in set(f0) | set(f2) if f0.get(s) != f2.get(s))
assert d2 == d0, sorted(t for t in d0 if d0[t] != d2.get(t))
assert access() == (u0, anon0), "rollback access differs from pre-0020"
print(f"   rollback: down.sql + ledger row removed -> all {len(f0)} function definitions (text, security, config, ACL) "
      f"= pre-0020; all {len(d0)} table digests = pre-0020 (no entitlement/order/data change); access = pre-0020")
apply_with_tool(18)
assert funcs() == f1, "re-apply produced different definitions"
print("   re-apply with the real tool: plan pending exactly 0020 -> ledger 19/19; definitions = first apply")
print("REHEARSAL PASS")
