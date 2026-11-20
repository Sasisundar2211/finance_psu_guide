"""Weekly copy of R2 content objects into the backup bucket (DECISIONS.md D26, REQ-OPS-02).

    python r2_content_copy.py                                  # copy new objects, verify all, write a manifest
    python r2_content_copy.py restore <manifest-key> <empty-dir>   # rebuild a manifest's objects locally, verified

Copies every object under CONTENT_PREFIX in the private content bucket to
`backups/content/<same key>` in the backup bucket, if it is not there yet. Content keys are
immutable (`<CMS_R2_PREFIX>/assets/<uuid>.pdf`), so only new objects are copied.

Integrity (security audit R4, 2026-10-26): every run hashes (SHA-256) each source object and its backup
copy; a new copy is read back and compared; any difference fails the run. The run then writes a
write-once manifest `backups/manifests/content-<UTC stamp>.json` (key, size, SHA-256, copied/verified per
object). `restore` downloads a manifest's objects from the backup bucket into an empty local directory
and fails unless every size and SHA-256 matches.

Least privilege (D26): two credential sets, never one token with both rights.
  source (read only):  R2_CONTENT_BUCKET, R2_CONTENT_ACCESS_KEY_ID, R2_CONTENT_SECRET_ACCESS_KEY
  target (backup bucket only; read + write, the run reads copies back to verify; never deletes):
                       R2_BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
  shared:              R2_ENDPOINT_URL, CONTENT_PREFIX (e.g. "prod/assets/")

It never deletes or overwrites (retention, D28: no deletion until a client-confirmed policy). An existing
backup copy whose size or SHA-256 differs from the source means the immutability assumption broke, so the
run fails loudly instead of overwriting. Output is counts and error classes only; no credential, and no
object key beyond the prefix, is printed.
"""

import hashlib
import json
import os
import re
import sys
import tempfile
from datetime import datetime, timezone

BACKUP_CONTENT_PREFIX = "backups/content/"
MANIFEST_PREFIX = "backups/manifests/"
MANIFEST_FORMAT = "psu-content-manifest/1"
_KEY_OK = re.compile(r"^[A-Za-z0-9._/-]+$")
_SHA256 = re.compile(r"^[0-9a-f]{64}$")


class CopyError(Exception):
    pass


def check_prefix(prefix):
    if not prefix or not prefix.endswith("/") or prefix.startswith("/") or ".." in prefix \
            or not _KEY_OK.match(prefix) or prefix.startswith("backups/"):
        raise CopyError("CONTENT_PREFIX must be a relative key prefix ending in '/', outside backups/")


def check_key(key, prefix):
    if not key.startswith(prefix) or ".." in key or not _KEY_OK.match(key):
        raise CopyError("unexpected source key shape; refusing to copy")


def list_sizes(client, bucket, prefix):
    sizes = {}
    for page in client.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=prefix):
        for obj in page.get("Contents", []):
            sizes[obj["Key"]] = obj["Size"]
    return sizes


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def fetch_hash(client, bucket, key, path):
    """Download to `path`, return (size, sha256)."""
    client.download_file(bucket, key, path)
    return os.path.getsize(path), sha256_file(path)


def copy_new(source, source_bucket, target, target_bucket, prefix, workdir, stamp=None):
    """Returns (copied, already_present, manifest_key). Raises CopyError on any inconsistency."""
    check_prefix(prefix)
    stamp = stamp or datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    manifest_key = f"{MANIFEST_PREFIX}content-{stamp}.json"
    if manifest_key in list_sizes(target, target_bucket, MANIFEST_PREFIX):
        raise CopyError("a manifest for this run already exists; refusing to overwrite")
    src = list_sizes(source, source_bucket, prefix)
    dst = list_sizes(target, target_bucket, BACKUP_CONTENT_PREFIX + prefix)
    local = os.path.join(workdir, "object.bin")
    entries, copied, present = [], 0, 0
    for key, size in sorted(src.items()):
        check_key(key, prefix)
        dest_key = BACKUP_CONTENT_PREFIX + key
        src_size, src_sha = fetch_hash(source, source_bucket, key, local)
        os.remove(local)
        if src_size != size:
            raise CopyError("downloaded size differs from the listing")
        if dest_key in dst:
            if dst[dest_key] != size:
                raise CopyError("a backup copy differs in size from its source (immutable key changed)")
            _, dst_sha = fetch_hash(target, target_bucket, dest_key, local)
            os.remove(local)
            if dst_sha != src_sha:
                raise CopyError("checksum mismatch: a backup copy differs from its source (immutable key changed)")
            present += 1
            status = "verified"
        else:
            source.download_file(source_bucket, key, local)
            if sha256_file(local) != src_sha:
                raise CopyError("checksum mismatch: source changed while copying")
            target.upload_file(local, target_bucket, dest_key)
            os.remove(local)
            stored = target.head_object(Bucket=target_bucket, Key=dest_key)["ContentLength"]
            if stored != size:
                raise CopyError("upload verification failed (size mismatch)")
            _, back_sha = fetch_hash(target, target_bucket, dest_key, local)
            os.remove(local)
            if back_sha != src_sha:
                raise CopyError("checksum mismatch after upload: stored copy differs from the source")
            copied += 1
            status = "copied"
        entries.append({"key": key, "backup_key": dest_key, "size": size, "sha256": src_sha, "status": status})
    manifest = {"format": MANIFEST_FORMAT, "kind": "r2-content", "created_utc": stamp, "prefix": prefix,
                "objects": entries, "count": len(entries), "total_bytes": sum(e["size"] for e in entries),
                "source": {"github_run_id": os.environ.get("GITHUB_RUN_ID", ""),
                           "github_sha": os.environ.get("GITHUB_SHA", "")}}
    body = (json.dumps(manifest, indent=1, sort_keys=True) + "\n").encode()
    path = os.path.join(workdir, "manifest.json")
    with open(path, "wb") as fh:
        fh.write(body)
    target.upload_file(path, target_bucket, manifest_key)
    os.remove(path)
    _, back_sha = fetch_hash(target, target_bucket, manifest_key, local)
    os.remove(local)
    if back_sha != hashlib.sha256(body).hexdigest():
        raise CopyError("checksum mismatch after uploading the manifest")
    return copied, present, manifest_key


def restore_to_dir(target, target_bucket, manifest_key, out_dir):
    """Download every object a manifest lists from the backup bucket into an EMPTY directory, verified.
    Returns (count, total_bytes)."""
    if not manifest_key.startswith(MANIFEST_PREFIX) or ".." in manifest_key or not _KEY_OK.match(manifest_key):
        raise CopyError(f"manifest key must be under {MANIFEST_PREFIX}")
    if os.path.exists(out_dir) and os.listdir(out_dir):
        raise CopyError("restore directory is not empty; refusing to overwrite")
    os.makedirs(out_dir, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="psu-content-") as work:
        path = os.path.join(work, "manifest.json")
        target.download_file(target_bucket, manifest_key, path)
        with open(path, encoding="utf-8") as fh:
            try:
                manifest = json.load(fh)
            except ValueError:
                raise CopyError("manifest is not valid JSON") from None
    if manifest.get("format") != MANIFEST_FORMAT or not isinstance(manifest.get("objects"), list):
        raise CopyError("not a content manifest")
    total = 0
    for entry in manifest["objects"]:
        key, backup_key = entry.get("key", ""), entry.get("backup_key", "")
        check_key(key, manifest.get("prefix", ""))
        if backup_key != BACKUP_CONTENT_PREFIX + key or not _SHA256.match(str(entry.get("sha256", ""))):
            raise CopyError("malformed manifest entry")
        dest = os.path.join(out_dir, *key.split("/"))
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        size, sha = fetch_hash(target, target_bucket, backup_key, dest)
        if size != entry["size"] or sha != entry["sha256"]:
            raise CopyError("checksum mismatch: a restored object differs from the manifest")
        total += size
    return len(manifest["objects"]), total


def _client(key_id, secret):
    import boto3
    from botocore.config import Config
    return boto3.client(
        "s3", endpoint_url=os.environ["R2_ENDPOINT_URL"].strip(), region_name="auto",
        aws_access_key_id=key_id, aws_secret_access_key=secret,
        config=Config(signature_version="s3v4", connect_timeout=10, read_timeout=120,
                      retries={"max_attempts": 3}, request_checksum_calculation="when_required",
                      response_checksum_validation="when_required"))


REQUIRED_ENV = ("R2_ENDPOINT_URL", "CONTENT_PREFIX",
                "R2_CONTENT_BUCKET", "R2_CONTENT_ACCESS_KEY_ID", "R2_CONTENT_SECRET_ACCESS_KEY",
                "R2_BUCKET_NAME", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY")
RESTORE_ENV = ("R2_ENDPOINT_URL", "R2_BUCKET_NAME", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY")


def _report(exc):
    if isinstance(exc, CopyError):
        print(f"r2-content-copy: {exc}", file=sys.stderr)
    else:  # botocore errors: report the class/code only, never a credential
        code = getattr(exc, "response", {}).get("Error", {}).get("Code", "") if hasattr(exc, "response") else ""
        print(f"r2-content-copy: failed: {type(exc).__name__} {code}".rstrip(), file=sys.stderr)
    return 1


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    restore = bool(argv) and argv[0] == "restore"
    if argv and (not restore or len(argv) != 3):
        print("usage: r2_content_copy.py | r2_content_copy.py restore <manifest-key> <empty-dir>", file=sys.stderr)
        return 2
    required = RESTORE_ENV if restore else REQUIRED_ENV
    missing = [n for n in required if not os.environ.get(n, "").strip()]
    if missing:
        print("r2-content-copy: missing environment variables: " + ", ".join(missing), file=sys.stderr)
        return 1
    env = {n: os.environ[n].strip() for n in required}
    try:
        target = _client(env["R2_ACCESS_KEY_ID"], env["R2_SECRET_ACCESS_KEY"])
        if restore:
            count, total = restore_to_dir(target, env["R2_BUCKET_NAME"], argv[1], argv[2])
            print(f"r2-content-copy: restored {count} objects ({total} bytes), every SHA-256 matches the manifest")
            return 0
        source = _client(env["R2_CONTENT_ACCESS_KEY_ID"], env["R2_CONTENT_SECRET_ACCESS_KEY"])
        with tempfile.TemporaryDirectory(prefix="psu-content-") as workdir:
            copied, present, manifest_key = copy_new(source, env["R2_CONTENT_BUCKET"], target, env["R2_BUCKET_NAME"],
                                                     env["CONTENT_PREFIX"], workdir)
    except Exception as exc:  # CopyError or botocore: fail loudly, without credentials
        return _report(exc)
    print(f"r2-content-copy: copied {copied}, already present and SHA-256-verified {present}; manifest {manifest_key}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
