#!/usr/bin/env bash
# GATE 1 of 2: apply migration 0025 to PRODUCTION. Independent of deploy.sh: this script never deploys, and the production app is unchanged.
#   SHA=<full commit> WT=<worktree> PY=<python> MANIFEST=<manifest.json> bash 01_migrate_0025.sh           # all guards; writes NOTHING
#   SHA=<full commit> WT=<worktree> PY=<python> MANIFEST=<manifest.json> bash 01_migrate_0025.sh --apply   # same, then neon_prod.py's typed confirmation
set -euo pipefail
TOOL=$(cd "$(dirname "$0")" && pwd)
: "${SHA:?}" "${WT:?}" "${PY:?}" "${MANIFEST:?set MANIFEST to the backup manifest.json}"
D50_SHA=93ba5a24a0e9d8c83fdcb3b1ba876e3b4de3b830; DIGEST_UP=8f853944cdc9; DIGEST_DOWN=f0dbd1bb2028; SITE=https://financepsuguide.com
LQ=$(brew --prefix libpq)/bin
die() { echo "REFUSED: $*" >&2; exit 1; }; step() { echo "[$(date +%H:%M:%S)] $*"; }

step "0 remote CI on $SHA"
ci=$(gh run list --repo Sasisundar2211/finance_psu_guide --commit "$SHA" --workflow serverless-ci --json conclusion,databaseId --jq '[.[]|select(.conclusion=="success")|.databaseId]|first // empty') || die "gh run list failed"
[ -n "$ci" ] || die "no successful serverless-ci run on $SHA"; echo "   OK: serverless-ci success, run $ci"

step "1 clean worktree at $SHA, built on the previous release"
cd "$WT" || die "worktree $WT missing"; [ "$(git rev-parse HEAD)" = "$SHA" ] || die "HEAD is not $SHA"; [ -z "$(git status --porcelain)" ] || die "worktree not clean"
git merge-base --is-ancestor "$D50_SHA" "$SHA" || die "$SHA does not descend from the previous release"; cd serverless

step "2 the migration is exactly the reviewed file"
new=$(git diff --name-status "$D50_SHA" "$SHA" -- db/migrations | awk '{print $1" "$2}'); [ "$new" = "A serverless/db/migrations/0025_payment_reconcile.sql" ] || die "migrations differ from exactly one new 0025: $new"
[ "$(shasum -a 256 db/migrations/0025_payment_reconcile.sql | cut -c1-12)" = "$DIGEST_UP" ] || die "0025 digest"; [ "$(shasum -a 256 db/rollback/0025_payment_reconcile.down.sql | cut -c1-12)" = "$DIGEST_DOWN" ] || die "rollback digest"
echo "   OK: 0025 $DIGEST_UP, rollback $DIGEST_DOWN"

step "3 production target and ledger (READ ONLY)"
plan=$(cd scripts && "$PY" neon_prod.py --production plan 2>&1) || die "plan: $plan"
grep -q 'branch production (default)' <<<"$plan" || die "not the production target"
grep -q 'applied: 23; pending: 1' <<<"$plan" && grep -q "0025_payment_reconcile.sql (sha256 $DIGEST_UP)" <<<"$plan" || die "ledger is not 23 applied with only 0025 pending: $(tail -2 <<<"$plan")"
echo "   OK: applied 23, pending only 0025"

step "4 production app is the previous release; LIVE off; no plans"
deps=$(npx wrangler pages deployment list --project-name finance-psu-guide --environment production 2>/dev/null)
current=$(grep -m1 -E 'Production +│ main +│' <<<"$deps" | awk -F'│' '{gsub(/ /,"",$5); print $5}'); [ "$current" = "${D50_SHA:0:7}" ] || die "production source is '$current', expected the previous release"
echo "   OK: production is the previous release $current"
grep -qE '^RAZORPAY_ALLOW_LIVE = "false"' <(sed 's/#.*$//' wrangler.toml | sed -n '/^\[vars\]/,$p') || die "RAZORPAY_ALLOW_LIVE is not false"; echo "   OK: RAZORPAY_ALLOW_LIVE false"
plans=$("$PY" -B "$TOOL/../d48-release/prod_plans_count.py" 2>&1 | tail -1)
[ "$plans" = 0 ] || die "production has price plans ($plans): owner decides the release order"; echo "   OK: 0 price plans"

step "5 backup: this target, under 6 hours old, digest matches, restore verified, key in the Keychain and it decrypts"
[ -f "$MANIFEST" ] || die "manifest $MANIFEST missing"
(cd scripts && "$PY" -c 'import sys,neon_prod as n; e=n.load_env(); n.check_backup(sys.argv[1],e,e["PRODUCTION_ENDPOINT_ID"])' "$MANIFEST") >/tmp/gate1.$$ 2>&1 || { tail -1 /tmp/gate1.$$ | cut -c1-120; rm -f /tmp/gate1.$$; die "backup precondition failed"; }; rm -f /tmp/gate1.$$
DIR=$(dirname "$MANIFEST"); FILE=$("$PY" -c 'import json,sys; print(json.load(open(sys.argv[1]))["file"])' "$MANIFEST"); SVC="psu-backup-$(basename "$FILE")"
grep -q 'summary: rehearsal PASS' "$DIR/rehearsal.txt" 2>/dev/null || die "no passing rehearsal log beside this manifest"
PW=$(security find-generic-password -a psu-backup -s "$SVC" -w 2>/dev/null) || die "backup key not in the Keychain ($SVC)"
toc=$(PW="$PW" openssl enc -d -aes-256-cbc -pbkdf2 -pass env:PW -in "$FILE" | "$LQ/pg_restore" --list | wc -l | tr -d ' '); unset PW
[ "$toc" -gt 100 ] || die "backup did not decrypt to a readable archive"; echo "   OK: manifest accepted, rehearsal PASS, Keychain key decrypts ($toc archive entries)"

CMD=("$PY" neon_prod.py --production migrate --backup-manifest "$MANIFEST")
echo "apply command: (cd scripts && python neon_prod.py --production migrate --backup-manifest $MANIFEST)"
echo "rollback: psql with db/rollback/0025_payment_reconcile.down.sql (ledger row removed; the reconciliation lookups and check table go; orders and entitlements are untouched)"
[ "${1:-}" = "--apply" ] || { echo "dry run: nothing applied"; exit 0; }
home0=$(curl -s -m 20 "$SITE/api/home")
(cd scripts && "${CMD[@]}") || die "migrate stopped; run: neon_prod.py --production plan"

step "6 after: ledger, schema, public site"
after=$(cd scripts && "$PY" neon_prod.py --production plan 2>&1); grep -q 'applied: 24; pending: 0' <<<"$after" || die "ledger after apply: $(tail -2 <<<"$after"). STOP and investigate"
echo "   OK: applied 24, pending 0"
[ "$(curl -s -m 20 "$SITE/api/home" | "$PY" -c 'import json,sys; print(json.load(sys.stdin).get("homepage"))')" = "$("$PY" -c 'import json,sys; print(json.loads(sys.argv[1]).get("homepage"))' "$home0")" ] && echo "   OK: public homepage data unchanged" || echo "   CHECK: public homepage data changed"
echo "Gate 1 done. The production app is unchanged. Its deploy needs its own authorization: deploy.sh."
