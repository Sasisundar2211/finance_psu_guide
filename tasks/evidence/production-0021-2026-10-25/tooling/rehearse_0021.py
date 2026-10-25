"""Rehearse migration 0021 (D48 owner-managed homepage) on a restored copy of production (disposable container): the
REAL neon_prod.py of the 0021 release worktree applies 0021 and nothing else; then the rollback round trip is proven.

    python rehearse_0021.py <dsn of the restored copy> <project id>

Modelled on rehearse_0020.py. Stubs only what cannot run on a copy (Neon identity proof, backup precondition, Data API
refresh; the typed prompt is answered with the exact production line). Prints aggregate counts only — never an id,
e-mail, key or nonce. Exit 0 only if:
  - PRECONDITION: the copy's ledger is 19 with 0020 recorded under the reviewed digest;
  - plan: applied 19, pending exactly 0021; migrate applies it; ledger verifies 20/20 by digest; re-plan pending 0;
  - DATA: every existing table's row count AND content digest is unchanged except psu_meta.applied_migrations (+1);
    the only new table is cms.homepage_slots with exactly the 5 fixed slots, every override NULL, version 1;
  - FUNCTIONS: exactly the 6 homepage functions added, none removed, only cms_public_image's body changed (security,
    volatility, search_path, ACL unchanged); every new function pins search_path; list/update/set-image/public are
    SECURITY DEFINER; anonymous and authenticated can execute none of them; psu_worker exactly the 4 granted ones;
  - TABLE: cms.homepage_slots has RLS on, no policy, and no privilege for anonymous / authenticated / psu_worker;
  - CONSTRAINTS: the only changed existing constraint is cms.audit audit_target_check (+ 'homepage');
  - ACCESS on the real production rows: every user's readable-asset and takeable-mock set and the anonymous set are
    identical before and after; the owner still reads every visible asset and no unpublished one;
  - BEHAVIOUR (one rolled-back transaction on the copy, as the Worker calls it): public homepage {} when untouched;
    owner list = 5 slots in order; non-owner 42501; stale nonce PSU01; edit bumps the version and writes a 'homepage'
    audit row; stale version PSU09; hero text, bad availability, over-long title, image via the text path, unknown
    slot, duplicate slot and image without alt are all refused; set-image makes that image public, restore-default
    makes it private again; nothing survives the rollback;
  - ROLLBACK: 0021.down.sql + deleting the ledger row -> every function definition equals the pre-0021 snapshot, every
    table digest equals pre-0021, constraints equal pre-0021 except audit_target_check keeps 'homepage' (by design:
    audit history is never invalidated), access equals pre-0021; re-apply with the real tool -> ledger 20/20, functions
    and constraints equal the first apply.
"""
import contextlib
import io
import json
import sys
import uuid
from unittest import mock

import psycopg

SCRIPTS = r"D:/financepsuguide-0021-release/serverless/scripts"
sys.path.insert(0, SCRIPTS)
import neon_dev  # noqa: E402
import neon_prod  # noqa: E402

dsn, project = sys.argv[1], sys.argv[2]
env = {"PRODUCTION_PROJECT_ID": project}
files = sorted(neon_prod.MIGRATIONS.glob("*.sql"))
PREV = "0020_owner_full_access.sql"
PREV_SHA = "9bd3fc58abc23b8e6933065d75cb125a5812ff4edc3c7b3371e20799e899b36a"
NEW = "0021_homepage_content.sql"
DOWN = neon_prod.ROOT / "db" / "rollback" / "0021_homepage_content.down.sql"
LEDGER = "psu_meta.applied_migrations"
SLOTS = "cms.homepage_slots"
ORDER = ["hero", "previous-papers", "study-material", "model-question-sets", "mock-tests"]
CHANGED = {"app_private.cms_public_image(uuid)"}
GRANTED = {"app_private.cms_homepage_list(uuid,uuid,uuid)",
           "app_private.cms_update_homepage(uuid,uuid,uuid,text,bigint,jsonb)",
           "app_private.cms_set_homepage_image(uuid,uuid,uuid,text,bigint,jsonb)",
           "app_private.cms_public_homepage()"}
ADDED = GRANTED | {"app_private.cms_homepage_json(cms.homepage_slots)", "app_private.cms_lock_homepage(text,bigint)"}
PINNED = ["search_path=pg_catalog, pg_temp"]
ROLES = ("anonymous", "authenticated", "psu_worker")
assert files[-1].name == NEW and files[-2].name == PREV and len(files) == 20, [f.name for f in files][-3:]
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
CONS = """SELECT c.conrelid::regclass::text || ' ' || c.conname, pg_get_constraintdef(c.oid)
          FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
          WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_%'"""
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


def digests():
    return {t: (n, h) for t, n, h in q(DIGEST)}


def funcs():
    return {sig: rest for sig, *rest in q(FUNCS)}


def cons():
    return dict(q(CONS))


def access():
    users = {u: (r, m) for u, r, m in q(ACCESS)}
    anon = q("SELECT coalesce(string_agg(a.id::text, ',' ORDER BY a.id), '') FROM cms.assets a "
             "WHERE app_private.cms_can_read(NULL, a.id)")[0][0]
    return users, anon


def ids(s):
    return set(filter(None, s.split(",")))


stubs = [mock.patch.object(neon_prod, "identify", lambda e: ("restored-copy", {"id": "copy", "name": "production"})),
         mock.patch.object(neon_prod, "check_backup", lambda *a: None),
         mock.patch.object(neon_prod, "refresh", lambda *a: None),
         mock.patch.object(neon_prod, "connect", lambda e: psycopg.connect(dsn, autocommit=True)),
         mock.patch("builtins.input", lambda prompt="": f"APPLY 1 TO {project}")]


def apply_with_tool():
    with contextlib.ExitStack() as st:
        for s in stubs:
            st.enter_context(s)
        p = run(neon_prod.cmd_plan)
        assert "applied: 19; pending: 1" in p and f"+ {NEW}" in p, p
        out = run(neon_prod.cmd_migrate, "manifest-not-checked-on-copy.json")
        assert f"+ {NEW} applied" in out and "ledger verified: 20/20" in out, out
        ledger = dict(q(f"SELECT name, sha256 FROM {LEDGER}"))
        assert ledger == {f.name: neon_dev.migration_digest(f) for f in files}, "ledger digests differ"
        assert "pending: 0" in run(neon_prod.cmd_plan)


# ---------------------------------------------------------------- precondition + pre-0021 snapshot
ledger0 = dict(q(f"SELECT name, sha256 FROM {LEDGER}"))
assert len(ledger0) == 19 and ledger0.get(PREV) == PREV_SHA, (len(ledger0), ledger0.get(PREV, "missing")[:12])
assert NEW not in ledger0 and q(f"SELECT to_regclass('{SLOTS}')")[0][0] is None, "0021 already applied on the copy"
# cms_public_image is SECURITY DEFINER and 0021 makes it read the new table: the applying role must own both, as in
# production (one owner role applies migrations and owns every app_private/cms object; checked read-only there).
assert q("SELECT pg_get_userbyid(proowner) = current_user FROM pg_proc "
         "WHERE oid = 'app_private.cms_public_image(uuid)'::regprocedure")[0][0], "cms_public_image owner != applying role"
owners = [r[0] for r in q("SELECT user_id::text FROM cms.owners")]
assert len(owners) == 1, f"expected exactly one owner, found {len(owners)}"
OWNER = owners[0]
visible = {r[0] for r in q("SELECT a.id::text FROM cms.assets a WHERE app_private.cms_is_visible(a.id)")}
unpublished = {r[0] for r in q("SELECT a.id::text FROM cms.assets a WHERE NOT app_private.cms_is_visible(a.id)")}
d0, f0, c0 = digests(), funcs(), cons()
u0, anon0 = access()
assert ids(u0[OWNER][0]) == visible, "owner access (0020) not intact before 0021"
print(f"   copy: ledger 19 incl. 0020 (sha256 {PREV_SHA[:12]}); users={len(u0)} owners=1 visible assets={len(visible)} "
      f"unpublished={len(unpublished)} tables={len(d0)} functions={len(f0)} constraints={len(c0)}")
print(f"   pre-0021 owner reads {len(ids(u0[OWNER][0]))}/{len(visible)} visible assets")

# ---------------------------------------------------------------- forward, with the real tool
apply_with_tool()
print("   0021 (tool): plan applied 19 / pending 1; applied; ledger 20/20 by digest; re-plan pending 0")

d1, f1, c1 = digests(), funcs(), cons()
assert set(d1) - set(d0) == {SLOTS} and not set(d0) - set(d1), sorted(set(d1) ^ set(d0))
data_diff = {t for t in d0 if d0[t] != d1[t]}
assert data_diff == {LEDGER}, sorted(data_diff)
assert int(d1[LEDGER][0]) == int(d0[LEDGER][0]) + 1
rows = q(f"SELECT slot, title, subtitle, availability, image_id, image_alt, version, updated_by FROM {SLOTS} ORDER BY sort_order")
assert [r[0] for r in rows] == ORDER and all(r[1:6] == (None,) * 5 and r[6] == 1 and r[7] is None for r in rows), rows
print(f"   data: {len(d0)} existing tables, row counts and content digests identical except the ledger (+1); "
      f"new {SLOTS}: 5 fixed slots, all overrides NULL, version 1")

assert set(f1) - set(f0) == ADDED and not set(f0) - set(f1), sorted((set(f1) - set(f0)) ^ ADDED)
changed = {s for s in f0 if f0[s] != f1[s]}
assert changed == CHANGED, sorted(changed ^ CHANGED)
for s in CHANGED:
    assert f0[s][1:] == f1[s][1:], (s, "contract changed")
for s in ADDED:
    _, secdef, _, cfg, _ = f1[s]
    assert cfg == PINNED, (s, cfg)
    assert secdef == (s in GRANTED), (s, "security mode")
    for r in ROLES:
        can = q("SELECT has_function_privilege(%s, %s::regprocedure, 'EXECUTE')", r, s)[0][0]
        assert can == (r == "psu_worker" and s in GRANTED), (s, r, can)
public = q("SELECT count(*) FROM pg_proc p, aclexplode(p.proacl) a WHERE p.oid = ANY(%s::regprocedure[]) "
           "AND a.grantee = 0", sorted(ADDED))[0][0]
assert public == 0, "PUBLIC can execute a homepage function"
print(f"   functions: {len(f0)} -> {len(f1)}; exactly the 6 homepage functions added; only cms_public_image's body "
      "changed (security, volatility, search_path, ACL identical); all pin search_path; 4 DEFINER + 2 INVOKER helpers; "
      "EXECUTE: psu_worker the 4 granted only, anonymous/authenticated/PUBLIC none")

rls, policies = q(f"SELECT c.relrowsecurity, (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) "
                  f"FROM pg_class c WHERE c.oid = '{SLOTS}'::regclass")[0]
assert rls and policies == 0
for r in ROLES:
    assert not q(f"SELECT has_table_privilege(%s, '{SLOTS}', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')", r)[0][0], r
cons_changed = {k for k in c0 if c0[k] != c1.get(k)}
cons_added = set(c1) - set(c0)
assert cons_changed == {"cms.audit audit_target_check"} and not set(c0) - set(c1), sorted(cons_changed)
assert all(k.startswith(SLOTS + " ") for k in cons_added), sorted(cons_added)
assert "'homepage'" in c1["cms.audit audit_target_check"] and "'homepage'" not in c0["cms.audit audit_target_check"]
print(f"   table: RLS on, 0 policies, no privilege for anonymous/authenticated/psu_worker; constraints: only "
      f"cms.audit audit_target_check changed (+'homepage'); {len(cons_added)} new on {SLOTS}")

u1, anon1 = access()
assert u1 == u0 and anon1 == anon0, "access matrix changed"
assert ids(u1[OWNER][0]) == visible and not (ids(u1[OWNER][0]) & unpublished)
print(f"   access: all {len(u0)} users' readable assets and takeable mocks identical; anonymous identical "
      f"({len(ids(anon1))} public); owner {len(visible)}/{len(visible)} visible, 0/{len(unpublished)} unpublished")

# ---------------------------------------------------------------- behaviour, one rolled-back transaction
audit0 = q("SELECT count(*) FROM cms.audit")[0][0]
with psycopg.connect(dsn) as c:   # not autocommit: everything below is rolled back

    def session_for(uid):
        sid = c.execute('SELECT id FROM neon_auth.session WHERE "userId" = %s ORDER BY "createdAt" DESC LIMIT 1',
                        (uid,)).fetchone()
        assert sid, "no Neon Auth session row to simulate"
        sid = sid[0]
        c.execute('UPDATE neon_auth.session SET "expiresAt" = now() + interval \'1 hour\' WHERE id = %s', (sid,))
        nonce = str(uuid.uuid4())
        n = c.execute("UPDATE public.profiles SET active_session_id = %s, active_session_nonce = %s WHERE user_id = %s",
                      (sid, nonce, uid)).rowcount
        assert n == 1, "no profile row"
        return sid, nonce

    def one(sql, *a):
        return c.execute(sql, a).fetchone()[0]

    def refused(code, sql, *a):
        c.execute("SAVEPOINT t")
        try:
            c.execute(sql, a)
        except psycopg.Error as e:
            c.execute("ROLLBACK TO SAVEPOINT t")
            assert e.sqlstate == code, (code, e.sqlstate, sql[:60])
            return
        raise AssertionError(f"accepted, expected {code}: {sql[:60]}")

    o = (OWNER, *session_for(OWNER))
    assert one("SELECT app_private.cms_public_homepage()") == {}
    lst = one("SELECT app_private.cms_homepage_list(%s, %s, %s)", *o)
    assert [x["slot"] for x in lst] == ORDER and all(x["version"] == 1 for x in lst)
    student = next((u for u in u0 if u != OWNER and one(
        'SELECT EXISTS (SELECT 1 FROM neon_auth.session s WHERE s."userId" = %s) '
        'AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = %s)', u, u)), None)
    if student:
        refused("42501", "SELECT app_private.cms_homepage_list(%s, %s, %s)", student, *session_for(student))
    refused("PSU01", "SELECT app_private.cms_homepage_list(%s, %s, %s)", OWNER, o[1], str(uuid.uuid4()))
    upd = "SELECT app_private.cms_update_homepage(%s, %s, %s, %s, %s, %s::jsonb)"
    r = one(upd, *o, "study-material", 1, json.dumps({"title": "Rehearsal title", "availability": "available"}))
    assert r["version"] == 2 and r["title"] == "Rehearsal title" and r["availability"] == "available", r
    assert one("SELECT count(*) FROM cms.audit WHERE target = 'homepage'") == 1
    assert one("SELECT app_private.cms_public_homepage()") == {
        "study-material": {"title": "Rehearsal title", "availability": "available"}}
    refused("PSU09", upd, *o, "study-material", 1, json.dumps({"title": "stale"}))
    refused("23514", upd, *o, "hero", 1, json.dumps({"title": "Hero text"}))
    refused("23514", upd, *o, "mock-tests", 1, json.dumps({"availability": "soon"}))
    refused("23514", upd, *o, "mock-tests", 1, json.dumps({"title": "x" * 61}))
    refused("PSU09", upd, *o, "mock-tests", 1, json.dumps({"image": str(uuid.uuid4())}))
    refused("PSU04", upd, *o, "blog", 1, json.dumps({"title": "x"}))
    refused("23514", f"INSERT INTO {SLOTS} (slot, sort_order) VALUES ('blog', 9)")
    refused("23505", f"INSERT INTO {SLOTS} (slot, sort_order) VALUES ('hero', 9)")
    img = str(uuid.uuid4())
    si = one("SELECT app_private.cms_set_homepage_image(%s, %s, %s, %s, %s, %s::jsonb)", *o, "mock-tests", 1,
             json.dumps({"imageId": img, "storageKey": f"prod/images/{img}.png", "contentType": "image/png",
                         "byteSize": 1000, "imageAlt": "Rehearsal artwork"}))
    assert si["version"] == 2 and si["imageId"] == img
    assert one("SELECT app_private.cms_public_image(%s)", img) == {"storageKey": f"prod/images/{img}.png",
                                                                    "contentType": "image/png"}
    refused("23514", f"UPDATE {SLOTS} SET image_alt = NULL WHERE slot = 'mock-tests'")
    rd = one(upd, *o, "mock-tests", 2, json.dumps({"image": None}))
    assert rd["version"] == 3 and rd["imageId"] is None and rd["imageAlt"] is None
    assert one("SELECT app_private.cms_public_image(%s)", img) is None
    assert one("SELECT count(*) FROM cms.audit WHERE target = 'homepage'") == 3
    c.rollback()
assert digests() == d1 and q("SELECT count(*) FROM cms.audit")[0][0] == audit0, "the behaviour transaction left a change"
print("   behaviour (rolled back): public {} untouched; owner list 5 slots in order; "
      f"{'non-owner 42501; ' if student else ''}stale nonce PSU01; edit v1->v2 + 1 'homepage' audit row; public shows "
      "only the override; stale version PSU09; hero text / bad availability / 61-char title 23514; image via text "
      "path PSU09; unknown slot PSU04; insert unknown slot 23514, duplicate 23505; image without alt 23514; set-image "
      "-> image public; restore-default -> image private, v3; copy unchanged afterwards")

# ---------------------------------------------------------------- rollback round trip
with psycopg.connect(dsn, autocommit=True) as c:
    c.execute(DOWN.read_text(encoding="utf-8"))
    c.execute(f"DELETE FROM {LEDGER} WHERE name = %s", (NEW,))
f2, d2, c2 = funcs(), digests(), cons()
assert f2 == f0, sorted(s for s in set(f0) | set(f2) if f0.get(s) != f2.get(s))
assert d2 == d0, sorted(t for t in set(d0) | set(d2) if d0.get(t) != d2.get(t))
expected_c2 = dict(c0, **{"cms.audit audit_target_check": c1["cms.audit audit_target_check"]})
assert c2 == expected_c2, sorted(k for k in set(c2) | set(expected_c2) if c2.get(k) != expected_c2.get(k))
assert access() == (u0, anon0), "rollback access differs from pre-0021"
print(f"   rollback: down.sql + ledger row removed -> all {len(f0)} function definitions = pre-0021; all {len(d0)} table "
      f"digests = pre-0021 ({SLOTS} dropped); constraints = pre-0021 except audit_target_check keeps 'homepage' "
      "(by design); access = pre-0021")
apply_with_tool()
assert funcs() == f1 and cons() == c1, "re-apply produced different definitions"
d3 = digests()
# slot ids are random uuids and the ledger row carries a new applied_at: those two compare by row count (the ledger's
# digests were already checked by apply_with_tool); every other table must be byte-identical to the first apply.
assert {t: v for t, v in d3.items() if t not in (SLOTS, LEDGER)} == {t: v for t, v in d1.items() if t not in (SLOTS, LEDGER)}
assert d3[SLOTS][0] == "5" and d3[LEDGER][0] == d1[LEDGER][0]
print("   re-apply with the real tool: plan pending exactly 0021 -> ledger 20/20; functions and constraints = first apply")
print("REHEARSAL PASS")
