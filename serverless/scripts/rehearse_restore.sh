#!/usr/bin/env bash
# Backup → restore → rollback rehearsal (D26 restore testing; D31 Neon), DEVELOPMENT ONLY.
#
#   bash serverless/scripts/rehearse_restore.sh <workdir>
#
# 1. Refuses unless neon_dev.py confirms the target is Neon `phase9-development`.
# 2. pg_dump --format=custom --no-owner --no-acl in a READ-ONLY session (D11.3/D26 flags).
# 3. AES-256-CBC/PBKDF2 encryption (same openssl parameters as deploy/backup/entrypoint.sh);
#    plaintext removed; wrong passphrase must fail.
# 4. Decrypt and pg_restore --single-transaction --exit-on-error into a NEW disposable local
#    PostgreSQL 18 container (isolated target; removed at the end).
# 5. Verify: per-table row counts AND content digests equal the source (read-only),
#    a sample entitlement query and a function call work on the copy.
# 6. Rollback rehearsal on the copy: 0004 down → checks → 0004 up → checks.
# 7. Rollback rehearsal on the copy for 0005 (R2 index): brought to "applied", down, up.
# Nothing is written to Neon, R2 or Cloudflare. Connection strings and the passphrase
# are passed through the environment only and never printed.
#
# 8. Rollback rehearsal on the copy for 0008; 9. the same for 0009 (practice, mocks, blog);
# 10. the same for 0010 (orders, verified-webhook grant); 11. the same for 0011 (renewal; function
# bodies only: up → down → up must leave every table's digest unchanged); 12. the same for 0013
# (mock_test_detail access metadata; function body only); 13. the same for 0012 (D32 limiter: new
# app_private tables/functions; smoke-calls d32_reset_identity against the REAL neon_auth schema); 14. the same
# for 0014 (D35 per-number SMS limits: smoke first send allowed, immediate resend denied 60 s).
# KEEP_DUMP_DIR=<dir outside the repo>: keep the ENCRYPTED dump that steps 4–5 restored and verified
# (a verified pre-change backup, e.g. before a migration) with the SHA-256 of both the encrypted and
# the plaintext bytes; its passphrase goes to <dir>/keys/<name>.pass (owner-only file, never printed).
# BACKUP_PASSPHRASE_FROM_ENV=1 (CI): use the owner-held BACKUP_AES_PASSPHRASE instead; no key file is written.
set -euo pipefail
export MSYS_NO_PATHCONV=1   # Git Bash on Windows: do not rewrite container paths

WORK="${1:?usage: rehearse_restore.sh <workdir>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
ROOT="$(cygpath -m "$ROOT" 2>/dev/null || echo "$ROOT")"
PY="${PY:-python}"
IMAGE="postgres:18-alpine"
TARGET="psu-rehearsal-$(date +%s)"
PORT="${REHEARSAL_PORT:-55433}"
mkdir -p "$WORK"
WORK="$(cd "$WORK" && pwd)"
WORK_M="$(cygpath -m "$WORK" 2>/dev/null || echo "$WORK")"
WORK="$WORK_M"   # native tools (openssl) cannot resolve MSYS mounts such as /tmp when conversion is off
die() { echo "REHEARSAL FAILED: $*" >&2; exit 1; }
step() { echo "[$(date +%H:%M:%S)] $*"; }
cleanup() { docker rm -f "$TARGET" >/dev/null 2>&1 || true; rm -f "$WORK/dev.dump" "$WORK/.passphrase"; }
trap cleanup EXIT

step "1 guard: target must be phase9-development"
( cd "$HERE" && "$PY" neon_dev.py verify ) | head -1 | grep -q "branch=phase9-development" || die "branch guard"
PGURL="$(cd "$HERE" && "$PY" -c 'import neon_dev; print(neon_dev.load_env()["NEON_MIGRATION_DATABASE_URL"])')"
export PGURL

step "2 dump (read-only session, custom format, no owner, no acl)"
docker run --rm -e PGURL -e PGOPTIONS="-c default_transaction_read_only=on" -v "$WORK_M:/out" "$IMAGE" \
  sh -c 'pg_dump --version && pg_dump "$PGURL" --format=custom --no-owner --no-acl -f /out/dev.dump && pg_restore --list /out/dev.dump > /out/toc.txt' \
  || die "pg_dump"
# Source digests for verification (read-only): rows and an order-independent content hash per table.
DIGEST_SQL="SELECT n.nspname||'.'||c.relname,
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text,
  (xpath('/row/h/text()', query_to_xml(format('SELECT coalesce(md5(string_agg(md5(t::text), '''' ORDER BY md5(t::text))), ''empty'') AS h FROM %I.%I t', n.nspname, c.relname), false, true, '')))[1]::text
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r' AND n.nspname IN ('public','app_private','cms','neon_auth','psu_meta')
ORDER BY 1"
export DIGEST_SQL
docker run --rm -e PGURL -e PGOPTIONS="-c default_transaction_read_only=on" -e DIGEST_SQL "$IMAGE" \
  sh -c 'psql "$PGURL" -tA -F "|" -v ON_ERROR_STOP=1 -c "$DIGEST_SQL"' > "$WORK/source-digests.txt" || die "source digests"
[ -s "$WORK/source-digests.txt" ] || die "source digests empty (query not run)"
unset PGURL
ls -l "$WORK/dev.dump" | awk '{print "   dump bytes:", $5}'

step "3 encrypt (AES-256-CBC, PBKDF2), remove plaintext, decrypt, wrong passphrase refused"
if [ "${BACKUP_PASSPHRASE_FROM_ENV:-0}" = "1" ]; then
  # CI (public repository): the passphrase is an owner-held protected secret; no key file is written,
  # so a kept dump is useless to anyone who can read the job's artifacts.
  [ "${#BACKUP_AES_PASSPHRASE}" -ge 32 ] || die "BACKUP_AES_PASSPHRASE (owner-held, >= 32 chars) required"
else
  BACKUP_AES_PASSPHRASE="$(openssl rand -base64 36)"
fi
export BACKUP_AES_PASSPHRASE
PLAIN_SHA="$(sha256sum "$WORK/dev.dump" | cut -c1-64)"
if [ -n "${KEEP_DUMP_DIR:-}" ]; then
  REPO="${ROOT%/serverless}"   # ROOT is already a native (mixed) path
  [ -n "$REPO" ] && [ "$REPO" != "$ROOT" ] || die "cannot determine the repository root"
  case "$(cygpath -m "$KEEP_DUMP_DIR" 2>/dev/null || echo "$KEEP_DUMP_DIR")" in
    "$REPO"|"$REPO"/*) die "KEEP_DUMP_DIR must be outside the repository";;
  esac
  mkdir -p "$KEEP_DUMP_DIR"
  KEPT="$KEEP_DUMP_DIR/phase9-development-$(date +%Y%m%dT%H%M%S).dump.enc"
fi
openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_AES_PASSPHRASE -in "$WORK/dev.dump" -out "$WORK/dev.dump.enc" || die "encrypt"
if [ -n "${KEPT:-}" ]; then
  if [ "${BACKUP_PASSPHRASE_FROM_ENV:-0}" != "1" ]; then
    mkdir -p "$KEEP_DUMP_DIR/keys" && chmod 700 "$KEEP_DUMP_DIR/keys"
    ( umask 077; printf '%s' "$BACKUP_AES_PASSPHRASE" > "$KEEP_DUMP_DIR/keys/$(basename "$KEPT").pass" )
  fi
  cp "$WORK/dev.dump.enc" "$KEPT" && cp "$WORK/toc.txt" "${KEPT%.dump.enc}.toc.txt"
  ENC_SHA="$(sha256sum "$KEPT" | cut -c1-64)"
  echo "$ENC_SHA  $(basename "$KEPT")" >> "$KEEP_DUMP_DIR/SHA256SUMS"
  echo "$PLAIN_SHA  $(basename "${KEPT%.enc}") (plaintext inside)" >> "$KEEP_DUMP_DIR/SHA256SUMS"
  echo "   kept (encrypted): $KEPT"
  echo "   sha256 encrypted $ENC_SHA; plaintext $PLAIN_SHA (restore-verified by steps 4–5 below)"
fi
rm -f "$WORK/dev.dump"
[ "$(head -c 8 "$WORK/dev.dump.enc")" = "Salted__" ] || die "not an openssl salted file"
if BACKUP_AES_PASSPHRASE="wrong-$RANDOM" openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_AES_PASSPHRASE \
     -in "$WORK/dev.dump.enc" -out /dev/null 2>/dev/null; then die "wrong passphrase decrypted"; fi
echo "   wrong passphrase: refused"
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_AES_PASSPHRASE -in "$WORK/dev.dump.enc" -out "$WORK/dev.dump" || die "decrypt"
[ "$(sha256sum "$WORK/dev.dump" | cut -c1-64)" = "$PLAIN_SHA" ] || die "decrypted bytes differ"
unset BACKUP_AES_PASSPHRASE
echo "   decrypted sha256 matches the dump"

step "4 restore into a NEW disposable PostgreSQL 18 ($TARGET, 127.0.0.1:$PORT)"
docker run -d --name "$TARGET" -e POSTGRES_PASSWORD=rehearsal-local-only -p "127.0.0.1:$PORT:5432" "$IMAGE" >/dev/null
for _ in $(seq 1 30); do docker exec "$TARGET" pg_isready -U postgres -q && break; sleep 1; done
# Neon-only extension pg_session_jwt cannot exist on vanilla Postgres: excluded from the TOC,
# and its auth.* functions stubbed exactly as db/tests/local_stubs.sql does.
grep -vE "EXTENSION - pg_session_jwt|COMMENT - EXTENSION pg_session_jwt" "$WORK/toc.txt" > "$WORK/toc.filtered"
cat > "$WORK/pre.sql" <<'SQL'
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
docker exec "$TARGET" createdb -U postgres restored
for f in dev.dump toc.filtered pre.sql; do docker cp "$WORK/$f" "$TARGET:/tmp/$f" >/dev/null; done
docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/pre.sql || die "target preparation"
docker exec "$TARGET" pg_restore -U postgres -d restored --no-owner --no-acl --single-transaction --exit-on-error \
  -L /tmp/toc.filtered /tmp/dev.dump || die "pg_restore (single transaction rolled back)"
echo "   excluded TOC entries: $(( $(wc -l < "$WORK/toc.txt") - $(wc -l < "$WORK/toc.filtered") )) (pg_session_jwt + its comment)"

step "5 verify the restored copy"
q() { docker exec -e DIGEST_SQL "$TARGET" psql -U postgres -d restored -tA -F "|" -v ON_ERROR_STOP=1 -c "$1"; }
q "$DIGEST_SQL" > "$WORK/restored-digests.txt"
if diff -u "$WORK/source-digests.txt" "$WORK/restored-digests.txt" > "$WORK/digest-diff.txt"; then
  echo "   $(wc -l < "$WORK/source-digests.txt") tables: row counts and content digests identical"
else
  die "restored data differs (see digest-diff.txt)"
fi
echo "   sample entitlement query: $(q "SELECT count(*) FROM cms.entitlements e JOIN cms.courses c ON c.id = e.course_id WHERE e.revoked_at IS NULL") active grants"
echo "   sample identity query (users with a claimed session): $(q "SELECT count(*) FROM neon_auth.\"user\" u JOIN public.profiles p ON p.user_id = u.id WHERE p.active_session_id IS NOT NULL")"
echo "   published catalog function: $(q "SELECT jsonb_array_length(app_private.cms_published_catalog())") items"
echo "   migration ledger: $(q "SELECT string_agg(name, ',' ORDER BY name) FROM psu_meta.applied_migrations")"

step "6 rollback rehearsal on the copy: 0004 down → up"
objs="SELECT (to_regclass('app_private.superseded_nonces') IS NOT NULL)::int + (to_regprocedure('app_private.cms_student_readable(uuid,uuid,uuid)') IS NOT NULL)::int + (to_regprocedure('app_private.cms_nonce_superseded(uuid)') IS NOT NULL)::int + (EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='profiles_record_superseded_nonce'))::int"
docker cp "$ROOT/db/rollback/0004_cms_reader_access.down.sql" "$TARGET:/tmp/down.sql" >/dev/null
docker cp "$ROOT/db/migrations/0004_cms_reader_access.sql" "$TARGET:/tmp/up.sql" >/dev/null
echo "   before: $(q "$objs")/4 objects"
docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down.sql || die "down"
[ "$(q "$objs")" = "0" ] || die "down left objects behind"
echo "   after down: 0/4 objects; ledger: $(q "SELECT string_agg(name, ',' ORDER BY name) FROM psu_meta.applied_migrations")"
echo "   0003 still works after down: $(q "SELECT jsonb_array_length(app_private.cms_published_catalog())") catalog items"
if docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down.sql >/dev/null 2>&1; then die "second down should refuse"; fi
echo "   second down: refused"
docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up.sql || die "re-apply"
[ "$(q "$objs")" = "4" ] || die "re-apply incomplete"
echo "   after re-apply: 4/4 objects"

step "7 rollback rehearsal on the copy: 0005 (index on superseded_at)"
idx="SELECT (to_regclass('app_private.superseded_nonces_superseded_at_idx') IS NOT NULL)::int"
docker cp "$ROOT/db/migrations/0005_superseded_nonces_index.sql" "$TARGET:/tmp/up5.sql" >/dev/null
docker cp "$ROOT/db/rollback/0005_superseded_nonces_index.down.sql" "$TARGET:/tmp/down5.sql" >/dev/null
# Step 6 re-created 0004's table, so the index is gone on the copy here whatever the source had
# (the source state is the ledger printed in step 5); bring it to "applied" first.
[ "$(q "$idx")" = "1" ] || docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up5.sql || die "0005 up"
[ "$(q "$idx")" = "1" ] || die "0005 up incomplete"
docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down5.sql || die "0005 down"
[ "$(q "$idx")" = "0" ] || die "0005 down left the index"
echo "   after down: index absent; 0004 still answers: $(q "SELECT app_private.cms_nonce_superseded(gen_random_uuid())")"
if docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down5.sql >/dev/null 2>&1; then die "second 0005 down should refuse"; fi
echo "   second down: refused"
docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up5.sql || die "0005 re-apply"
[ "$(q "$idx")" = "1" ] || die "0005 re-apply incomplete"
echo "   after re-apply: index present"

step "8 rollback rehearsal on the copy: 0008 (owner CMS content model) on real dev data"
has8="SELECT (to_regclass('cms.asset_objects') IS NOT NULL)::int"
inv8="SELECT (SELECT count(*) FROM cms.assets WHERE current_object_id IS NULL)
      + (SELECT count(*) FROM cms.assets a JOIN cms.asset_objects o ON o.id = a.current_object_id
         WHERE o.storage_key <> a.storage_key OR o.asset_id <> a.id)"
docker cp "$ROOT/db/migrations/0008_cms_content.sql" "$TARGET:/tmp/up8.sql" >/dev/null
docker cp "$ROOT/db/rollback/0008_cms_content.down.sql" "$TARGET:/tmp/down8.sql" >/dev/null
if [ "$(q "$has8")" = "0" ]; then
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up8.sql || die "0008 up on real data"
  [ "$(q "$inv8")" = "0" ] || die "0008 backfill invariant"
  echo "   applied on the copy: $(q "SELECT count(*) FROM cms.assets") assets, $(q "SELECT count(*) FROM cms.asset_objects") file versions, invariant mismatches 0"
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down8.sql || die "0008 down"
  [ "$(q "$has8")" = "0" ] || die "0008 down left objects"
  echo "   after down: 0008 objects gone; 0003 catalog still answers: $(q "SELECT jsonb_array_length(app_private.cms_published_catalog())") items"
  if docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down8.sql >/dev/null 2>&1; then die "second 0008 down should refuse"; fi
  echo "   second down: refused"
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up8.sql || die "0008 re-apply"
  [ "$(q "$inv8")" = "0" ] || die "0008 re-apply invariant"
  echo "   after re-apply: invariant mismatches 0"
else
  [ "$(q "$inv8")" = "0" ] || die "0008 invariant on the source copy"
  echo "   0008 already applied at the source: invariant mismatches 0"
  if [ "$(q "SELECT (EXISTS (SELECT 1 FROM cms.course_subjects) OR EXISTS (SELECT 1 FROM cms.price_plans))::int")" = "1" ]; then
    if docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down8.sql >/dev/null 2>&1; then die "0008 down must refuse once 0008 data exists"; fi
    echo "   down refused: 0008 data exists (expected)"
  fi
fi

step "9 rollback rehearsal on the copy: 0009 (practice, mock tests, blog) on real dev data"
has9="SELECT (to_regclass('cms.mock_attempts') IS NOT NULL)::int + (to_regprocedure('public.mock_start(uuid)') IS NOT NULL)::int"
docker cp "$ROOT/db/migrations/0009_practice_mocks_blog.sql" "$TARGET:/tmp/up9.sql" >/dev/null
docker cp "$ROOT/db/rollback/0009_practice_mocks_blog.down.sql" "$TARGET:/tmp/down9.sql" >/dev/null
if [ "$(q "$has9")" = "0" ]; then
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up9.sql || die "0009 up on real data"
  [ "$(q "$has9")" = "2" ] || die "0009 up incomplete"
  echo "   applied on the copy: 8 tables + Data API wrappers present; 0008 catalogue still answers: $(q "SELECT jsonb_array_length(app_private.cms_public_catalog() -> 'courses')") courses"
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down9.sql || die "0009 down"
  [ "$(q "$has9")" = "0" ] || die "0009 down left objects"
  if docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down9.sql >/dev/null 2>&1; then die "second 0009 down should refuse"; fi
  echo "   after down: 0009 objects gone; second down refused"
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up9.sql || die "0009 re-apply"
  [ "$(q "$has9")" = "2" ] || die "0009 re-apply incomplete"
  q "SELECT app_private.cms_public_mocks()" >/dev/null || die "0009 public read after re-apply"
  echo "   after re-apply: present; public mock catalogue answers"
else
  echo "   0009 already applied at the source"
  if [ "$(q "SELECT (EXISTS (SELECT 1 FROM cms.mock_tests) OR EXISTS (SELECT 1 FROM cms.blog_posts) OR EXISTS (SELECT 1 FROM cms.practice_questions))::int")" = "1" ]; then
    if docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down9.sql >/dev/null 2>&1; then die "0009 down must refuse once 0009 data exists"; fi
    echo "   down refused: 0009 data exists (expected)"
  fi
fi

step "10 rollback rehearsal on the copy: 0010 (orders, verified-webhook grant) on real dev data"
has10="SELECT (to_regclass('cms.orders') IS NOT NULL)::int + (to_regprocedure('public.my_order(uuid)') IS NOT NULL)::int"
docker cp "$ROOT/db/migrations/0010_orders_payments.sql" "$TARGET:/tmp/up10.sql" >/dev/null
docker cp "$ROOT/db/rollback/0010_orders_payments.down.sql" "$TARGET:/tmp/down10.sql" >/dev/null
if [ "$(q "$has10")" = "0" ]; then
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up10.sql || die "0010 up on real data"
  [ "$(q "$has10")" = "2" ] || die "0010 up incomplete"
  echo "   applied on the copy: orders + payment_anomalies + my_order present; existing entitlements: $(q "SELECT count(*) FROM cms.entitlements") (order_id NULL: $(q "SELECT count(*) FROM cms.entitlements WHERE order_id IS NULL"))"
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down10.sql || die "0010 down"
  [ "$(q "$has10")" = "0" ] || die "0010 down left objects"
  if docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down10.sql >/dev/null 2>&1; then die "second 0010 down should refuse"; fi
  echo "   after down: 0010 objects gone; second down refused"
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up10.sql || die "0010 re-apply"
  [ "$(q "$has10")" = "2" ] || die "0010 re-apply incomplete"
  echo "   after re-apply: present"
else
  echo "   0010 already applied at the source"
  if [ "$(q "SELECT EXISTS (SELECT 1 FROM cms.orders)::int")" = "1" ]; then
    if docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down10.sql >/dev/null 2>&1; then die "0010 down must refuse once an order exists"; fi
    echo "   down refused: 0010 data exists (expected)"
  fi
fi

step "11 rollback rehearsal on the copy: 0011 (renewal; function bodies only) on real dev data"
has11="SELECT (pg_get_functiondef('app_private.my_courses()'::regprocedure) LIKE '%expiresAt%')::int"
docker cp "$ROOT/db/migrations/0011_renewal.sql" "$TARGET:/tmp/up11.sql" >/dev/null
docker cp "$ROOT/db/rollback/0011_renewal.down.sql" "$TARGET:/tmp/down11.sql" >/dev/null
q "$DIGEST_SQL" > "$WORK/pre11-digests.txt"
if [ "$(q "$has11")" = "0" ]; then
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up11.sql || die "0011 up on real data"
  [ "$(q "$has11")" = "1" ] || die "0011 up incomplete"
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down11.sql || die "0011 down"
  [ "$(q "$has11")" = "0" ] || die "0011 down left the 0011 bodies"
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up11.sql || die "0011 re-apply"
  [ "$(q "$has11")" = "1" ] || die "0011 re-apply incomplete"
  q "$DIGEST_SQL" | diff -u "$WORK/pre11-digests.txt" - > "$WORK/digest-diff-0011.txt" || die "0011 up/down/up changed data (see digest-diff-0011.txt)"
  echo "   up → down → up: bodies switch as expected; $(wc -l < "$WORK/pre11-digests.txt") tables unchanged (no data change)"
else
  echo "   0011 already applied at the source"
fi

step "12 rollback rehearsal on the copy: 0013 (mock access metadata; function body only) on real dev data"
has13="SELECT (pg_get_functiondef('app_private.mock_test_detail(uuid)'::regprocedure) LIKE '%accessSource%')::int"
docker cp "$ROOT/db/migrations/0013_mock_access_metadata.sql" "$TARGET:/tmp/up13.sql" >/dev/null
docker cp "$ROOT/db/rollback/0013_mock_access_metadata.down.sql" "$TARGET:/tmp/down13.sql" >/dev/null
q "$DIGEST_SQL" > "$WORK/pre13-digests.txt"
if [ "$(q "$has13")" = "0" ]; then
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up13.sql || die "0013 up on real data"
  [ "$(q "$has13")" = "1" ] || die "0013 up incomplete"
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down13.sql || die "0013 down"
  [ "$(q "$has13")" = "0" ] || die "0013 down left the 0013 body"
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up13.sql || die "0013 re-apply"
  [ "$(q "$has13")" = "1" ] || die "0013 re-apply incomplete"
  q "$DIGEST_SQL" | diff -u "$WORK/pre13-digests.txt" - > "$WORK/digest-diff-0013.txt" || die "0013 up/down/up changed data (see digest-diff-0013.txt)"
  echo "   up → down → up: body switches as expected; $(wc -l < "$WORK/pre13-digests.txt") tables unchanged (no data change)"
else
  echo "   0013 already applied at the source"
fi

step "13 rollback rehearsal on the copy: 0012 (D32 limiter; new app_private objects only) on real dev data"
has12="SELECT (to_regprocedure('app_private.d32_hit(bytea,text,bytea,integer)') IS NOT NULL)::int"
docker cp "$ROOT/db/migrations/0012_d32_limiter.sql" "$TARGET:/tmp/up12.sql" >/dev/null
docker cp "$ROOT/db/rollback/0012_d32_limiter.down.sql" "$TARGET:/tmp/down12.sql" >/dev/null
# The limiter's own tables are new and disposable; every OTHER table must be byte-identical afterwards.
q "$DIGEST_SQL" | grep -v '^app_private\.auth_' > "$WORK/pre12-digests.txt"
if [ "$(q "$has12")" = "0" ]; then
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up12.sql || die "0012 up on real data"
  [ "$(q "$has12")" = "1" ] || die "0012 up incomplete"
  [ "$(q "SELECT count(*) FROM app_private.auth_throttle_shard WHERE rows = 0")" = "16" ] || die "0012: 16 empty shard rows expected"
  # Pins the REAL neon_auth.verification schema (a dump of dev): an unknown token is NULL, not an error.
  [ "$(q "SELECT coalesce(app_private.d32_reset_identity('rehearsal-unknown-token'), 'NULL')")" = "NULL" ] || die "0012: d32_reset_identity on the real schema"
  [ "$(q "SELECT allowed::text || retry_after || device_valid::text FROM app_private.d32_hit(decode(repeat('ab', 32), 'hex'), 'signin')")" = "true0false" ] || die "0012: d32_hit smoke"
  [ "$(q "SELECT count(*) FROM app_private.d32_reconcile WHERE rows <> actual")" = "0" ] || die "0012: shard counter mismatch"
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down12.sql || die "0012 down"
  [ "$(q "$has12")" = "0" ] || die "0012 down left the limiter"
  [ "$(q "SELECT count(*) FROM pg_class WHERE relnamespace = 'app_private'::regnamespace AND relname IN ('auth_throttle','auth_throttle_shard','auth_device_epoch','auth_email_budget','d32_reconcile')")" = "0" ] || die "0012 down left tables"
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up12.sql || die "0012 re-apply"
  [ "$(q "$has12")" = "1" ] || die "0012 re-apply incomplete"
  q "$DIGEST_SQL" | grep -v '^app_private\.auth_' | diff -u "$WORK/pre12-digests.txt" - > "$WORK/digest-diff-0012.txt" || die "0012 up/down/up changed other data (see digest-diff-0012.txt)"
  echo "   up → smoke (reset identity on the real schema, hit, reconcile) → down → up; $(wc -l < "$WORK/pre12-digests.txt") other tables unchanged"
else
  echo "   0012 already applied at the source"
fi

step "14 rollback rehearsal on the copy: 0014 (D35 per-number SMS limits; limiter objects only) on real dev data"
has14="SELECT (to_regprocedure('app_private.d32_sms_hit(bytea,integer,integer,integer)') IS NOT NULL)::int"
docker cp "$ROOT/db/migrations/0014_d32_sms_limits.sql" "$TARGET:/tmp/up14.sql" >/dev/null
docker cp "$ROOT/db/rollback/0014_d32_sms_limits.down.sql" "$TARGET:/tmp/down14.sql" >/dev/null
q "$DIGEST_SQL" | grep -v '^app_private\.auth_' > "$WORK/pre14-digests.txt"
if [ "$(q "$has14")" = "0" ]; then
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up14.sql || die "0014 up on real data"
  [ "$(q "$has14")" = "1" ] || die "0014 up incomplete"
  # Client defaults 60 s / 5 / 10: the first send is allowed, an immediate second is denied for exactly 60 s.
  [ "$(q "SELECT allowed::text || retry_after FROM app_private.d32_sms_hit(decode(repeat('cd', 32), 'hex'), 60, 5, 10)")" = "true0" ] || die "0014: first send"
  [ "$(q "SELECT allowed::text || retry_after FROM app_private.d32_sms_hit(decode(repeat('cd', 32), 'hex'), 60, 5, 10)")" = "false60" ] || die "0014: resend interval"
  [ "$(q "SELECT count(*) FROM app_private.d32_reconcile WHERE rows <> actual")" = "0" ] || die "0014: shard counter mismatch"
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/down14.sql || die "0014 down"
  [ "$(q "$has14")" = "0" ] || die "0014 down left d32_sms_hit"
  [ "$(q "SELECT count(*) FROM app_private.d32_reconcile WHERE rows <> actual")" = "0" ] || die "0014 down: shard counter mismatch"
  docker exec "$TARGET" psql -q -v ON_ERROR_STOP=1 -U postgres -d restored -f /tmp/up14.sql || die "0014 re-apply"
  [ "$(q "$has14")" = "1" ] || die "0014 re-apply incomplete"
  q "$DIGEST_SQL" | grep -v '^app_private\.auth_' | diff -u "$WORK/pre14-digests.txt" - > "$WORK/digest-diff-0014.txt" || die "0014 up/down/up changed other data (see digest-diff-0014.txt)"
  echo "   up → smoke (first send allowed, resend denied 60 s, reconcile) → down → up; $(wc -l < "$WORK/pre14-digests.txt") other tables unchanged"
else
  echo "   0014 already applied at the source"
fi

step "REHEARSAL PASSED (disposable target removed on exit; nothing written to Neon/R2/Cloudflare)"
