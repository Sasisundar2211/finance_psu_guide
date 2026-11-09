"""Render every client-checklist row with conservative, evidence-scoped acceptance; no network or writes to providers."""
import argparse
import collections
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SECTIONS = {
1: ('Homepage and website design', '''Six-section homepage|Hero headline: Pass Your PSU Finance Exam Faster.|Original navy, blue, white and gold design|Poppins typography|All six original client-provided images|Original full-size hero image without inappropriate cropping|Four learning-module cards with their original images|Correct Available Now / Coming Soon labels|Free AAI Question Sets primary CTA|Course catalogue CTA|Free account signup CTA|WhatsApp support integration|Approved support number: +91 9010397696|Mobile-first homepage|Light and dark themes|Accessible buttons and navigation|Responsive images and optimized loading|SEO metadata, titles and descriptions|Google Search Console and sitemap verification|All homepage links functioning|Final production design acceptance'''),
2: ('Website pages and navigation', '''Homepage|Courses catalogue|Course details pages|Model Question Sets page|Study Material page or section|Previous Papers page or section|Mock Tests page or section|Blog listing|Blog article details|Login page|Signup page|Student dashboard|My Courses|My Mock Tests|My Profile|Contact and WhatsApp support|Owner administration|Privacy Policy|Terms and Conditions|Refund/Cancellation Policy|Appropriate 404 and error pages'''),
3: ('Student registration and authentication', '''Email signup|Email/password login|Email verification|Password reset|Logout|Google signup|Google login|Genuine mobile-number-only signup|SMS OTP verification|OTP-only returning login|Registration without mandatory email for phone users|Auth0 integration|MSG91 SMS integration|Indian DLT-approved OTP template|OTP resend and expiry controls|Per-phone OTP rate limiting|Per-IP OTP rate limiting|Single active login session|Existing-account preservation|Secure Google/mobile account linking|Session revocation and logout|Student-versus-owner access restrictions|Real-device authenticated testing'''),
4: ('Student dashboard and profile', '''Dashboard overview|List of enrolled courses|My Courses page|Continue Learning links|Course access validity|Student profile details|Verified mobile-number display|Email address display|Profile editing|Password change/reset|Correct free-course entitlement|Correct paid-course entitlement|Expired-course access denial|Protection against viewing other students data|Mobile dashboard usability'''),
5: ('Courses and study materials', '''Course catalogue|Course name and description|Course thumbnail|Subjects covered|Course → Book → Chapter hierarchy|Chapter-wise MCQ PDFs|AAI Junior Executive question sets|Free AAI access for registered students|Existing PDF content accessible|Secure private R2 storage|In-browser PDF reader|PDF page navigation|PDF zoom controls|PDF fullscreen view|No normal PDF Download button|Printing permitted|Text-copy deterrence|Unauthorized PDF access denied|Course access expiration|Course-specific validity plans|Paid study-material access|Owner PDF upload management|Protected access after purchase'''),
6: ('Learning modules and content', '''Model Question Sets — published AAI PDF question sets|Previous Papers — original exam papers|Study Material — notes, concepts, formulas and summaries|Mock Tests — separate exam-style tests|Chapter-wise MCQs — topic-organized question material|Mind Maps — subject-based revision resources|Exam Packages — grouping available resources|REQ-PAPERS-01 — source bytes, original Drive identity and filename provenance|REQ-PAPERS-02 — deterministic private R2 previous-papers storage split|REQ-PAPERS-03 — duplicate/missing paper numbers and unknown-name reporting|REQ-PAPERS-04 — idempotent importer, zero-write dry-run, size/MD5/PDF/SHA checks|REQ-PAPERS-05 — source/R2/metadata count-byte reconciliation and orphans|REQ-PAPERS-06 — lightweight pagination-ready display-only listing|REQ-PAPERS-07 — fail-closed configurable access and protected delivery'''),
7: ('Score tracking — removed from scope', '''Student score-tracking dashboard|Historical exam-score tracking|Score improvement charts|Performance analytics dashboards|Marks-history reports|Future score-tracking roadmap|Marketing promises about tracking scores|Score-tracking interface links|Score-tracking API plans'''),
8: ('Razorpay payments', '''Razorpay checkout integration|Razorpay TEST credentials|Razorpay TEST order creation|Successful genuine TEST payment|UPI payment option|Card payment option|Net banking option|Wallet payment option|Server-side payment verification|Webhook signature validation|payment.captured event processing|Duplicate webhook protection|Correct course entitlement assignment|Failed payment handling|Cancelled payment handling|Payment reconciliation|Scheduled reconciliation|Owner payment records|Student payment history|Razorpay email receipts|Refund policy and handling|Refund-based entitlement revocation|Paid course pricing|Course access periods|Production migration 0025|Razorpay LIVE activation|Genuine production paid checkout'''),
9: ('Owner administration and CMS', '''Secure owner login|Owner-only dashboard|Student directory|Search student records|View student details|Reveal complete student phone number|Copy complete student phone number|Audited phone-number access|Prevent student access to owner records|Edit homepage text|Save homepage changes|Restore default homepage text|Manage course catalogue|Add/edit courses|Set course prices|Configure access duration|Manage free and paid courses|Upload course PDFs|Publish/unpublish study resources|Manage blog articles|View payment status|View security/audit history|Mobile-friendly owner CMS|Complete authenticated owner acceptance'''),
10: ('Security requirements', '''HTTPS|Secure authentication cookies|Security headers and CSP|Restricted admin routes|Student data isolation|Private R2 document access|SMS abuse protection|Payment HMAC validation|CSRF protection where applicable|Server-side authorization|No secrets committed to Git|Secret scanning in CI|Production database backups|Encrypted backup restoration|Migration rollback rehearsals|Database role least privilege|Session hijacking protection|Sensitive response cache protection|Cloudflare HTML-integrity verification|Production release negative controls|Secure logging without credential exposure|Production vulnerability scanning'''),
11: ('Mobile, accessibility and performance', '''Mobile-first layout|320px viewport|375px viewport|768px viewport|1440px viewport|1920px viewport|Light theme|Dark theme|200% text enlargement|Keyboard navigation|Touch targets|Visible keyboard focus|No horizontal overflow|Original images optimized|Original image aspect ratios preserved|Automated accessibility checks|Real Android testing|Real iPhone testing|Screen-reader testing|Authenticated mobile workflows|Production Core Web Vitals verification|Large-scale load testing'''),
12: ('Cloudflare, database and deployment', '''Production domain configured|Cloudflare Pages hosting|GitHub repository|Exact-SHA CI|Separate development and production environments|Neon PostgreSQL production database|Database migrations tracked|Current production migration ledger verified|Cloudflare R2 document storage|Secure runtime bindings|Guarded deployments|Previous-deployment rollback|Current mobile rollback execution verified|Cloudflare Insights injection resolved|Strict HTML source integrity|Corrected image-led candidate deployed|Corrected image-led candidate accepted|D59 production deployment|D62 production deployment|Post-deployment acceptance|Monitoring and failure alerts|Recurring backup automation|Restore rehearsal schedule|Owner-operable recovery instructions'''),
13: ('Client handover and documentation', '''Complete source-code ownership|GitHub repository access|Cloudflare account ownership|Neon database ownership|Razorpay account ownership|Auth0 account ownership|MSG91 account ownership|R2 storage ownership|Current architecture documentation|API documentation|Database schema documentation|Security documentation|Deployment instructions|Backup and restore instructions|Rollback instructions|Automated test documentation|Owner CMS user guide|Student account testing evidence|Payment acceptance evidence|OTP login acceptance evidence|Final production acceptance report|Client training and handover signoff'''),
14: ('Final production acceptance gates', '''G1 — current production deployment and source verified|G2 — Cloudflare HTML-integrity issue resolved|G3 — six original client images live and verified|G4 — score-tracking features and promises removed|G5 — homepage passes production acceptance|G6 — real email and Google signup/login verified|G7 — real phone signup with SMS OTP verified|G8 — existing student accounts remain functional|G9 — owner CMS and phone-directory actions verified|G10 — free AAI works for authenticated students|G11 — genuine Razorpay TEST capture verified|G12 — payment webhook and entitlement verified|G13 — production payment migration approved and applied|G14 — approved paid checkout works in production|G15 — private PDFs and access controls verified|G16 — mobile, desktop and accessibility acceptance|G17 — encrypted backups and rollback verified|G18 — all release guards pass with zero failures|G19 — documentation updated to actual production state|G20 — client final acceptance'''),
}
SOURCE = {
1:'serverless/public/index.html;serverless/public/static/css/home-mobile.css;serverless/public/static/img/site/manifest.json',
2:'serverless/public;serverless/public/static/js/learn.js',
3:'serverless/public/static/js/psu-auth.js;serverless/lib/auth-proxy.js;serverless/lib/d32.js',
4:'serverless/public/dashboard/index.html;serverless/public/static/js/pages.js;serverless/db/migrations/0001_profiles_session.sql',
5:'serverless/public/static/js/reader.js;serverless/lib/cms/handler.js;serverless/db/migrations/0008_cms_content.sql',
6:'serverless/public/admin/ui/papers.js;serverless/db/migrations/0008_cms_content.sql;docs/REQUIREMENTS.md',
7:'serverless/test/score-cancellation.test.js;docs/DECISIONS.md',
8:'serverless/lib/checkout.js;serverless/lib/razorpay-webhook.js;docs/PRODUCTION-STATUS-20261109.md',
9:'serverless/public/admin;serverless/lib/cms/http.mjs',
10:'serverless/lib;serverless/db/tests;serverless/scripts/build-config.mjs',
11:'serverless/public/static/css/site.css;serverless/public/static/css/home-mobile.css',
12:'.github/workflows;serverless/scripts/neon_prod.py;docs/DEPLOYMENT.md',
13:'docs/PRODUCTION-STATUS-20261109.md;docs/OWNER-GUIDE.md',
14:'docs/PRODUCTION-STATUS-20261109.md',
}
EVIDENCE={1:'UI,IMAGE,SEO',2:'UI,DATA,SEO',3:'AUTH,CORE',4:'AUTH,CORE',5:'READER,CORE,DATA',6:'PAPER,DATA',7:'SCORE',8:'PAY',9:'CMS,CORE',10:'SEC,CORE,BACKUP',11:'UI,READER',12:'PROD,CI,BACKUP',13:'DOC',14:'PROD,CI,DATA,PAY,AUTH,CMS,BACKUP'}

def status(section, index, name):
    partial=('🟡 Partial','Source/local evidence; real authenticated/provider/production acceptance remains open.')
    if section==7:return '🚫 Removed','Removed by client decision; candidate UI/marketing removal tested. Historical records and separate mock-test engine remain; production rollout pending.'
    if section==1:
        if index==19:return '⛔ Blocked','Sitemap exists; Google Search Console property/ownership/submission is not verified.'
        if index==21:return '⛔ Blocked','Rollback, strict domain integrity, exact-SHA preflight, design review and separate deployment approval pending.'
        if index in {12,13}:return '✅ Verified','Source/approved destination only: WhatsApp URL uses +91 9010397696; no message was sent.'
        return '🟡 Partial','Image-led implementation and local evidence exist; not accepted in production. Generic design exceptions need new-source owner review.'
    if section==2:
        if index in {5,6,7}:return '🟡 Partial','Section/CMS support exists; only AAI MCQ PDFs are currently verified available. Future resources stay Coming Soon.'
        if index in {8,9}:return '🟡 Partial','Blog list/detail and owner CRUD exist; production published-post count is zero. Owner supplies approved articles.'
        if index in {18,19,20}:return '🟡 Partial','Existing policy text and routes retained; footer availability corrected only. Owner must approve commercial/legal content; no legal terms invented.'
        return partial
    if section==3:
        if index in {8,9,10,11,12,13,14,20,23}:return '⛔ Blocked','D62 needs actual Auth0/MSG91/DLT, compatible dev sessions/accounts, real SMS/Google/linking and approval; simulations do not satisfy this row.'
        return '🟡 Partial','Existing Neon email/Google/session implementation and local negatives; fresh genuine account/device acceptance requires authorized test accounts.'
    if section==4:
        if index==7:return '⛔ Blocked','my_profile currently returns username/email/member_since; verified-phone self-display needs the approved identity/profile API path, not invented client data.'
        if index==9:return '⛔ Blocked','set_username is one-time signup recovery, not established-profile editing. Persistent compatible API/schema work requires review/approval.'
        if index==12:return '⛔ Blocked','Genuine D59 capture/entitlement and commercial approval are absent.'
        return partial
    if section==5:
        if index in {6,7}:return '✅ Verified','Read-only production catalogue exposes26 MCQ_PDF resources; authenticated byte delivery is a separate unverified journey.'
        if index==5:return '🟡 Partial','Approved Book/Subject grouping is implemented as subject→chapter/topic; no distinct Book table is implied. Authenticated journey pending.'
        if index==16:return '🟡 Partial','New current-page Print control and real Chromium print/CSP tests; not deployed or physical-printer verified.'
        if index in {20,21,23}:return '⛔ Blocked','Plan structures exist; approved prices/periods/policies and genuine payment/access evidence are required before activation.'
        return partial
    if section==6:
        if index in {1,5}:return '✅ Verified','Public metadata proves26 published AAI MCQ PDFs. They are PDF question sets, not interactive quizzes.'
        if index in {3,4,6,7}:return '⛔ Blocked','Owner-managed future content is absent; approved material/rights and publication proof are needed. Coming Soon is allowed for staged homepage release.'
        return '⛔ Blocked','Manual CMS support is not the D29 importer. Current source view is4 PDFs plus2 native Docs; provenance/schema/import/reconciliation and full-corpus access remain incomplete. No publication/data mutation.'
    if section==8:
        if index in {1,9,10,11,12,14,15,16,18}:return '🟡 Partial','Reviewed payment/reconciliation code and local tests exist; no genuine provider acceptance or production migration is claimed.'
        if index==19:return '🟡 Partial','Own-order status exists; a complete student payment-history interface is not established. Retain transaction records.'
        if index==22:return '⛔ Blocked','Automatic refund-based entitlement revocation is unsupported; approved policy and separate implementation/schema/provider tests are required.'
        return '⛔ Blocked','Matching TEST API pair, provider settings/real transaction evidence, commercial approval or separate production schema/deploy/LIVE approval is required. Do not invent enabled payment methods or receipts.'
    if section==9:
        if index in {15,16}:return '⛔ Blocked','Forms exist but prices/durations/policies must be owner-approved before any paid-plan activation.'
        if index==24:return '⛔ Blocked','Actual owner login/edit/persistence/phone/audit journeys require authorized hosted test accounts.'
        return '🟡 Partial','Owner UI/API and local/SQL tests exist; homepage save/reset has16 local browser passes. Real hosted owner/student-negative/mobile acceptance remains open.'
    if section==10:
        if index==1:return '✅ Verified','Production HTTPS GETs use normal certificate validation; no TLS bypass.'
        if index==12:return '⛔ Blocked','Current CI has no dedicated secret-scan step; native repository security config was not exposed. Adding pinned scanner tooling needs approval; local scans are not CI proof.'
        if index in {14,15}:return '✅ Verified','Local decrypt/restore and reviewed0025 up/down/up verified47 tables/428 rows; no destructive production restore or migration.'
        if index==19:return '⛔ Blocked','Custom-domain HTML mismatch persists; exact RUM site setting unreadable (403).'
        if index==11:return '🟡 Partial','Staged scans pass. Full-tree scan has7 unchanged baseline findings; no blanket clean-history claim or scanner suppression.'
        return partial
    if section==11:
        if 2<=index<=16:return '✅ Verified','Local browser evidence only: prior523 homepage checks plus new270 page layouts and54 axe page/theme scans (zero violations; incomplete checks remain manual). Print-only CSS is separately exercised; no physical-device claim.'
        if index>=17:return '⛔ Blocked','Real devices/assistive technology, authorized accounts, hosted performance or separately approved load-test setup/targets are required.'
        return partial
    if section==12:
        if index in {1,2,3,6,7,8}:return '✅ Verified','Read-only production/provider metadata and ledger establish this infrastructure fact; not full feature acceptance.'
        if index==4:return '🟡 Partial','Prior exact-SHA homepage and D59 integration CI are green. This new source must pass its own CI; final run recorded in Issue33/external manifest.'
        if index in {13,14,15,16,17,18,19,20}:return '⛔ Blocked','Rollback/new deployment not executed or accepted; strict integrity, provider/migration tests and separate approval gates remain.'
        if index in {21,22,23}:return '⛔ Blocked','Hosted monitoring/failure-alert ownership, scheduled backups and recurring restore proof are not established. Existing backup workflows are manual; histories returned no runs.'
        if index==24:return '🟡 Partial','Owner guide/recovery instructions are delivered; actual owner training and operational rehearsal/signoff pending.'
        return partial
    if section==13:
        if index==2:return '✅ Verified','Repository read/write access and candidate branch pushes are verified for this operator; client ownership remains a separate row.'
        if 3<=index<=8:return '⛔ Blocked','Client account ownership/recovery/billing and provider administration must be confirmed by the owner; operator access is not ownership evidence.'
        if index in {19,20,22}:return '⛔ Blocked','Genuine provider acceptance or client training/signoff has not occurred.'
        return '🟡 Partial','Current engineering docs/owner guide and evidence report are delivered as candidate documentation. Client review/signoff and production release remain pending.'
    if section==14:
        if index==1:return '✅ Verified','Fresh actual production UUID/fullSHA, LIVE=false and23-applied ledger readback; failed deployment is not called accepted.'
        if index in {4,8,9,10,15,16,17,19}:return '🟡 Partial','Supporting candidate/local/metadata evidence exists; final production/authenticated/device/client acceptance remains incomplete.'
        return '⛔ Blocked','Mandatory production/provider/approval gate not satisfied; final decision NO-GO.'
    return partial


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--evidence',type=Path,required=True);parser.add_argument('--output',type=Path,default=ROOT/'docs/HANDOVER-ACCEPTANCE.md');args=parser.parse_args()
    rows=[]
    for sec,(title,items) in SECTIONS.items():
        for index,name in enumerate(items.split('|'),1):
            state,note=status(sec,index,name);rows.append({'id':f'C{sec:02}.{index:02}','section':sec,'requirement':name,'status':state,'evidence':EVIDENCE[sec],'source':SOURCE[sec],'note':note})
    assert len(rows)==len({r['id'] for r in rows}) and len(rows)>250
    assert len([r for r in rows if r['section']==14])==20
    assert all(r['status'].split()[0] in {'✅','🟡','⬜','⛔','🚫'} for r in rows)
    for paths in SOURCE.values():
        for p in paths.split(';'):assert (ROOT/p).exists(),p
    counts=collections.Counter(r['status'] for r in rows)
    header='''# Client checklist acceptance report — 9 November 2026

**Final decision: NO-GO for claiming complete production delivery.** Every supplied checklist row is listed below, plus the seven explicit D29 subrequirements. A green local implementation check is never a claim of production or real-provider acceptance. Labels: ✅ Verified (the stated layer only), 🟡 Partial, ⬜ Pending, ⛔ Blocked, 🚫 Removed. Unavailable future content stays Coming Soon; its absence does not by itself block an independently approved honest homepage release.

Actual production: UUID `3b933555-2425-45ac-9b98-10d0dfcc016e`, SHA `54542d46dc6425f47a68e80e5110544450d0c768`, LIVE=false, ledger23/0 against accepted homepage source. Rollback is not executed. Current runtime/stack and pending candidates: [PRODUCTION-STATUS-20261109.md](PRODUCTION-STATUS-20261109.md). Owner procedure: [OWNER-GUIDE.md](OWNER-GUIDE.md). Final source SHA and fresh CI are recorded in the external release manifest and [Issue33](https://github.com/Sasisundar2211/finance_psu_guide/issues/33); do not treat source-preparation metadata as deployment authority.

## Evidence index

All external evidence is under `~/Desktop/finance-psu-handover/evidence/` and linked in the current release dashboard. Records never include credentials/full private phone data.

| Tag | Evidence and limit |
|---|---|
| PROD | checklist-delivery-20261109/current-production-and-access.json; production-ledger.txt. Actual readback; rollback and analytics changes are approval-bound. |
| DATA | public-availability.json and public-content-summary.json: one course,26 MCQ PDFs,zero mocks/blog/announcements; display-only published metadata, not authenticated byte delivery. |
| UI | final-production-20261109/browser/browser-results.json:523 local homepage assertions; checklist-delivery-20261109/pages-browser.json:270 local page-layout checks; pages-axe.json:54 page/theme scans with zero violations. Axe incomplete/manual checks remain open. Browser emulation is not Android/iPhone certification. |
| IMAGE | final-production-20261109/original-images.json:6 exact source hashes, delivered assets preserved. Original candidate4bc76627 remains clean. |
| READER | checklist-delivery-20261109/reader-print-browser.json:16 real Chromium/CSP/print checks against a synthetic file; reader unit authorization/error tests. No real student/R2/physical printer claim. |
| CORE | Candidate JS suite plus prior447/458 SQL and73 tooling tests. No schema files changed in this checklist branch. The new exact-SHA CI reruns required suites. |
| SCORE | score-cancellation.test.js; prior7a85381 source and75 Django attempt tests. Removal is candidate-only; separate mocks/server integrity and historical data preserved. |
| CMS | final-production-20261109/cms-browser-results.json:16 local save/reset/availability/phone-directory checks; actual owner login/persistence/phone audit is still unverified. |
| PAY | final-production-20261109/d59-test-runtime.json:isolated TEST b4171ceb,6 secrets/privateR2/298 files/Auth-home200/CMS401. API pair absent; no genuine payment or production0025. Integrated78c4ffe CI42563330915. |
| AUTH | final-production-20261109/d62-readiness.json and d62-unit.txt:42 local Auth0/JWT checks; real tenant/SMS/Google and Data API compatibility absent. Current email/password remains. New d62-rehearsal.txt proves0026 up/down/up on a disposable DEV copy only (48 tables/six users/eight FKs); no claimed legacy session or real provider proof. |
| PAPER | checklist-delivery-20261109/drive-inventory.json:paginated connected view4 PDFs/2 native Docs, not proven128-source corpus; no source-byte/MD5/import verification. Current schema/route audit identifies provenance/import gaps. |
| SEC | staged gitleaks/negative-control records; no weakened CSP or email-only integrity reversal. Baseline7 findings remain explicit. Repository security config null is unknown, not proof disabled/enabled. |
| BACKUP | ~/PSU-backups/d55-0025-20261109T101112/manifest.json:47 tables/428 rows restored and0025 up/down/up on copy, expires16:12:02 IST. Backup workflow history queries empty; no nightly automation claim. |
| SEO | robots.txt/sitemap.xml and public page metadata; no Search Console ownership/submission evidence. Query-detail shells excluded from sitemap by existing policy. |
| CI | https://github.com/Sasisundar2211/finance_psu_guide/actions/runs/42563014340 and /42563330915 prove prior exact-SHA candidates only; this branch gets its own run. |
| DOC | Eight engineering docs point to current production facts; OWNER-GUIDE.md and this full matrix. Historical Django/Supabase text is labelled provenance, not current runtime. |

'''
    parts=[header,f'Rows audited: **{len(rows)}**. Status counts: '+', '.join(f'{k}: {v}' for k,v in sorted(counts.items()))+'.\n\n']
    for sec,(title,_) in SECTIONS.items():
        parts.append(f'## {sec}. {title}\n\n| ID | Requirement | Actual status | Evidence | Acceptance limit / next action |\n|---|---|---|---|---|\n')
        for row in rows:
            if row['section']==sec:parts.append('| '+ ' | '.join([row['id'],row['requirement'],row['status'],row['evidence'],row['note']])+' |\n')
        parts.append('\nSource trace: '+', '.join(f'`{p}`' for p in SOURCE[sec].split(';'))+'.\n\n')
    parts.append('''## Specific remaining owner actions

1. Supply the exact prepared rollback confirmation; then verify its canonical UUID/fullSHA/LIVE/ledger/homepage. The repeated mission is not that confirmation.
2. Authenticate read-only Cloudflare RUM access or securely provide sanitized exact-site metadata; separately approve any verified auto_install delta. No guessed identifier or beacon waiver.
3. Review the new source/design exceptions and independently approve each passing production release. Approve no stale PR over newer work.
4. Enter the matching Razorpay TEST API pair only in isolated TEST Preview. Prepared webhook/reconciliation secrets are already in Keychain/Preview. Configure the verified TEST provider webhook, use authorized fixtures, and prove all genuine transaction/access controls before separate0025/deploy/LIVE approvals and commercial-plan activation.
5. Provide Auth0 tenant/plan + MSG91/DLT and authorized owner/two-student accounts securely; complete real SMS/Google/linking/Data API/device checks, production0026 backup/rehearsal and separate migration/identity cutover approval.
6. Confirm original paper corpus/access/rights and review provenance/import/schema integration before publication. Current accessible Drive view is not a complete verified128-PDF import. Provide future notes/mind maps/articles only if ready; otherwise retain Coming Soon.
7. Approve compatible persistent profile-edit/phone-display API/schema work; do not fake these features with local-only data. Confirm source-controlled legal/commercial policies and client ownership/recovery/training.
8. Confirm backup credentials, first hosted backup/restore, schedule and failure owner. Approve pinned scanner tooling if CI scanning is required; it is not currently proved by the existing workflow. Provide actual Android/iPhone/screen-reader acceptance and separate load-test environment/targets/budget.

No production schema/identity/analytics/payment activation, destructive data removal, new dependency or source deployment has been inferred from this report. Printing is the explicit checklist policy amendment; no Download action or access bypass was introduced.
''')
    args.output.write_text(''.join(parts));(args.evidence/'checklist-acceptance.json').write_text(json.dumps({'rows':rows,'counts':dict(counts),'decision':'NO-GO','rows_audited':len(rows)},indent=2)+'\n');print(json.dumps({'rows':len(rows),'counts':dict(counts),'report':str(args.output)}))

if __name__=='__main__':main()
