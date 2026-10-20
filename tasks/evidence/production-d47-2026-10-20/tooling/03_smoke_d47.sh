#!/usr/bin/env bash
# D47 anonymous smoke (read-only GETs; no credentials, no writes) for cms-dev or production.
#   bash 03_smoke_d47.sh <base url> <reference deployment url for CSP> <expected analyticsCollection: true|false>
#   cms-dev:     bash 03_smoke_d47.sh https://cms-dev.finance-psu-guide.pages.dev https://<prev cms-dev deploy>.finance-psu-guide.pages.dev true
#   production:  bash 03_smoke_d47.sh https://financepsuguide.com https://137d252e.finance-psu-guide.pages.dev false
# On financepsuguide.com the indexable pages must carry NO X-Robots-Tag and the pages.dev alias must carry noindex;
# on any *.pages.dev base every response must carry noindex.
set -u
BASE=${1:?base url}; REF=${2:?reference deployment url}; WANT_AC=${3:?true|false}
ORIGIN=https://financepsuguide.com
UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140 psu-d47-smoke'
PY=/d/financepsuguide/.venv/Scripts/python.exe
DOH=(); case "$BASE" in *pages.dev*) DOH=(--doh-url https://1.1.1.1/dns-query);; esac
pass=0; fail=0
check() { if [ "$1" = "$2" ]; then echo "PASS $3"; pass=$((pass+1)); else echo "FAIL $3 (got: $1, want: $2)"; fail=$((fail+1)); fi; }
code() { curl -s -m 30 "${DOH[@]}" -o /dev/null -w '%{http_code}' -A "$UA" "$@"; }
get() { curl -s -m 30 "${DOH[@]}" -A "$UA" "$@"; }
hdr() { curl -s -m 30 "${DOH[@]}" -D - -o /dev/null -A "$UA" "$1" | tr -d '\r' | grep -i "^$2:" | head -1 | cut -d' ' -f2-; }
INDEXABLE="/ /courses/ /model-question-sets/ /courses/aai-junior-executive/model-question-sets/ /mock-tests/ /library/ /blog/ /privacy-policy/ /terms-and-conditions/ /refund-policy/"
case "$BASE" in *pages.dev*) WANT_XRT=noindex;; *) WANT_XRT="";; esac

echo "== D47-1 sitemap + robots ($(date -u +%FT%TZ), $BASE)"
check "$(code $BASE/sitemap.xml)" 200 "GET /sitemap.xml"
check "$(hdr $BASE/sitemap.xml content-type | cut -d';' -f1)" "application/xml" "sitemap content-type"
SM=$(get $BASE/sitemap.xml)
check "$($PY -I -c "
import sys,xml.etree.ElementTree as E;ns='{http://www.sitemaps.org/schemas/sitemap/0.9}'
r=E.fromstring(sys.stdin.read().encode());print(' '.join(u.find(ns+'loc').text.replace('$ORIGIN','') for u in r.findall(ns+'url')))" <<<"$SM")" \
      "$INDEXABLE" "sitemap parses (XML) and lists exactly the 10 indexable pages on $ORIGIN"
for p in $INDEXABLE; do check "$(code "$BASE$p")" 200 "sitemap URL resolves on $BASE: $p"; done
ROBOTS=$(get $BASE/robots.txt)
check "$(code $BASE/robots.txt)" 200 "GET /robots.txt"
check "$(grep -cx "Sitemap: $ORIGIN/sitemap.xml" <<<"$(tr -d '\r' <<<"$ROBOTS")")" 1 "robots.txt names the sitemap once"
check "$(grep -ciE '^Disallow: /$' <<<"$(sed -n '/BEGIN Cloudflare Managed/,/END Cloudflare Managed/!p' <<<"$ROBOTS")")" 0 "our robots.txt part disallows nothing"
case "$BASE" in *pages.dev*) ;; *) check "$(grep -c 'BEGIN Cloudflare Managed' <<<"$ROBOTS")" 1 "Cloudflare managed block still prepended (zone rules intact)";; esac

echo "== D47-2/3 canonical + description"
for p in $INDEXABLE; do
  H=$(get "$BASE$p" | sed -n '1,/<\/head>/p')
  check "$(grep -oE '<link rel="canonical" href="[^"]*">' <<<"$H" | tr '\n' ' ')" "<link rel=\"canonical\" href=\"$ORIGIN$p\"> " "canonical $p"
  check "$(grep -c '<meta name="description" content="' <<<"$H")" 1 "one description $p"
done
for p in /accounts/login/ /dashboard/ /admin/ /library/read/; do
  check "$(get "$BASE$p" | grep -c 'rel="canonical"')" 0 "no canonical on $p"
done

echo "== D47-4 favicon"
check "$(code $BASE/favicon.ico)" 200 "GET /favicon.ico"
check "$(get $BASE/favicon.ico | head -c 4 | od -An -tx1 | tr -d ' \n')" "00000100" "favicon.ico is an ICO"
check "$(hdr $BASE/favicon.svg content-type | cut -d';' -f1)" "image/svg+xml" "favicon.svg content-type"

echo "== D47-5 indexing headers"
for p in $INDEXABLE; do check "$(hdr "$BASE$p" x-robots-tag)" "$WANT_XRT" "X-Robots-Tag on $p"; done
case "$BASE" in *pages.dev*) ;; *)
  check "$(curl -s -m 30 --doh-url https://1.1.1.1/dns-query -D - -o /dev/null -A "$UA" https://finance-psu-guide.pages.dev/ | tr -d '\r' | grep -i '^x-robots-tag:' | cut -d' ' -f2-)" noindex "production pages.dev alias: noindex"
  check "$(hdr $BASE/admin/ x-robots-tag)" "noindex, nofollow" "/admin/ keeps noindex, nofollow";;
esac

echo "== unchanged: CSP, analytics, auth, protected PDFs"
check "$(hdr $BASE/ content-security-policy)" "$(curl -s -m 30 --doh-url https://1.1.1.1/dns-query -D - -o /dev/null -A "$UA" $REF/ | tr -d '\r' | grep -i '^content-security-policy:' | cut -d' ' -f2-)" "CSP identical to $REF"
check "$(get $BASE/static/js/config.js | grep -o '"analyticsCollection":[a-z]*' | cut -d: -f2)" "$WANT_AC" "config.js analyticsCollection"
check "$(get $BASE/ | grep -c 'cloudflareinsights')" 0 "build output carries no analytics beacon"
for p in "/api/admin/students?filter=all" "/api/admin/analytics?from=2026-10-01&to=2026-10-07" /api/admin/catalog /api/auth/token; do
  check "$(code "$BASE$p")" 401 "anonymous $p"
done
check "$(code "$BASE/api/assets/00000000-0000-4000-8000-000000000000/pdf")" 404 "unknown asset: 404"
IDS=$(get $BASE/api/catalog | $PY -I -c "import json,sys; [print(x['id']) for x in json.load(sys.stdin) if x.get('accessPolicy')=='entitled']" | tr -d '\r')
n=0; refused=0; for id in $IDS; do n=$((n+1)); [ "$(code "$BASE/api/assets/$id/pdf")" = 401 ] && refused=$((refused+1)); done
check "$refused/$n" "$n/$n" "every published entitled PDF refused anonymously (401)"
[ "$n" -gt 0 ] || { echo "FAIL no entitled assets listed"; fail=$((fail+1)); }

echo "RESULT: $pass passed, $fail failed"
[ "$fail" = 0 ]
