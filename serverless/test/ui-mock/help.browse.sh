#!/usr/bin/env bash
# Real-browser check of the D40 Help chat launcher against the local UI mock. The chat itself lives on a SEPARATE
# origin (help site); here the help origin is a non-resolving https name, so no third-party request is ever made —
# this suite checks only our first-party launcher: off by default, not on /admin/ or a mock attempt, nothing framed
# before the click, the frame is cross-origin + sandboxed + no-referrer, keyboard/focus, Escape, and 320/360/390 px.
#   node test/ui-mock/server.mjs 8799 &     then     B=<gstack browse> bash test/ui-mock/help.browse.sh
set -euo pipefail
export MSYS_NO_PATHCONV=1
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"
H=https://help.invalid
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
open() { $B goto about:blank >/dev/null; $B goto "$M$1" >/dev/null; sleep "${2:-2}"; }
js() { $B js "$1"; }

curl -s "$M/__mock/reset" >/dev/null
$B viewport 1280x800 >/dev/null
$B goto "$M/" >/dev/null
js "localStorage.clear(); localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
open / 2
check "$(js "!!document.querySelector('.help-launcher')")" "false" "off by default (no help origin configured): no Help button"

curl -s "$M/__mock/mode?help=$H" >/dev/null
for p in / /courses/ /dashboard/ /blog/; do
  open "$p" 2
  check "$(js "document.querySelectorAll('.help-launcher').length")" "1" "Help button on $p"
done
for p in /admin/ /mock-tests/attempt/; do
  open "$p" 2
  check "$(js "location.pathname + ' ' + !!document.querySelector('.help-launcher')")" "$p false" "no Help button on $p"
done

open / 2
check "$(js "document.querySelectorAll('iframe').length")" "0" "nothing framed (nothing sent) before the visitor asks for help"
check "$(js "const b=document.querySelector('.help-launcher'); [b.tagName, b.getAttribute('aria-expanded'), b.getAttribute('aria-haspopup')].join(' ')")" "BUTTON false dialog" "launcher is a real button with ARIA state"
js "document.querySelector('.help-launcher').focus(); 1" >/dev/null
$B press Enter >/dev/null; sleep 1
check "$(js "const p=document.getElementById('help-panel'); !!p && !p.hidden && p.getAttribute('role')")" "dialog" "Enter opens the help dialog"
check "$(js "document.activeElement.className")" "help-panel__close" "focus moves to Close"
check "$(js "document.querySelector('.help-launcher').hidden")" "true" "launcher hidden while open"
F="document.querySelector('.help-panel__frame')"
check "$(js "$F.src")" "$H/" "frame loads the separate help origin"
check "$(js "$F.referrerPolicy")" "no-referrer" "no page URL sent to the help origin"
check "$(js "$F.getAttribute('sandbox')")" "allow-scripts allow-same-origin allow-forms allow-popups" "frame sandboxed"
check "$(js "new URL($F.src).origin !== location.origin")" "true" "frame is cross-origin (cannot read this site's storage/cookies/DOM)"
$B press Escape >/dev/null; sleep 1
check "$(js "document.getElementById('help-panel').hidden")" "true" "Escape closes"
check "$(js "document.activeElement.className + ' ' + document.querySelector('.help-launcher').getAttribute('aria-expanded')")" "help-launcher false" "focus returns to the launcher"
$B click '.help-launcher' >/dev/null; sleep 1
$B click '.help-panel__close' >/dev/null; sleep 1
check "$(js "document.querySelectorAll('.help-panel__frame').length + ' ' + document.getElementById('help-panel').hidden")" "1 true" "re-open reuses one frame; Close button closes"

for w in 320 360 390; do
  $B viewport ${w}x740 >/dev/null
  open / 2
  check "$(js "const r=document.querySelector('.help-launcher').getBoundingClientRect(); r.right <= innerWidth && r.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth")" "true" "$w px: launcher inside the viewport, no horizontal scroll"
  $B click '.help-launcher' >/dev/null; sleep 1
  check "$(js "const r=document.getElementById('help-panel').getBoundingClientRect(); [Math.round(r.width), Math.round(r.height)].join('x') === innerWidth + 'x' + innerHeight && document.documentElement.scrollWidth <= innerWidth")" "true" "$w px: panel fills the screen, no horizontal scroll"
done
$B viewport 1280x800 >/dev/null

# never covers the opt-in analytics controls (collection on, no choice yet → banner shown)
curl -s "$M/__mock/mode?analytics=on" >/dev/null
js "localStorage.removeItem('psu.analytics.consent'); 1" >/dev/null
for w in 360x740 1280x800; do
  $B viewport $w >/dev/null
  open / 3
  check "$(js "const b=document.querySelector('[data-analytics-banner]').getBoundingClientRect(), h=document.querySelector('.help-launcher').getBoundingClientRect(); h.bottom <= b.top")" "true" "$w: Help button sits above the analytics banner"
  $B click '.help-launcher' >/dev/null; sleep 1
  check "$(js "const b=document.querySelector('[data-analytics-banner]').getBoundingClientRect(), p=document.getElementById('help-panel').getBoundingClientRect(); p.bottom <= b.top && p.top >= 0 && p.height > 200")" "true" "$w: open help panel (incl. its message box) sits above the analytics banner"
  $B click '.help-panel__close' >/dev/null; sleep 1
done
$B viewport 1280x800 >/dev/null
check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -v 'help.invalid' | grep -v 'Applying inline style violates' | grep -vc 'could not load section' || true)" "0" "no script errors"
echo "help: all checks passed"
