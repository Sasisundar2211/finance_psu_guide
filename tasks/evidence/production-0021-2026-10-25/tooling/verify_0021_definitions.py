"""READ-ONLY post-APPLY check of the 0021 (D48) objects in production against the approved definitions.

    python verify_0021_definitions.py

One server-enforced READ ONLY transaction through the guarded neon_prod identity check of the 0021 release worktree.
Prints object names and verdicts only. Exit 0 only if:
  - cms.homepage_slots exists, owned by the migration role, RLS on, 0 policies, no privilege for PUBLIC / anonymous /
    authenticated / psu_worker, exactly the 5 fixed slots in order with every override NULL and version 1;
  - its constraints are exactly the reviewed set (slot CHECK, PK, id UNIQUE, image FK, hero_image_only, image_has_alt,
    the 4 column CHECKs) and cms.audit audit_target_check admits 'homepage';
  - the 6 homepage functions exist, pin search_path, have the reviewed SECURITY mode, and EXECUTE is granted to
    psu_worker for exactly the 4 intended ones and to PUBLIC / anonymous / authenticated for none;
  - cms_public_image keeps its contract (SECURITY DEFINER, pinned search_path, psu_worker only) and now also admits a
    homepage image; cms_public_homepage() returns {} (nothing overridden yet).
"""
import sys

sys.path.insert(0, r"D:/financepsuguide-0021-release/serverless/scripts")
import neon_prod  # noqa: E402

SLOTS = ["hero", "previous-papers", "study-material", "model-question-sets", "mock-tests"]
GRANTED = {"app_private.cms_homepage_list(uuid,uuid,uuid)",
           "app_private.cms_update_homepage(uuid,uuid,uuid,text,bigint,jsonb)",
           "app_private.cms_set_homepage_image(uuid,uuid,uuid,text,bigint,jsonb)",
           "app_private.cms_public_homepage()"}
HELPERS = {"app_private.cms_homepage_json(cms.homepage_slots)", "app_private.cms_lock_homepage(text,bigint)"}
ROLES = ("anonymous", "authenticated", "psu_worker")
PINNED = ["search_path=pg_catalog, pg_temp"]
fails = []


def check(ok, what):
    print(("PASS  " if ok else "FAIL  ") + what)
    if not ok:
        fails.append(what)


env = neon_prod.load_env()
neon_prod.identify(env)
with neon_prod.connect(env) as c:
    c.autocommit = False
    c.execute("SET TRANSACTION READ ONLY")
    one = lambda sql, *a: c.execute(sql, a).fetchone()

    owner, rls, policies = one("SELECT pg_get_userbyid(relowner) = current_user, relrowsecurity, "
                               "(SELECT count(*) FROM pg_policy WHERE polrelid = 'cms.homepage_slots'::regclass) "
                               "FROM pg_class WHERE oid = 'cms.homepage_slots'::regclass")
    check(owner and rls and policies == 0, f"cms.homepage_slots: owned by the migration role, RLS on, {policies} policies")
    privs = [r for r in ROLES if one("SELECT has_table_privilege(%s, 'cms.homepage_slots', "
                                     "'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')", r)[0]]
    public = one("SELECT count(*) FROM pg_class c, aclexplode(c.relacl) a "
                 "WHERE c.oid = 'cms.homepage_slots'::regclass AND a.grantee = 0")[0]
    check(not privs and public == 0, f"cms.homepage_slots: no table privilege for PUBLIC/{'/'.join(ROLES)} {privs or ''}")
    rows = c.execute("SELECT slot, title, subtitle, availability, image_id, image_alt, version FROM cms.homepage_slots "
                     "ORDER BY sort_order").fetchall()
    check([r[0] for r in rows] == SLOTS and all(r[1:6] == (None,) * 5 and r[6] == 1 for r in rows),
          f"cms.homepage_slots: {len(rows)} fixed slots in order, overrides NULL, version 1")

    # PostgreSQL 18 also records NOT NULL as pg_constraint rows (contype 'n'): counted separately.
    cons = dict(c.execute("SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint "
                          "WHERE conrelid = 'cms.homepage_slots'::regclass AND contype <> 'n'").fetchall())
    notnull = one("SELECT count(*) FROM pg_constraint WHERE conrelid = 'cms.homepage_slots'::regclass AND contype = 'n'")[0]
    named = {"hero_image_only", "image_has_alt", "homepage_slots_pkey", "homepage_slots_id_key",
             "homepage_slots_image_id_fkey"}
    checks = [k for k, v in cons.items() if v.startswith("CHECK") and k not in named]
    check(named <= set(cons) and len(checks) == 5 and len(cons) == len(named) + 5 and notnull == 5,
          f"cms.homepage_slots constraints: {len(cons)} (PK, id UNIQUE, image FK, hero_image_only, image_has_alt, "
          f"{len(checks)} column CHECKs) + {notnull} NOT NULL (slot, id, sort_order, version, updated_at)")
    check("ON DELETE RESTRICT" in cons.get("homepage_slots_image_id_fkey", ""), "image FK is ON DELETE RESTRICT")
    check("'homepage'" in one("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'cms.audit'::regclass "
                              "AND conname = 'audit_target_check'")[0], "cms.audit audit_target_check admits 'homepage'")

    for s in sorted(GRANTED | HELPERS | {"app_private.cms_public_image(uuid)"}):
        r = one("SELECT prosecdef, coalesce(proconfig, '{}'), pg_get_userbyid(proowner) = current_user, "
                "(SELECT count(*) FROM aclexplode(proacl) a WHERE a.grantee = 0) FROM pg_proc "
                "WHERE oid = to_regprocedure(%s)", s)
        if r is None:
            check(False, f"{s}: missing")
            continue
        secdef, cfg, owned, public = r
        execs = {x: one("SELECT has_function_privilege(%s, %s::regprocedure, 'EXECUTE')", x, s)[0] for x in ROLES}
        want_worker = s in GRANTED or s == "app_private.cms_public_image(uuid)"
        ok = (cfg == PINNED and owned and public == 0 and secdef == (s not in HELPERS)
              and execs == {"anonymous": False, "authenticated": False, "psu_worker": want_worker})
        check(ok, f"{s}: {'DEFINER' if secdef else 'INVOKER'}, search_path pinned={cfg == PINNED}, "
                  f"EXECUTE psu_worker={execs['psu_worker']} anonymous={execs['anonymous']} "
                  f"authenticated={execs['authenticated']} PUBLIC={bool(public)}")

    body = one("SELECT pg_get_functiondef('app_private.cms_public_image(uuid)'::regprocedure)")[0]
    check("cms.homepage_slots" in body and "thumbnail_image_id" in body,
          "cms_public_image serves course thumbnails and homepage-slot images")
    check(one("SELECT app_private.cms_public_homepage()")[0] == {}, "cms_public_homepage() = {} (no override yet)")
    c.rollback()

print("DEFINITIONS CHECK PASS" if not fails else f"DEFINITIONS CHECK FAIL ({len(fails)})")
sys.exit(1 if fails else 0)
