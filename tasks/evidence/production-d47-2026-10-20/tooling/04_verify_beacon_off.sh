#!/usr/bin/env bash
# After the owner disables Web Analytics automatic setup for financepsuguide.com: prove the beacon is gone, in a REAL
# browser (the edge injects it only for browser requests; curl never shows it). Read-only page loads, no sign-in.
#   bash 04_verify_beacon_off.sh
set -u
B=${B:-$HOME/.claude/skills/gstack/browse/dist/browse}
fail=0
for p in / /courses/ /model-question-sets/ /refund-policy/ /accounts/login/; do
  $B goto "https://financepsuguide.com$p" >/dev/null
  n=$($B js "document.querySelectorAll('script[src*=cloudflareinsights],script[data-cf-beacon]').length + performance.getEntriesByType('resource').filter(r=>/cloudflareinsights/.test(r.name)).length")
  if [ "$n" = 0 ]; then echo "PASS no beacon script or request on $p"; else echo "FAIL beacon still present on $p ($n)"; fail=1; fi
done
csp=$(curl -s -D - -o /dev/null https://financepsuguide.com/ | tr -d '\r' | grep -i '^content-security-policy:' | cut -d' ' -f2-)
case "$csp" in *cloudflareinsights*) echo "FAIL CSP was loosened"; fail=1;; *) echo "PASS CSP does not allow the beacon (unchanged)";; esac
[ $fail = 0 ] && echo "RESULT: beacon absent" || echo "RESULT: beacon still injected (setting not saved yet, or cached HTML; retry in a few minutes)"
exit $fail
