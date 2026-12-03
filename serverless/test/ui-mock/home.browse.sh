#!/usr/bin/env bash
# Real-browser check of RC6 / D36 against the local UI mock (migration 0015 shapes): the owner Announcements tab,
# the homepage exam-update strip and dynamic sections, course/mock/blog cards with REAL values only (original
# price and discount only when the owner set one; "Pricing to be announced" with no checkout when no plan),
# mock highlights / exam pattern, blog category, and no horizontal scroll at phone width.
#   node test/ui-mock/server.mjs 8799 &     then     B=<gstack browse> bash test/ui-mock/home.browse.sh
set -euo pipefail
export MSYS_NO_PATHCONV=1   # Git Bash would turn the "//evil.test" argument into "/evil.test"
M=${M:-http://127.0.0.1:8799}
: "${B:?set B to the gstack browse binary}"
check() { if [ "$1" = "$2" ]; then echo "ok   $3"; else echo "FAIL $3 (got: $1)"; exit 1; fi; }
api() { curl -s -X "$1" -H 'content-type: application/json' "$M/api/admin$2" ${3:+-d "$3"}; }
id() { python -c "import json,sys; print(json.load(sys.stdin)['id'])"; }
st() { curl -s "$M/__mock/state" | python -c "import json,sys; d=json.load(sys.stdin); $1"; }
open() { $B goto about:blank >/dev/null; $B goto "$M$1" >/dev/null; sleep "${2:-2}"; $B js "document.querySelector('dialog.announce-popup')?.close(); 1" >/dev/null; }
row() { echo "xpath=//li[@data-announcement=\"$1\"]"; }
RULES='"classification":"exam-wise","durationMinutes":60,"marksCorrect":1,"negativeMarks":0.25,"unansweredMarks":0,"resultVisibility":"on_submit","solutionVisibility":"on_submit","closeAt":null'

curl -s "$M/__mock/reset" >/dev/null
$B goto "$M/" >/dev/null
$B js "localStorage.clear(); sessionStorage.clear(); 1" >/dev/null

# ---- nothing published: dynamic sections and the strip stay hidden; the static page still renders
open /
check "$($B js "['announce-strip','home-updates','home-blog'].map(i=>document.getElementById(i).hidden).join()")" \
  "true,true,true" "empty: strip and dynamic sections hidden"
# D42: the four static modules replace Popular courses / Mock tests / Practice modules / the papers teaser
check "$($B js "['home-courses','home-mocks','home-practice','papers-heading'].filter(i=>document.getElementById(i)).length")" "0" "D42: removed homepage sections are gone"
check "$($B js "[...document.querySelectorAll('[aria-labelledby=offer-heading] .promo-title')].map(e=>e.textContent).join('|')")" \
  "130+ Previous Papers|Study Material|Model Question Sets|Mock Tests" "D43: four modules in order"
check "$($B js "['previous-papers','study-material','mock-tests'].map(n=>{const m=document.querySelector('[data-module='+n+']');return m.innerText.includes('Coming Soon')&&!m.querySelector('a')&&!m.closest('a')}).join()")" \
  "true,true,true" "D43: three Coming Soon modules, none a link"
check "$($B js "(()=>{const m=document.querySelector('[data-module=model-question-sets]');return m.tagName+' '+m.getAttribute('href')+' '+m.innerText.includes('Available')})()")" \
  "A /model-question-sets/ true" "D43: Model Question Sets is the available, linked module"

# ---- owner: Announcements tab
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
open "/admin/#announcements" 1
check "$($B js "document.querySelector('#view h2.h5').textContent")" "Announcements (0)" "tab: empty list"
$B click 'xpath=//button[normalize-space()="Save as unpublished"]' >/dev/null
check "$($B js "['title','shortMessage'].map(n=>document.querySelector('[data-error='+n+']').textContent?'y':'n').join('')")" "yy" "empty form: title and message errors"
$B fill 'input[name="title"]' "AAI JE Finance 2026 notified" >/dev/null
$B fill 'textarea[name="shortMessage"]' "Applications open now." >/dev/null
$B fill 'input[name="linkUrl"]' "//evil.test" >/dev/null
$B click 'xpath=//button[normalize-space()="Save as unpublished"]' >/dev/null
check "$($B js "document.querySelector('[data-error=linkUrl]').textContent ? 'y' : 'n'")" "y" "protocol-relative link refused in the browser"
$B fill 'input[name="linkUrl"]' "/courses/" >/dev/null
$B fill 'input[name="priority"]' "50" >/dev/null
$B click 'xpath=//button[normalize-space()="Save as unpublished"]' >/dev/null; sleep 1
A1=$(st "print(d['announcements'][0]['id'])")
check "$(st "a=d['announcements'][0]; print(a['status'], a['priority'], a['linkUrl'], a['expiresAt'])")" "draft 50 /courses/ None" "saved unpublished, priority 50, no end"
check "$($B js "document.querySelector('[data-announcement] .badge').textContent")" "Unpublished" "list badge: Unpublished"
$B click "$(row "$A1")//button[normalize-space()='Publish']" >/dev/null; sleep 1
check "$(st "print(d['announcements'][0]['status'])")" "published" "published"
check "$($B js "document.querySelector('[data-announcement] .badge').textContent")" "Showing now" "list badge: Showing now"
check "$($B js "[...document.querySelectorAll('[data-announcement] button')].some(b=>b.textContent==='Delete')")" "false" "a published announcement offers no Delete"
# a second, lower-priority live one; a future (scheduled) one; an expired one (via the owner API)
A2=$(api POST /announcements '{"title":"Mock test series live","kind":"mock_test","shortMessage":"Try the new full test.","priority":10}' | id)
api POST "/announcements/$A2/status" '{"version":1,"status":"published"}' >/dev/null
FUT=$(api POST /announcements "{\"title\":\"Scheduled one\",\"kind\":\"general\",\"shortMessage\":\"Later.\",\"startsAt\":\"2099-01-01T00:00:00Z\"}" | id)
api POST "/announcements/$FUT/status" '{"version":1,"status":"published"}' >/dev/null
OLD=$(api POST /announcements '{"title":"Expired one","kind":"result","shortMessage":"Gone.","startsAt":"2020-01-01T00:00:00Z","expiresAt":"2020-02-01T00:00:00Z"}' | id)
api POST "/announcements/$OLD/status" '{"version":1,"status":"published"}' >/dev/null
open "/admin/#announcements" 1
check "$($B js "document.querySelector('[data-announcement=\"$FUT\"] .badge').textContent + '|' + document.querySelector('[data-announcement=\"$OLD\"] .badge').textContent")" \
  "Scheduled|Ended" "list badges: Scheduled and Ended"

# ---- catalogue content: one course with plan + original price, one without a plan; a mock with highlights; a blog post
C=$(api POST /courses '{"title":"AAI Finance Complete","description":"Full preparation for the AAI exam.\n\nSecond paragraph.","offeringKind":"generic"}' | id)
api POST "/courses/$C/plans" '{"validityDays":180,"pricePaise":49900,"originalPricePaise":99900,"onSale":true}' >/dev/null
S=$(api POST /subjects '{"title":"Accounts"}' | id)
CH=$(api POST /chapters "{\"subjectId\":\"$S\",\"title\":\"Partnership\"}" | id)
api POST "/courses/$C/subjects/$S" '{}' >/dev/null
api POST "/courses/$C/status" '{"version":1,"status":"published"}' >/dev/null
for n in 1 2 3; do
  Q=$(api POST /practice "{\"chapterId\":\"$CH\",\"stem\":\"Q$n\",\"options\":[\"a\",\"b\"],\"correctIndex\":0,\"explanation\":\"e\"}" | id)
  api POST "/practice/$Q/state" '{"version":1,"state":"published"}' >/dev/null
done
NP=$(api POST /courses '{"title":"Coming Soon Course","description":"Being prepared.","offeringKind":"generic"}' | id)
api POST "/courses/$NP/status" '{"version":1,"status":"published"}' >/dev/null
MK=$(api POST /mocks "{\"title\":\"AAI Full Mock 1\",$RULES,\"maxAttempts\":null,\"courseIds\":[],\"highlights\":\"Same pattern as the real exam\nDetailed solutions\",\"examPattern\":\"120 questions in 2 hours.\"}" | id)
api POST "/mocks/$MK/questions" '{"stem":"x","options":["a","b"],"correctIndex":0,"explanation":"e"}' >/dev/null
api POST "/mocks/$MK/plans" '{"validityDays":30,"pricePaise":9900,"onSale":true}' >/dev/null
api POST "/mocks/$MK/status" '{"version":2,"status":"published"}' >/dev/null
BP=$(api POST /blog '{"title":"AAI JE 2026 pattern","slug":"aai-je-2026-pattern","excerpt":"What changed this year","body":"Body.","category":"Exam pattern"}' | id)
api POST "/blog/$BP/status" '{"version":1,"status":"published"}' >/dev/null

# ---- homepage (signed out)
$B js "localStorage.clear(); 1" >/dev/null
open / 3
check "$($B js "document.getElementById('announce-strip').hidden")" "false" "strip shown"
check "$($B js "document.querySelector('#announce-strip .announce-title').textContent")" "AAI JE Finance 2026 notified" "strip: highest priority first"
check "$($B js "document.querySelector('#announce-strip a.announce-title').getAttribute('href')")" "/courses/" "strip: site link"
check "$($B js "[...document.querySelectorAll('#home-updates li .fw-semibold')].map(e=>e.textContent).join('|')")" \
  "AAI JE Finance 2026 notified|Mock test series live" "latest updates: live only (no scheduled, no expired), by priority"
check "$($B js "document.querySelector('#home-blog [data-slug] .badge').textContent")" "Exam pattern" "blog card: category"
# D42: course and mock cards are no longer on the homepage; the same cards (courseCard / mockCard) on their own pages
open /courses/ 3
check "$($B js "[...document.querySelectorAll('#courses [data-course-id] h2')].map(e=>e.textContent).join('|')")" \
  "AAI Finance Complete|Coming Soon Course" "courses page: published courses"
check "$($B js "document.querySelector('#courses [data-course-id=\"$C\"]').innerText.replace(/\s+/g,' ').includes('₹499 for 6 months ₹999 50% off')")" "true" "course card: price, original, computed discount"
check "$($B js "document.querySelector('#courses [data-course-id=\"$C\"]').innerText.includes('3 practice MCQs')")" "true" "course card: real practice count"
check "$($B js "document.querySelector('#courses [data-course-id=\"$NP\"]').innerText.includes('Pricing to be announced') && ![...document.querySelectorAll('#courses [data-course-id=\"$NP\"] a')].some(a=>a.textContent==='Enroll')")" \
  "true" "no plan: Pricing to be announced, no Enroll"
check "$($B js "!document.querySelector('#courses [data-course-id=\"$NP\"] s')")" "true" "no plan: no invented original price"
open /mock-tests/ 3
check "$($B js "document.querySelector('#mocks [data-mock-id]').innerText.includes('Same pattern as the real exam')")" "true" "mock card: first highlight"

# ---- detail pages
open "/courses/detail/?id=$NP"
check "$($B js "document.getElementById('access').innerText.includes('Pricing to be announced') && !document.querySelector('tr[data-plan-id]')")" "true" "course detail without plan: no checkout"
open "/courses/detail/?id=$C"
check "$($B js "document.querySelector('[data-summary]').innerText.replace(/\s+/g,' ').includes('3 practice MCQs')")" "true" "course detail: included-content summary"
open "/mock-tests/detail/?id=$MK"
check "$($B js "[...document.querySelectorAll('#mock h2')].map(h=>h.textContent).filter(t=>t==='Highlights'||t==='Exam pattern').join('|')")" "Highlights|Exam pattern" "mock detail: highlights + exam pattern"
open /blog/
check "$($B js "[...document.querySelectorAll('[data-slug] h2')].map(h=>h.textContent).join('|')")" "AAI JE 2026 pattern" "blog list cards"

# ---- RC6.2 content categories (0016): MCQ e-books, notes and previous papers counted separately, published only
open /
check "$($B js "(()=>{const c=document.querySelector('[data-module=previous-papers]');const out=document.body.innerText.replace(c.innerText,'');return c.innerText.includes('Coming Soon')&&!/130\+/.test(out)})()")" "true" \
  "D43: '130+ Previous Papers' only as an upcoming (Coming Soon) module, nowhere else"
PDF=$(mktemp --suffix=.pdf); printf '%%PDF-1.4\n%%%%EOF\n' > "$PDF"
PDFW=$(cygpath -m "$PDF" 2>/dev/null || echo "$PDF")   # Windows curl needs a Windows path (path conversion is off above)
up() { curl -s -X POST "$M/api/admin/resources" -F "metadata=$1" -F "file=@$PDFW;filename=$2;type=application/pdf" | id; }
RIGHTS_OK='"attest":true,"evidence":"Client-supplied file, owner confirmed","licenseKind":"owned","editorialApproved":true,"accessPolicy":"entitled"'
MCQ=$(up "{\"title\":\"Topic 3 — Income Tax\",\"kind\":\"MCQ_PDF\",\"chapterId\":\"$CH\"}" mcq.pdf)
open "/courses/detail/?id=$C"
check "$($B js "!/MCQ e-book/i.test(document.getElementById('course').innerText) && !document.getElementById('course').innerText.includes('Topic 3 — Income Tax')")" \
  "true" "a DRAFT MCQ e-book is neither counted nor named"
api POST "/resources/$MCQ/publish" "{\"version\":1,$RIGHTS_OK}" >/dev/null
NOTE=$(up "{\"title\":\"Partnership notes\",\"kind\":\"STUDY_PDF\",\"chapterId\":\"$CH\"}" notes.pdf)
api POST "/resources/$NOTE/publish" "{\"version\":1,$RIGHTS_OK}" >/dev/null
open "/courses/detail/?id=$C"
check "$($B js "[...document.querySelectorAll('[data-summary] [data-category]')].map(li=>li.dataset.category+'='+li.querySelector('span').textContent).join('|')")" \
  "topic=1|chapter-wise MCQ e-book=1|practice MCQ=3|study material / notes PDF=1" "course detail: categories separate (MCQ e-books / practice / notes), no previous papers"
check "$($B js "document.getElementById('course').innerText.includes('Partnership (1 MCQ e-book, 1 study material, 3 practice MCQs)')")" "true" "chapter outline: MCQ e-book and notes separate"
open /courses/
check "$($B js "document.querySelector('[data-course-id=\"$C\"]').innerText.includes('1 chapter-wise MCQ e-book · 3 practice MCQs · 1 study material / notes PDF')")" "true" "course card: category line"
check "$($B js "document.querySelector('[data-course-id=\"$NP\"]').innerText.includes('Pricing to be announced') && !document.querySelector('[data-course-id=\"$NP\"] a[href*=\"#access\"]')")" \
  "true" "no price plan: no Enroll / checkout control"
rm -f "$PDF"

# ---- phone width: no horizontal scroll on the homepage
$B viewport 375x812 >/dev/null
open / 3
check "$($B js "document.documentElement.scrollWidth <= window.innerWidth")" "true" "375 px: no horizontal scroll"
$B viewport 1280x800 >/dev/null

# ---- unpublish removes it from the strip
$B js "localStorage.setItem('psu.session','11111111-1111-4111-8111-111111111111'); 1" >/dev/null
open "/admin/#announcements" 1
$B dialog-accept >/dev/null
$B click "$(row "$A1")//button[normalize-space()='Unpublish']" >/dev/null; sleep 1
check "$(st "print([a['status'] for a in d['announcements'] if a['id']=='$A1'][0])")" "draft" "unpublished"
open / 3
check "$($B js "document.querySelector('#announce-strip .announce-title').textContent")" "Mock test series live" "strip: next live announcement"
check "$($B console | grep -i '\[error\]' | grep -v 'Failed to load resource' | grep -v 'Applying inline style violates' | grep -vc 'could not load section' || true)" "0" "no script errors"
echo "home + announcements: all checks passed"
