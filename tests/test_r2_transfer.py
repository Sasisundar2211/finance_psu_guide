"""Backup integrity (security audit R4): deploy/backup/r2_transfer.py checksums, manifest, write-once, with a fake R2."""

import hashlib
import importlib.util
import json
import os
import sys
import tempfile
from pathlib import Path

from botocore.exceptions import ClientError
from django.test import SimpleTestCase

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("r2_transfer", ROOT / "deploy" / "backup" / "r2_transfer.py")
r2t = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(r2t)

KEY = "backups/postgres/neondb-20261026T000000Z-0a1b2c3d.dump.enc"
MKEY = "backups/postgres/neondb-20261026T000000Z-0a1b2c3d.manifest.json"
DUMP_SHA = hashlib.sha256(b"plaintext dump").hexdigest()


class FakeR2:
    def __init__(self, objects=None):
        self.objects = dict(objects or {})
        self.uploads, self.deletes = [], []

    def head_object(self, Bucket, Key):
        if Key not in self.objects:
            raise ClientError({"Error": {"Code": "404"}}, "HeadObject")
        return {"ContentLength": len(self.objects[Key])}

    def upload_file(self, path, bucket, key):
        self.objects[key] = Path(path).read_bytes()
        self.uploads.append(key)

    def download_file(self, bucket, key, path):
        if key not in self.objects:
            raise ClientError({"Error": {"Code": "404"}}, "GetObject")
        Path(path).write_bytes(self.objects[key])

    def get_paginator(self, name):
        fake = self

        class P:
            def paginate(self, Bucket, Prefix):
                yield {"Contents": [{"Key": k, "Size": len(v)} for k, v in sorted(fake.objects.items())
                                    if k.startswith(Prefix)]}
        return P()

    def delete_object(self, **kw):  # must never be called
        self.deletes.append(kw)


class R2TransferIntegrityTests(SimpleTestCase):
    def setUp(self):
        self.r2 = FakeR2()
        self._orig = r2t.make_client
        r2t.make_client = lambda: (self.r2, "backup")
        self.tmp = tempfile.TemporaryDirectory()
        self.enc = os.path.join(self.tmp.name, "dump.custom.enc")
        Path(self.enc).write_bytes(b"encrypted-bytes" * 100)

    def tearDown(self):
        r2t.make_client = self._orig
        self.tmp.cleanup()

    def upload(self):
        r2t.upload(self.enc, KEY, DUMP_SHA, "42")

    def assertFails(self, fn, text):
        with self.assertRaises(SystemExit) as cm, self.captureStderr() as err:
            fn()
        self.assertEqual(cm.exception.code, 1)
        self.assertIn(text, err.getvalue())

    def captureStderr(self):
        import contextlib
        import io
        buf = io.StringIO()
        cm = contextlib.redirect_stderr(buf)

        class Ctx:
            def __enter__(s):
                cm.__enter__()
                return buf

            def __exit__(s, *a):
                return cm.__exit__(*a)
        return Ctx()

    def test_upload_writes_the_object_and_a_manifest_with_both_checksums(self):
        self.upload()
        self.assertEqual(self.r2.uploads, [KEY, MKEY])
        m = json.loads(self.r2.objects[MKEY])
        self.assertEqual(m["format"], "psu-backup-manifest/1")
        self.assertEqual(m["object_key"], KEY)
        self.assertEqual(m["encrypted"]["sha256"], hashlib.sha256(Path(self.enc).read_bytes()).hexdigest())
        self.assertEqual(m["encrypted"]["size"], os.path.getsize(self.enc))
        self.assertEqual((m["dump"]["sha256"], m["dump"]["toc_entries"]), (DUMP_SHA, 42))
        self.assertRegex(m["created_utc"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
        text = json.dumps(m)
        for secret in ("PASSWORD", "PASSPHRASE", "SECRET", "host"):
            self.assertNotIn(secret, text)

    def test_upload_is_write_once(self):
        self.r2.objects[KEY] = b"older backup"
        self.assertFails(self.upload, "refusing to overwrite existing object")
        self.assertEqual(self.r2.objects[KEY], b"older backup")
        self.assertEqual(self.r2.uploads, [])

    def test_upload_fails_when_the_stored_bytes_differ(self):
        orig = self.r2.upload_file

        def corrupt(path, bucket, key):
            orig(path, bucket, key)
            self.r2.objects[key] = b"X" * len(self.r2.objects[key])
        self.r2.upload_file = corrupt
        self.assertFails(self.upload, "checksum mismatch after upload")

    def test_download_verifies_against_the_manifest_and_hands_back_the_dump_checksum(self):
        self.upload()
        out, sha_out = os.path.join(self.tmp.name, "dl.enc"), os.path.join(self.tmp.name, "dump.sha256")
        r2t.download(KEY, out, sha_out)
        self.assertEqual(Path(out).read_bytes(), Path(self.enc).read_bytes())
        self.assertEqual(Path(sha_out).read_text().strip(), DUMP_SHA)

    def test_download_fails_explicitly_on_a_tampered_object_or_a_missing_manifest(self):
        self.upload()
        out, sha_out = os.path.join(self.tmp.name, "dl.enc"), os.path.join(self.tmp.name, "dump.sha256")
        self.r2.objects[KEY] = b"Y" * len(self.r2.objects[KEY])   # same size, different bytes
        self.assertFails(lambda: r2t.download(KEY, out, sha_out), "checksum mismatch")
        del self.r2.objects[MKEY]
        self.assertFails(lambda: r2t.download(KEY, out, sha_out), "no manifest for")

    def test_check_fails_when_the_decrypted_dump_differs(self):
        dump = os.path.join(self.tmp.name, "dump.custom")
        Path(dump).write_bytes(b"plaintext dump")
        r2t.check(dump, DUMP_SHA, "decrypted dump")
        Path(dump).write_bytes(b"plaintext dumq")
        self.assertFails(lambda: r2t.check(dump, DUMP_SHA, "decrypted dump"), "checksum mismatch: decrypted dump")

    def test_keys_outside_the_backup_prefix_are_refused(self):
        for bad in ("chapters/1.pdf", "backups/postgres/../x.dump.enc", "backups/postgres/x.sql"):
            self.assertFails(lambda: r2t.upload(self.enc, bad, DUMP_SHA, "1"), "object key must be under")

    def test_inventory_reports_and_never_deletes(self):
        self.upload()
        r2t.inventory()
        self.r2.objects["backups/postgres/orphan-20261027T000000Z-00000000.dump.enc"] = b"x"
        self.assertFails(r2t.inventory, "unpaired backup objects")
        self.assertEqual(self.r2.deletes, [])

    def test_cli_rejects_wrong_argument_counts(self):
        self.assertFails(lambda: r2t.main(["r2_transfer.py", "upload", self.enc, KEY]), "usage:")
        self.assertFails(lambda: r2t.main(["r2_transfer.py", "delete", KEY]), "usage:")
