#!/usr/bin/env bash
# Analytics (REQ-ANALYTICS-01) release gate (2026-10-10), adapted from the RC1 gate. Same steps as gate-head.sh + script tests (9I, AAI) + guarded
# cms-dev deploy (re-runs vitest/SQL/guards itself) + hosted checks on the deployed commit. Never edits the tree.
set -u
EV=/d/financepsuguide-9b/tasks/evidence/final-gate-help-chat-2026-10-10/logs; PY=/d/financepsuguide/.venv/Scripts/python.exe
B="$HOME/.claude/skills/gstack/browse/dist/browse.exe"; A=https://cms-dev.finance-psu-guide.pages.dev
mkdir -p "$EV"; cd /d/financepsuguide-final-production/serverless
st() { echo "$1 exit=$2" >> "$EV/summary.txt"; }
: > "$EV/summary.txt"; git -C .. rev-parse HEAD >> "$EV/summary.txt"; git -C .. status --short >> "$EV/summary.txt"
npx vitest run > "$EV/vitest.txt" 2>&1; st vitest $?
$PY -m unittest discover -s scripts -p "test_*.py" > "$EV/scripts-offline.txt" 2>&1; st scripts-offline $?
$PY scripts/neon_dev.py verify > "$EV/guard-live.txt" 2>&1; st guard-live $?
$PY scripts/neon_dev.py migrate --dry-run > "$EV/migrate-dry-run.txt" 2>&1; st migrate-dry-run $?
grep -q "pending" "$EV/migrate-dry-run.txt"; st no-pending-migrations $(( $? == 0 ? 1 : 0 ))
url=$(sed -n 's/^PUBLIC_NEON_DATA_API_URL=//p' .env.neon.development | tr -d '\r"'"'" | head -1)
PUBLIC_NEON_DATA_API_URL="$url" npm run build > "$EV/build.txt" 2>&1; st build $?
node scripts/build-pages.mjs --check >> "$EV/build.txt" 2>&1; st pages-check $?
git -C .. diff --quiet -- serverless/public; st build-left-tree-clean $?
"$B" console --clear >/dev/null 2>&1   # shared browse daemon: start the suites with an empty console buffer
node test/ui-mock/server.mjs 8798 > "$EV/uimock-server.txt" 2>&1 &
SRV=$!; sleep 3
for s in blog checkout courses mocks papers practice resources student students import home analytics help; do
  curl -s http://127.0.0.1:8798/__mock/reset >/dev/null
  M=http://127.0.0.1:8798 B="$B" F="E:/DevData/Temp/claude/D--financepsuguide/abd3c2a2-9967-4041-ae23-6f60e6fc6045/scratchpad/uifx" bash test/ui-mock/$s.browse.sh > "$EV/ui-$s.txt" 2>&1; st ui-$s $?
done
kill $SRV
(cd db/tests && PSU_TEST_PG_DSN=postgresql://postgres:postgres@127.0.0.1:55432/postgres $PY -m unittest discover -s . -p "test_*.py" > "$EV/sql.txt" 2>&1); st sql $?
# Guarded deploy of this exact commit (branch guard, clean tree, secrets, vitest, SQL, script tests, build, deploy).
if ! grep -q "exit=[1-9]" "$EV/summary.txt"; then
  (cd .. && PUBLIC_HELP_ORIGIN=https://help.financepsuguide.com PY=$PY bash serverless/scripts/deploy-cms-dev.sh > "$EV/deploy.txt" 2>&1); st deploy $?
  sleep 20
  $PY test/hosted/p4_d32_smoke.py --app $A > "$EV/hosted-d32-smoke.txt" 2>&1; st hosted-d32 $?
  {
    for p in / /courses/ /mock-tests/ /blog/ /library/ /privacy-policy/ /terms-and-conditions/ /refund-policy/ /accounts/login/ /accounts/signup/ /dashboard/ /admin/; do
      echo "$p $(curl -s -o /dev/null -w '%{http_code}' -A 'Mozilla/5.0 Chrome/140' $A$p)"; done
    echo "anon /api/auth/token $(curl -s -o /dev/null -w '%{http_code}' -A 'Mozilla/5.0 Chrome/140' $A/api/auth/token)"
    echo "public /api/announcements $(curl -s -o /dev/null -w '%{http_code}' -A 'Mozilla/5.0 Chrome/140' $A/api/announcements)"
    echo "anon /api/admin/announcements $(curl -s -o /dev/null -w '%{http_code}' -A 'Mozilla/5.0 Chrome/140' $A/api/admin/announcements)"
    echo "anon /api/admin/analytics $(curl -s -o /dev/null -w '%{http_code}' -A 'Mozilla/5.0 Chrome/140' "$A/api/admin/analytics?from=2026-10-01&to=2026-10-02")"
    echo "reviews unknown course $(curl -s -o /dev/null -w '%{http_code}' -A 'Mozilla/5.0 Chrome/140' "$A/api/reviews?course=00000000-0000-4000-8000-000000000000")"
    echo "collect malformed $(curl -s -o /dev/null -w '%{http_code}' -A 'Mozilla/5.0 Chrome/140' -X POST -H 'content-type: application/json' -H "Origin: $A" -d '{"sid":"x","ip":"1.2.3.4"}' $A/api/analytics/collect)"
    echo "collect valid $(curl -s -o /dev/null -w '%{http_code}' -A 'Mozilla/5.0 Chrome/140' -X POST -H 'content-type: application/json' -H "Origin: $A" -d '{"sid":"0f8b2f3e-6f1a-4c2b-9d3e-1a2b3c4d5e6f","events":[{"t":"page_view","p":"/"}],"dev":"desktop","ref":"direct","auth":false}' $A/api/analytics/collect)"
    echo "banner flag $(curl -s -A 'Mozilla/5.0 Chrome/140' $A/static/js/config.js | grep -c '"analyticsCollection":true')"
    echo "anon /api/admin/catalog $(curl -s -o /dev/null -w '%{http_code}' -A 'Mozilla/5.0 Chrome/140' $A/api/admin/catalog)"
    echo "whatsapp links on / $(curl -s -A 'Mozilla/5.0 Chrome/140' $A/ | grep -o 'href="https://wa.me/919010397696" target="_blank" rel="noopener noreferrer"' | wc -l)"
    echo "poster on / $(curl -s -A 'Mozilla/5.0 Chrome/140' $A/ | grep -c exam-package-poster)"
    D=$(grep -o -E 'https://[0-9a-f]{8}\.finance-psu-guide\.pages\.dev' "$EV/deploy.txt" | tail -1); echo "deployment $D"
    echo "poster file $(curl -s -o /dev/null -w '%{http_code}' -A 'Mozilla/5.0 Chrome/140' $D/static/img/site/exam-package-poster-700.jpg)"
    echo "phone-login hidden $(curl -s -A 'Mozilla/5.0 Chrome/140' $D/accounts/login/ | grep -c '<details class="phone-login mb-3" hidden>')"
    echo "phone-link hidden $(curl -s -A 'Mozilla/5.0 Chrome/140' $D/dashboard/ | grep -c '<form id="phone-link-form" class="mb-3" novalidate hidden>')"
    echo "d38 forms hidden by default $(curl -s -A 'Mozilla/5.0 Chrome/140' $D/dashboard/ | grep -c 'data-d38-collect hidden>')"
    echo "help origin in config $(curl -s -A 'Mozilla/5.0 Chrome/140' $A/static/js/config.js | grep -c '"helpOrigin":"https://help.financepsuguide.com"')"
    echo "csp frame-src help $(curl -s -D - -o /dev/null -A 'Mozilla/5.0 Chrome/140' $A/ | grep -i '^content-security-policy' | grep -c 'frame-src https://help.financepsuguide.com;')"
    echo "thunderbolt on main site $( (curl -s -D - -A 'Mozilla/5.0 Chrome/140' $A/; curl -s -A 'Mozilla/5.0 Chrome/140' $A/static/js/help.js; curl -s -A 'Mozilla/5.0 Chrome/140' $A/dashboard/) | grep -ic thunderbolt)"
    echo "help.js served $(curl -s -o /dev/null -w '%{http_code}' -A 'Mozilla/5.0 Chrome/140' $A/static/js/help.js)"
  } > "$EV/hosted-routes.txt" 2>&1
  awk '{print $NF}' "$EV/hosted-routes.txt" | head -12 | grep -qv '^200$'; st hosted-public-200 $(( $? == 0 ? 1 : 0 ))
  grep -q "anon /api/auth/token 401" "$EV/hosted-routes.txt" && grep -q "anon /api/admin/catalog 401" "$EV/hosted-routes.txt"; st hosted-anon-401 $?
  grep -q "public /api/announcements 200" "$EV/hosted-routes.txt" && grep -q "anon /api/admin/announcements 401" "$EV/hosted-routes.txt"; st hosted-announcements $?
  grep -q "anon /api/admin/analytics 401" "$EV/hosted-routes.txt" && grep -q "reviews unknown course 404" "$EV/hosted-routes.txt" && grep -q "collect malformed 400" "$EV/hosted-routes.txt" && grep -q "collect valid 202" "$EV/hosted-routes.txt" && grep -q "banner flag 1" "$EV/hosted-routes.txt"; st hosted-analytics $?
  grep -q "whatsapp links on / 3" "$EV/hosted-routes.txt" && grep -q "poster on / 0" "$EV/hosted-routes.txt" && grep -q "poster file 404" "$EV/hosted-routes.txt"; st hosted-whatsapp-poster $?
  grep -q "phone-login hidden 1" "$EV/hosted-routes.txt" && grep -q "phone-link hidden 1" "$EV/hosted-routes.txt"; st hosted-phone-ui-hidden $?
  grep -q "d38 forms hidden by default 2" "$EV/hosted-routes.txt"; st hosted-d38-forms-hidden-by-default $?
  grep -q "help origin in config 1" "$EV/hosted-routes.txt" && grep -q "csp frame-src help 1" "$EV/hosted-routes.txt" && grep -q "thunderbolt on main site 0" "$EV/hosted-routes.txt" && grep -q "help.js served 200" "$EV/hosted-routes.txt"; st hosted-help-isolation $?
else
  echo "deploy skipped: local gate red" >> "$EV/summary.txt"
fi
echo DONE >> "$EV/summary.txt"
