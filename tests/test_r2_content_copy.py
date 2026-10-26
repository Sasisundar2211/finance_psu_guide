"""D26 weekly R2 content copy (deploy/backup/r2_content_copy.py) with in-memory fake R2 clients."""

import hashlib
import importlib.util
import json
import os
import tempfile
from pathlib import Path

from django.test import SimpleTestCase

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("r2_content_copy", ROOT / "deploy" / "backup" / "r2_content_copy.py")
rcc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rcc)

PREFIX = "prod/assets/"


class FakeR2:
    """Just the S3 calls the script uses; records writes so tests can assert on them."""

    def __init__(self, objects=None, page_size=2):
        self.objects = dict(objects or {})
        self.page_size = page_size
        self.uploads, self.deletes = [], []

    def get_paginator(self, name):
        assert name == "list_objects_v2"
        fake = self

        class Paginator:
            def paginate(self, Bucket, Prefix):
                keys = sorted(k for k in fake.objects if k.startswith(Prefix))
                for i in range(0, max(len(keys), 1), fake.page_size):
                    chunk = keys[i:i + fake.page_size]
                    yield {"Contents": [{"Key": k, "Size": len(fake.objects[k])} for k in chunk]} if chunk else {}
        return Paginator()

    def download_file(self, bucket, key, path):
        Path(path).write_bytes(self.objects[key])

    def upload_file(self, path, bucket, key):
        self.objects[key] = Path(path).read_bytes()
        self.uploads.append(key)

    def head_object(self, Bucket, Key):
        return {"ContentLength": len(self.objects[Key])}

    def delete_object(self, **kw):  # must never be called
        self.deletes.append(kw)


def run(source, target, prefix=PREFIX, stamp="20261026T000000Z"):
    with tempfile.TemporaryDirectory() as work:
        copied, present, manifest_key = rcc.copy_new(source, "content", target, "backup", prefix, work, stamp=stamp)
        leftovers = os.listdir(work)
    return (copied, present), leftovers


def manifest(target, stamp="20261026T000000Z"):
    return json.loads(target.objects[f"backups/manifests/content-{stamp}.json"])


class ContentCopyTests(SimpleTestCase):
    def test_copies_only_new_objects_under_the_prefix_and_is_idempotent(self):
        source = FakeR2({f"{PREFIX}a.pdf": b"A" * 10, f"{PREFIX}b.pdf": b"B" * 20,
                         f"{PREFIX}c.pdf": b"C" * 5, "other/x.pdf": b"X"})
        target = FakeR2({f"backups/content/{PREFIX}a.pdf": b"A" * 10})
        (copied, present), leftovers = run(source, target)
        self.assertEqual((copied, present), (2, 1))
        self.assertEqual(sorted(target.uploads), [f"backups/content/{PREFIX}b.pdf", f"backups/content/{PREFIX}c.pdf",
                                                  "backups/manifests/content-20261026T000000Z.json"])
        self.assertNotIn("backups/content/other/x.pdf", target.objects)
        self.assertEqual(leftovers, [])  # no local copy left behind
        (copied, present), _ = run(source, target, stamp="20261102T000000Z")  # second run: nothing new
        self.assertEqual((copied, present), (0, 3))
        self.assertEqual(target.deletes, [])

    def test_manifest_records_key_size_sha256_and_status_for_every_object(self):
        source = FakeR2({f"{PREFIX}a.pdf": b"A" * 10, f"{PREFIX}b.pdf": b"B" * 20})
        target = FakeR2({f"backups/content/{PREFIX}a.pdf": b"A" * 10})
        run(source, target)
        m = manifest(target)
        self.assertEqual(m["format"], "psu-content-manifest/1")
        self.assertEqual((m["count"], m["total_bytes"], m["prefix"]), (2, 30, PREFIX))
        self.assertEqual([(o["key"], o["size"], o["sha256"], o["status"]) for o in m["objects"]], [
            (f"{PREFIX}a.pdf", 10, hashlib.sha256(b"A" * 10).hexdigest(), "verified"),
            (f"{PREFIX}b.pdf", 20, hashlib.sha256(b"B" * 20).hexdigest(), "copied")])

    def test_same_size_but_different_bytes_in_the_backup_fails_and_is_not_overwritten(self):
        source = FakeR2({f"{PREFIX}a.pdf": b"A" * 10})
        target = FakeR2({f"backups/content/{PREFIX}a.pdf": b"Z" * 10})
        with self.assertRaisesRegex(rcc.CopyError, "checksum mismatch"):
            run(source, target)
        self.assertEqual(target.objects[f"backups/content/{PREFIX}a.pdf"], b"Z" * 10)
        self.assertEqual(target.uploads, [])

    def test_corrupted_upload_with_the_right_size_fails(self):
        class Corrupting(FakeR2):
            def upload_file(self, path, bucket, key):
                super().upload_file(path, bucket, key)
                self.objects[key] = b"X" * len(self.objects[key])
        with self.assertRaisesRegex(rcc.CopyError, "checksum mismatch after upload"):
            run(FakeR2({f"{PREFIX}a.pdf": b"A" * 10}), Corrupting())

    def test_an_existing_manifest_is_never_overwritten(self):
        target = FakeR2({"backups/manifests/content-20261026T000000Z.json": b"{}"})
        with self.assertRaises(rcc.CopyError):
            run(FakeR2({f"{PREFIX}a.pdf": b"A"}), target)
        self.assertEqual(target.objects["backups/manifests/content-20261026T000000Z.json"], b"{}")

    def test_restore_rebuilds_every_object_into_an_empty_dir_and_verifies_sha256(self):
        source = FakeR2({f"{PREFIX}a.pdf": b"A" * 10, f"{PREFIX}b.pdf": b"B" * 20})
        target = FakeR2()
        run(source, target)
        with tempfile.TemporaryDirectory() as out:
            count, total = rcc.restore_to_dir(target, "backup", "backups/manifests/content-20261026T000000Z.json", out)
            self.assertEqual((count, total), (2, 30))
            self.assertEqual(Path(out, "prod", "assets", "b.pdf").read_bytes(), b"B" * 20)
        # A tampered backup object (same size) is detected.
        target.objects[f"backups/content/{PREFIX}b.pdf"] = b"X" * 20
        with tempfile.TemporaryDirectory() as out2:
            with self.assertRaisesRegex(rcc.CopyError, "checksum mismatch"):
                rcc.restore_to_dir(target, "backup", "backups/manifests/content-20261026T000000Z.json", out2)

    def test_restore_refuses_a_non_empty_directory(self):
        with tempfile.TemporaryDirectory() as out:
            Path(out, "keep.txt").write_text("x")
            with self.assertRaisesRegex(rcc.CopyError, "not empty"):
                rcc.restore_to_dir(FakeR2(), "backup", "backups/manifests/content-x.json", out)
            self.assertEqual(os.listdir(out), ["keep.txt"])

    def test_changed_backup_copy_fails_loudly_and_is_not_overwritten(self):
        source = FakeR2({f"{PREFIX}a.pdf": b"A" * 10})
        target = FakeR2({f"backups/content/{PREFIX}a.pdf": b"old"})
        with self.assertRaises(rcc.CopyError):
            run(source, target)
        self.assertEqual(target.objects[f"backups/content/{PREFIX}a.pdf"], b"old")
        self.assertEqual(target.uploads, [])

    def test_upload_size_mismatch_fails(self):
        class Truncating(FakeR2):
            def upload_file(self, path, bucket, key):
                super().upload_file(path, bucket, key)
                self.objects[key] = self.objects[key][:-1]
        with self.assertRaises(rcc.CopyError):
            run(FakeR2({f"{PREFIX}a.pdf": b"A" * 10}), Truncating())

    def test_rejects_unsafe_prefixes_and_keys(self):
        for bad in ("", "prod/assets", "/prod/", "../x/", "backups/content/", "pr od/"):
            with self.assertRaises(rcc.CopyError, msg=bad):
                run(FakeR2(), FakeR2(), prefix=bad)
        with self.assertRaises(rcc.CopyError):
            run(FakeR2({f"{PREFIX}../escape.pdf": b"x"}), FakeR2())

    def test_main_reports_missing_env_names_only(self):
        saved = {n: os.environ.pop(n) for n in rcc.REQUIRED_ENV if n in os.environ}
        try:
            self.assertEqual(rcc.main([]), 1)
        finally:
            os.environ.update(saved)
