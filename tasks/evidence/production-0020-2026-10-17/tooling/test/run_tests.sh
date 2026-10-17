#!/usr/bin/env bash
# LOCAL verification of the 0020 backup-and-rehearsal tooling. Touches no Neon, R2 or Cloudflare resource.
#   bash run_tests.sh
# The release script is run as a TEST COPY whose only differences are (1) SL → the stub neon_prod in fake_serverless
# (identity + a LOCAL fake-production DSN) and (2) the rehearsal checker path; every other step (read-only dump,
# encryption, wrong-passphrase refusal, restore into a disposable PostgreSQL 18, digest comparison, the REAL release
# neon_prod.py via rehearse_0020.py, manifest) runs exactly as written.
set -uo pipefail
export MSYS_NO_PATHCONV=1
HERE="$(cd "$(dirname "$0")" && pwd)"; TOOL="$(dirname "$HERE")"
PY=/d/financepsuguide/.venv/Scripts/python.exe
REL=/d/financepsuguide-0020-release/serverless
WORK="${PSU_TEST_WORK:-$(mktemp -d)}"; KEEP="$WORK/keep"; mkdir -p "$KEEP"   # outside the repository (01_backup refuses a keep dir inside it)
PASS=0; FAIL=0
ok()  { echo "PASS  $*"; PASS=$((PASS+1)); }
bad() { echo "FAIL  $*"; FAIL=$((FAIL+1)); }
manifests() { ls "$KEEP"/*.manifest.json 2>/dev/null | wc -l; }

docker exec psu9b-pg pg_isready -U postgres -q || { echo "psu9b-pg (local PostgreSQL 18) is not running"; exit 2; }
IP="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' psu9b-pg)"

# --- the test copy: exactly two lines differ from the release script --------------------------------------------
COPY="$WORK/01_backup_0020.test.sh"
sed -e "s#^SL=/d/financepsuguide-0020-release/serverless#SL=$(cygpath -u "$HERE")/fake_serverless#" \
    -e "s#\"\$(cygpath -m \"\$(dirname \"\$0\")\")/rehearse_0020.py\"#\"$(cygpath -m "$TOOL")/rehearse_0020.py\"#" \
    "$TOOL/01_backup_0020.sh" > "$COPY"
NDIFF=$(diff "$TOOL/01_backup_0020.sh" "$COPY" | grep -c '^>')
[ "$NDIFF" = 2 ] && ok "test copy differs from the release script in exactly 2 lines (SL, checker path)" \
                 || bad "test copy differs in $NDIFF lines"

scenario() {  # name, expected exit, expected text, make_fakeprod args...
  local name="$1" want="$2" text="$3"; shift 3
  local db; db="$("$PY" "$(cygpath -m "$HERE")/make_fakeprod.py" create "$@" | tail -1 | tr -d '\r')" || { bad "$name: fixture"; return; }
  local before; before=$(manifests)
  env ${SCEN_ENV:-} FAKE_PROD_DSN="postgresql://postgres:postgres@$IP:5432/$db" bash "$COPY" "$(cygpath -m "$KEEP")" > "$WORK/$name.log" 2>&1
  local rc=$?; local after; after=$(manifests)
  "$PY" "$(cygpath -m "$HERE")/make_fakeprod.py" drop "$db" >/dev/null
  local why=""
  [ "$rc" = "$want" ] || why="exit $rc (want $want)"
  grep -q -- "$text" "$WORK/$name.log" || why="$why; missing '$text'"
  if [ "$want" = 0 ]; then [ "$after" = $((before+1)) ] || why="$why; manifest not written"
  else [ "$after" = "$before" ] || why="$why; a manifest was written on failure"; fi
  [ -z "$why" ] && ok "$name (exit $rc)" || { bad "$name: $why"; tail -15 "$WORK/$name.log"; }
}

scenario happy-path                0 "REHEARSAL PASS"
SCEN_ENV=FAKE_IDENTIFY_REFUSE=1 scenario incorrect-database 1 "this is the DEVELOPMENT target"
scenario unexpected-migrations     3 "NO manifest written"                               --upto 0018
scenario changed-applied-migration 3 "changed after it was applied"                      --tamper-ledger
scenario failed-restore            1 "pg_restore (single transaction rolled back)"       --restore-trap

# --- invalid backup manifests: the REAL release neon_prod.check_backup --------------------------------------------
M="$(ls "$KEEP"/*.manifest.json | head -1)"
"$PY" - "$(cygpath -m "$M")" "$(cygpath -m "$REL/scripts")" <<'EOF' > "$WORK/check_backup.log" 2>&1
import copy, json, sys, tempfile, time, os
sys.path.insert(0, sys.argv[2]); import neon_prod
good = json.load(open(sys.argv[1])); env = {"PRODUCTION_PROJECT_ID": good["project_id"]}; ep = good["endpoint_id"]
def run(m):
    p = tempfile.NamedTemporaryFile("w", suffix=".json", delete=False); json.dump(m, p); p.close()
    try: neon_prod.check_backup(p.name, env, ep); return "accepted"
    except SystemExit as e: return str(e)
    finally: os.unlink(p.name)
def mut(**kw):
    m = copy.deepcopy(good); m.update(kw); return m
tamper = tempfile.NamedTemporaryFile(delete=False); tamper.write(open(good["file"], "rb").read() + b"x"); tamper.close()
cases = {"valid manifest": (good, "accepted"),
         "other project": (mut(project_id="another-project"), "different target"),
         "other endpoint": (mut(endpoint_id="ep-other"), "different target"),
         "missing dump": (mut(file=good["file"] + ".missing"), "does not exist"),
         "dump digest mismatch": (mut(file=tamper.name), "does not match its manifest digest"),
         "older than 6 hours": (mut(created_at=time.time() - 6 * 3600 - 60), "older than 6 hours"),
         "restore not verified": (mut(restore_verified=False), "restore has not been verified")}
fails = 0
for name, (m, want) in cases.items():
    got = run(m); good_ = want in got
    fails += not good_
    print(("PASS  " if good_ else "FAIL  ") + f"check_backup {name}: {got}")
print(f"check_backup inside-repository refusal: covered by test_neon_prod.py::test_migrate_refuses_backup_inside_repository")
os.unlink(tamper.name)
sys.exit(1 if fails else 0)
EOF
rc=$?; cat "$WORK/check_backup.log"; P=$(grep -c '^PASS' "$WORK/check_backup.log"); F=$(grep -c '^FAIL' "$WORK/check_backup.log")
PASS=$((PASS+P)); FAIL=$((FAIL+F)); [ $rc = 0 ] || [ $F -gt 0 ] || bad "check_backup harness exit $rc"

# --- the REAL neon_prod.py guard suite (identity, ledger, backup, typed confirmation, secrets) ---------------------
( cd "$REL/scripts" && "$PY" -m unittest test_neon_prod -v ) > "$WORK/test_neon_prod.log" 2>&1
grep -E '^Ran |^OK|^FAILED' "$WORK/test_neon_prod.log"
grep -q '^OK' "$WORK/test_neon_prod.log" && ok "neon_prod.py guard suite (test_neon_prod.py)" || bad "neon_prod.py guard suite"

echo "== $PASS passed, $FAIL failed"
[ "$FAIL" = 0 ]
