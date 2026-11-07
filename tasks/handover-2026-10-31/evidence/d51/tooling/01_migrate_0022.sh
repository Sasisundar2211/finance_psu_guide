#!/usr/bin/env bash
# GATE 1 of 2: apply migration 0022 to PRODUCTION. Independent of 02_deploy_d51.sh: this script never deploys, and production keeps running D50.
#   SHA=<full commit> WT=<worktree> PY=<python> MANIFEST=<manifest.json> bash 01_migrate_0022.sh           # all guards; writes NOTHING
#   SHA=<full commit> WT=<worktree> PY=<python> MANIFEST=<manifest.json> bash 01_migrate_0022.sh --apply   # same, then neon_prod.py's typed confirmation
set -euo pipefail
TOOL=$(cd "$(dirname "$0")" && pwd)
: "${SHA:?}" "${WT:?}" "${PY:?}" "${MANIFEST:?set MANIFEST to the backup manifest.json}"
D50_SHA=e40859c8954ab163f45b77355d9def69050b3011; DIGEST_UP=98272025fdb4; DIGEST_DOWN=41c490c7cdac; SITE=https://financepsuguide.com
LQ=$(brew --prefix libpq)/bin
die() { echo "REFUSED: $*" >&2; exit 1; }; step() { echo "[$(date +%H:%M:%S)] $*"; }

step "0 remote CI on $SHA"
ci=$(gh run list --repo Sasisundar2211/finance_psu_guide --commit "$SHA" --workflow serverless-ci --json conclusion,databaseId --jq '[.[]|select(.conclusion=="success")|.databaseId]|first // empty') || die "gh run list failed"
[ -n "$ci" ] || die "no successful serverless-ci run on $SHA"; echo "   OK: serverless-ci success, run $ci"

step "1 clean worktree at $SHA, built on production D50"
cd "$WT" || die "worktree $WT missing"; [ "$(git rev-parse HEAD)" = "$SHA" ] || die "HEAD is not $SHA"; [ -z "$(git status --porcelain)" ] || die "worktree not clean"
git merge-base --is-ancestor "$D50_SHA" "$SHA" || die "$SHA does not descend from D50"; cd serverless

step "2 the migration is exactly the reviewed file"
new=$(git diff --name-status "$D50_SHA" "$SHA" -- db/migrations | awk '{print $1" "$2}'); [ "$new" = "A serverless/db/migrations/0022_homepage_hero_text.sql" ] || die "migrations differ from exactly one new 0022: $new"
[ "$(shasum -a 256 db/migrations/0022_homepage_hero_text.sql | cut -c1-12)" = "$DIGEST_UP" ] || die "0022 digest"; [ "$(shasum -a 256 db/rollback/0022_homepage_hero_text.down.sql | cut -c1-12)" = "$DIGEST_DOWN" ] || die "rollback digest"
echo "   OK: 0022 $DIGEST_UP, rollback $DIGEST_DOWN"

step "3 production target and ledger (READ ONLY)"
plan=$(cd scripts && "$PY" neon_prod.py --production plan 2>&1) || die "plan: $plan"
grep -q 'branch production (default)' <<<"$plan" || die "not the production target"
grep -q 'applied: 20; pending: 1' <<<"$plan" && grep -q "0022_homepage_hero_text.sql (sha256 $DIGEST_UP)" <<<"$plan" || die "ledger is not 20 applied with only 0022 pending: $(tail -2 <<<"$plan")"
echo "   OK: applied 20, pending only 0022"

step "4 production app is D50; LIVE off; no plans"
deps=$(npx wrangler pages deployment list --project-name finance-psu-guide --environment production 2>/dev/null)
current=$(grep -m1 -E 'Production +│ main +│' <<<"$deps" | awk -F'│' '{gsub(/ /,"",$5); print $5}'); [ "$current" = "${D50_SHA:0:7}" ] || die "production source is '$current', expected D50"
echo "   OK: production is D50 $current"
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
echo "rollback: psql with db/rollback/0022_homepage_hero_text.down.sql (ledger row removed; any saved hero text is discarded)"
[ "${1:-}" = "--apply" ] || { echo "dry run: nothing applied"; exit 0; }
home0=$(curl -s -m 20 "$SITE/api/home")
(cd scripts && "${CMD[@]}") || die "migrate stopped; run: neon_prod.py --production plan"

step "6 after: ledger, schema, public site"
after=$(cd scripts && "$PY" neon_prod.py --production plan 2>&1); grep -q 'applied: 21; pending: 0' <<<"$after" || die "ledger after apply: $(tail -2 <<<"$after"). STOP and investigate"
echo "   OK: applied 21, pending 0"
[ "$(curl -s -m 20 "$SITE/api/home" | "$PY" -c 'import json,sys; print(json.load(sys.stdin).get("homepage"))')" = "$("$PY" -c 'import json,sys; print(json.loads(sys.argv[1]).get("homepage"))' "$home0")" ] && echo "   OK: public homepage data unchanged" || echo "   CHECK: public homepage data changed"
echo "Gate 1 done. Production app is still D50. D51 needs its own authorization and gate 2."
