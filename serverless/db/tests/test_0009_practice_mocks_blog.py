"""SQL tests for migration 0009 — practice MCQs, mock tests, blog (P2a/P2b).

REQ-CMS-05/06/07/08, REQ-COURSE-05, REQ-MOCK-01/02/04/05, REQ-DASH-03, REQ-WEB-05;
DECISIONS.md D21 (snapshot checkpoints, lock-first, server deadline), D23 (practice keys may
reach entitled students; formal mock keys never reach an unfinished attempt), D25.2 item 4
(per-test rules), D22.1 (public catalogue reads), D28 (no attempt deletion).

Same harness as test_0008_cms_content.py: throwaway local PG 18, every migrations/*.sql applied
by a non-superuser owner. Owner/public functions are called as `psu_worker` (Pages Functions);
student functions through the Data API emulation (`as_api`: role authenticated + JWT claims +
x-psu-session header), exactly as the browser calls them.
"""
import json
import threading
import unittest
import uuid
from pathlib import Path

import psycopg

from rollback_support import rewind, unwind
from test_0008_cms_content import C0Case
from test_profiles_session import OWNER, OWNER_PW, _dsn

DB = Path(__file__).resolve().parent.parent
UP = DB / "migrations" / "0009_practice_mocks_blog.sql"
DOWN = DB / "rollback" / "0009_practice_mocks_blog.down.sql"

RULES = {"title": "AAI JE Finance Mock 1", "description": "Full-length paper", "classification": "exam-wise",
         "durationMinutes": 30, "marksCorrect": 2, "negativeMarks": 0.5, "unansweredMarks": 0,
         "maxAttempts": 2, "resultVisibility": "on_submit", "solutionVisibility": "on_submit", "closeAt": None}


def q(stem, correct=1, n=4, explanation="Because."):
    return {"stem": stem, "options": [f"{stem} option {i}" for i in range(n)], "correctIndex": correct,
            "explanation": explanation}


class LearnCase(C0Case):
    # ---- student calls through the Data API (the browser's PSU.rpc path)
    def api(self, student, fn, **args):
        names = ", ".join(f"{k} => %s" for k in args)
        rows = self.as_api(student[0], student[2], f"SELECT public.{fn}({names})", list(args.values()))
        return rows[0][0]

    def api_err(self, student, fn, **args):
        with self.assertRaises(psycopg.Error) as ctx:
            self.api(student, fn, **args)
        return ctx.exception.sqlstate, ctx.exception.diag.message_primary

    # ---- owner fixtures
    def practice(self, chapter, stem="What is goodwill?", publish=True, **over):
        p = {"chapterId": chapter["id"], **q(stem), **over}
        x = self.w("cms_create_practice", json.dumps(p))
        if publish:
            x = self.w("cms_set_practice_state", x["id"], x["version"], "published")
        return x

    def mock(self, n_questions=3, publish=True, courses=(), **rules):
        m = self.w("cms_create_mock", json.dumps({**RULES, **rules, "courseIds": [c["id"] for c in courses]}))
        for i in range(n_questions):
            self.w("cms_add_mock_question", m["id"], json.dumps(q(f"Q{i + 1}", correct=i % 4)))
        m = self.w("cms_admin_mock", m["id"])
        if publish:
            m = self.w("cms_set_mock_status", m["id"], m["version"], "published")
        return m

    def grant_mock(self, student, mock, expires=None, reason="Scholarship"):
        return self.w("cms_grant_mock_access", student[0], mock["id"], expires, reason)

    def expire(self, attempt_id):
        """Move a running attempt's deadline into the past (the server clock decides)."""
        with self.connect() as c:
            c.execute("UPDATE cms.mock_attempts SET deadline_at = clock_timestamp() - interval '1 second', "
                      "started_at = clock_timestamp() - interval '31 minutes' WHERE id = %s", (attempt_id,))


# =============================================================================================
# A. Practice MCQs
# =============================================================================================
class PracticeOwnerTests(LearnCase):
    def test_create_edit_publish_list_with_key_for_owner(self):
        _, _, ch = self.outline()
        x = self.practice(ch, publish=False)
        self.assertEqual((x["state"], x["correctIndex"], len(x["options"])), ("draft", 1, 4))
        x = self.w("cms_update_practice", x["id"], x["version"], json.dumps(
            {"stem": "What is goodwill? (edited)", "options": ["a", "b", "c"], "correctIndex": 2, "explanation": "C."}))
        self.assertEqual((x["stem"], x["correctIndex"], x["explanation"], x["version"]),
                         ("What is goodwill? (edited)", 2, "C.", 2))
        self.assertEqual(self.err("cms_update_practice", x["id"], 1, json.dumps({"stem": "zzz"})), ("PSU09", "CONFLICT"))
        x = self.w("cms_set_practice_state", x["id"], x["version"], "published")
        rows = self.w("cms_practice_list", ch["id"])
        self.assertEqual([(r["id"], r["state"], r["correctIndex"]) for r in rows], [(x["id"], "published", 2)])

    def test_validation_options_and_correct_index(self):
        _, _, ch = self.outline()
        for bad in ({"options": ["only one"], "correctIndex": 0},
                    {"options": [f"o{i}" for i in range(7)], "correctIndex": 0},
                    {"options": ["a", ""], "correctIndex": 0},
                    {"options": ["a", "b"], "correctIndex": 2},
                    {"explanation": ""}, {"stem": "ab"}):
            p = {"chapterId": ch["id"], **q("Valid stem"), **bad}
            self.assertIn(self.err("cms_create_practice", json.dumps(p))[0], ("23514", "PSU09", "22P02"), bad)

    def test_delete_draft_but_archive_once_published(self):
        _, _, ch = self.outline()
        d = self.practice(ch, "Draft only", publish=False)
        self.w("cms_delete_practice", d["id"], d["version"])
        self.assertEqual(self.row("SELECT count(*) FROM cms.practice_questions WHERE id=%s", d["id"])[0], 0)
        p = self.practice(ch, "Published once")
        p = self.w("cms_set_practice_state", p["id"], p["version"], "draft")
        self.assertEqual(self.err("cms_delete_practice", p["id"], p["version"]), ("PSU09", "ARCHIVE_INSTEAD"))
        p = self.w("cms_set_practice_state", p["id"], p["version"], "archived")
        self.assertEqual(p["state"], "archived")

    def test_student_cannot_author_practice(self):
        _, _, ch = self.outline()
        student = self.login()
        self.assertEqual(self.err("cms_create_practice", json.dumps({"chapterId": ch["id"], **q("Stem x")}), who=student)[0], "42501")
        self.assertEqual(self.err("cms_practice_list", ch["id"], who=student)[0], "42501")


class PracticeStudentTests(LearnCase):
    def test_entitled_student_gets_published_questions_with_feedback_payload(self):
        course, _, ch = self.outline()
        pub = self.practice(ch, "Published Q")
        self.practice(ch, "Draft Q", publish=False)
        arch = self.practice(ch, "Archived Q")
        self.w("cms_set_practice_state", arch["id"], arch["version"], "archived")
        student = self.login()
        self.grant(student, course)
        out = self.api(student, "practice_questions", p_chapter=ch["id"])
        self.assertEqual(out["chapter"]["id"], ch["id"])
        self.assertEqual([x["stem"] for x in out["questions"]], ["Published Q"])
        # D23: practice may carry its key + explanation (immediate feedback is client-side).
        self.assertEqual((out["questions"][0]["correctIndex"], out["questions"][0]["explanation"]), (1, "Because."))
        self.assertEqual(out["questions"][0]["id"], pub["id"])

    def test_not_entitled_expired_revoked_or_signed_out_is_refused(self):
        course, _, ch = self.outline()
        self.practice(ch)
        stranger = self.login()
        self.assertEqual(self.api_err(stranger, "practice_questions", p_chapter=ch["id"])[0], "42501")
        expired = self.login()
        self.grant(expired, course)
        with self.connect() as c:
            c.execute("UPDATE cms.entitlements SET expires_at = now() - interval '1 day' WHERE user_id=%s", (expired[0],))
        self.assertEqual(self.api_err(expired, "practice_questions", p_chapter=ch["id"])[0], "42501")
        with self.assertRaises(psycopg.Error) as ctx:  # no login at all
            self.as_api(None, None, "SELECT public.practice_questions(p_chapter => %s)", [ch["id"]])
        self.assertIn(ctx.exception.sqlstate, ("28000", "42501"))

    def test_archived_chapter_and_displaced_session_are_refused(self):
        course, _, ch = self.outline()
        self.practice(ch)
        student = self.login()
        self.grant(student, course)
        u, s2 = student[0], self.make_session(student[0])
        self.assertEqual(self.claim(u, s2)[0], "ok")
        self.assertEqual(self.api_err(student, "practice_questions", p_chapter=ch["id"])[0], "PSU01")
        fresh = self.login()
        self.grant(fresh, course)
        self.w("cms_set_node_archived", "chapter", ch["id"], True)
        self.assertEqual(self.api_err(fresh, "practice_questions", p_chapter=ch["id"])[0], "PSU04")

    def test_mock_questions_never_appear_in_practice(self):
        course, _, ch = self.outline()
        self.practice(ch, "Practice only")
        self.mock(courses=[course])
        student = self.login()
        self.grant(student, course)
        stems = [x["stem"] for x in self.api(student, "practice_questions", p_chapter=ch["id"])["questions"]]
        self.assertEqual(stems, ["Practice only"])


# =============================================================================================
# B. Mock tests — owner
# =============================================================================================
class MockOwnerTests(LearnCase):
    def test_create_with_all_rules_and_course_links(self):
        course = self.course(publish=True)
        m = self.mock(publish=False, courses=[course])
        self.assertEqual((m["title"], m["classification"], m["durationMinutes"], m["marksCorrect"], m["negativeMarks"],
                          m["unansweredMarks"], m["maxAttempts"], m["resultVisibility"], m["solutionVisibility"], m["status"]),
                         ("AAI JE Finance Mock 1", "exam-wise", 30, 2, 0.5, 0, 2, "on_submit", "on_submit", "draft"))
        self.assertEqual(m["courseIds"], [course["id"]])
        self.assertEqual([x["stem"] for x in m["questions"]], ["Q1", "Q2", "Q3"])
        self.assertIn("correctIndex", m["questions"][0], "the owner sees the key")
        m = self.w("cms_update_mock", m["id"], m["version"], json.dumps({"durationMinutes": 45, "maxAttempts": None,
                                                                          "description": "Edited"}))
        self.assertEqual((m["durationMinutes"], m["maxAttempts"], m["description"]), (45, None, "Edited"))

    def test_rule_validation(self):
        for bad in ({"durationMinutes": 0}, {"durationMinutes": 601}, {"marksCorrect": 0}, {"negativeMarks": -1},
                    {"maxAttempts": 0}, {"classification": "random"}, {"resultVisibility": "sometimes"},
                    {"solutionVisibility": "after_close", "closeAt": None}, {"title": ""}):
            self.assertIn(self.err("cms_create_mock", json.dumps({**RULES, **bad, "courseIds": []}))[0],
                          ("23514", "PSU09", "22P02", "23502"), bad)

    def test_publish_needs_questions_and_questions_reorder(self):
        m = self.mock(n_questions=0, publish=False)
        self.assertEqual(self.err("cms_set_mock_status", m["id"], m["version"], "published"), ("PSU09", "NO_QUESTIONS"))
        a = self.w("cms_add_mock_question", m["id"], json.dumps(q("A")))
        b = self.w("cms_add_mock_question", m["id"], json.dumps(q("B")))
        self.w("cms_reorder_mock_questions", m["id"], json.dumps([b["id"], a["id"]]))
        m = self.w("cms_admin_mock", m["id"])
        self.assertEqual([x["stem"] for x in m["questions"]], ["B", "A"])
        m = self.w("cms_set_mock_status", m["id"], m["version"], "published")
        self.assertEqual(m["status"], "published")

    def test_course_links_replace_and_price_plans(self):
        c1, c2 = self.course("C1", publish=True), self.course("C2", publish=True)
        m = self.mock(courses=[c1])
        self.w("cms_set_mock_courses", m["id"], json.dumps([c2["id"]]))
        self.assertEqual(self.w("cms_admin_mock", m["id"])["courseIds"], [c2["id"]])
        p = self.w("cms_create_mock_plan", m["id"], json.dumps({"validityDays": 90, "pricePaise": 19900, "onSale": True}))
        self.assertEqual((p["validityDays"], p["pricePaise"], p["onSale"]), (90, 19900, True))
        self.assertEqual(self.err("cms_create_mock_plan", m["id"], json.dumps({"validityDays": 90, "pricePaise": 100}))[0], "23505")
        p = self.w("cms_update_mock_plan", p["id"], p["version"], json.dumps({"pricePaise": 24900}))
        self.assertEqual(p["pricePaise"], 24900)
        p = self.w("cms_set_mock_plan_archived", p["id"], p["version"], True)
        self.assertEqual((p["onSale"], p["archivedAt"] is not None), (False, True))
        self.assertEqual(self.err("cms_create_mock_plan", m["id"], json.dumps({"validityDays": 30, "pricePaise": 50}))[0], "23514")

    def test_questions_locked_once_attempts_exist_except_wording(self):
        m = self.mock()
        student = self.login()
        self.grant_mock(student, m)
        self.api(student, "mock_start", p_mock=m["id"])
        qid = self.w("cms_admin_mock", m["id"])["questions"][0]["id"]
        self.assertEqual(self.err("cms_add_mock_question", m["id"], json.dumps(q("New"))), ("PSU09", "MOCK_HAS_ATTEMPTS"))
        self.assertEqual(self.err("cms_delete_mock_question", qid), ("PSU09", "MOCK_HAS_ATTEMPTS"))
        self.assertEqual(self.err("cms_update_mock_question", qid, json.dumps({"correctIndex": 3})), ("PSU09", "MOCK_HAS_ATTEMPTS"))
        x = self.w("cms_update_mock_question", qid, json.dumps({"stem": "Q1 (typo fixed)", "explanation": "Better."}))
        self.assertEqual(x["stem"], "Q1 (typo fixed)")

    def test_student_cannot_manage_mocks_or_read_owner_view(self):
        m = self.mock()
        student = self.login()
        for fn, args in (("cms_admin_mock", (m["id"],)), ("cms_mock_list", ()),
                         ("cms_set_mock_status", (m["id"], m["version"], "draft")),
                         ("cms_add_mock_question", (m["id"], json.dumps(q("x")))),
                         ("cms_grant_mock_access", (student[0], m["id"], None, "self-grant"))):
            self.assertEqual(self.err(fn, *args, who=student)[0], "42501", fn)


# =============================================================================================
# B. Mock tests — student
# =============================================================================================
class MockAccessTests(LearnCase):
    def test_access_by_standalone_grant_or_course_link_only_when_published(self):
        course = self.course(publish=True)
        linked = self.mock(courses=[course])
        standalone = self.mock()
        draft = self.mock(publish=False, courses=[course])
        s = self.login()
        self.assertEqual(self.api(s, "my_mock_tests"), [])
        self.assertEqual(self.api_err(s, "mock_start", p_mock=standalone["id"])[0], "42501")
        self.grant(s, course)
        self.grant_mock(s, standalone)
        ids = {x["id"] for x in self.api(s, "my_mock_tests")}
        self.assertEqual(ids, {linked["id"], standalone["id"]}, "the unpublished linked mock is not listed")
        self.assertEqual(self.api_err(s, "mock_start", p_mock=draft["id"])[0], "42501")
        d = self.api(s, "mock_test_detail", p_mock=standalone["id"])
        self.assertEqual((d["access"], d["attemptsUsed"], d["questionCount"]), (True, 0, 3))
        self.assertNotIn("questions", d)

    def test_revoked_or_expired_mock_grant_removes_access(self):
        m = self.mock()
        s = self.login()
        self.grant_mock(s, m)
        self.w("cms_revoke_mock_access", s[0], m["id"], "Refund")
        self.assertEqual(self.api_err(s, "mock_start", p_mock=m["id"])[0], "42501")
        t = self.login()
        self.grant_mock(t, m)
        with self.connect() as c:
            c.execute("UPDATE cms.mock_entitlements SET expires_at = now() - interval '1 minute' WHERE user_id=%s", (t[0],))
        self.assertEqual(self.api_err(t, "mock_start", p_mock=m["id"])[0], "42501")

    def test_owner_sees_mock_grants_per_student(self):
        m = self.mock()
        s = self.login()
        self.grant_mock(s, m, reason="Topper")
        rows = self.w("cms_student_mock_access", s[0])
        self.assertEqual([(r["mockId"], r["source"], r["reason"], r["active"]) for r in rows],
                         [(m["id"], "owner-grant", "Topper", True)])


class MockAttemptTests(LearnCase):
    def setUp(self):
        super().setUp()
        self.m = self.mock()
        self.s = self.login()
        self.grant_mock(self.s, self.m)

    def start(self):
        return self.api(self.s, "mock_start", p_mock=self.m["id"])

    def answers(self, *picks):
        qs = self.w("cms_admin_mock", self.m["id"])["questions"]
        return {qq["id"]: p for qq, p in zip(qs, picks)}

    def test_start_returns_questions_without_key_and_resume_returns_same_attempt(self):
        a = self.start()
        self.assertEqual((a["status"], len(a["questions"]), a["durationMinutes"]), ("running", 3, 30))
        blob = json.dumps(a)
        for leak in ("correctIndex", "correct_index", "explanation", "Because."):
            self.assertNotIn(leak, blob, leak)
        self.assertGreater(a["remainingSeconds"], 0)
        again = self.start()
        self.assertEqual(again["attemptId"], a["attemptId"], "one unfinished attempt per test")
        self.assertEqual(self.api(self.s, "mock_attempt", p_attempt=a["attemptId"])["attemptId"], a["attemptId"])

    def test_checkpoint_saves_snapshot_and_ignores_older_sequence(self):
        a = self.start()
        ans = self.answers(0, 1, None)
        r = self.api(self.s, "mock_checkpoint", p_attempt=a["attemptId"], p_seq=2, p_answers=json.dumps(ans))
        self.assertEqual((r["status"], r["seq"]), ("saved", 2))
        old = self.answers(3, 3, 3)
        r = self.api(self.s, "mock_checkpoint", p_attempt=a["attemptId"], p_seq=1, p_answers=json.dumps(old))
        self.assertEqual((r["status"], r["seq"]), ("stale", 2))
        resumed = self.api(self.s, "mock_attempt", p_attempt=a["attemptId"])
        self.assertEqual(resumed["answers"], {k: v for k, v in ans.items() if v is not None})

    def test_checkpoint_rejects_foreign_questions_and_bad_options(self):
        a = self.start()
        other = self.mock()
        foreign = self.w("cms_admin_mock", other["id"])["questions"][0]["id"]
        for bad in ({foreign: 0}, {str(uuid.uuid4()): 0},
                    dict.fromkeys(self.answers(0), 4), dict.fromkeys(self.answers(0), "1")):
            self.assertEqual(self.api_err(self.s, "mock_checkpoint", p_attempt=a["attemptId"], p_seq=5,
                                          p_answers=json.dumps(bad))[0], "PSU09", bad)

    def test_submit_scores_with_per_test_rules_and_is_idempotent(self):
        a = self.start()
        qs = self.w("cms_admin_mock", self.m["id"])["questions"]  # correct = 0, 1, 2
        final = {qs[0]["id"]: 0, qs[1]["id"]: 3}                   # 1 right, 1 wrong, 1 unanswered
        r = self.api(self.s, "mock_submit", p_attempt=a["attemptId"], p_seq=1, p_answers=json.dumps(final))
        self.assertEqual((r["status"], r["correct"], r["wrong"], r["unanswered"], r["score"], r["maxScore"]),
                         ("submitted", 1, 1, 1, 1.5, 6))
        again = self.api(self.s, "mock_submit", p_attempt=a["attemptId"], p_seq=9,
                         p_answers=json.dumps({qq["id"]: qq["correctIndex"] for qq in qs}))
        self.assertEqual((again["score"], again["correct"]), (1.5, 1), "never re-scored")
        r = self.api(self.s, "mock_checkpoint", p_attempt=a["attemptId"], p_seq=10, p_answers=json.dumps({}))
        self.assertEqual(r["status"], "finalized")

    def test_deadline_is_server_authoritative(self):
        a = self.start()
        qs = self.w("cms_admin_mock", self.m["id"])["questions"]
        self.api(self.s, "mock_checkpoint", p_attempt=a["attemptId"], p_seq=1, p_answers=json.dumps({qs[0]["id"]: 0}))
        self.expire(a["attemptId"])
        # A late checkpoint is refused, and the attempt is finalized from what was stored in time.
        r = self.api(self.s, "mock_checkpoint", p_attempt=a["attemptId"], p_seq=2,
                     p_answers=json.dumps({qq["id"]: qq["correctIndex"] for qq in qs}))
        self.assertEqual((r["status"], r["correct"]), ("deadline_passed", 1))
        self.assertEqual(self.row("SELECT finalized_by FROM cms.mock_attempts WHERE id=%s", a["attemptId"])[0], "deadline")

    def test_late_submit_ignores_its_snapshot(self):
        a = self.start()
        qs = self.w("cms_admin_mock", self.m["id"])["questions"]
        self.expire(a["attemptId"])
        r = self.api(self.s, "mock_submit", p_attempt=a["attemptId"], p_seq=1,
                     p_answers=json.dumps({qq["id"]: qq["correctIndex"] for qq in qs}))
        self.assertEqual((r["correct"], r["unanswered"], r["score"]), (0, 3, 0))

    def test_attempt_limit_and_expired_unfinished_attempt_is_finalized_on_start(self):
        a = self.start()
        self.expire(a["attemptId"])
        b = self.start()  # the expired one is finalized at its deadline, a second attempt opens (limit 2)
        self.assertNotEqual(b["attemptId"], a["attemptId"])
        self.assertEqual(self.row("SELECT submitted_at IS NOT NULL FROM cms.mock_attempts WHERE id=%s", a["attemptId"])[0], True)
        self.api(self.s, "mock_submit", p_attempt=b["attemptId"], p_seq=1, p_answers=json.dumps({}))
        self.assertEqual(self.api_err(self.s, "mock_start", p_mock=self.m["id"]), ("PSU09", "ATTEMPT_LIMIT"))
        d = self.api(self.s, "mock_test_detail", p_mock=self.m["id"])
        self.assertEqual((d["attemptsUsed"], d["maxAttempts"], len(d["attempts"])), (2, 2, 2))

    def test_another_students_attempt_is_indistinguishable_from_unknown(self):
        a = self.start()
        other = self.login()
        self.grant_mock(other, self.m)
        for fn, extra in (("mock_attempt", {}), ("mock_checkpoint", {"p_seq": 1, "p_answers": "{}"}),
                          ("mock_submit", {"p_seq": 1, "p_answers": "{}"})):
            mine = self.api_err(other, fn, p_attempt=a["attemptId"], **extra)
            unknown = self.api_err(other, fn, p_attempt=str(uuid.uuid4()), **extra)
            self.assertEqual(mine, unknown, fn)
            self.assertEqual(mine[0], "42501", fn)

    def test_parallel_submits_score_exactly_once(self):
        a = self.start()
        results, barrier = [], threading.Barrier(4)

        def go():
            barrier.wait()
            results.append(self.api(self.s, "mock_submit", p_attempt=a["attemptId"], p_seq=1, p_answers="{}"))
        threads = [threading.Thread(target=go) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(len({r["submittedAt"] for r in results}), 1)
        self.assertEqual(self.row("SELECT count(*) FROM cms.mock_attempts WHERE id=%s AND submitted_at IS NOT NULL",
                                  a["attemptId"])[0], 1)

    def test_parallel_starts_open_one_attempt(self):
        results, barrier = [], threading.Barrier(4)

        def go():
            barrier.wait()
            results.append(self.start()["attemptId"])
        threads = [threading.Thread(target=go) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(len(set(results)), 1)


class MockVisibilityTests(LearnCase):
    def submitted(self, **rules):
        m = self.mock(**rules)
        s = self.login()
        self.grant_mock(s, m)
        a = self.api(s, "mock_start", p_mock=m["id"])
        self.api(s, "mock_submit", p_attempt=a["attemptId"], p_seq=1, p_answers="{}")
        return m, s, a

    def test_on_submit_shows_score_and_solutions(self):
        _, s, a = self.submitted()
        r = self.api(s, "mock_attempt", p_attempt=a["attemptId"])
        self.assertEqual((r["status"], r["resultVisible"], r["solutionsVisible"]), ("submitted", True, True))
        self.assertEqual([x["correctIndex"] for x in r["review"]], [0, 1, 2])
        self.assertEqual(r["review"][0]["explanation"], "Because.")

    def test_owner_release_hides_result_until_released(self):
        m, s, a = self.submitted(resultVisibility="owner_release", solutionVisibility="never")
        r = self.api(s, "mock_attempt", p_attempt=a["attemptId"])
        self.assertEqual((r["resultVisible"], r.get("score"), r.get("review")), (False, None, None))
        self.assertNotIn("correctIndex", json.dumps(r))
        m = self.w("cms_admin_mock", m["id"])
        self.w("cms_release_mock_results", m["id"], m["version"])
        r = self.api(s, "mock_attempt", p_attempt=a["attemptId"])
        self.assertEqual((r["resultVisible"], r["solutionsVisible"], r["score"]), (True, False, 0))
        self.assertNotIn("correctIndex", json.dumps(r), "solutions stay hidden ('never')")

    def test_after_close_waits_for_the_close_date(self):
        _, s, a = self.submitted(resultVisibility="after_close", solutionVisibility="after_close",
                                 closeAt="2099-01-01T00:00:00Z")
        r = self.api(s, "mock_attempt", p_attempt=a["attemptId"])
        self.assertEqual((r["resultVisible"], r["solutionsVisible"]), (False, False))
        self.assertNotIn("correctIndex", json.dumps(r))

    def test_public_catalogue_has_no_questions_or_keys(self):
        course = self.course("Visible course", publish=True)
        m = self.mock(courses=[course])
        self.w("cms_create_mock_plan", m["id"], json.dumps({"validityDays": 30, "pricePaise": 9900, "onSale": True}))
        hidden = self.mock(publish=False)
        cat = self.worker("cms_public_mocks")  # the class shares one database: look at this test's mocks
        ids = [x["id"] for x in cat["mocks"]]
        self.assertIn(m["id"], ids)
        self.assertNotIn(hidden["id"], ids, "an unpublished mock is never listed")
        entry = next(x for x in cat["mocks"] if x["id"] == m["id"])
        self.assertEqual((entry["questionCount"], entry["durationMinutes"], entry["plans"][0]["pricePaise"]), (3, 30, 9900))
        self.assertEqual([c["title"] for c in entry["courses"]], ["Visible course"])
        blob = json.dumps(cat)
        for leak in ("correctIndex", "stem", "Q1", "Because.", "explanation"):
            self.assertNotIn(leak, blob, leak)


# =============================================================================================
# C. Blog
# =============================================================================================
class BlogTests(LearnCase):
    def test_create_edit_publish_unpublish_and_public_reads(self):
        p = self.w("cms_create_blog", json.dumps({"title": "AAI 2026 pattern", "slug": "aai-2026-pattern",
                                                  "excerpt": "What changed", "body": "Para one.\n\nPara two."}))
        self.assertEqual((p["status"], p["slug"]), ("draft", "aai-2026-pattern"))
        self.assertEqual(self.worker("cms_public_blog_list"), [])
        self.assertIsNone(self.worker("cms_public_blog_post", "aai-2026-pattern"))
        p = self.w("cms_update_blog", p["id"], p["version"], json.dumps({"title": "AAI 2026 exam pattern"}))
        p = self.w("cms_set_blog_status", p["id"], p["version"], "published")
        listed = self.worker("cms_public_blog_list")
        self.assertEqual([(x["slug"], x["title"]) for x in listed], [("aai-2026-pattern", "AAI 2026 exam pattern")])
        self.assertNotIn("body", listed[0])
        post = self.worker("cms_public_blog_post", "aai-2026-pattern")
        self.assertEqual(post["body"], "Para one.\n\nPara two.")
        p = self.w("cms_set_blog_status", p["id"], p["version"], "draft")
        self.assertIsNone(self.worker("cms_public_blog_post", "aai-2026-pattern"))
        self.assertEqual(self.err("cms_delete_blog", p["id"], p["version"]), ("PSU09", "ARCHIVE_INSTEAD"))

    def test_slug_rules_and_uniqueness(self):
        self.w("cms_create_blog", json.dumps({"title": "One", "slug": "same-slug", "body": "x"}))
        self.assertEqual(self.err("cms_create_blog", json.dumps({"title": "Two", "slug": "same-slug", "body": "y"}))[0], "23505")
        for bad in ("Has Space", "UPPER", "-lead", "a" * 81, "x/../y"):
            self.assertIn(self.err("cms_create_blog", json.dumps({"title": "T", "slug": bad, "body": "z"}))[0],
                          ("23514", "PSU09"), bad)

    def test_student_cannot_author_blog(self):
        student = self.login()
        self.assertEqual(self.err("cms_create_blog", json.dumps({"title": "T", "slug": "t", "body": "b"}), who=student)[0], "42501")


# =============================================================================================
# E. Security / privileges
# =============================================================================================
class PrivilegeTests(LearnCase):
    def test_new_tables_are_not_reachable_by_api_or_worker_roles(self):
        owner = self.owner
        for t in ("practice_questions", "mock_tests", "mock_questions", "mock_attempts", "mock_entitlements",
                  "mock_price_plans", "course_mocks", "blog_posts"):
            with self.assertRaises(psycopg.errors.InsufficientPrivilege, msg=t):
                self.as_api(owner[0], owner[2], f"SELECT * FROM cms.{t}")
            with self.connect() as c, c.transaction():
                c.execute("SET LOCAL ROLE psu_worker")
                with self.assertRaises(psycopg.errors.InsufficientPrivilege, msg=t):
                    c.execute(f"SELECT * FROM cms.{t}")

    def test_owner_functions_not_callable_from_data_api_and_student_functions_not_by_anonymous(self):
        owner = self.owner
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.as_api(owner[0], owner[2], "SELECT app_private.cms_mock_list(NULL, NULL, NULL)")
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.as_api(None, None, "SELECT public.my_mock_tests()", role="anonymous")

    def test_every_new_definer_function_pins_search_path_and_is_not_public(self):
        with self.connect() as c:
            rows = c.execute("""
                SELECT p.oid::regprocedure::text, p.proconfig, has_function_privilege('public', p.oid, 'EXECUTE')
                FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                WHERE n.nspname IN ('app_private', 'public')
                  AND (p.proname ~ '^(cms_(practice|create_practice|update_practice|set_practice|delete_practice|mock|admin_mock|create_mock|update_mock|set_mock|add_mock|delete_mock|reorder_mock|release_mock|grant_mock|revoke_mock|student_mock|blog|create_blog|update_blog|set_blog|delete_blog|public_mocks|public_blog))'
                       OR p.proname IN ('practice_questions', 'my_mock_tests', 'mock_test_detail', 'mock_start',
                                        'mock_attempt', 'mock_checkpoint', 'mock_submit'))""").fetchall()
        self.assertGreaterEqual(len(rows), 30)
        for name, config, public in rows:
            self.assertIn("search_path=pg_catalog, pg_temp", config or [], name)
            self.assertFalse(public, f"{name} is executable by PUBLIC")

    def test_attempt_rows_cannot_be_deleted_by_definer_paths_and_survive_mock_archive(self):
        m = self.mock()
        s = self.login()
        self.grant_mock(s, m)
        a = self.api(s, "mock_start", p_mock=m["id"])
        m = self.w("cms_admin_mock", m["id"])
        self.w("cms_set_mock_status", m["id"], m["version"], "archived")
        self.assertEqual(self.row("SELECT count(*) FROM cms.mock_attempts WHERE id=%s", a["attemptId"])[0], 1)
        with self.connect() as c:
            with self.assertRaises((psycopg.errors.RestrictViolation, psycopg.errors.ForeignKeyViolation)):
                c.execute("DELETE FROM cms.mock_tests WHERE id=%s", (m["id"],))
        rule = self.row("SELECT confdeltype FROM pg_constraint WHERE conrelid = 'cms.mock_attempts'::regclass "
                        "AND confrelid = 'cms.mock_tests'::regclass")[0]
        self.assertEqual(rule, "r", "attempts pin their test (ON DELETE RESTRICT)")


# =============================================================================================
# Migration up / down / up
# =============================================================================================
class Rollback0009Tests(LearnCase):
    def run_as_owner(self, path):
        with psycopg.connect(_dsn(self.dbname, OWNER, OWNER_PW), autocommit=True) as c:
            c.execute(path.read_text(encoding="utf-8"))

    def present(self):
        with self.connect() as c:
            return c.execute("SELECT to_regclass('cms.mock_attempts') IS NOT NULL, "
                             "to_regprocedure('public.mock_start(uuid)') IS NOT NULL").fetchone()

    def test_down_then_up_on_a_fresh_apply(self):
        self.assertEqual(self.present(), (True, True))
        later = unwind(self.run_as_owner, "0009")  # 0010 depends on 0009: roll it back first
        self.run_as_owner(DOWN)
        self.assertEqual(self.present(), (False, False))
        course, _, _ = self.outline()   # 0008 still works without 0009
        self.assertEqual(course["status"], "published")
        with self.assertRaises(psycopg.Error):
            self.run_as_owner(DOWN)  # nothing to roll back
        self.run_as_owner(UP)
        self.assertEqual(self.present(), (True, True))
        rewind(self.run_as_owner, later)


class Rollback0009RefusalTests(Rollback0009Tests):
    """Own class = own database."""
    test_down_then_up_on_a_fresh_apply = None

    def test_down_refuses_once_0009_data_exists(self):
        self.w("cms_create_blog", json.dumps({"title": "Keep me", "slug": "keep-me", "body": "x"}))
        with self.assertRaises(psycopg.Error) as ctx:
            self.run_as_owner(DOWN)
        self.assertIn("0009 data exists", str(ctx.exception))
        self.assertEqual(self.present(), (True, True))


if __name__ == "__main__":
    unittest.main()
