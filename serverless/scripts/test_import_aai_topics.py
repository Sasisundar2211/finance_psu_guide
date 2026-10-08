"""The AAI module plan: topics 1–30, supplied files only, missing topics marked "Not specified" (no invention)."""
import hashlib
import io
import json
import re
import sys
import tempfile
import unittest
import urllib.error
import uuid
from pathlib import Path
from unittest import mock

import import_aai_topics as aai


class AaiPlanTests(unittest.TestCase):
    def setUp(self):
        self.plan = aai.plan()

    def test_thirty_modules_in_order(self):
        self.assertEqual([n for n, _, _ in self.plan], list(range(1, 31)))

    def test_missing_topics_are_not_specified_and_have_no_file(self):
        missing = {n: (title, files) for n, title, files in self.plan if not files}
        self.assertEqual(sorted(missing), [1, 2, 10])
        for n, (title, _) in missing.items():
            self.assertEqual(title, f"Topic {n} — Not specified")

    def test_topic_4_holds_both_supplied_papers(self):
        _, title, files = self.plan[3]
        self.assertEqual(title, "Topic 4 — Auditing + Overheads")
        self.assertEqual([t for _, t in files], ["Topic 4 — Auditing", "Topic 4 — Overheads"])

    def test_exactly_the_28_supplied_files_each_once(self):
        files = [f for _, _, fs in self.plan for f, _ in fs]
        self.assertEqual(len(files), 28)
        self.assertEqual(sorted(files), sorted(aai.TITLES))
        for f, (n, _) in aai.TITLES.items():
            self.assertTrue(f.startswith(f"AAI_Topic_{n}_") or f.startswith(f"AAI_Topic_{n} "), f)

    def test_titles_come_from_the_file_names(self):
        for f, (_, title) in aai.TITLES.items():
            first = title.split(" — ")[0].split(" / ")[0].split()[0].lower().replace("-", "_")
            self.assertIn(first.split("_")[0], f.lower(), f"{title!r} not derived from {f!r}")

    def test_production_is_refused(self):
        self.assertIsNone(aai.PREVIEW_APP.fullmatch("https://financepsuguide.com"))
        self.assertIsNone(aai.PREVIEW_APP.fullmatch("https://finance-psu-guide.pages.dev"))
        self.assertIsNotNone(aai.PREVIEW_APP.fullmatch("https://cms-dev.finance-psu-guide.pages.dev"))


class FakeCms:
    """The owner API as lib/cms/http.mjs enforces it: same-origin, a Content-Type on every non-DELETE write
    (415 otherwise), multipart for uploads; state mirrors the admin catalog keys (subjectIds, subjectId, chapterId)."""
    APP = "https://cms-dev.finance-psu-guide.pages.dev"

    def __init__(self, courses=(), subjects=(), corrupt=False):
        self.cat = {"courses": [dict(c) for c in courses], "subjects": [dict(x) for x in subjects], "chapters": [], "assets": []}
        self.writes, self.reads, self.stored, self.corrupt = [], [], {}, corrupt

    def urlopen(self, req, timeout=None):
        method, path = req.get_method(), req.full_url[len(self.APP):]
        h = {k.lower(): v for k, v in req.header_items()}
        if method != "GET":
            if h.get("origin") != self.APP:
                raise urllib.error.HTTPError(req.full_url, 403, "origin", {}, io.BytesIO(b'{"error":"INVALID_ORIGIN"}'))
            if method != "DELETE" and not h.get("content-type"):
                raise urllib.error.HTTPError(req.full_url, 415, "ct", {}, io.BytesIO(
                    b'{"error":"INVALID_INPUT","message":"Content type required"}'))
            self.writes.append((method, path, h.get("content-type", "").split(";")[0], req.data))
        else:
            self.reads.append(path)
        out = self.route(method, path, req.data, h.get("content-type", ""))
        r = mock.MagicMock()
        r.__enter__.return_value.read.return_value = json.dumps(out).encode() if out is not None else b""
        return r

    def route(self, method, path, data, ctype):
        new = lambda **kw: {"id": str(uuid.uuid4()), **kw}
        if method == "GET" and path == "/api/admin/catalog":
            return self.cat
        if path == "/api/admin/courses":
            c = new(**json.loads(data), subjectIds=[]); self.cat["courses"].append(c); return c
        if path == "/api/admin/subjects":
            x = new(**json.loads(data)); self.cat["subjects"].append(x); return x
        m = re.fullmatch(r"/api/admin/courses/([^/]+)/subjects/([^/]+)", path)
        if m:
            assert ctype == "application/json" and json.loads(data) == {}
            next(c for c in self.cat["courses"] if c["id"] == m[1])["subjectIds"].append(m[2]); return None
        if path == "/api/admin/chapters":
            x = new(**json.loads(data)); self.cat["chapters"].append(x); return x
        if path == "/api/admin/resources":
            assert ctype.startswith("multipart/form-data")
            meta = json.loads(re.search(rb'name="metadata"\r\n\r\n(.*?)\r\n', data, re.S)[1])
            blob = re.search(rb'name="file"; filename="[^"]*"\r\nContent-Type: [^\r]*\r\n\r\n(.*)\r\n--[0-9a-f]+--\r\n$', data, re.S)[1]
            if self.corrupt:
                blob = blob + b"x"  # the stored object differs from what was sent
            x = new(**meta); self.cat["assets"].append(x)
            self.stored[x["id"]] = (hashlib.sha256(blob).hexdigest(), len(blob)); return x
        m = re.fullmatch(r"/api/admin/resources/([^/]+)/versions", path)
        if method == "GET" and m:
            sha, size = self.stored[m[1]]
            return [{"id": "obj-" + m[1], "byteSize": size, "sha256": sha, "current": True}]
        raise AssertionError(f"unexpected {method} {path}")


class AaiImportRunTests(unittest.TestCase):
    """Hosted defect 2026-10-06: the course→subject link POST had no Content-Type → 415 after the course and
    subject were created. These runs go through the real main() against FakeCms."""

    def setUp(self):
        self.src = Path(tempfile.mkdtemp())
        for f in aai.TITLES:
            (self.src / f).write_bytes(b"%PDF-1.4 " + f.encode())

    def run_main(self, cms, dry=False, app=None, production=False):
        argv = (["import_aai_topics.py", "--app", app or cms.APP, "--src", str(self.src)] + (["--dry-run"] if dry else [])
                + (["--production"] if production else []))
        env = {"PSU_OWNER_COOKIE": "c=1", "PSU_OWNER_NONCE": "n" * 36}
        with mock.patch.object(sys, "argv", argv), mock.patch.dict("os.environ", env),              mock.patch.object(aai.urllib.request, "urlopen", cms.urlopen),              mock.patch("sys.stdout", new_callable=io.StringIO) as out:
            aai.main()
        return out.getvalue()

    def assert_complete(self, cms):
        self.assertEqual(len(cms.cat["courses"]), 1)
        self.assertEqual(len(cms.cat["subjects"]), 1)
        self.assertEqual(cms.cat["courses"][0]["subjectIds"], [cms.cat["subjects"][0]["id"]])
        self.assertEqual(len(cms.cat["chapters"]), 30)
        self.assertEqual(len(cms.cat["assets"]), 28)
        self.assertTrue(all(a["accessPolicy"] == "entitled" and a["kind"] == "MCQ_PDF" for a in cms.cat["assets"]))

    def test_link_sends_json_content_type_like_the_owner_ui(self):
        cms = FakeCms()
        self.run_main(cms)
        link = [w for w in cms.writes if "/subjects/" in w[1]]
        self.assertEqual(link, [("POST", link[0][1], "application/json", b"{}")])
        self.assert_complete(cms)

    def test_resumes_the_exact_hosted_partial_state_without_duplicates(self):
        course = {"id": "948df7cf-4861-4ecb-989a-6f022256009e", "title": aai.COURSE["title"], "subjectIds": []}
        subject = {"id": "fd12a59f-94cf-4ba0-8ec7-c7400cfb1903", "title": aai.SUBJECT}
        cms = FakeCms([course], [subject])
        plan = self.run_main(cms, dry=True)
        self.assertNotIn("create course", plan)
        self.assertNotIn("create subject", plan)
        self.assertIn("would link subject to course", plan)
        self.assertEqual(cms.writes, [])
        self.run_main(cms)
        self.assertEqual([c["id"] for c in cms.cat["courses"]], [course["id"]])
        self.assertEqual([s["id"] for s in cms.cat["subjects"]], [subject["id"]])
        self.assert_complete(cms)
        before = len(cms.writes)
        self.run_main(cms)                     # a further rerun changes nothing
        self.assertEqual(len(cms.writes), before)

    def test_ambiguous_duplicate_titles_stop_before_any_write(self):
        dup = [{"id": "a", "title": aai.COURSE["title"], "subjectIds": []},
               {"id": "b", "title": aai.COURSE["title"], "subjectIds": []}]
        cms = FakeCms(dup)
        with self.assertRaises(SystemExit):
            self.run_main(cms)
        self.assertEqual(cms.writes, [])


class ProdCms(FakeCms):
    APP = "https://financepsuguide.com"


class AaiProductionTargetTests(unittest.TestCase):
    """RC4 (2026-10-07): production is reachable ONLY with --production and ONLY at https://financepsuguide.com;
    every stored object's SHA-256 and byte size are checked against the supplied file after upload and on reruns."""
    setUp = AaiImportRunTests.setUp
    run_main = AaiImportRunTests.run_main
    assert_complete = AaiImportRunTests.assert_complete

    def test_production_url_without_flag_is_refused_before_any_request(self):
        cms = ProdCms()
        with self.assertRaises(SystemExit) as e:
            self.run_main(cms, app="https://financepsuguide.com")
        self.assertIn("UNSAFE", str(e.exception))
        self.assertIn("--production", str(e.exception))
        self.assertEqual((cms.writes, cms.reads), ([], []))

    def test_flag_with_any_other_url_is_refused(self):
        for app in ("https://cms-dev.finance-psu-guide.pages.dev", "https://a485f61f.finance-psu-guide.pages.dev",
                    "https://www.financepsuguide.com", "http://financepsuguide.com", "https://financepsuguide.com.evil.test"):
            with self.subTest(app=app):
                cms = FakeCms()
                with self.assertRaises(SystemExit) as e:
                    self.run_main(cms, app=app, production=True)
                self.assertIn("UNSAFE", str(e.exception))
                self.assertEqual((cms.writes, cms.reads), ([], []))

    def test_preview_and_local_unchanged_without_flag(self):
        self.assertIsNotNone(aai.PREVIEW_APP.fullmatch("https://cms-dev.finance-psu-guide.pages.dev"))
        self.assertIsNotNone(aai.PREVIEW_APP.fullmatch("http://127.0.0.1:8798"))
        cms = FakeCms()
        self.run_main(cms)
        self.assert_complete(cms)

    def test_production_dry_run_lists_every_file_hash_and_size_and_writes_nothing(self):
        cms = ProdCms()
        out = self.run_main(cms, dry=True, production=True)
        self.assertEqual(cms.writes, [])
        for f in aai.TITLES:
            b = (self.src / f).read_bytes()
            self.assertIn(f"sha256={hashlib.sha256(b).hexdigest()} bytes={len(b)}", out)
        self.assertIn("planned: 30 chapters, 28 supplied PDFs, 28 uploads to make", out)

    def test_production_run_verifies_every_upload_then_rerun_reverifies_without_writes(self):
        cms = ProdCms()
        out = self.run_main(cms, production=True)
        self.assert_complete(cms)
        self.assertEqual(sum(p.endswith("/versions") for p in cms.reads), 28)
        self.assertIn("28 verified", out)
        before, reads = len(cms.writes), len(cms.reads)
        out = self.run_main(cms, production=True)
        self.assertEqual(len(cms.writes), before)
        self.assertEqual(sum(p.endswith("/versions") for p in cms.reads[reads:]), 28)
        self.assertIn("0 uploads made", out)
        self.assertIn("28 verified", out)

    def test_stored_bytes_that_differ_stop_the_run(self):
        cms = ProdCms(corrupt=True)
        with self.assertRaises(SystemExit) as e:
            self.run_main(cms, production=True)
        self.assertIn("differ", str(e.exception))
        self.assertEqual(len(cms.cat["assets"]), 1)  # stopped at the first mismatch


if __name__ == "__main__":
    unittest.main()
