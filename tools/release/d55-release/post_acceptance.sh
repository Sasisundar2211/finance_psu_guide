#!/usr/bin/env bash
# READ ONLY post-deploy acceptance for one issue #27 release. No sign-in, no order, no plan, no CMS write.
#   RELEASE=D55 SHA=<full 40-character commit> EXPECT_ID=<deployment id or its first 8> WT=<worktree at SHA> PY=<python> bash post_acceptance.sh
# 1 the D53 base verifier with this release's rollback target and expected deployment
# 2 provenance independent of Cloudflare's label: served files byte-identical to git blobs at SHA
# 3 the release's own checks. D55 and D54 are not entitlement releases: they must show nothing from D56.
set -uo pipefail
TOOL=$(cd "$(dirname "$0")" && pwd); S=https://financepsuguide.com; f=0
RELEASE=${RELEASE:?}; SHA=${SHA:?}; EXPECT_ID=${EXPECT_ID:?the deployment id Cloudflare reported for this release}; WT=${WT:?}; PY=${PY:?}
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "SHA must be the full 40-character commit"; exit 2; }
case "$RELEASE" in   # the deployment this release replaced, which is its rollback target
  D55) ROLLBACK=7ff2ac44-556a-4a43-902a-68238247e8b2; APPROVED=69b49f7f8d4410966628282b5cab3620522419cb; LEDGER="applied: 21; pending: 0";;
  D54) ROLLBACK=${ROLLBACK:?the D55 deployment id}; APPROVED=ecf935f7b95df1e16615c7d107768b4e0d088005; LEDGER="applied: 21; pending: 0";;
  D56) ROLLBACK=${ROLLBACK:?the D54 deployment id}; APPROVED=c89aa40f92a2869df42e4c9b65d1aa4b6db6854e; LEDGER="applied: 22; pending: 0";;
  D57) ROLLBACK=${ROLLBACK:-f9a10b0a-0d44-46cd-917a-4b6098ec055b}; APPROVED=c7f57661482866517ab88d1f7bb5b93f5da1c48c; LEDGER="applied: 23; pending: 0";;
  HOME) ROLLBACK=${ROLLBACK:-b55a584f-856c-4353-89bc-dec59160815f}; APPROVED=93ba5a24a0e9d8c83fdcb3b1ba876e3b4de3b830; LEDGER="applied: 23; pending: 0";;  # six-section homepage (client copy) on D61
  D61) ROLLBACK=${ROLLBACK:-6b050677-912a-4ad0-9ae0-ace91101f65f}; APPROVED=a1226ce0f67a3296d16d9c6737742e0bf4051e9b; LEDGER="applied: 23; pending: 0";;
  D60) ROLLBACK=${ROLLBACK:-cd434f0a-572b-4877-a682-c78a18e7a817}; APPROVED=1b669c1c9addb08e18cf2efb8acd4f0a8c0ed40b; LEDGER="applied: 22; pending: 0";;
  *) echo "unknown release"; exit 2;;
esac
ok() { echo "PASS $*"; }; no() { f=$((f+1)); echo "FAIL $*"; }
[ "$SHA" = "$APPROVED" ] && ok "SHA is the approved $RELEASE commit" || no "SHA $SHA is not the approved $RELEASE commit $APPROVED"
[ "$(git -C "$WT" rev-parse HEAD)" = "$SHA" ] && ok "worktree is at $SHA" || no "worktree is not at $SHA"

echo "== 1 D53 base verifier, rollback ${ROLLBACK:0:8}, expected deployment ${EXPECT_ID:0:8}"
base=$(ROLLBACK=$ROLLBACK EXPECT_ID=$EXPECT_ID LEDGER=$LEDGER SHA=$SHA WT=$WT PY=$PY bash "$TOOL/../post-d53/05_post_deploy_d53.sh" 2>&1); rc=$?
grep -E '^(FAIL|INFO current production|current production deployment)' <<<"$base"; grep -E '^summary' <<<"$base"
[ $rc = 0 ] && ok "base verifier: $(grep -E '^summary' <<<"$base" | cut -c10-30)" || no "base verifier"

echo "== 2 provenance: served bytes against git at $SHA"
# Pages serves index.html at its directory URL (/index.html answers 308 with an empty body), so pages are fetched there.
for p in static/css/site.css static/js/ux.js static/js/reader.js static/js/learn.js static/js/home-content.js favicon.svg favicon.ico index.html courses/index.html; do
  want=$(git -C "$WT" show "$SHA:serverless/public/$p" | shasum -a 256 | cut -c1-64)
  if [[ "$p" == *.html ]]; then   # Cloudflare's zone rewrites e-mail links in HTML; only that exact rewrite is reversed
    got=$(curl -s -m 20 "$S/${p%index.html}" | "$PY" "$TOOL/cf_html_normalise.py" 2>"$TOOL/.cf.$$" | shasum -a 256 | cut -c1-64); echo "INFO $p: $(cat "$TOOL/.cf.$$")"; rm -f "$TOOL/.cf.$$"
  else got=$(curl -s -m 20 "$S/$p" | shasum -a 256 | cut -c1-64); fi
  [ "$want" = "$got" ] && ok "$p byte-identical (${got:0:12})" || no "$p served ${got:0:12}, git ${want:0:12}"
done

echo "== 3 $RELEASE checks"
h=$(curl -s -m 20 $S/); c=$(curl -s -m 20 $S/static/css/site.css)
if [[ "$RELEASE" =~ ^(D(57|59|60|61)|HOME)$ ]]; then  # every release built on D60 keeps blue-white
  grep -q -- '--psu-navy: #0b1f3a' <<<"$c" && grep -q -- '--psu-blue: #1a3f86' <<<"$c" && ok "D53 blue-and-white palette is live" || no "blue palette"
  grep -qiE 'ff6e42|psu-accent|#004e72|#092634' <<<"$c$h" && no "D55 orange or teal tokens are still served" || ok "no D55 orange or teal token is served"
  grep -q '@keyframes psu-drift-a' <<<"$c" && no "D55 hero animation is still served" || ok "D55 drifting hero is gone"
else
grep -q -- '--psu-accent: #ff6e42' <<<"$c" && grep -q -- '--psu-paper: #f9f9f9' <<<"$c" && grep -q -- '--psu-navy: #092634' <<<"$c" && grep -q -- '--psu-blue: #004e72' <<<"$c" && ok "client palette is live" || no "palette"
grep -qiE '#0b1f3a|#f2b01e' <<<"$c" && no "old navy or gold tokens are still served" || ok "old navy and gold tokens are gone"
grep -q '@keyframes psu-drift-a' <<<"$c" && ok "hero animation is served" || no "hero animation missing"
grep -q '\.home-hero::before, \.home-hero::after { animation: none; }' <<<"$c" && ok "reduced-motion rule switches the hero glows off" || no "reduced-motion rule missing"
fi
plan=$(cd "$WT/serverless/scripts" && "$PY" neon_prod.py --production plan 2>&1 | tail -1)
grep -qxF "$LEDGER" <<<"$plan" && ok "ledger $LEDGER" || no "ledger is '$plan', expected '$LEDGER'"
cat=$(curl -s -m 20 $S/api/courses)
if [[ "$RELEASE" =~ ^D5[45]$ ]]; then
  grep -q 'Explore Free AAI' <<<"$h" && no "a free call to action is served before D56" || ok "no free call to action (D56 not released)"
  grep -q 'freeForRegistered' <<<"$cat" && no "the catalogue already carries D56's field" || ok "the catalogue has no free-access field (D56 not released)"
else
  free=$("$PY" -c 'import json,sys; d=json.loads(sys.argv[1]); d=d.get("courses",d); print([c["title"] for c in d if c.get("freeForRegistered")])' "$cat")
  [ "$free" = "['AAI Finance Course Bundle']" ] && ok "only the AAI course is free" || no "free list $free"
  cta='Explore Free AAI'; [ "$RELEASE" = HOME ] && cta='Try Free AAI Question Sets'   # each release's own free call to action
  grep -q "$cta" <<<"$h" && ok "$cta is on the homepage" || no "call to action '$cta'"
fi
if [[ "$RELEASE" =~ ^(D61|HOME)$ ]]; then  # HOME: D61 phone-directory regression
  echo "== 4 D61 checks"
  want=$(git -C "$WT" show "$SHA:serverless/public/admin/ui/students.js" | shasum -a 256 | cut -c1-64)
  js_file=$(mktemp)
  if curl -fLsS --max-time 20 "$S/admin/ui/students.js" -o "$js_file"; then
    got=$(shasum -a 256 "$js_file" | cut -c1-64)
    [ "$got" = "$want" ] && ok "admin/ui/students.js byte-identical to git" || no "admin/ui/students.js differs from git"
    js=$(cat "$js_file")
  else
    no "admin/ui/students.js fetch failed"
    js=""
  fi
  rm -f "$js_file"
  grep -q 'function phoneReveal(' <<<"$js" && grep -q 'ctx.api.studentDetail(s.id)' <<<"$js" && ok "Reveal number reads the audited student record" || no "reveal code missing"
  grep -q '<details class="phone-login mb-3" hidden>' <<<"$(curl -s -m 20 $S/accounts/login/)" && ok "phone login is still hidden" || no "phone login visible"
  c=$(curl -s -o /dev/null -w '%{http_code}' -m 20 "$S/api/admin/students/00000000-0000-4000-8000-000000000000/details"); [ "$c" = 401 ] && ok "anonymous student record: 401" || no "anonymous student record: $c"
  c=$(curl -s -o /dev/null -w '%{http_code}' -m 20 "$S/api/admin/students?filter=phone-verified&offset=0"); [ "$c" = 401 ] && ok "anonymous phone directory: 401" || no "anonymous phone directory: $c"
  c=$(curl -s -o /dev/null -w '%{http_code}' -m 20 -X POST "$S/api/auth/phone-number/send-otp" -H "origin: $S" -H 'content-type: application/json' -d '{"phoneNumber":"12345"}'); [ "$c" = 400 ] && ok "malformed number refused before any limiter or SMS: 400" || no "malformed number: $c"
fi
if [ "$RELEASE" = HOME ]; then
  echo "== 5 six-section homepage"
  hf=$(mktemp); curl -fsS -m 20 "$S/" -o "$hf" || no "homepage fetch failed"
  h1=$("$PY" -c 'import re,sys; t=open(sys.argv[1],encoding="utf-8").read(); m=re.search(r"<h1\b[^>]*>(.*?)</h1>",t,re.S); print(" ".join(re.sub(r"<[^>]+>"," ",m.group(1)).split()) if m else "")' "$hf")
  [ "$h1" = "Pass Your PSU Finance Exam Faster." ] && ok "exact approved headline" || no "headline is '$h1'"
  for l in 'href="/courses/aai-junior-executive/model-question-sets/">Try Free AAI Question Sets' 'href="/courses/">See All Courses' 'href="/accounts/login/">Log in' 'href="/accounts/signup/">Create Your Free Account' 'href="/mock-tests/">Mock Tests (Coming Soon)' 'href="https://wa.me/919010397696"'; do
    grep -qF "$l" "$hf" && ok "homepage links $l" || no "homepage lacks $l"
  done
  [ "$(grep -oE 'wa\.me/[0-9]+' "$hf" | sort -u)" = "wa.me/919010397696" ] && ok "only the approved WhatsApp number" || no "unexpected WhatsApp number"
  [ "$(grep -oE 'data-hero-text="[a-z0-9]+"' "$hf" | wc -l | tr -d ' ')" = 9 ] && ok "nine CMS text slots" || no "CMS slots"
  grep -q 'No paid courses or prices are available yet.' "$hf" && ! grep -q 'View Courses and Prices' "$hf" && ok "no prices promoted" || no "price wording"
  grep -qE '130\+|guaranteed|first-attempt|instant answers|30 seconds' "$hf" && no "unsupported claim served" || ok "no unsupported claims (130+, guaranteed, first-attempt, instant answers, 30 seconds)"
  rm -f "$hf"
  c=$(curl -s -o /dev/null -w '%{http_code}' -m 20 "$S/courses/aai-junior-executive/model-question-sets/"); [ "$c" = 200 ] && ok "free AAI model question sets page 200" || no "free AAI page $c"
fi
echo "OWNER STEPS (not automated): sign in as a student and as the owner on a real phone and a desktop; check both themes."
echo "summary: $f FAIL"; exit $f
