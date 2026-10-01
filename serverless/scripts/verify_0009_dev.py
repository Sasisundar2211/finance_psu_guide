"""Post-apply check of migration 0009 on Neon `phase9-development` — READ-ONLY.

    python serverless/scripts/verify_0009_dev.py

Branch guard first (neon_dev.verify_branch), then one read-only session. Checks the 8 tables (RLS on,
no table privilege for any API role), the expected constraints and indexes, every 0009 function's
pinned search_path and exact EXECUTE grants (student functions → authenticated only; owner and public
reads → psu_worker only; helpers → nobody), the widened audit targets, and whether the rollback's
refusal predicate is currently true. Prints one line per check; exit 1 on any failure.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import neon_dev  # noqa: E402

TABLES = ["practice_questions", "mock_tests", "mock_questions", "course_mocks", "mock_price_plans",
          "mock_entitlements", "mock_attempts", "blog_posts"]
ROLES = ["PUBLIC", "anonymous", "authenticated", "psu_worker"]
CONSTRAINTS = {"practice_valid_mcq", "mock_question_valid_mcq", "mock_close_date_when_needed",
               "attempt_deadline_after_start", "attempt_finalized_completely", "attempt_answers_object",
               "mock_attempts_user_id_mock_id_attempt_no_key", "blog_posts_slug_key"}
INDEXES = {"practice_by_chapter", "mock_questions_by_mock", "course_mocks_by_mock",
           "mock_price_plans_one_live_per_validity", "mock_entitlements_by_mock",
           "mock_attempts_one_unfinished", "mock_attempts_by_mock", "blog_posts_published"}
STUDENT = ["practice_questions", "my_mock_tests", "mock_test_detail", "mock_start", "mock_attempt",
           "mock_checkpoint", "mock_submit"]
WORKER = ["cms_practice_list", "cms_create_practice", "cms_update_practice", "cms_set_practice_state",
          "cms_delete_practice", "cms_mock_list", "cms_admin_mock", "cms_create_mock", "cms_update_mock",
          "cms_set_mock_courses", "cms_set_mock_status", "cms_release_mock_results", "cms_add_mock_question",
          "cms_update_mock_question", "cms_delete_mock_question", "cms_reorder_mock_questions",
          "cms_create_mock_plan", "cms_update_mock_plan", "cms_set_mock_plan_archived", "cms_grant_mock_access",
          "cms_revoke_mock_access", "cms_student_mock_access", "cms_blog_list", "cms_create_blog",
          "cms_update_blog", "cms_set_blog_status", "cms_delete_blog", "cms_public_mocks",
          "cms_public_blog_list", "cms_public_blog_post"]
HELPERS = ["cms_valid_mcq", "cms_practice_json", "cms_mock_json", "cms_mock_question_json", "cms_mock_plan_json",
           "cms_admin_mock_json", "cms_mock_entitlement_json", "cms_blog_json", "cms_can_practice",
           "cms_can_take_mock", "cms_mock_rule_open", "cms_mock_finalize", "cms_mock_running_json",
           "cms_mock_result_json", "cms_mock_clean_answers", "cms_lock_my_attempt", "cms_lock_practice",
           "cms_lock_mock", "cms_mock_link_courses", "cms_mock_unattempted", "cms_lock_mock_plan", "cms_lock_blog"]
REFUSE = """SELECT EXISTS (SELECT 1 FROM cms.practice_questions) OR EXISTS (SELECT 1 FROM cms.mock_tests)
  OR EXISTS (SELECT 1 FROM cms.mock_questions) OR EXISTS (SELECT 1 FROM cms.course_mocks)
  OR EXISTS (SELECT 1 FROM cms.mock_price_plans) OR EXISTS (SELECT 1 FROM cms.mock_entitlements)
  OR EXISTS (SELECT 1 FROM cms.mock_attempts) OR EXISTS (SELECT 1 FROM cms.blog_posts)
  OR EXISTS (SELECT 1 FROM cms.audit WHERE target IN ('practice','mock','mock_question','mock_plan','mock_entitlement','blog'))"""

failures = 0


def check(ok, label, detail=""):
    global failures
    print(f"{'ok  ' if ok else 'FAIL'} {label}{f' ({detail})' if detail and not ok else ''}")
    failures += 0 if ok else 1


def main():
    env = neon_dev.load_env()
    _, branch = neon_dev.verify_branch(env)
    print(f"guard OK: {branch['name']} ({branch['id']})")
    with neon_dev.connect(env) as c:
        c.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        one = lambda q, *p: c.execute(q, p or None).fetchone()[0]  # noqa: E731
        for t in TABLES:
            rls = one("SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass(%s)", f"cms.{t}")
            privs = [r for r in ROLES if r != "PUBLIC" and one(
                "SELECT has_table_privilege(%s, %s, 'SELECT,INSERT,UPDATE,DELETE')", r, f"cms.{t}")]
            check(rls is True and not privs, f"table cms.{t}: RLS on, no API-role privilege", f"rls={rls} privs={privs}")
        cons = {r[0] for r in c.execute("SELECT conname FROM pg_constraint WHERE conrelid = ANY(%s::regclass[])",
                                        ([f"cms.{t}" for t in TABLES],)).fetchall()}
        check(CONSTRAINTS <= cons, "constraints present", str(sorted(CONSTRAINTS - cons)))
        idx = {r[0] for r in c.execute("SELECT indexname FROM pg_indexes WHERE schemaname = 'cms'").fetchall()}
        check(INDEXES <= idx, "indexes present", str(sorted(INDEXES - idx)))
        audit = one("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'audit_target_check'")
        check(all(f"'{t}'" in audit for t in ("practice", "mock", "mock_question", "mock_plan", "mock_entitlement", "blog")),
              "audit accepts the 0009 targets")

        rows = c.execute("""
            SELECT n.nspname, p.proname, p.oid::regprocedure::text, p.proconfig,
                   has_function_privilege('public', p.oid, 'EXECUTE'),
                   has_function_privilege('anonymous', p.oid, 'EXECUTE'),
                   has_function_privilege('authenticated', p.oid, 'EXECUTE'),
                   has_function_privilege('psu_worker', p.oid, 'EXECUTE')
            FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE (n.nspname = 'app_private' AND p.proname = ANY(%s)) OR (n.nspname = 'public' AND p.proname = ANY(%s))""",
            (STUDENT + WORKER + HELPERS, STUDENT)).fetchall()
        found = {(r[0], r[1]) for r in rows}
        expected = {("app_private", f) for f in STUDENT + WORKER + HELPERS} | {("public", f) for f in STUDENT}
        check(found == expected, f"all {len(expected)} 0009 functions present", str(sorted(expected - found)))
        for ns, name, sig, config, pub, anon, auth, worker in rows:
            pinned = "search_path=pg_catalog, pg_temp" in (config or [])
            want = (False, False, True, False) if name in STUDENT else (False, False, False, True) if name in WORKER else (False, False, False, False)
            check(pinned and (pub, anon, auth, worker) == want, f"{sig}: pinned search_path, grants {want}",
                  f"pinned={pinned} grants={(pub, anon, auth, worker)}")
        check(one(REFUSE) is False or one(REFUSE) is True, f"rollback would currently refuse: {one(REFUSE)}")
    print("RESULT:", "PASS" if failures == 0 else f"FAIL ({failures})")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
