#!/usr/bin/env bash
# Real-browser check of the owner page's Blog tab against the local UI mock (0009 pending).
set -euo pipefail
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
PENDING="Not available in this development build yet: practice questions, mock tests and the blog need database migration 0009. Nothing was saved."

curl -s "$M/__mock/reset" >/dev/null
$B goto "$M/admin/" >/dev/null
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
$B goto about:blank >/dev/null; $B goto "$M/admin/#blog" >/dev/null; sleep 1
check "$($B js "document.querySelector('#view .alert')?.textContent")" "$PENDING" "list: not-available notice"
$B click 'xpath=//button[normalize-space()="Save as unpublished"]' >/dev/null
check "$($B js "['title','body'].map(n=>document.querySelector('[data-error='+n+']').textContent?'y':'n').join('')")" "yy" "empty post: title and article errors"
$B fill 'input[name="title"]' "AAI Junior Executive (Finance) 2026 — Pattern" >/dev/null
$B fill 'textarea[name="body"]' "Paragraph one." >/dev/null
$B js "window.__sent=null; const f=window.fetch; window.fetch=(u,i)=>{ if(String(u).includes('/blog') && i && i.method==='POST') window.__sent=i.body; return f(u,i); }; 1" >/dev/null
$B click 'xpath=//button[normalize-space()="Save as unpublished"]' >/dev/null; sleep 1
check "$($B js "document.querySelector('.form-message').textContent")" "$PENDING" "save: reported as not available"
check "$($B js "JSON.parse(window.__sent).slug")" "aai-junior-executive-finance-2026-pattern" "web address made from the title"
check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -vc 'could not load section' || true)" "0" "no script errors"
echo "blog tab: all checks passed"
