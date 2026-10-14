"""restructure_aai_mqs.py against an in-memory owner API (no network): dry run writes nothing, apply converts the
legacy AAI layout into exactly import_aai_topics.plan(), reruns are no-ops, partial states finish, guards refuse."""
import builtins
import copy
import hashlib
import io
import tempfile
import unittest
import uuid
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

import import_aai_topics as aai
import restructure_aai_mqs as R

U = lambda: str(uuid.uuid4())


class FakeOwnerApi:
    """The owner endpoints the script uses, with the database's rules that matter here (optimistic versions,
    archive = timestamp, move keeps the asset row and its object)."""

    def __init__(self, w):
        self.w, self.writes = w, False

    def call(self, method, path, body=None, files=None, raw=False):
        w = self.w
        if method != "GET":
            assert self.writes, "write during a dry run"
            w["writes"].append((method, path))
        part = path.split("/")
        if method == "GET" and path == "/api/admin/catalog":
            return copy.deepcopy({k: w[k] for k in ("courses", "subjects", "chapters", "assets")})
        if method == "GET" and path.startswith("/api/admin/practice?chapterId="):
            return [{}] * w["practice"].get(path.split("=")[1], 0)
        if method == "GET" and path.endswith("/versions"):
            return copy.deepcopy(w["versions"][part[4]])
        if method == "PATCH" and part[3] in ("subjects", "chapters"):
            next(x for x in w[part[3]] if x["id"] == part[4])["title"] = body["title"]
            return {}
        if method == "POST" and path.endswith("/archive"):
            next(c for c in w["chapters"] if c["id"] == part[4])["archivedAt"] = "2026-10-14T00:00:00Z"
            return {}
        if method == "POST" and path == "/api/admin/chapters":
            ch = {"id": U(), "subjectId": body["subjectId"], "title": body["title"], "sortOrder": 99, "archivedAt": None}
            w["chapters"].append(ch)
            return {"id": ch["id"]}
        if method == "PATCH" and part[3] == "resources":
            a = next(x for x in w["assets"] if x["id"] == part[4])
            if body["version"] != a["version"]:
                raise SystemExit("HTTP 409 stale version")
            a["chapterId"], a["version"] = body["chapterId"], a["version"] + 1
            return {}
        if method == "POST" and path == "/api/admin/reorder":
            assert body["kind"] == "chapters"
            for i, cid in enumerate(body["ids"]):
                next(c for c in w["chapters"] if c["id"] == cid)["sortOrder"] = i
            return {}
        if method == "POST" and part[3] == "resources" and path.endswith("/publish"):
            a = next(x for x in w["assets"] if x["id"] == part[4])
            assert body["accessPolicy"] == "entitled" and body["attest"] is True and body["editorialApproved"] is True
            assert body["licenseKind"] and len(body["evidence"]) >= 12
            if body["version"] != a["version"] or a["state"] != "draft":
                raise SystemExit("HTTP 409 stale version or not a draft")
            a["state"], a["version"] = "published", a["version"] + 2      # approve + publish
            return {}
        if method == "POST" and path.endswith("/thumbnail"):
            assert files[2] == "image/webp" and body["version"] == w["courses"][0]["version"]
            w["courses"][0]["thumbnailId"] = U()
            return {}
        raise AssertionError(f"unexpected {method} {path}")


class RestructureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.src = Path(tempfile.mkdtemp())
        for f in aai.TITLES:
            (cls.src / f).write_bytes(b"%PDF-1.4 " + f.encode())
        cls.thumb = Path(tempfile.mkdtemp()) / "mqs.webp"
        cls.thumb.write_bytes(b"RIFF\x10\x00\x00\x00WEBPVP8L" + b"\x00" * 32)
        cls.sha_patch = mock.patch.object(R, "DERIVATIVE_SHA", hashlib.sha256(cls.thumb.read_bytes()).hexdigest())
        cls.sha_patch.start()

    @classmethod
    def tearDownClass(cls):
        cls.sha_patch.stop()

    def legacy_world(self):
        """Production as verified by the owner on 2026-10-14: legacy subject, 30 chapters, 28 MCQ_PDF drafts."""
        course, subj, other = U(), U(), U()
        w = {"courses": [{"id": course, "title": aai.COURSE["title"], "status": "published", "version": 4,
                          "thumbnailId": None, "subjectIds": [subj]},
                         {"id": U(), "title": "Other course", "status": "published", "version": 1, "thumbnailId": None,
                          "subjectIds": [other]}],
             "subjects": [{"id": subj, "title": aai.LEGACY_SUBJECT}, {"id": other, "title": "Other subject"}],
             "chapters": [], "assets": [], "versions": {}, "practice": {}, "writes": []}
        for i, (n, chapter, files) in enumerate(aai.legacy_plan()):
            ch = {"id": U(), "subjectId": subj, "title": chapter, "sortOrder": i, "archivedAt": None}
            w["chapters"].append(ch)
            for f, title in files:
                b = (self.src / f).read_bytes()
                aid, oid = U(), U()
                w["assets"].append({"id": aid, "title": title, "kind": "MCQ_PDF", "chapterId": ch["id"], "state": "draft",
                                    "accessPolicy": "entitled", "version": 2, "currentObjectId": oid})
                w["versions"][aid] = [{"id": oid, "sha256": hashlib.sha256(b).hexdigest(), "byteSize": len(b), "current": True}]
        return w

    PUBLISH = ["--publish", "--license-kind", "owned", "--rights-evidence", "test rights record 2026-10-14"]

    def run_script(self, w, apply=False, confirm=R.CONFIRM, production=False, extra=()):
        api = FakeOwnerApi(w)
        app = R.PRODUCTION_APP if production else "https://cms-dev.finance-psu-guide.pages.dev"
        argv = ["restructure_aai_mqs.py", "--app", app, "--src", str(self.src), "--thumbnail", str(self.thumb)]
        argv += (["--production"] if production else []) + (["--apply"] if apply else []) + list(extra)
        out = io.StringIO()
        with mock.patch.object(R, "Api", lambda *_a: api), mock.patch("sys.argv", argv), \
                mock.patch.dict("os.environ", {"PSU_OWNER_COOKIE": "c=1", "PSU_OWNER_NONCE": "n" * 36}), \
                mock.patch.object(builtins, "input", lambda *_a: confirm), redirect_stdout(out):
            try:
                R.main()
                code = None
            except SystemExit as e:
                code = e.code
        return code, out.getvalue()

    def live_titles(self, w):
        return [c["title"] for c in sorted((c for c in w["chapters"] if not c["archivedAt"]), key=lambda c: c["sortOrder"])]

    def snapshot(self, w):
        return {a["id"]: (a["currentObjectId"], a["state"], a["accessPolicy"], a["kind"]) for a in w["assets"]}

    def test_dry_run_and_wrong_confirmation_write_nothing(self):
        w = self.legacy_world()
        code, out = self.run_script(w)
        self.assertIsNone(code)
        self.assertIn("dry run: nothing written", out)
        for step in ("rename subject", "archive chapter", "Topic 10 — Not specified", "create chapter 'Topic 4 — Overheads'",
                     "move resource", "thumbnail"):
            self.assertIn(step, out)
        self.run_script(w, production=True)
        code, _ = self.run_script(w, apply=True, confirm="APPLY")
        self.assertIn("did not match", str(code))
        self.assertEqual(w["writes"], [])

    def test_apply_produces_exactly_the_importer_plan_and_preserves_every_resource(self):
        w = self.legacy_world()
        before, n_chapters = self.snapshot(w), len(w["chapters"])
        code, out = self.run_script(w, apply=True)
        self.assertIsNone(code, out)
        self.assertEqual(w["subjects"][0]["title"], aai.SUBJECT)
        self.assertEqual(w["subjects"][0]["id"], w["courses"][0]["subjectIds"][0])      # same subject, same link
        self.assertEqual(self.live_titles(w), [c for _n, c, _f in aai.plan()])
        self.assertEqual(sorted(c["title"] for c in w["chapters"] if c["archivedAt"]),
                         sorted(f"Topic {n} — Not specified" for n in (1, 2, 10)))
        self.assertEqual(len(w["chapters"]), n_chapters + 1)                            # archived, never deleted
        self.assertEqual(self.snapshot(w), before)                                      # ids, objects, state, access
        chapter_of = {c["id"]: c["title"] for c in w["chapters"]}
        for _n, chapter, files in aai.plan():
            self.assertEqual([chapter_of[a["chapterId"]] for a in w["assets"] if a["title"] == files[0][1]], [chapter])
        self.assertFalse([p for m, p in w["writes"] if m == "DELETE" or p == "/api/admin/resources"])
        self.assertIsNotNone(w["courses"][0]["thumbnailId"])
        self.assertEqual(w["courses"][1]["subjectIds"], [w["subjects"][1]["id"]])        # other course untouched

    def test_rerun_after_complete_apply_changes_nothing(self):
        w = self.legacy_world()
        self.run_script(w, apply=True)
        n = len(w["writes"])
        code, out = self.run_script(w, apply=True)
        self.assertIsNone(code, out)
        self.assertIn("already canonical", out)
        self.assertEqual(len(w["writes"]), n)

    def test_partial_states_finish_safely(self):
        for stage in ("subject_renamed", "chapter_renamed_and_created", "moved_not_reordered"):
            with self.subTest(stage=stage):
                w = self.legacy_world()
                subj = w["subjects"][0]
                t4 = next(c for c in w["chapters"] if c["title"] == aai.LEGACY_TOPIC4)
                subj["title"] = aai.SUBJECT
                if stage != "subject_renamed":
                    t4["title"] = R.T4_A
                    b = {"id": U(), "subjectId": subj["id"], "title": R.T4_B, "sortOrder": 99, "archivedAt": None}
                    w["chapters"].append(b)
                    if stage == "moved_not_reordered":
                        ov = next(a for a in w["assets"] if a["title"] == R.RES_B)
                        ov["chapterId"], ov["version"] = b["id"], ov["version"] + 1
                before = self.snapshot(w)
                code, out = self.run_script(w, apply=True)
                self.assertIsNone(code, out)
                self.assertEqual(self.live_titles(w), [c for _n, c, _f in aai.plan()])
                self.assertEqual(sum(c["title"] == R.T4_B for c in w["chapters"]), 1)
                self.assertEqual(self.snapshot(w), before)

    def test_guards_refuse_before_any_write(self):
        cases = {
            "byte mismatch": lambda w: w["versions"][w["assets"][7]["id"]][0].update(sha256="0" * 64),
            "existing Model Question Sets subject": lambda w: w["subjects"].append({"id": U(), "title": aai.SUBJECT}),
            "subject shared with another course": lambda w: w["courses"][1]["subjectIds"].append(w["subjects"][0]["id"]),
            "resource under Topic 2": lambda w: w["assets"][0].update(
                chapterId=next(c["id"] for c in w["chapters"] if c["title"] == "Topic 2 — Not specified")),
            "practice under Topic 10": lambda w: w["practice"].update(
                {next(c["id"] for c in w["chapters"] if c["title"] == "Topic 10 — Not specified"): 1}),
            "practice under Topic 4": lambda w: w["practice"].update(
                {next(c["id"] for c in w["chapters"] if c["title"] == aai.LEGACY_TOPIC4): 3}),
            "not MCQ_PDF (pre-RC6.2)": lambda w: [a.update(kind="STUDY_PDF") for a in w["assets"]],
            "pre-RC6.2 Topic 4 title": lambda w: next(c for c in w["chapters"] if c["title"] == aai.LEGACY_TOPIC4).update(title="Topic 4"),
            "unexpected extra resource": lambda w: w["assets"].append(dict(w["assets"][0], id=U(), title="Extra notes")),
            "duplicate course": lambda w: w["courses"].append(dict(w["courses"][0], id=U())),
        }
        for name, break_it in cases.items():
            with self.subTest(name=name):
                w = self.legacy_world()
                break_it(w)
                code, _out = self.run_script(w, apply=True)
                self.assertTrue(str(code).startswith("REFUSED"), f"{name}: {code}")
                self.assertEqual(w["writes"], [])

    def test_dry_run_prints_the_exact_planned_counts(self):
        w = self.legacy_world()
        _code, out = self.run_script(w, production=True, extra=self.PUBLISH)
        for line in ("PDF_UPLOADS_PLANNED=0", "IMAGE_UPLOADS_PLANNED=1", "DB_CREATES_PLANNED=2", "DB_UPDATES_PLANNED=5",
                     "DB_ARCHIVES_PLANNED=3", "RESOURCE_PUBLISH_COUNT_PLANNED=28"):
            self.assertIn(line, out)
        _code, out = self.run_script(w, production=True)
        self.assertIn("RESOURCE_PUBLISH_COUNT_PLANNED=0", out)
        self.assertEqual(w["writes"], [])

    def test_publish_publishes_all_28_entitled_and_keeps_files(self):
        w = self.legacy_world()
        objects = {a["id"]: (a["currentObjectId"], a["accessPolicy"], a["kind"]) for a in w["assets"]}
        code, out = self.run_script(w, apply=True, extra=self.PUBLISH)
        self.assertIsNone(code, out)
        self.assertEqual({a["state"] for a in w["assets"]}, {"published"})
        self.assertEqual({a["id"]: (a["currentObjectId"], a["accessPolicy"], a["kind"]) for a in w["assets"]}, objects)
        self.assertEqual(sum(p.endswith("/publish") for _m, p in w["writes"]), 28)
        self.assertEqual(self.live_titles(w), [c for _n, c, _f in aai.plan()])
        n = len(w["writes"])
        code, out = self.run_script(w, apply=True, extra=self.PUBLISH)              # rerun: nothing left to do
        self.assertIsNone(code, out)
        self.assertIn("RESOURCE_PUBLISH_COUNT_PLANNED=0", out)
        self.assertEqual(len(w["writes"]), n)

    def test_publish_after_an_earlier_structure_only_apply(self):
        w = self.legacy_world()
        self.run_script(w, apply=True)
        self.assertEqual({a["state"] for a in w["assets"]}, {"draft"})
        code, out = self.run_script(w, apply=True, extra=self.PUBLISH)
        self.assertIsNone(code, out)
        self.assertEqual({a["state"] for a in w["assets"]}, {"published"})

    def test_publish_needs_the_owners_own_rights_record(self):
        w = self.legacy_world()
        for extra in (["--publish"], ["--publish", "--license-kind", "owned"],
                      ["--publish", "--license-kind", "owned", "--rights-evidence", "short"]):
            with self.subTest(extra=extra):
                code, _ = self.run_script(w, apply=True, extra=extra)
                self.assertIn("--license-kind", str(code))
        self.assertEqual(w["writes"], [])

    def test_non_entitled_or_archived_resources_refuse(self):
        for change in ({"accessPolicy": "authenticated-free"}, {"accessPolicy": "public"}, {"state": "archived"}):
            with self.subTest(change=change):
                w = self.legacy_world()
                w["assets"][3].update(change)
                code, _ = self.run_script(w, apply=True, extra=self.PUBLISH)
                self.assertTrue(str(code).startswith("REFUSED"), code)
                self.assertEqual(w["writes"], [])

    def test_existing_thumbnail_is_left_alone(self):
        w = self.legacy_world()
        w["courses"][0]["thumbnailId"] = "existing"
        code, out = self.run_script(w, apply=True)
        self.assertIsNone(code, out)
        self.assertEqual(w["courses"][0]["thumbnailId"], "existing")
        self.assertFalse([p for _m, p in w["writes"] if p.endswith("/thumbnail")])

    def test_unsafe_targets_and_wrong_files_are_refused_before_any_request(self):
        w = self.legacy_world()
        for argv in (["--app", R.PRODUCTION_APP], ["--app", "https://cms-dev.finance-psu-guide.pages.dev", "--production"],
                     ["--app", "https://www.financepsuguide.com", "--production"], ["--app", "http://127.0.0.1:8788"]):
            with self.subTest(argv=argv), mock.patch("sys.argv", ["x", *argv, "--src", str(self.src), "--thumbnail", str(self.thumb)]):
                with self.assertRaises(SystemExit) as e:
                    R.main()
                self.assertIn("UNSAFE", str(e.exception))
        other = Path(tempfile.mkdtemp()) / "x.webp"
        other.write_bytes(b"RIFF\x10\x00\x00\x00WEBP different")
        with mock.patch("sys.argv", ["x", "--app", "https://cms-dev.finance-psu-guide.pages.dev", "--src", str(self.src),
                                     "--thumbnail", str(other)]), self.assertRaises(SystemExit) as e:
            R.main()
        self.assertIn("approved lossless WebP derivative", str(e.exception))
        self.assertEqual(w["writes"], [])


if __name__ == "__main__":
    unittest.main()
