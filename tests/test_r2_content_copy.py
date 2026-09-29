"""D26 weekly R2 content copy (deploy/backup/r2_content_copy.py) with in-memory fake R2 clients."""

import importlib.util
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


def run(source, target, prefix=PREFIX):
    with tempfile.TemporaryDirectory() as work:
        result = rcc.copy_new(source, "content", target, "backup", prefix, work)
        leftovers = os.listdir(work)
    return result, leftovers


class ContentCopyTests(SimpleTestCase):
    def test_copies_only_new_objects_under_the_prefix_and_is_idempotent(self):
        source = FakeR2({f"{PREFIX}a.pdf": b"A" * 10, f"{PREFIX}b.pdf": b"B" * 20,
                         f"{PREFIX}c.pdf": b"C" * 5, "other/x.pdf": b"X"})
        target = FakeR2({f"backups/content/{PREFIX}a.pdf": b"A" * 10})
        (copied, present), leftovers = run(source, target)
        self.assertEqual((copied, present), (2, 1))
        self.assertEqual(sorted(target.uploads), [f"backups/content/{PREFIX}b.pdf", f"backups/content/{PREFIX}c.pdf"])
        self.assertNotIn("backups/content/other/x.pdf", target.objects)
        self.assertEqual(leftovers, [])  # no local copy left behind
        (copied, present), _ = run(source, target)  # second run: nothing new
        self.assertEqual((copied, present), (0, 3))
        self.assertEqual(target.deletes, [])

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
            self.assertEqual(rcc.main(), 1)
        finally:
            os.environ.update(saved)
