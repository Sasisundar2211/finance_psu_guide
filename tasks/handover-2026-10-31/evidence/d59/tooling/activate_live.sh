#!/usr/bin/env bash
# LIVE payment activation preflight (issue #29). READ ONLY: it changes nothing. It checks every precondition and then prints the
# separately reviewed commit and guarded deploy that would flip RAZORPAY_ALLOW_LIVE. It refuses if any precondition is missing.
#   EVIDENCE=<dir with the TEST acceptance logs> WT=<worktree> PY=<python> bash activate_live.sh
set -uo pipefail
EVIDENCE=${EVIDENCE:?dir holding test-purchase.txt from verify_test_purchase.py}; WT=${WT:?}; PY=${PY:?}; S=https://financepsuguide.com; f=0
ok() { echo "OK      $*"; }; no() { f=$((f+1)); echo "MISSING $*"; }
echo "== 1 TEST evidence: a real Razorpay TEST purchase verified end to end (not a simulated grant)"
t="$EVIDENCE/test-purchase.txt"
[ -f "$t" ] && grep -q '^summary: 0 FAIL' "$t" && grep -q '^PASS the order is verified' "$t" && grep -q '^PASS Razorpay order and payment recorded' "$t" && ok "verify_test_purchase.py passed" || no "a passing $t from a real TEST payment"
for k in callback-before-webhook delayed-webhook repeated-webhook reconcile; do [ -f "$EVIDENCE/$k.txt" ] && grep -q '^summary: 0 FAIL' "$EVIDENCE/$k.txt" && ok "$k evidence" || no "$EVIDENCE/$k.txt with summary: 0 FAIL"; done
echo "== 2 production state"
dep=$(cd "$WT/serverless" && npx --no-install wrangler pages deployment list --project-name finance-psu-guide --environment production 2>/dev/null | grep -m1 -E 'Production +│ main +│' | awk -F'│' '{gsub(/ /,"",$5); print $5}')
echo "INFO production source $dep"; git -C "$WT" merge-base --is-ancestor 794c9d4 "$(git -C "$WT" rev-parse "$dep" 2>/dev/null || echo 0)" 2>/dev/null && ok "production includes D59 reconciliation" || no "production must include D59 (reconciliation) before LIVE"
names=$(cd "$WT/serverless" && npx --no-install wrangler pages secret list --project-name finance-psu-guide --env production 2>/dev/null | sed -n 's/^ *- \([A-Z0-9_]*\):.*/\1/p' | tr '\n' ' ')
for s in RAZORPAY_KEY_ID RAZORPAY_KEY_SECRET RAZORPAY_WEBHOOK_SECRET RECONCILE_TOKEN; do grep -qw "$s" <<<"$names" && ok "production secret $s present (value not read)" || no "production secret $s"; done
c=$(curl -s -o /dev/null -m 20 -w '%{http_code}' -X POST "$S/api/razorpay/webhook" -H 'X-Razorpay-Signature: 00' -d '{}'); [ "$c" = 400 ] && ok "production webhook refuses a forged signature" || no "production webhook answer $c"
c=$(curl -s -o /dev/null -m 20 -w '%{http_code}' -X POST "$S/api/razorpay/reconcile"); [ "$c" = 401 ] && ok "production sweep is configured and refuses without the token" || no "production sweep answered $c (503 = RECONCILE_TOKEN not set)"
gh variable list --repo Sasisundar2211/finance_psu_guide 2>/dev/null | grep -q '^RECONCILE_URL' && ok "GitHub variable RECONCILE_URL set" || no "GitHub variable RECONCILE_URL"
echo "== 3 owner attestations (typed, recorded with the date)"
for q in "Razorpay merchant KYC is approved and the account is activated for LIVE" "the LIVE webhook https://financepsuguide.com/api/razorpay/webhook is set for payment.captured with the production secret" "prices, refund policy, terms and contact pages are approved" "a first low-value LIVE purchase will be made and refunded by the owner and watched end to end"; do
  read -r -p "Type YES if $q: " a; [ "$a" = YES ] && ok "attested: $q" || no "attestation: $q"; done
echo "== result"
if [ $f -gt 0 ]; then echo "NO-GO: $f precondition(s) missing. Nothing was changed."; exit 1; fi
cat <<'MSG'
GO for the separately reviewed activation release. It is NOT performed by this script:
  1. Branch from the production commit; change only serverless/wrangler.toml: RAZORPAY_ALLOW_LIVE = "true"; commit; PR; CI.
  2. A deploy guard that expects exactly that one-line change and asks for: ACTIVATE LIVE PAYMENTS <sha>.
  3. Rollback: promote the previous deployment (LIVE off again at once); no database change.
MSG
