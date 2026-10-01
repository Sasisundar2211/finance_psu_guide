#!/usr/bin/env bash
# Real-browser check of the owner page's Blog tab against the local UI mock (0009 shapes).
set -euo pipefail
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
st() { curl -s "$M/__mock/state" | python -c "import json,sys; d=json.load(sys.stdin); $1"; }
msg() { $B js "[...document.querySelectorAll('.form-message')].map(e=>e.textContent).filter(Boolean).pop()||document.getElementById('status').textContent"; }
row() { echo "xpath=//li[@data-slug=\"$1\"]"; }
SLUG=aai-junior-executive-finance-2026-pattern

curl -s "$M/__mock/reset" >/dev/null
$B goto "$M/admin/" >/dev/null
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
$B goto about:blank >/dev/null; $B goto "$M/admin/#blog" >/dev/null; sleep 1
check "$($B js "document.querySelector('#view h2.h5').textContent")" "Blog posts (0)" "empty list"
$B click 'xpath=//button[normalize-space()="Save as unpublished"]' >/dev/null
check "$($B js "['title','body'].map(n=>document.querySelector('[data-error='+n+']').textContent?'y':'n').join('')")" "yy" "empty post: title and article errors"
$B fill 'input[name="title"]' "AAI Junior Executive (Finance) 2026 — Pattern" >/dev/null
$B fill 'textarea[name="body"]' "Paragraph one." >/dev/null
$B click 'xpath=//button[normalize-space()="Save as unpublished"]' >/dev/null; sleep 1
check "$(st "print(d['blog'][0]['slug'], d['blog'][0]['status'])")" "$SLUG draft" "saved unpublished; web address made from the title"
check "$($B js "document.querySelector('#view h2.h5').textContent")" "Blog posts (1)" "listed"

$B click "$(row $SLUG)//button[normalize-space()='Edit']" >/dev/null
$B fill 'textarea[name="body"]' "Paragraph one.

Paragraph two." >/dev/null
$B click 'xpath=//button[normalize-space()="Save changes"]' >/dev/null; sleep 1
check "$(st "print(repr(d['blog'][0]['body']), d['blog'][0]['version'])")" "'Paragraph one.\n\nParagraph two.' 2" "edited with the version"
$B click "$(row $SLUG)//button[normalize-space()='Publish']" >/dev/null; sleep 1
check "$(st "print(d['blog'][0]['status'])")" "published" "published"
check "$($B js "!!document.querySelector('li[data-slug] button.btn-outline-danger')")" "false" "a published post offers no Delete"
$B dialog-accept >/dev/null
$B click "$(row $SLUG)//button[normalize-space()='Unpublish']" >/dev/null; sleep 1
check "$(st "print(d['blog'][0]['status'])")" "draft" "unpublished"
check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -v 'Applying inline style violates' | grep -vc 'could not load section' || true)" "0" "no script errors"
echo "blog tab: all checks passed"
