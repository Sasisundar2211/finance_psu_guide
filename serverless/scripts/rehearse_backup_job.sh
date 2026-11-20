#!/usr/bin/env bash
# Local rehearsal of the D26 serverless backup job (.github/workflows/neon-backup.yml), DEVELOPMENT ONLY.
#
#   bash serverless/scripts/rehearse_backup_job.sh <workdir outside the repo>
#
# Runs the REAL deploy/backup/entrypoint.sh and the REAL r2_transfer.py (image built from
# deploy/backup/Dockerfile) against Neon `phase9-development` with the job's settings: PGSSLMODE=verify-full
# + system CAs, read-only session. The only substitution is the R2 client: a shim swaps r2_transfer's
# boto3 client for a directory (<workdir>/bucket), so every integrity rule of the helper runs unchanged.
# Checks (security audit R4, 2026-10-26):
#   1. exactly one *.dump.enc and its *.manifest.json; manifest fields; no plaintext dump in <workdir>;
#   2. the artifact is not a readable archive without decryption;
#   3. `entrypoint.sh verify`: SHA-256 of the object and of the decrypted dump match the manifest;
#   4. a tampered object (same size) and a tampered manifest dump checksum both FAIL verify explicitly;
#   5. a wrong passphrase fails;
#   6. restore into a NEW disposable PostgreSQL 18: per-table row counts and content digests equal the source
#      (Neon-only pg_session_jwt excluded and its roles/auth stubs pre-created, as rehearse_restore.sh does);
#   7. `r2_transfer.py inventory`: 1 backup, 0 unpaired objects, nothing deleted.
# Nothing is written to Neon, R2 or Cloudflare. Credentials and the passphrase travel only in the
# environment and are never printed.
set -euo pipefail
# Git Bash: keep container paths literal for docker only (python still needs path conversion).
dk() { MSYS_NO_PATHCONV=1 docker "$@"; }
die() { echo "FAIL: $*" >&2; exit 1; }
WORK="${1:?usage: rehearse_backup_job.sh <workdir>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
ROOT_W="$(cd "$ROOT" && (pwd -W 2>/dev/null || pwd))"
case "$(cd "$WORK" 2>/dev/null && pwd || echo "$WORK")" in "$ROOT"*) echo "workdir must be outside the repo"; exit 1;; esac
mkdir -p "$WORK/bucket" "$WORK/stub"
WORK_W="$(cd "$WORK" && (pwd -W 2>/dev/null || pwd))"
TARGET="psu-backup-rehearsal-$$"
NET="psu-backup-rehearsal-net-$$"
cleanup() { dk rm -f "$TARGET" >/dev/null 2>&1 || true; dk network rm "$NET" >/dev/null 2>&1 || true; }
trap cleanup EXIT

PY="${PYTHON:-python}"
"$PY" "$HERE/neon_dev.py" verify >/dev/null   # refuses unless the target is phase9-development

# Connection parts from the git-ignored env file; exported, never echoed.
eval "$("$PY" - "$ROOT/serverless/.env.neon.development" <<'EOF'
import re, sys, shlex
from urllib.parse import urlsplit, unquote
env = dict(m.groups() for m in (re.match(r"^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$", l) for l in open(sys.argv[1], encoding="utf-8")) if m)
u = urlsplit(env["NEON_MIGRATION_DATABASE_URL"].strip().strip('"').strip("'"))
for k, v in (("DB_HOST", u.hostname), ("DB_NAME", u.path.lstrip("/")), ("DB_USER", unquote(u.username)), ("DB_PASSWORD", unquote(u.password))):
    print(f"export {k}={shlex.quote(v)}")
EOF
)"
export BACKUP_AES_PASSPHRASE="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
export R2_BUCKET_NAME=rehearsal R2_ENDPOINT_URL=https://rehearsal.invalid R2_ACCESS_KEY_ID=rehearsal R2_SECRET_ACCESS_KEY=rehearsal

# Directory-backed stand-in for the boto3 client; everything else is the real /opt/backup/r2_transfer.py.
cat > "$WORK/stub/r2_fs.py" <<'EOF'
import importlib.util, os, shutil, sys
from botocore.exceptions import ClientError
spec = importlib.util.spec_from_file_location("r2_transfer", "/opt/backup/r2_transfer.py")
r2t = importlib.util.module_from_spec(spec); spec.loader.exec_module(r2t)
ROOT = "/bucket"
def p(key): return os.path.join(ROOT, *key.split("/"))
class FsClient:
    def head_object(self, Bucket, Key):
        if not os.path.isfile(p(Key)): raise ClientError({"Error": {"Code": "404"}}, "HeadObject")
        return {"ContentLength": os.path.getsize(p(Key))}
    def upload_file(self, path, bucket, key):
        os.makedirs(os.path.dirname(p(key)), exist_ok=True); shutil.copyfile(path, p(key))
    def download_file(self, bucket, key, path):
        if not os.path.isfile(p(key)): raise ClientError({"Error": {"Code": "404"}}, "GetObject")
        shutil.copyfile(p(key), path)
    def get_paginator(self, name):
        class P:
            def paginate(self, Bucket, Prefix):
                out = []
                for d, _, files in os.walk(ROOT):
                    for f in files:
                        k = os.path.relpath(os.path.join(d, f), ROOT).replace(os.sep, "/")
                        if k.startswith(Prefix): out.append({"Key": k, "Size": os.path.getsize(os.path.join(d, f))})
                yield {"Contents": sorted(out, key=lambda o: o["Key"])}
        return P()
r2t.make_client = lambda: (FsClient(), "rehearsal")
r2t.main(sys.argv)
EOF

run_job() {  # entrypoint.sh <args> with the job's settings, the real helper behind the directory shim
  dk run --rm -e DB_HOST -e DB_NAME -e DB_USER -e DB_PASSWORD -e BACKUP_AES_PASSPHRASE \
    -e R2_BUCKET_NAME -e R2_ENDPOINT_URL -e R2_ACCESS_KEY_ID -e R2_SECRET_ACCESS_KEY \
    -e PGSSLMODE=verify-full -e PGSSLROOTCERT=system -e PGOPTIONS="-c default_transaction_read_only=on" \
    -e R2_HELPER=/stub/r2_fs.py -v "$WORK_W/stub:/stub:ro" -v "$WORK_W/bucket:/bucket" \
    psu-backup:local "$@"
}

dk build -q -t psu-backup:local "$ROOT_W/deploy/backup" >/dev/null
echo "== job run (entrypoint.sh backup) =="
run_job backup

# Source digests right after the dump (read-only), for step 6.
DIGEST_SQL="SELECT n.nspname||'.'||c.relname,
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text,
  (xpath('/row/h/text()', query_to_xml(format('SELECT coalesce(md5(string_agg(md5(t::text), '''' ORDER BY md5(t::text))), ''empty'') AS h FROM %I.%I t', n.nspname, c.relname), false, true, '')))[1]::text
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r' AND n.nspname IN ('public','app_private','cms','neon_auth','psu_meta')
ORDER BY 1"
export DIGEST_SQL
dk run --rm -e DB_HOST -e DB_NAME -e DB_USER -e DB_PASSWORD -e DIGEST_SQL -e PGSSLMODE=verify-full -e PGSSLROOTCERT=system \
  -e PGOPTIONS="-c default_transaction_read_only=on" --entrypoint sh psu-backup:local -c \
  'PGPASSWORD="$DB_PASSWORD" psql -h "$DB_HOST" -U "$DB_USER" -d "$DB_NAME" -tA -F "|" -v ON_ERROR_STOP=1 -c "$DIGEST_SQL"' \
  > "$WORK/source-digests.txt" || die "source digests"
[ -s "$WORK/source-digests.txt" ] || die "source digests empty"

echo "== checks =="
B="$WORK/bucket/backups/postgres"
n=$(ls "$B"/*.dump.enc | wc -l); [ "$n" -eq 1 ] || die "$n artifacts"
ART="$(basename "$(ls "$B"/*.dump.enc)")"; KEY="backups/postgres/$ART"; MAN="$B/${ART%.dump.enc}.manifest.json"
[ -s "$B/$ART" ] && [ -s "$MAN" ] || die "artifact or manifest missing"
"$PY" - "$MAN" "$KEY" "$B/$ART" <<'EOF' || die "manifest content"
import hashlib, json, os, sys
m = json.load(open(sys.argv[1])); art = sys.argv[3]
assert m["format"] == "psu-backup-manifest/1" and m["object_key"] == sys.argv[2], "identity"
assert m["encrypted"]["size"] == os.path.getsize(art), "size"
assert m["encrypted"]["sha256"] == hashlib.sha256(open(art, "rb").read()).hexdigest(), "sha256"
assert m["dump"]["toc_entries"] > 0 and len(m["dump"]["sha256"]) == 64 and m["pg_dump_version"].startswith("pg_dump"), "dump fields"
print(f"PASS 1: {os.path.basename(art)} + manifest ({m['encrypted']['size']} bytes, sha256 {m['encrypted']['sha256'][:16]}…, {m['dump']['toc_entries']} TOC entries)")
EOF
if find "$WORK" -name '*.custom' | grep -q .; then die "plaintext dump left"; fi
echo "PASS 1b: no plaintext dump in workdir"
if dk run --rm -v "$WORK_W/bucket:/bucket:ro" --entrypoint sh psu-backup:local -c "pg_restore --list /bucket/$KEY" >/dev/null 2>&1; then
  die "artifact readable without decryption"; fi
echo "PASS 2: artifact is not readable without decryption"

run_job verify "$KEY" >/dev/null || die "verify of the untouched backup"
echo "PASS 3: entrypoint verify — object and decrypted dump SHA-256 match the manifest"

cp "$B/$ART" "$WORK/art.orig"; cp "$MAN" "$WORK/man.orig"
"$PY" -c "import sys; p=sys.argv[1]; b=bytearray(open(p,'rb').read()); b[len(b)//2]^=1; open(p,'wb').write(b)" "$B/$ART"
out=$(run_job verify "$KEY" 2>&1) && die "tampered object passed verify"
grep -q "checksum mismatch" <<<"$out" || die "tampered object failed without a checksum message"
cp "$WORK/art.orig" "$B/$ART"
"$PY" -c "import json,sys; p=sys.argv[1]; m=json.load(open(p)); m['dump']['sha256']='0'*64; json.dump(m, open(p,'w'))" "$MAN"
out=$(run_job verify "$KEY" 2>&1) && die "tampered manifest passed verify"
grep -q "integrity check failed" <<<"$out" || die "tampered dump checksum failed without an integrity message"
cp "$WORK/man.orig" "$MAN"; rm -f "$WORK/art.orig" "$WORK/man.orig"
echo "PASS 4: tampered object (1 bit) and tampered manifest dump checksum both refused explicitly"

out=$(BACKUP_AES_PASSPHRASE="wrong-$BACKUP_AES_PASSPHRASE" run_job verify "$KEY" 2>&1) && die "wrong passphrase passed verify"
grep -q "decryption failed" <<<"$out" || die "wrong passphrase failed for another reason"
echo "PASS 5: wrong passphrase fails"

echo "== restore into a NEW disposable PostgreSQL 18 =="
dk network create "$NET" >/dev/null
dk run -d --name "$TARGET" --network "$NET" -e POSTGRES_PASSWORD=rehearsal-local-only postgres:18-alpine >/dev/null
for _ in $(seq 1 30); do dk exec "$TARGET" pg_isready -U postgres -q && break; sleep 1; done
dk exec "$TARGET" createdb -U postgres restored
# Target prep for vanilla PostgreSQL (same as rehearse_restore.sh): Neon-only roles and auth.* stubs.
cat > "$WORK/stub/pre.sql" <<'SQL'
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['neon_auth','authenticated','anonymous','psu_worker','authenticator','neon_service','neondb_owner'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF;
  END LOOP; END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.user_id() RETURNS text LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub' $$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT CASE WHEN auth.user_id() ~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' THEN auth.user_id()::uuid END $$;
SQL
cat > "$WORK/stub/restore.sh" <<'EOF'
set -eu
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_AES_PASSPHRASE -in "/bucket/$KEY" -out /tmp/d
want=$(python -c 'import json,sys; print(json.load(open(sys.argv[1]))["dump"]["sha256"])' "/bucket/${KEY%.dump.enc}.manifest.json")
[ "$(sha256sum /tmp/d | cut -c1-64)" = "$want" ] || { echo "decrypted dump differs from the manifest"; exit 1; }
pg_restore --list /tmp/d | grep -vE "EXTENSION - pg_session_jwt|COMMENT - EXTENSION pg_session_jwt" > /tmp/toc
psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /stub/pre.sql
pg_restore -U postgres -d restored --no-owner --no-acl --single-transaction --exit-on-error -L /tmp/toc /tmp/d
rm -f /tmp/d
EOF
# Decrypt inside the backup image, check the manifest's dump SHA-256, restore in one transaction.
dk run --rm -e BACKUP_AES_PASSPHRASE -e PGPASSWORD=rehearsal-local-only -e PGHOST="$TARGET" -e KEY="$KEY" \
  --network "$NET" -v "$WORK_W/bucket:/bucket:ro" -v "$WORK_W/stub:/stub:ro" \
  --entrypoint sh psu-backup:local /stub/restore.sh || die "restore"
dk exec -e DIGEST_SQL "$TARGET" sh -c 'psql -U postgres -d restored -tA -F "|" -v ON_ERROR_STOP=1 -c "$DIGEST_SQL"' > "$WORK/restored-digests.txt"
diff -u "$WORK/source-digests.txt" "$WORK/restored-digests.txt" > "$WORK/digest-diff.txt" || die "restored data differs (digest-diff.txt)"
echo "PASS 6: restored $(wc -l < "$WORK/source-digests.txt") tables; row counts and content digests equal the source"

dk run --rm -e R2_BUCKET_NAME -e R2_ENDPOINT_URL -e R2_ACCESS_KEY_ID -e R2_SECRET_ACCESS_KEY \
  -v "$WORK_W/stub:/stub:ro" -v "$WORK_W/bucket:/bucket:ro" --entrypoint python psu-backup:local /stub/r2_fs.py inventory \
  | grep -q "1 backups, .* unpaired 0" || die "inventory"
echo "PASS 7: inventory — 1 backup, 0 unpaired objects; nothing deleted"
