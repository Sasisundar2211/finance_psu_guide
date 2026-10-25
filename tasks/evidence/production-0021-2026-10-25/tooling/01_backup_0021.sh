#!/usr/bin/env bash
# Migration 0021 (D48): PRODUCTION pre-migration backup + restore rehearsal (operator script, not shipped; mirrors
# serverless/scripts/rehearse_restore.sh steps 2–5 for the guarded production target).
#
#   bash 01_backup_0021.sh <keep dir outside the repo>
#
# 1. neon_prod.identify (pinned project/endpoint/default branch, never dev, never a pooler).
# 2. pg_dump --format=custom --no-owner --no-acl in a READ-ONLY session; source row counts + content digests.
# 3. AES-256-CBC/PBKDF2 (same openssl parameters as deploy/backup/entrypoint.sh); wrong passphrase refused;
#    decrypt round-trip digest equal; plaintext removed. Passphrase -> <keep>/keys/<name>.pass (owner-only).
# 4. pg_restore --single-transaction --exit-on-error into a NEW disposable PostgreSQL 18 container.
# 5. Restored digests must equal the source.
# 6. Rehearsal on the COPY only: the REAL neon_prod.py cmd_plan/cmd_migrate of the release worktree (rehearse_0021.py: 0021 + rollback round trip).
# 7. Manifest (neon_prod.py check_backup format) written only if 1–5 passed.
# Nothing is written to Neon, R2 or Cloudflare. Secrets travel only in the environment, never printed.
set -euo pipefail
export MSYS_NO_PATHCONV=1
KEEP="${1:?usage: 01_backup_0021.sh <keep dir outside the repo>}"
SL=/d/financepsuguide-0021-release/serverless
RELEASE_WT=/d/financepsuguide-0021-release
RELEASE_SHA=f84bf296041cd797a328cb9256fca3b5b0e46614   # main = PR #1 head (D46+D47+D48); with 0020 applied, 0021 is the only pending file; the release worktree must be exactly this commit
PY=/d/financepsuguide/.venv/Scripts/python.exe
IMAGE="postgres:18-alpine"
TARGET="psu-prod-rehearsal-$(date +%s)"
PORT=55434
case "$(cd "$KEEP" 2>/dev/null && pwd || echo "$KEEP")" in /d/financepsuguide*) echo "keep dir must be outside the repositories"; exit 1;; esac
mkdir -p "$KEEP/keys" && chmod 700 "$KEEP/keys"
KEEP="$(cd "$KEEP" && pwd -W 2>/dev/null || pwd)"
WORK="$KEEP/.work-$$"; mkdir -p "$WORK"
die() { echo "PRODUCTION BACKUP FAILED: $*" >&2; exit 1; }
step() { echo "[$(date +%H:%M:%S)] $*"; }
cleanup() { docker rm -f "$TARGET" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

step "1 guard: release worktree at RELEASE_SHA; neon_prod identify (production target only)"
[ "$(git -C "$(cygpath -m "$RELEASE_WT")" rev-parse HEAD)" = "$RELEASE_SHA" ] || die "release worktree is not at $RELEASE_SHA"
[ -z "$(git -C "$(cygpath -m "$RELEASE_WT")" status --porcelain)" ] || die "release worktree has local changes"
IDENT="$(cd "$SL/scripts" && "$PY" -c 'import neon_prod as n; e=n.load_env(); ep,b=n.identify(e)')" || die "identify refused"
echo "   $IDENT"
read -r PROJECT ENDPOINT < <(cd "$SL/scripts" && "$PY" -c 'import neon_prod as n; e=n.load_env(); print(e["PRODUCTION_PROJECT_ID"], e["PRODUCTION_ENDPOINT_ID"])' | tr -d '\r')
PGURL="$(cd "$SL/scripts" && "$PY" -c 'import neon_prod as n; print(n.load_env()["NEON_MIGRATION_DATABASE_URL"])' | tr -d '\r')"
export PGURL

step "2 dump (read-only session, custom format, no owner, no acl)"
CREATED_AT="$(date +%s)"
docker run --rm -e PGURL -e PGOPTIONS="-c default_transaction_read_only=on" -v "$WORK:/out" "$IMAGE" \
  sh -c 'pg_dump --version && pg_dump "$PGURL" --format=custom --no-owner --no-acl -f /out/prod.dump && pg_restore --list /out/prod.dump > /out/toc.txt' \
  || die "pg_dump"
DIGEST_SQL="SELECT n.nspname||'.'||c.relname,
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text,
  (xpath('/row/h/text()', query_to_xml(format('SELECT coalesce(md5(string_agg(md5(t::text), '''' ORDER BY md5(t::text))), ''empty'') AS h FROM %I.%I t', n.nspname, c.relname), false, true, '')))[1]::text
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%'
ORDER BY 1"
export DIGEST_SQL
docker run --rm -e PGURL -e PGOPTIONS="-c default_transaction_read_only=on" -e DIGEST_SQL "$IMAGE" \
  sh -c 'psql "$PGURL" -tA -F "|" -v ON_ERROR_STOP=1 -c "$DIGEST_SQL"' > "$WORK/source-digests.txt" || die "source digests"
[ -s "$WORK/source-digests.txt" ] || die "source digests empty"
unset PGURL
echo "   dump bytes: $(wc -c < "$WORK/prod.dump"); TOC entries: $(grep -cv '^;' "$WORK/toc.txt"); tables: $(wc -l < "$WORK/source-digests.txt")"
echo "   source rows per table: $(awk -F'|' '{print $1"="$2}' "$WORK/source-digests.txt" | tr '\n' ' ')"

step "3 encrypt, wrong passphrase refused, decrypt round-trip, remove plaintext"
NAME="production-${PROJECT}-$(date -d @"$CREATED_AT" +%Y%m%dT%H%M%S)-pre-0021.dump.enc"
BACKUP_AES_PASSPHRASE="$(openssl rand -base64 36)"; export BACKUP_AES_PASSPHRASE
PLAIN_SHA="$(sha256sum "$WORK/prod.dump" | cut -c1-64)"
openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_AES_PASSPHRASE -in "$WORK/prod.dump" -out "$KEEP/$NAME" || die "encrypt"
( umask 077; printf '%s' "$BACKUP_AES_PASSPHRASE" > "$KEEP/keys/$NAME.pass" )
rm -f "$WORK/prod.dump"
[ "$(head -c 8 "$KEEP/$NAME")" = "Salted__" ] || die "not an openssl salted file"
if BACKUP_AES_PASSPHRASE="wrong-$RANDOM" openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_AES_PASSPHRASE \
     -in "$KEEP/$NAME" -out /dev/null 2>/dev/null; then die "wrong passphrase decrypted"; fi
echo "   wrong passphrase: refused"
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_AES_PASSPHRASE -in "$KEEP/$NAME" -out "$WORK/prod.dump" || die "decrypt"
unset BACKUP_AES_PASSPHRASE
[ "$(sha256sum "$WORK/prod.dump" | cut -c1-64)" = "$PLAIN_SHA" ] || die "decrypted bytes differ"
ENC_SHA="$(sha256sum "$KEEP/$NAME" | cut -c1-64)"
echo "   decrypted sha256 matches the dump; encrypted sha256 ${ENC_SHA:0:12}…"

step "4 restore into a NEW disposable PostgreSQL 18 ($TARGET, 127.0.0.1:$PORT)"
docker run -d --name "$TARGET" -e POSTGRES_PASSWORD=rehearsal-local-only -p "127.0.0.1:$PORT:5432" "$IMAGE" >/dev/null
for _ in $(seq 1 30); do docker exec "$TARGET" pg_isready -U postgres -q && break; sleep 1; done
grep -vE "EXTENSION - pg_session_jwt|COMMENT - EXTENSION pg_session_jwt" "$WORK/toc.txt" > "$WORK/toc.filtered"
cat > "$WORK/pre.sql" <<'SQL'
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['neon_auth','authenticated','anonymous','authenticator','neon_service','neondb_owner','psu_worker'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('CREATE ROLE %I NOLOGIN', r); END IF;
  END LOOP; END $$;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.user_id() RETURNS text LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub' $$;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT CASE WHEN auth.user_id() ~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' THEN auth.user_id()::uuid END $$;
SQL
docker exec "$TARGET" createdb -U postgres restored
for f in prod.dump toc.filtered pre.sql; do docker cp "$WORK/$f" "$TARGET:/tmp/$f" >/dev/null; done
docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/pre.sql || die "target preparation"
docker exec "$TARGET" pg_restore -U postgres -d restored --no-owner --no-acl --single-transaction --exit-on-error \
  -L /tmp/toc.filtered /tmp/prod.dump || die "pg_restore (single transaction rolled back)"
docker exec "$TARGET" rm -f /tmp/prod.dump; rm -f "$WORK/prod.dump"
echo "   restored; excluded TOC entries: $(( $(wc -l < "$WORK/toc.txt") - $(wc -l < "$WORK/toc.filtered") ))"

step "5 verify the restored copy"
q() { docker exec -e DIGEST_SQL "$TARGET" psql -U postgres -d restored -tA -F "|" -v ON_ERROR_STOP=1 -c "$1"; }
q "$DIGEST_SQL" > "$WORK/restored-digests.txt"
diff -u "$WORK/source-digests.txt" "$WORK/restored-digests.txt" > "$WORK/digest-diff.txt" || die "restored data differs"
echo "   $(wc -l < "$WORK/source-digests.txt") tables: row counts and content digests identical"

step "6 rehearsal on the COPY only: the REAL release neon_prod.py applies 0021 (rehearse_0021.py)"
MIG_OK=1
"$PY" "$(cygpath -m "$(dirname "$0")")/rehearse_0021.py" "postgresql://postgres:rehearsal-local-only@127.0.0.1:$PORT/restored" "$PROJECT" || MIG_OK=0
# 0021: a manifest is evidence that neon_prod.py migrate accepts, so none is written unless the copy rehearsal passed.
# The encrypted dump stays in <keep> either way (a verified backup is never deleted).
[ "$MIG_OK" = 1 ] || { echo "   copy migration rehearsal: FAIL — NO manifest written (backup kept: $KEEP/$NAME)"; exit 3; }

step "7 manifest (restore verified by steps 4–5, copy rehearsal passed in step 6)"
MANIFEST="$KEEP/${NAME%.dump.enc}.manifest.json"
"$PY" - "$MANIFEST" <<EOF
import json, sys
json.dump({"project_id": "$PROJECT", "endpoint_id": "$ENDPOINT", "file": "$KEEP/$NAME",
           "encrypted_sha256": "$ENC_SHA", "plaintext_sha256": "$PLAIN_SHA", "created_at": $CREATED_AT,
           "restore_verified": True, "restore_target": "disposable $IMAGE container (removed)",
           "tables_verified": $(wc -l < "$WORK/source-digests.txt"),
           "copy_rehearsal_neon_prod_migrate": bool($MIG_OK),
           "release": "0021 $(git -C "$(cygpath -m /d/financepsuguide-0021-release)" rev-parse HEAD)",
           "passphrase_file": "$KEEP/keys/$NAME.pass"}, open(sys.argv[1], "w"), indent=2)
EOF
echo "$ENC_SHA  $NAME" >> "$KEEP/SHA256SUMS"
echo "   manifest: $MANIFEST"
echo "   backup:   $KEEP/$NAME"
echo "   restore verified: yes; copy migration rehearsal: $([ $MIG_OK = 1 ] && echo PASS || echo FAIL)"
[ "$MIG_OK" = 1 ] || exit 3
