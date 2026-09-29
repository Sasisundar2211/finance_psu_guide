"""Weekly copy of R2 content objects into the backup bucket (DECISIONS.md D26, REQ-OPS-02).

    python r2_content_copy.py

Copies every object under CONTENT_PREFIX in the private content bucket to
`backups/content/<same key>` in the backup bucket, if it is not there yet. Content keys are
immutable (`<CMS_R2_PREFIX>/assets/<uuid>.pdf`), so only new objects are copied.

Least privilege (D26): two credential sets, never one token with both rights.
  source (read only):  R2_CONTENT_BUCKET, R2_CONTENT_ACCESS_KEY_ID, R2_CONTENT_SECRET_ACCESS_KEY
  target (write only): R2_BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
  shared:              R2_ENDPOINT_URL, CONTENT_PREFIX (e.g. "prod/assets/")

It never deletes or overwrites. An existing backup copy whose size differs from the source means
the immutability assumption broke, so the run fails loudly instead of overwriting. Output is counts
and error classes only; no credential, and no object key beyond the prefix, is printed.
"""

import os
import re
import sys
import tempfile

BACKUP_CONTENT_PREFIX = "backups/content/"
_KEY_OK = re.compile(r"^[A-Za-z0-9._/-]+$")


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


def copy_new(source, source_bucket, target, target_bucket, prefix, workdir):
    """Returns (copied, already_present). Raises CopyError on any inconsistency."""
    check_prefix(prefix)
    src = list_sizes(source, source_bucket, prefix)
    dst = list_sizes(target, target_bucket, BACKUP_CONTENT_PREFIX + prefix)
    copied = present = 0
    for key, size in sorted(src.items()):
        check_key(key, prefix)
        dest_key = BACKUP_CONTENT_PREFIX + key
        if dest_key in dst:
            if dst[dest_key] != size:
                raise CopyError("a backup copy differs in size from its source (immutable key changed)")
            present += 1
            continue
        local = os.path.join(workdir, "object.bin")
        source.download_file(source_bucket, key, local)
        if os.path.getsize(local) != size:
            raise CopyError("downloaded size differs from the listing")
        target.upload_file(local, target_bucket, dest_key)
        stored = target.head_object(Bucket=target_bucket, Key=dest_key)["ContentLength"]
        os.remove(local)
        if stored != size:
            raise CopyError("upload verification failed (size mismatch)")
        copied += 1
    return copied, present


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


def main():
    missing = [n for n in REQUIRED_ENV if not os.environ.get(n, "").strip()]
    if missing:
        print("r2-content-copy: missing environment variables: " + ", ".join(missing), file=sys.stderr)
        return 1
    env = {n: os.environ[n].strip() for n in REQUIRED_ENV}
    try:
        source = _client(env["R2_CONTENT_ACCESS_KEY_ID"], env["R2_CONTENT_SECRET_ACCESS_KEY"])
        target = _client(env["R2_ACCESS_KEY_ID"], env["R2_SECRET_ACCESS_KEY"])
        with tempfile.TemporaryDirectory(prefix="psu-content-") as workdir:
            copied, present = copy_new(source, env["R2_CONTENT_BUCKET"], target, env["R2_BUCKET_NAME"],
                                       env["CONTENT_PREFIX"], workdir)
    except CopyError as exc:
        print(f"r2-content-copy: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:  # botocore errors: report the class/code only, never a credential
        code = getattr(exc, "response", {}).get("Error", {}).get("Code", "") if hasattr(exc, "response") else ""
        print(f"r2-content-copy: failed: {type(exc).__name__} {code}".rstrip(), file=sys.stderr)
        return 1
    print(f"r2-content-copy: copied {copied}, already present {present}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
