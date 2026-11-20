#!/usr/bin/env bash
# Fails the scheduled sweep (GitHub then emails the failure) when a reconcile outcome means money and access may disagree,
# or Razorpay could not be checked. A grant by reconciliation is only a warning: it means a webhook was missed, and access is correct.
# Usage: reconcile-alert.sh <response.json>    Outcome words: lib/razorpay-reconcile.js settle().
set -euo pipefail
f="$1"
jq -e '(.checked | type == "number") and (.outcomes | type == "object")' "$f" >/dev/null || { echo "::error title=Reconcile response malformed::$(head -c 300 "$f")"; exit 1; }
bad=$(jq -r '.outcomes | to_entries | map(select(.key | IN("not_captured","duplicate","granted") | not)) | map("\(.key)=\(.value)") | join(" ")' "$f")
granted=$(jq -r '.outcomes.granted // 0' "$f")
[ "$granted" = 0 ] || echo "::warning title=Webhook missed::reconciliation granted $granted paid order(s); check Razorpay webhook deliveries"
[ -z "$bad" ] || { echo "::error title=Payment reconciliation needs attention::$bad — compare the order in Razorpay Dashboard → Payments with Owner → Students → Orders"; exit 1; }
echo "reconcile ok: $(jq -c . "$f")"
