"""R2 transfer helper for the backup service (DEPLOYMENT.md §5, REQ-OPS-02, D26).

Called by entrypoint.sh only:

    python r2_transfer.py sha256    <local-file>
    python r2_transfer.py upload    <encrypted-file> <object-key> <dump-sha256> <toc-entries>
    python r2_transfer.py download  <object-key> <local-file> <expected-dump-sha256-out-file>
    python r2_transfer.py check     <local-file> <expected-sha256> <label>
    python r2_transfer.py inventory

Integrity (security audit R4, 2026-10-26): every backup is a write-once pair under backups/postgres/:
`<name>.dump.enc` and `<name>.manifest.json` (SHA-256 and size of the encrypted object, SHA-256 and TOC
count of the plaintext dump, timestamps, tool versions; no host, user or secret). Upload refuses an
existing key, then downloads the object back and compares SHA-256; download refuses an object without
its manifest and fails explicitly when a checksum differs. Retention (D28): nothing here deletes or
overwrites; `inventory` only reports what is stored.

The bucket stays private: nothing here creates a public or presigned URL. Credentials come from the
environment. Failures print an error class and code only (never a credential) and exit non-zero.
"""

import hashlib
import json
import os
import re
import sys
import tempfile
from datetime import datetime, timezone

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

# Backups live under their own prefix, apart from chapter PDFs (chapters/<id>.pdf).
BACKUP_PREFIX = "backups/postgres/"
MANIFEST_FORMAT = "psu-backup-manifest/1"
_SHA256 = re.compile(r"^[0-9a-f]{64}$")

_REQUIRED_ENV = (
    "R2_BUCKET_NAME",
    "R2_ENDPOINT_URL",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
)


def fail(message):
    print(f"r2-transfer: {message}", file=sys.stderr)
    sys.exit(1)


def make_client():
    missing = [name for name in _REQUIRED_ENV if not os.environ.get(name, "").strip()]
    if missing:
        fail("missing environment variables: " + ", ".join(missing))
    client = boto3.client(
        "s3",
        endpoint_url=os.environ["R2_ENDPOINT_URL"].strip(),
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"].strip(),
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"].strip(),
        region_name="auto",
        # Same R2-proven client options as core/r2.py, with longer timeouts for
        # a dump-sized object.
        config=Config(
            signature_version="s3v4",
            connect_timeout=10,
            read_timeout=120,
            retries={"max_attempts": 3},
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
        ),
    )
    return client, os.environ["R2_BUCKET_NAME"].strip()


def describe(exc):
    if isinstance(exc, ClientError):
        return f"{type(exc).__name__} ({exc.response.get('Error', {}).get('Code', 'unknown')})"
    return type(exc).__name__


def check_key(key):
    if not key.startswith(BACKUP_PREFIX) or ".." in key or not key.endswith(".dump.enc"):
        fail(f"object key must be under {BACKUP_PREFIX} and end with .dump.enc")


def manifest_key(key):
    return key[: -len(".dump.enc")] + ".manifest.json"


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def exists(client, bucket, key):
    try:
        client.head_object(Bucket=bucket, Key=key)
        return True
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
            return False
        raise


def fetch_bytes(client, bucket, key, workdir):
    path = os.path.join(workdir, "fetched.bin")
    client.download_file(bucket, key, path)
    with open(path, "rb") as fh:
        data = fh.read()
    os.remove(path)
    return data


def verify_stored(client, bucket, key, expected_sha, workdir):
    """Download the stored object again and compare SHA-256 (R2's ETag is not a SHA-256)."""
    path = os.path.join(workdir, "readback.bin")
    client.download_file(bucket, key, path)
    actual = sha256_file(path)
    os.remove(path)
    if actual != expected_sha:
        fail(f"checksum mismatch after upload of {key}: stored object differs from the local file")


def build_manifest(key, enc_path, dump_sha, toc_entries):
    if not _SHA256.match(dump_sha):
        fail("dump sha256 must be 64 lowercase hex characters")
    if not toc_entries.isdigit():
        fail("toc entries must be a non-negative integer")
    return {
        "format": MANIFEST_FORMAT,
        "kind": "postgres",
        "object_key": key,
        "created_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "encrypted": {"sha256": sha256_file(enc_path), "size": os.path.getsize(enc_path),
                      "cipher": "openssl enc aes-256-cbc -pbkdf2 -salt"},
        "dump": {"sha256": dump_sha, "toc_entries": int(toc_entries), "format": "pg_dump --format=custom"},
        "pg_dump_version": os.environ.get("PG_DUMP_VERSION", ""),
        "source": {"github_run_id": os.environ.get("GITHUB_RUN_ID", ""),
                   "github_sha": os.environ.get("GITHUB_SHA", "")},
    }


def upload(path, key, dump_sha, toc_entries):
    check_key(key)
    mkey = manifest_key(key)
    manifest = build_manifest(key, path, dump_sha, toc_entries)
    body = (json.dumps(manifest, indent=1, sort_keys=True) + "\n").encode()
    client, bucket = make_client()
    try:
        with tempfile.TemporaryDirectory(prefix="psu-r2-") as workdir:
            # Write-once: never overwrite an existing backup or manifest.
            for k in (key, mkey):
                if exists(client, bucket, k):
                    fail(f"refusing to overwrite existing object {k}")
            client.upload_file(path, bucket, key)
            stored = client.head_object(Bucket=bucket, Key=key)["ContentLength"]
            if stored != manifest["encrypted"]["size"]:
                fail(f"upload verification failed: local {manifest['encrypted']['size']} bytes, R2 {stored} bytes")
            verify_stored(client, bucket, key, manifest["encrypted"]["sha256"], workdir)
            local_manifest = os.path.join(workdir, "manifest.json")
            with open(local_manifest, "wb") as fh:
                fh.write(body)
            client.upload_file(local_manifest, bucket, mkey)
            verify_stored(client, bucket, mkey, hashlib.sha256(body).hexdigest(), workdir)
    except (BotoCoreError, ClientError) as exc:
        fail(f"upload failed: {describe(exc)}")
    print(f"r2-transfer: verified {key} sha256 {manifest['encrypted']['sha256']} and {mkey}")


def load_manifest(raw, key):
    try:
        manifest = json.loads(raw)
    except ValueError:
        fail("manifest is not valid JSON")
    if manifest.get("format") != MANIFEST_FORMAT or manifest.get("object_key") != key:
        fail("manifest does not describe this backup object")
    for field in (manifest.get("encrypted", {}).get("sha256", ""), manifest.get("dump", {}).get("sha256", "")):
        if not _SHA256.match(str(field)):
            fail("manifest checksum field is malformed")
    return manifest


def download(key, path, dump_sha_out):
    check_key(key)
    client, bucket = make_client()
    try:
        with tempfile.TemporaryDirectory(prefix="psu-r2-") as workdir:
            if not exists(client, bucket, manifest_key(key)):
                fail(f"no manifest for {key}; refusing an unverifiable backup")
            manifest = load_manifest(fetch_bytes(client, bucket, manifest_key(key), workdir), key)
        client.download_file(bucket, key, path)
    except (BotoCoreError, ClientError) as exc:
        fail(f"download failed: {describe(exc)}")
    if os.path.getsize(path) != manifest["encrypted"]["size"]:
        fail("checksum mismatch: downloaded size differs from the manifest")
    if sha256_file(path) != manifest["encrypted"]["sha256"]:
        fail("checksum mismatch: downloaded encrypted backup differs from its manifest")
    with open(dump_sha_out, "w", encoding="ascii") as fh:
        fh.write(manifest["dump"]["sha256"] + "\n")
    print(f"r2-transfer: {key} matches its manifest (sha256 {manifest['encrypted']['sha256']}, "
          f"created {manifest['created_utc']}, {manifest['dump']['toc_entries']} TOC entries)")


def check(path, expected, label):
    if not _SHA256.match(expected):
        fail(f"{label}: expected sha256 is malformed")
    if sha256_file(path) != expected:
        fail(f"checksum mismatch: {label}")


def inventory():
    """Read-only retention report: counts, total size, oldest/newest, unpaired objects. Deletes nothing (D28)."""
    client, bucket = make_client()
    objs = {}
    try:
        for page in client.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=BACKUP_PREFIX):
            for obj in page.get("Contents", []):
                objs[obj["Key"]] = obj["Size"]
    except (BotoCoreError, ClientError) as exc:
        fail(f"listing failed: {describe(exc)}")
    dumps = sorted(k for k in objs if k.endswith(".dump.enc"))
    unpaired = [k for k in dumps if manifest_key(k) not in objs]
    unpaired += [k for k in objs if k.endswith(".manifest.json") and k[: -len(".manifest.json")] + ".dump.enc" not in objs]
    print(f"r2-transfer: {len(dumps)} backups, {sum(objs.values())} bytes; "
          f"oldest {dumps[0] if dumps else '-'}; newest {dumps[-1] if dumps else '-'}; unpaired {len(unpaired)}")
    if unpaired:
        fail("unpaired backup objects (dump without manifest or manifest without dump): " + ", ".join(sorted(unpaired)))


def main(argv):
    commands = {"sha256": 3, "upload": 6, "download": 5, "check": 5, "inventory": 2}
    if len(argv) < 2 or commands.get(argv[1]) != len(argv):
        fail("usage: r2_transfer.py sha256 <file> | upload <file> <key> <dump-sha256> <toc-entries> | "
             "download <key> <file> <dump-sha256-out> | check <file> <sha256> <label> | inventory")
    if argv[1] == "sha256":
        print(sha256_file(argv[2]))
    elif argv[1] == "upload":
        upload(argv[2], argv[3], argv[4], argv[5])
    elif argv[1] == "download":
        download(argv[2], argv[3], argv[4])
    elif argv[1] == "check":
        check(argv[2], argv[3], argv[4])
    else:
        inventory()


if __name__ == "__main__":
    main(sys.argv)
