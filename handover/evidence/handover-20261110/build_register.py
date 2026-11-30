"""Build the 287-row register from the 9 Nov audit plus named production evidence only."""
import json, re, collections
from pathlib import Path
E = Path(__file__).resolve().parent
rows = json.load(open(E.parent / 'final-execution-20261109/production-acceptance.json'))['rows']
prev = {m.group(1): (m.group(3), m.group(4)) for l in open(E.parent / 'final-execution-20261109/PRODUCTION-ACCEPTANCE-20261109-2345.md')
        if (m := re.match(r'\| (C\d+\.\d+) \| (.*?) \| (.*?) \| (.*) \|$', l))}
PROD = 'fef98a5d-2cd2-460a-8ee5-64273de2cc64 @ 4690e34aeccc0808ca0f75854011fc49cc165619'
browser = json.load(open(E / 'production-browser/browser-results.json'))
assert browser['failed'] == 0 and browser['passed'] > 0
UIP = f"handover-20261110/production-browser/browser-results.json ({browser['passed']}/0, GET-only, 2026-11-10)"
ACC = 'premium-homepage-20261109/post-acceptance-20261110.txt (152/0, 2026-11-10 11:10 IST)'
INT = 'premium-homepage-20261109/integrity-phase1.txt (strict HTML + 6 originals/served derivatives)'
LIVE = 'handover-20261110/live-content-checks.txt'
DES = 'approved-preflight-4690e34/owner-design-approval.json (design for exact 4690e34)'
D59CUR = 'a7d68818-8d3a-4e53-ab78-307b66640fe4 @ 9a56aad234122ca25b76d88acbf103a528864992'  # D59, 11 Nov 2026 (rows proven then keep it)
D63CUR = '457a054c-99c9-4577-8447-fba9bb394e7a @ 300eb98f061aa1c769e3e7b82c98eced0ed909d3'  # D63, 13 Nov 2026 (rows proven then keep it)
D65CUR = '108c7a6f-b423-4b68-994d-4f2cd81732cc @ 3d903703afaec16eed1d357c38aba444deb0e644'  # D64+D65, 13 Nov 2026 (rows proven then keep it)
D66CUR = 'c2258554-d6b7-406f-81b9-eabd68c0f4a3 @ c4ae533f1ec75d021b5aea8cd1d532c7572602a9'  # D66, 13 Nov 2026 (rows proven then keep it)
D68CUR = '5f2f9612-fd09-4ab9-88d1-ff4cc5098a78 @ 3e7e57314ee5775c127e078b99310ed0d197254f'  # D68 on D67+D69 (17f5724), verified 20 Nov 2026
D70CUR = '6832a7f8-a819-4015-a338-cdd26fb2bebd @ e85413af23094bdbc1134f87eae35593c04202cf'  # D70, 20 Nov 2026 (rows proven then keep it)
D71CUR = 'c0c413de-595b-4c40-932f-79db60ff6371 @ 032991b4d728d3f88aef15f1856b9b0637d35a7c'  # D71 public-page design fixes on D70, verified 23 Nov 2026 (rows proven then keep it)
D72CUR = '291e260c-36f3-47a0-8a4e-dde047f369a3 @ 71d6f96d2f35c8ae811066a4531ba823cab345f9'  # D72 unified homepage hero on D71, verified 23 Nov 2026 (rows proven then keep it)
D73CUR = '7e929717-a963-4d5a-9a04-4ae10379f448 @ 808c30c620577d4511a62ae05a478e0fe8099e12'  # D73 hero polish on D72, deployed 24 Nov 2026 (no register row was re-proven on it); D74 rollback target
D74CUR = 'c57264d2-d904-4425-a982-496569df0e5c @ 1efd3ae16c7e53c5a053711a7e382cab1ea786ec'  # D74 client review on D73, verified 29 Nov 2026; LIVE rollback target (LIVE off)
LIVECUR = '1556e2cc-55f2-466a-9e06-55ebb97aadf7 @ 7be2922f9873d3bf030f1c5fb3d5a54cc2b5ad9e'  # LIVE Razorpay activation on D74, deployed and rehearsed 29 Nov 2026 (30 Nov IST); D75 rollback target
D75CUR = '767cb625-b55d-4cf3-835e-fe2eb72cd9bb @ 9f49c19d90848786e502f1a9ea685e27dda133a0'  # D75 homepage cards follow published content, on LIVE, deployed 30 Nov 2026; D76 rollback target
D76CUR = '5d87e7c0-99c4-4280-8698-b2df68eb92ba @ 602783a31e0921d9326c472c723d536b9b0cc867'  # D76 mock import / placement / Practice again / notification bar, migrations 0030+0031, 30 Nov 2026; D77 rollback target
D77CUR = '76539d39-6a89-42cf-9bee-8dc5e5f326a3 @ 92e851c8d2926bb967c4d1de14096b2dbbfe228a'  # D77 Study Material chapter order on D76, deployed 30 Nov 2026; D78 rollback target
CUR = 'a3bf6d0b-05c5-4063-91fb-0d46b55a68fb @ 983d17ab8d9b83740e77305f78dd8762d952bf57'  # D78 signed-in / multi-device layout on D77, deployed 30 Nov 2026
D78EV = 'handover-20261130/d78-production/ (README.md, 01-deployments-rollback.txt, d78/deploy-console.txt, d78/post-deploy-probe.txt 32 PASS / 0 failures, d78/rollback-target-D78.txt, vitest 1297/1297; pre-release/ layout audit 600/600 local, 192/192 TEST)'
D78PASS = {  # current-state claims re-proven on the D78 deployment, 30 Nov 2026 (read-only)
 'C12.08': ('D78 guard read-only ledger read before deploy (30 Nov, 21:25 IST): 28 applied / 0 pending against production; unchanged since 0030 and 0031 (hashes feb4ef31930c / 5342d01c5144, applied by the owner after an encrypted backup and restore rehearsal, 24 PASS, see handover-20261130/d76-d77-production/); D78 adds no migration', D78EV),
 'C12.12': ('D77 deployment 76539d39 (92e851c) recorded by the D78 guard as rollback before deploy; rollback chain 76539d39 -> 5d87e7c0 (D76) -> 767cb625 (D75) -> 1556e2cc (LIVE on D74) -> c57264d2 (D74, LIVE off) all answer 200 after D78', D78EV),
 'C14.01': ('Cloudflare canonical production = a3bf6d0b, source 983d17a (D78 on D77 92e851c); D78 guard post-deploy probe 32 PASS / 0 failures: LIVE checkout configured (rzp_live_, 401 signed out), forged webhook 400, reconcile 401, verify-payment 401, checkout no-store, D76-D78 files byte-identical to 983d17a on a3bf6d0b and financepsuguide.com, /api/announcements no-store, import 401 without a session, reader without print or download; layout audit 600/600 (signed out / student / owner, 320-1920 px, light and dark, axe WCAG 2.2 AA)', D78EV),
}
D75EV = 'handover-20261130/d75-production/ (README.md, post-deploy-probe.txt all PASS, live-homepage-check.txt, rollback-target-D75.txt, vitest-D75.txt 1260/1260, sql-d75.txt 498, test-audit.txt 120/120, test-home-cards.txt 36/36)'
D75PASS = {  # current-state claims re-proven on the D75 deployment, 30 Nov 2026 (read-only, anonymous)
 'C14.01': ('Cloudflare canonical production = 767cb625, source 9f49c19 (D75 on LIVE 7be2922); guard post-deploy probe: LIVE checkout configured (rzp_live_, 401 signed out), forged webhook 400, reconcile 401, verify-payment 401, checkout no-store, D75 home-content.js / learn.js / admin homepage.js byte-identical to 9f49c19 on 767cb625 and financepsuguide.com; live homepage at 390/1440 px shows the expected card states and the paid-course line', D75EV),
 'C12.12': ('LIVE deployment 1556e2cc (7be2922) recorded by the D75 guard as rollback before deploy and answers 200 after D75 (keeps LIVE on); D74 c57264d2 (LIVE off) also answers 200', D75EV),
}
LIVEEV = 'handover-20261130/live-payments/ (README.md, 01-live-deploy-rollback.txt, 02-post-deploy-probe-financepsuguide.txt 6/6, 03-rehearsal-db-readonly.txt, 04-no-migration.txt, vitest-LIVE.txt 1247/1247)'
LIVEPASS = {  # LIVE activation and the owner-run Rs 1 LIVE rehearsal, 29 Nov 2026 19:14-19:22Z; database facts read-only
 'C08.18': ('Owner Admin Orders showed the Rs 1 LIVE order as Paid (verified) (owner report); production order row verified 19:15:33Z with a Razorpay payment id, audit payment/order', LIVEEV),
 'C08.26': ('LIVE deployed by the owner-run guard (attestations + typed confirmation); post-deploy probe 6/6 on financepsuguide.com: rzp_live_ key prefix (value not read), forged webhook 400, reconcile without token 401, verify-payment 401 signed out, checkout private no-store', LIVEEV),
 'C08.27': ('Real Rs 1 LIVE payment by a non-owner student account: returned to financepsuguide.com (owner report); order verified 38 s after creation; payment entitlement granted at verification (REQ-PAY-03); full refund rfnd_U66XZBvEZCjipv issued in the Razorpay Live dashboard (owner report, bank processing pending); access then revoked by the owner in /admin/#students at 19:22:33Z (manual: the site receives no refund events)', LIVEEV),
 'C14.14': ('G14: approved paid checkout works in production: Rs 1 LIVE purchase -> webhook-verified order -> automatic unlock -> refund in Razorpay -> owner revocation; 0 payment anomalies', LIVEEV),
 '_C14.01_live': ('Cloudflare canonical production = 1556e2cc, source 7be2922 (D74 1efd3ae + audit fix b8cd27b + RAZORPAY_ALLOW_LIVE flip); guard deploy log and post-deploy probe 6/6 on the custom domain', LIVEEV),
 '_C12.12_live': ('D74 deployment c57264d2 (1efd3ae) recorded by the LIVE guard as rollback before deploy and answers 200 after LIVE (promoting it turns LIVE off); D73 7e929717 also answers 200', LIVEEV),
}
LIVENOTES = {  # still BLOCKED, evidence updated by the LIVE rehearsal
 'C08.20': 'Razorpay sends receipts (nothing built in the site). During the Rs 1 LIVE rehearsal of 29 Nov 2026 customer email notifications were switched off, so no receipt was observed; the owner is enabling them (Razorpay Account & Settings -> Emails & SMS). Needs one paid LIVE or TEST payment with an owner-controlled inbox. ' + LIVEEV,
}
D74EV = 'handover-20261129/d74-production/ (01-deployments-rollback.txt, 02-probe-c57264d2.txt 64/64, 02-probe-financepsuguide.txt 60/64 + custom-domain-html-check.txt 4/4 after Cloudflare email-obfuscation normalisation, 03-no-migration.txt, vitest-D74.txt 1235/1235)'
D74PASS = {  # current-state claims re-proven on the D74 deployment, 29 Nov 2026 (GET-only / read-only, anonymous)
 'C12.08': ('Fresh read-only plan on D74 (29 Nov, 12:08Z) with the 1efd3ae migration tool: 26 applied / 0 pending against production ep-odd-hill-azmr9yq0 (tiny-mode-61261264, branch production), equal to the 26 migration files at 1efd3ae; D73 and D74 add no migration (no db/, functions/, lib/, scripts/ or wrangler.toml change 71d6f96..1efd3ae)', D74EV),
 'C12.12': ('D73 deployment 7e929717 (808c30c) preserved as rollback (recorded by the D74 guard before deploy) and answers 200 after D74; D72 291e260c, D71 c0c413de, D70 6832a7f8 and D68 5f2f9612 also answer 200', D74EV),
 'C14.01': ('Cloudflare canonical production = c57264d2, source 1efd3ae; probe 64/64 on c57264d2 (D74 pages, site.css, ux.js, learn.js, receptionist.js and admin app.js byte-identical to 1efd3ae; home-mobile.css, pages.js, home-content.js, psu-auth.js, nav.js, admin model.js, reader.js and the client artworks unchanged from 808c30c); custom-domain HTML 4/4 (/, /admin/, /courses/, /library/read/) after email-obfuscation normalisation', D74EV),
}
D72EV = 'handover-20261123/d72-production/ (01-deployments-rollback.txt, 02-probe-291e260c.txt 53/53, 02-probe-financepsuguide.txt 50/53 + custom-domain-html-check.txt 3/3 after Cloudflare email-obfuscation normalisation, 03-no-migration.txt, vitest-D72.txt)'
D72PASS = {  # current-state claims re-proven on the D72 deployment, 23 Nov 2026 (GET-only / read-only, anonymous)
 'C12.08': ('Fresh read-only plan on D71 (23 Nov): 26 applied / 0 pending against production ep-odd-hill-azmr9yq0, equal to the 26 migration files at 032991b; D72 adds no migration (no db/, functions/, lib/ or wrangler.toml change 032991b..71d6f96)', 'handover-20261121/d71-production/ledger-plan-d71.txt; ' + D72EV),
 'C12.12': ('D71 deployment c0c413de (032991b) preserved as rollback (recorded by the D72 guard before deploy) and answers 200 after D72; D70 6832a7f8, D68 5f2f9612, D69 da6223c2 and D66 c2258554 also answer 200', D72EV),
 'C14.01': ('Cloudflare canonical production = 291e260c, source 71d6f96; D72 index.html and home-mobile.css byte-identical to 71d6f96, other pages/CSS/JS to 032991b, reader.js and the six client artworks unchanged; probe 53/53 on 291e260c; custom-domain HTML 3/3 after email-obfuscation normalisation', D72EV),
}
D71EV = 'handover-20261121/d71-production/ (01-deployments-rollback.txt, 02-probe-c0c413de.txt 51/51, 02-probe-financepsuguide.txt 48/51 + custom-domain-html-check.txt 3/3 after Cloudflare email-obfuscation normalisation, 03-no-migration.txt)'
D71PASS = {  # current-state claims re-proven on the D71 deployment, 23 Nov 2026 (GET-only / read-only, anonymous)
 'C12.08': ('Fresh read-only plan on D71 (23 Nov): 26 applied / 0 pending against production ep-odd-hill-azmr9yq0 (tiny-mode-61261264, branch production); equals the 26 migration files at 032991b (0001-0029, 0029 included); D71 adds no migration (no db/, functions/, lib/ or wrangler.toml change e85413a..032991b)', 'handover-20261121/d71-production/ledger-plan-d71.txt (file carries no capture time; supplied 23 Nov 2026); ' + D71EV),
 'C12.12': ('D70 deployment 6832a7f8 (e85413a) preserved as rollback and answers 200 after D71; D68 5f2f9612, D69 da6223c2 and D66 c2258554 also answer 200', D71EV),
 'C14.01': ('Cloudflare canonical production = c0c413de, source 032991b; D71 pages, CSS and JS byte-identical to 032991b, reader.js and the client artworks byte-identical to e85413a; probe 51/51 on c0c413de', D71EV),
}
D70REMOVED = {'C05.16': ('Client decision D70 (2026-11-20) withdrew printing; removal verified on served production pages', 'Client mandate DECISIONS.md D70 supersedes D15 and the 9 Nov checklist print permission. Production 6832a7f8 serves reader.js/site.css byte-identical to e85413a: no Print or Download control, Ctrl/Cmd+P/S refused, beforeprint hides the canvas, @media print omits the viewer and canvas (only the notice prints). handover-20261120/post-d70-production/ (01-probe-d70.txt 16/16 x2 hosts, 02-probe-d67-d69.txt 20/20, 03-deployments-ledger.txt; TEST real browser hosted.json 18/18, hosted-print-output.pdf). Signed-in production print check and physical devices/Safari/Firefox not recorded.')}  # client mandate D70, 20 Nov 2026
D68EV = 'handover-20261120/post-d68-production/ (01-probe-d67-d69.txt 20/20, 02-deployments-ledger.txt, 03-d68-export.txt)'
D68PASS = {  # superseded for these rows by D71PASS
  # current-state claims re-proven on the D68 deployment, 20 Nov 2026 (GET-only / read-only, anonymous)
 'C12.08': ('Read-only plan on D68: 26 applied / 0 pending (0029 included)', D68EV),
 'C12.12': ('D69 deployment da6223c2 (17f5724) preserved as rollback and answers 200 after D68; D66 c2258554 also answers 200', D68EV),
 'C14.01': ('Cloudflare canonical production = 5f2f9612, source 3e7e573; served analytics.js byte-identical to 3e7e573; D67/D69 content probe 20/20', D68EV),
}
D66EV = 'handover-20261113/d66-production/ (02-acceptance.txt 152/0, 03-extra.txt 22/0, header/navbar.json 72 combos, 04-data.txt)'
D66PASS = {  # current-state claims re-proven on the D66 deployment (GET-only / read-only)
 'C12.08': ('Read-only plan on D66: 25 applied / 0 pending', D66EV),
 'C12.12': ('D65 deployment 108c7a6f preserved as rollback and answers 200 after D66', D66EV),
 'C12.15': ('Strict homepage HTML on financepsuguide.com and c2258554 identical to reviewed source c4ae533 (f4761cfa560af967)', D66EV),
 'C12.20': ('Post-deployment acceptance on c2258554: 152/0 + 22/0', D66EV),
 'C14.01': ('Cloudflare canonical production = c2258554, full SHA c4ae533f, deploy success', D66EV),
 'C14.03': ('Six original client images unchanged; served derivatives 200 on D66', D66EV),
 'C01.16': ('Live D66 header: signed-out/student/owner states x 12 widths x light/dark (72): 0 wrapped, 0 overlapping, 0 overflow, 0 clipped; keyboard reaches every header control with a visible focus indicator; menu opens by keyboard at 390/1024px', D66EV),
}
D65EV = 'handover-20261113/d65-production/ (post-acceptance.json 152/0, extra-checks.json 22/0, browser/report.json 9 widths x 2 pages, 05-preexisting.txt, 08-worker-tail.txt)'
D65PASS = {  # current-state claims re-proven on the D65 deployment (GET-only / read-only)
 'C12.08': ('Read-only plan on D65: 25 applied / 0 pending', D65EV),
 'C12.12': ('D63 deployment 457a054c preserved as rollback and answers 200 after D65', D65EV),
 'C12.15': ('Strict homepage HTML on financepsuguide.com and 108c7a6f identical to reviewed source 3d90370 (916a1a64befaf8ca)', D65EV),
 'C12.20': ('Post-deployment acceptance on 108c7a6f: 152/0 + 22/0; browser 9 widths 0 overflow/axe/console/network errors; worker tail 0 exceptions', D65EV),
 'C14.01': ('Cloudflare canonical production = 108c7a6f, full SHA 3d903703, deploy success', D65EV),
 'C14.03': ('Six original client images unchanged; served derivatives 200 on D65', D65EV),
 'C01.21': ('Client visual approval of PR #44 recorded 2026-11-13 (d65-release/client-visual-approval.json); owner-chosen tab-fit fix 3d90370; live homepage = reviewed source, verified at 320-1920px', D65EV + '; d65-release/client-visual-approval.json'),
}
D63EV = 'handover-20261113/d63-production/ (post-acceptance.json 152/0, extra-checks.json 22/0, 01/04/10 snapshots, 08-d63-live.txt, 12-worker-tail.txt)'
D63PASS = {  # re-proven on the D63 deployment by owner-typed guards + GET-only/read-only acceptance; current-state claims only
 'C12.08': ('Read-only plan after owner-typed APPLY of 0028 (aa7e4cd68c93): 25 applied / 0 pending; acceptance re-read 25/0', D63EV),
 'C12.12': ('Previous production a7d68818 preserved as rollback and answers 200 after D63 deploy', D63EV),
 'C12.15': ('Strict homepage HTML on financepsuguide.com and on 457a054c identical to source (6d48f17fdd0239e7)', D63EV),
 'C12.20': ('Post-deployment acceptance on 457a054c: 152/0 GET-only + 22/0 integrity/security; worker tail 0 exceptions', D63EV),
 'C14.01': ('Cloudflare canonical production = 457a054c, full SHA 300eb98f, deploy success', D63EV),
 'C14.03': ('Six original client images unchanged and served derivatives 200 on the D63 deployment', D63EV),
}
D63REMOVED = {  # client directive 2026-11-12 (DECISIONS.md D63-1): all phone-OTP signup/login cancelled; replaced by Google signup + required profile
 rid: 'Client cancelled phone-OTP signup/login (DECISIONS.md D63-1, 2026-11-12); production 457a054c serves no phone form, SMS_PROVIDER absent (deploy gate)'
 for rid in ('C03.08','C03.09','C03.10','C03.11','C03.12','C03.13','C03.14','C03.15','C03.16','C03.17','C03.20','C04.07','C12.19','C13.20','C14.07')}
NOTES_D63 = {
 'C03.06': 'D63 live: production Google OAuth start verified (accounts.google.com, redirect_uri = production Neon Auth /callback/google, scopes email profile openid; trusted origin only financepsuguide.com). Real production Google signup by a person still pending.',
 'C03.07': 'Production Google OAuth redirect verified; real production Google returning login still pending.',
 'C04.06': 'D63 required five-field profile live (0028 applied, functions granted to authenticated only); real production student load/save still pending.',
 'C09.03': 'D63 owner list/detail return the five fields (verified in production function definitions); owner-run production check still pending.',
 'C14.06': 'Google signup/login PASS on TEST (owner, 12 Nov); production real-user run pending.',
 'C14.15': 'Anonymous and forged access denied with no-store on every published PDF (152/0 on 457a054c); entitled-student access not yet exercised in production.',
}
D59EV = 'handover-20261110/d59-production-20261111/RESULT.md'
D63SI = 'handover-20261113/d63-production/17-signed-in-verify.txt; 18-session-detail.txt; 19-preexisting-compare.txt; post-acceptance-signed-in.json (152/0); extra-checks-signed-in.json (22/0)'
D63PASS.update({  # owner-run signed-in production checks, 13 Nov 2026 10:13-10:22 IST, confirmed read-only in the production database
 'C03.06': ('Real production Google signup: new account linked only to Google, emailVerified true (04:43:22Z)', D63SI),
 'C04.06': ('Required five-field profile saved in production 15 s after signup; name 2-100, mobile +91 E.164, qualification/referral from approved lists', D63SI),
 'C04.11': ('New production account received free-registered AAI entitlement automatically (D56)', D63SI),
 'C09.03': ('Owner opened the new student record through the Students directory in production; record view audited (04:44:39Z)', D63SI),
 'C09.08': ('Owner record view audited with actor, time and student (cms.audit view, actor is owner)', D63SI),
 'C14.08': ('Pre-existing non-owner account signed in and claimed a session after D63 (04:51:38Z); all pre-existing users, links, profiles and entitlements identical to the pre-migration baseline (entitlements md5 73573fc3...)', D63SI),
})
NOTES_D63.update({
 'C03.07': 'Not evidenced: the new Google account has exactly one session (created at signup, still active); no logout + Google sign-in again recorded. Retest: log out, sign in with the same Google account.',
 'C09.06': 'Only one audited owner view of the new student; Reveal number and View details cannot both have run. Retest Reveal number in production.',
 'C09.07': 'Copy number not evidenced in production (no separate audit; follows Reveal). Retest with C09.06.',
 'C14.06': 'Google signup PASS in production (C03.06); returning Google login not evidenced; no new email signup run in production.',
})
D63SI2 = 'handover-20261113/d63-production/22-signed-in-final.txt; 23-final-evidence.txt; d65-production/11-stability-run1.txt, 11-stability-run2.txt (152/0)'
D65PASS.update({  # second owner-run signed-in pass, 13 Nov 2026 11:53-11:57 IST on D65 108c7a6f (contains D63), read-only production evidence
 'C03.07': ('Returning Google login in production: the signup session is gone and a new session (06:27:35Z) exists for the same Google-only account, claimed after profile completion (04:43:37Z, unchanged), so the profile is not required again', D63SI2),
 'C09.06': ('Owner signed in 06:23:40Z; 3 audited full-record views of the new student 06:23:54-57Z (the Reveal button loads this same audited record; the database cannot distinguish it from View details)', D63SI2),
})
NOTES_D63.update({
 'C09.07': 'Copy number is client-side (clipboard) and leaves no server record by design; not provable from production data. Owner attestation would be the only evidence.',
 'C14.06': 'Google signup and returning Google login PASS in production (C03.06, C03.07). Email/password-specific login not evidenced: every account that signed in since D63 also has Google linked (0 email/password-only accounts); Neon sessions do not record the method.',
 'C14.09': 'Owner directory views and audited record access proven in production; owner CMS edit/publish actions not exercised.',
 'C09.23': 'Authenticated 16-view owner admin run not completed (11:03 IST run timed out waiting for sign-in); mock runs are not accepted.',
})
D71SI = 'handover-20261120/signed-in-pass/Signed-in Pass — Row C12.08.md (= observations.md; owner + test student, 23 Nov 2026 22:08-22:33 IST on c0c413de @ 032991b; redacted screenshots only)'
D71PASS.update({  # owner/student signed-in production pass on D71, 23 Nov 2026; only checks actually performed and observed
 'C02.17': ('Owner signed in and worked in the production CMS at /admin/ (Students, Analytics, Homepage tabs)', D71SI + '; owner-students-*-IST.webp, owner-analytics-*-IST.webp, owner-homepage-*-IST.webp'),
 'C09.02': ('CMS available to the owner; the signed-in student gets "Owner access required" at /admin/ and HTTP 403 FORBIDDEN from /api/admin/students', D71SI + '; student-admin-denied-20261123-222056-IST.webp'),
 'C03.22': ('Owner reaches owner tools; signed-in student refused in the UI and by the server (/api/admin/students 403 FORBIDDEN "Owner access required" through the authenticated session helper)', D71SI + '; student-admin-denied-20261123-222056-IST.webp'),
 'C09.09': ('Signed-in student calling /api/admin/students received HTTP 403 FORBIDDEN (server-side refusal)', D71SI),
 'C09.07': ('Owner revealed a number, pressed Copy number and saw "Copied"; at 032991b admin/ui/students.js shows "Copied" only after navigator.clipboard.writeText(full revealed number) resolves (failure shows "Copy failed")', D71SI + '; owner-students-copy-number-toast-20261123-220909-IST.webp'),
 'C09.10': ('Owner edited the first banner heading in Homepage CMS (temporary suffix), then edited it back', D71SI + '; owner-homepage-save-restore-20261123-221341-IST.webp'),
 'C09.11': ('Two saves confirmed by "Banner text saved"; at 032991b that message appears only after the server accepts the update and the form is redrawn from the server', D71SI + '; owner-homepage-save-restore-20261123-221341-IST.webp'),
 'C05.08': ('Signed-in registered student with the AAI Finance Course Bundle (26 materials) opened a published material; the free grant at registration is proven by C04.11', D71SI + '; student-d70-reader-controls-20261123-221555-IST.webp'),
 'C14.10': ('G10: registered student signed in, saw the AAI bundle and read a published PDF in production (free grant: C04.11)', D71SI + '; student-d70-reader-controls-20261123-221555-IST.webp'),
 'C05.09': ('A published AAI PDF opened for the signed-in student and rendered (page 1 of 28)', D71SI + '; student-d70-reader-controls-20261123-221555-IST.webp'),
 'C05.11': ('PDF rendered in the in-site reader /library/read/ (page 1 of 28)', D71SI + '; student-d70-reader-controls-20261123-221555-IST.webp'),
 'C05.15': ('Signed-in production reader shows only Previous/Next, Zoom out/in and Fullscreen: no Download (or Print) control', D71SI + '; student-d70-reader-controls-20261123-221555-IST.webp'),
 'C14.15': ('G15 on one deployment: entitled student read a published PDF (signed-in pass); anonymous 401 no-store and forged token+nonce 401 on the PDF (D71 probe 51/51)', D71SI + '; ' + D71EV),
})
NOTES_D63.update({  # Group C rows the 23 Nov signed-in pass touched but did not prove
 'C03.18': 'Not run on D71 (23 Nov pass): second-browser sign-in and the ?error=session_conflict landing need the same student signed in from a distinct browser session.',
 'C09.23': 'Not run on D71 (23 Nov pass): owner CMS at 390px / no horizontal scroll unverified (browser fixed at 1280px). Earlier 16-view run also incomplete.',
 'C14.06': 'Google signup and returning Google login PASS in production (C03.06, C03.07). 23 Nov pass saw only the Sign up with Google button; a live OAuth sign-up with a separate disposable Google account was not completed, and email/password-specific login is still not evidenced.',
 'C09.12': 'Not proven (23 Nov pass): the owner retyped the original heading and saved it, which stores it as custom text; the product restores the default by saving an empty field, which was not exercised.',
 'C05.12': 'Previous/Next controls visible on the signed-in production reader (23 Nov) but page navigation was not exercised.',
 'C05.13': 'Zoom out/Zoom in controls visible on the signed-in production reader (23 Nov) but not exercised.',
 'C05.14': 'Fullscreen control visible on the signed-in production reader (23 Nov) but not exercised.',
 'C09.22': 'Not proven (23 Nov pass): no audit-log row or history view was exposed in the CMS; reveal audit was proven earlier from the database (C09.08), not from an owner-visible history.',
 'C10.04': 'Partial (23 Nov pass): student refused by /api/admin/students (403); /admin/ HTML is a static shell showing "Owner access required", not a 403. Other admin API routes not exercised.',
 'C10.10': 'Partial (23 Nov pass): one server-side refusal observed (/api/admin/students 403 for a student); other protected endpoints not exercised signed-in.',
 'C14.09': 'Owner reveal, copy, homepage edit and save now proven in production (C09.06, C09.07, C09.10, C09.11); publish/unpublish of study resources and default-restore not exercised.',
 'C04.09': 'Not proven (23 Nov pass): PIN field validation shown on an existing student profile (leading-zero refused) but no profile change was submitted.',
 'C02.15': 'Not proven (23 Nov pass): only the PIN validation warning on the profile form was recorded; profile page load/save for a student not recorded as a check.',
})
D59PASS = {  # proven on current production by owner-typed guard runs + read-only acceptance
 'C08.25': ('Owner-typed guard (APPLY 1 TO tiny-mode-61261264) applied reviewed 0025 (1e4a03dbd92d) after fresh restore-verified backup 20261111T101519; ledger 24 applied / 0 pending re-read after deploy', D59EV + '; ~/PSU-backups/apply-0025-20261111T104632.txt'),
 'C12.18': ('Owner-typed guard deployed 9a56aad; Cloudflare canonical = a7d68818 full SHA deploy success; 152/0 production acceptance + 22/0 D59 checks (forged webhook 400, reconcile 503 no token, checkout fails closed 503, six originals exact)', D59EV + '; d59-production-20261111/post-acceptance.json; extra-checks.json'),
}
p = lambda test, *ev: (test, '; '.join(ev))
PROMOTE = {
 'C01.01': p('Live homepage = tested 4690 source; six sections render at 7 widths x 2 themes x 100/200%', INT, UIP, DES),
 'C01.03': p('Owner-approved 4690 palette; served stylesheet bytes exact', ACC, DES),
 'C01.04': p('Poppins font loaded on all 10 public pages, both themes', UIP),
 'C01.06': p('Served 2048x768 full banner derivative = committed bytes from original hash', INT, DES),
 'C01.07': p('Four cards with original images; served derivatives exact', INT, DES),
 'C01.10': p('Homepage /courses/ link answers 200', UIP),
 'C01.11': p('Create Your Free Account links /accounts/signup/; signup page renders email/password + Google', UIP),
 'C01.12': p('WhatsApp link on every public shell', LIVE),
 'C01.13': p('Link target wa.me/919010397696', LIVE),
 'C01.14': p('Reflow/one-column/no clipping 320-1920', UIP),
 'C01.15': p('Persisted light and dark themes, axe AA in both', UIP),
 'C01.16': p('axe WCAG 2.2 AA 0 violations, keyboard skip/menu/focus rings, 44px targets', UIP),
 'C01.18': p('Title + meta description present on all 10 sitemap pages', UIP),
 'C02.01': p('Homepage 200 + browser acceptance', UIP),
 'C02.02': p('/courses/ 200, axe AA, reflow, single h1', UIP),
 'C02.04': p('/model-question-sets/ and AAI destination 200, axe AA, reflow', UIP),
 'C02.07': p('/mock-tests/ page live, axe AA; shows no published mocks (actual mock tests are C07 rows)', UIP),
 'C02.08': p('/blog/ listing live, axe AA; no published articles', UIP),
 'C02.16': p('WhatsApp support link on all shells', LIVE),
 'C02.18': p('/privacy-policy/ 200, axe AA', UIP),
 'C02.19': p('/terms-and-conditions/ 200, axe AA', UIP),
 'C02.20': p('/refund-policy/ 200, axe AA', UIP),
 'C02.21': p('Unknown route answers 404', ACC),
 'C10.03': p('CSP without unsafe-inline/eval/beacon, HSTS, XFO DENY, nosniff', ACC),
 'C10.18': p('Private/account shells and protected APIs no-store', ACC),
 **{k: p(t, UIP) for k, t in {
   'C11.01': 'Mobile-first layout single column <768', 'C11.02': '320px reflow/clip/targets', 'C11.03': '375px reflow/clip/targets',
   'C11.04': '768px reflow/clip/targets', 'C11.05': '1440px reflow/clip/targets', 'C11.06': '1920px reflow/clip/targets',
   'C11.07': 'Light theme + axe', 'C11.08': 'Dark theme + axe', 'C11.09': '200% text: reflow and no clipping',
   'C11.10': 'Real keyboard Tab traversal reaches CTA and footer', 'C11.11': 'All visible links/buttons >=44px',
   'C11.12': 'Focus ring >=2px and >=3:1 on every stop', 'C11.13': 'No horizontal overflow on homepage and 10 pages',
   'C11.16': 'axe WCAG 2.2 AA on homepage (28 configurations) and 10 pages x 4'}.items()},
 'C11.14': p('Served responsive derivatives exactly match optimizer output from originals', INT),
 'C11.15': p('Served full-ratio derivatives = committed bytes (ratio-preserving)', INT),
 'C12.04': p('Exact-SHA CI success for live 4690e34 (1121 JS, 447 SQL, 73 tooling)', 'approved-preflight-4690e34/PREFLIGHT-RESULT.md'),
 'C12.11': p('Live 4690e34 released through the guarded wrapper; post-release acceptance', 'handover-20261110/fef98a5d-deployment-metadata.json (guard commit message, clean)', ACC),
 'C12.12': p('Executed rollback 3b933555 -> 59b06198 verified on 9 Nov; current rollback 59b06198 preserved/200', 'integrity-recovery-20261109/RESULT.md', ACC),
 'C14.04': p('No user-facing score-tracking text on served pages/scripts; disclaimer only', LIVE),
 'C10.19': p('Strict email-only-normalized HTML: domain and immutable URL equal built source; no Insights beacon', INT),
 'C12.13': p('Rollback 3b933555 -> 59b06198 executed and verified 9 Nov (UUID/SHA/LIVE/ledger/routes)', 'integrity-recovery-20261109/RESULT.md'),
 'C12.14': p('No cloudflareinsights beacon on domain or immutable HTML', INT),
 'C12.15': p('Strict HTML source integrity on domain and immutable URL', INT),
 'C12.16': p('Image-led remediation 4690e34 is canonical production (Cloudflare API)', 'handover-20261110/fef98a5d-deployment-metadata.json', ACC),
 'C12.17': p('Read-only acceptance 152/0 + production browser acceptance', ACC, UIP),
 'C12.20': p('Post-deployment acceptance executed on fef98a5d', ACC, UIP),
 'C14.02': p('G2: strict HTML integrity resolved', INT),
 'C14.03': p('G3: six originals hash-matched and served derivatives exact', INT),
 'C14.05': p('G5: homepage production acceptance', ACC, UIP),
 'C10.20': p('Release-guard negative controls executed against the production preflight path (wrong SHA, prior SHA, unapproved deploy refused; 15 unit controls)', 'premium-homepage-20261109/negative-controls-1830d2e.txt', 'approved-preflight-4690e34/release-negative-controls.json'),
 'C10.22': p('npm audit of production dependencies: 0 vulnerabilities (scope: dependency scan only)', 'premium-homepage-20261109/preflight-1830d2e.txt'),
 'C10.14': p('Encrypted production dump decrypted, wrong passphrase refused, restored with identical 47-table digests', 'handover-20261110/backup-rehearsal-20261110.txt'),
 'C10.15': p('0025 up/down/up rehearsal on restored production copy (re-run 10 Nov: PASS)', 'handover-20261110/backup-rehearsal-20261110.txt'),
 'C02.10': p('Login page: email/password fields + Google option, axe AA, reflow, 375/1440 both themes', 'handover-20261110/auth-pages-check.json (61/0, GET-only)'),
 'C02.11': p('Signup page: email/password + additive Google, axe AA, reflow, 375/1440 both themes', 'handover-20261110/auth-pages-check.json (61/0, GET-only)'),
 'C05.01': p('/courses/ renders every published course from /api/courses', 'handover-20261110/auth-pages-check.json (61/0, GET-only)', UIP),
 'C05.18': p('All 26 published PDFs: anonymous and forged-credential requests denied, no-store', ACC),
 'C02.03': p('Course detail page: title, >=10 chapters listed, axe AA, reflow, 375/1440', 'handover-20261110/detail-check.json (17/0, GET-only)'),
 'C05.03': p('Catalogue card thumbnail loads from /api/thumbs/<thumbnailId> (decorative alt beside title)', 'handover-20261110/detail-check.json (17/0, GET-only)', 'handover-20261110/api-courses.json + api-catalog.json (public production API, 2026-11-10)'),
 'C05.04': p('Homepage subjects section live (byte-exact source) + 28 chapters across topics in the catalogue', INT, 'handover-20261110/api-courses.json + api-catalog.json (public production API, 2026-11-10)'),
 'C05.05': p('Course -> subject/book (Model Question Sets) -> 28 chapters; each PDF carries subjectId and chapterId', 'handover-20261110/api-courses.json + api-catalog.json (public production API, 2026-11-10)'),
 'C05.06': p('26 MCQ_PDF resources published, each tied to a chapter (publication; student byte delivery is C05.09/C05.11)', 'handover-20261110/api-courses.json + api-catalog.json (public production API, 2026-11-10)'),
 'C05.07': p('AAI Finance Course Bundle with 26 published MCQ question-set PDFs (publication scope)', 'handover-20261110/api-courses.json + api-catalog.json (public production API, 2026-11-10)'),
 'C06.01': p('Published AAI PDF question sets: 26 MCQ_PDF entries, free for registered students', 'handover-20261110/api-courses.json + api-catalog.json (public production API, 2026-11-10)', ACC),
 'C06.05': p('Chapter-wise topic MCQ PDFs (e.g. Topic 3 Income Tax, Topic 4 Auditing) published by chapter', 'handover-20261110/api-courses.json + api-catalog.json (public production API, 2026-11-10)'),
 'C05.10': p('Production bucket finance-psu-content: public r2.dev off, 0 custom domains; anonymous and forged PDF requests denied', 'handover-20261110/infra-check-20261110.json (Cloudflare API GET)', ACC),
 'C12.05': p('Distinct Neon endpoints (ep-odd-hill vs ep-twilight-voice) and R2 buckets (content vs content-dev) for production and development', 'handover-20261110/infra-check-20261110.json (Cloudflare API GET)'),
 'C12.09': p('R2 bucket finance-psu-content bound to production as CMS_BUCKET', 'handover-20261110/infra-check-20261110.json (Cloudflare API GET)'),
 'C12.10': p('All production credentials stored as secret_text; only non-secret flags plain; LIVE=false; preflight secret-name gates pass', 'handover-20261110/infra-check-20261110.json (Cloudflare API GET)', 'premium-homepage-20261109/preflight-1830d2e-20261110.txt'),
 'C10.11': p('Full-history gitleaks scan (all refs): 12 findings, all reviewed false positives', 'handover-20261110/gitleaks-history-review.md'),
 'C10.13': p('Encrypted production dump taken, wrong passphrase refused, restored with identical 47-table digests (operator-run; automation is C12.22)', 'final-execution-20261109/backup-rehearsal.txt'),
 'C14.17': p('G17: encrypted backup restore verified and production rollback executed and verified', 'final-execution-20261109/backup-rehearsal.txt', 'integrity-recovery-20261109/RESULT.md'),
 'C01.17': p('All 6 images srcset/picture; size chosen per device (135 KB mobile vs 541 KB desktop); below-fold lazy; intrinsic sizes; CLS <=0.03; mobile lab LCP 1.8 s (desktop LCP 3.3 s bounded by a ~1.1 Mbps local link, not claimed)', 'handover-20261110/perf-lab.json'),
}

NOTES = {  # BLOCKED-row reasons refined by the 2026-11-10 audits; outcome unchanged
 'C08.05': 'UPI not completable in Razorpay TEST checkout: desktop offers only a UPI QR, phone width only app-intent and QR; no UPI-ID (collect) entry is offered (pay-upi-desktop-qr-only.log, pay-upi-mobile-no-vpa.log). Needs a real Android/iPhone UPI app: a small approved LIVE payment, or Razorpay test UPI on a device.',
 'C08.18': 'Exists in source: owner Students -> student -> Orders table and analytics revenue. Not exercised: the only DEV owner is the client account. Needs the owner signed in on the TEST site, or written approval to grant owner to a synthetic DEV user (neon_dev.py grant-owner --by).',
 'C08.21': 'Policy page /refund-policy/ exists (14-day window, 7-10 business days, digital goods generally non-refundable); its wording awaits owner approval (D47-6). Refunds are issued by the owner in the Razorpay Dashboard. Decision form: OWNER-DECISIONS-D59-20261110.md section 2.',
 'C08.22': 'No approved policy for automatic revocation, so nothing implemented. Today: webhook ignores every event except payment.captured; owner revokes in Admin -> Students -> Revoke with a reason (works on paid access; order kept; tested in test_0027). Automatic revocation needs the five decisions in OWNER-DECISIONS-D59-20261110.md section 3, then migration, webhook change and real TEST refund events.',
 'C08.23': 'No production prices or access periods approved; TEST values (499 rupees / 180 days) are fixtures, not proposals. Approval form: OWNER-DECISIONS-D59-20261110.md section 1. Production has 0 plans.',
 'C08.20': 'Razorpay sends receipts (REQUIREMENTS.md 7.7; nothing built). Not observable with synthetic example.com buyers. Needs: owner enables customer email notifications in Razorpay Dashboard, then one TEST payment with an owner-controlled inbox.',
 'C08.17': 'Prepared, not enabled: .github/workflows/payment-reconcile.yml (every 15 min, concurrency lock; DB step idempotent) + reconcile-alert.sh @ 9a56aad, job logic run against TEST 200/exit 0, alert self-test 8/8 (reconcile-job-20261110.txt). Enable after D59 is in production: merge to main, set RECONCILE_URL variable and RECONCILE_TOKEN secret (owner approval).',
 '_old_C08.02': 'TEST environment ready (finance-psu-d59-test deployment e38c98d0 @ e1d77bf, DEV DB, LIVE=false, webhook secret bound). Missing only RAZORPAY_KEY_ID/SECRET from the owner.',
 '_old_C08.10': 'Rejection path verified on TEST e38c98d0: forged/missing/zero/tampered signatures -> 400 invalid_signature (d59-test-webhook-negative-20261110.txt). Acceptance of a genuine Razorpay-signed event still needs TEST keys + webhook.',
 '_old_C10.08': 'Same as C08.10: HMAC rejection verified on TEST; genuine provider-signed acceptance pending TEST keys.',
 'C08.25': 'Prerequisites refreshed 10 Nov: encrypted backup + restore + 0025 up/down/up PASS (manifest valid ~6 h, d55-0025-20261110T121326). Needs genuine TEST acceptance then explicit 0025 approval.',
 'C05.02': 'Reverted from PASS: production course description field is empty (api-courses.json); card text is generated from counts. Needs an owner-written description.',
 'C11.21': 'Field Core Web Vitals need real-user data (CrUX/RUM); RUM is off. Lab only: mobile LCP 1.8 s, CLS 0.03 (perf-lab.json).',
 'C12.22': 'neon-backup.yml and r2-content-backup.yml exist on main with cron commented out and no repository secrets; nightly-backup.yml is the obsolete OCI/SSH job (empty secrets, failing since Oct). Needs backup role/bucket secrets + approval to enable.',
 'C12.24': 'OWNER-GUIDE recovery section in live source is stale (executed 3b933555 rollback). Corrected in draft PR #38 (208fa08); needs owner review/merge.',
 **{k: 'Docs in live source predate current production (0 references to fef98a5d). Draft PR #38 (208fa08) adds current record; client review pending.' for k in ('C13.09','C13.13','C13.15','C14.19')},
 'C06.04': 'Engine complete vs REQ-MOCK-01..05 and REQ-CMS-06 (40 SQL tests incl. deadline/late/parallel submit); 0 published mocks. Missing: approved questions + subject sign-off (handover-20261110/OWNER-ACTIONS.md).',
 'C10.12': 'Gap verified: serverless-ci.yml has no secret-scan step. Smallest fix proposed and validated (0 hits, planted-key control detected): handover-20261110/PROPOSAL-ci-secret-scan.md; needs owner approval.',
 **{f'C06.{n:02d}': t for n, t in {
   8: 'Not built: no Drive file ID/original-filename provenance or importer. Needs read-only Drive credential + corpus confirmation.',
   9: 'Partial: CMS stores papers in private R2 with server keys, not the D29 previous-papers/ split. Importer not built.',
   10: 'Partial: CMS paper number optional (missing numbers allowed); duplicate/unknown-name reporting belongs to the unbuilt importer.',
   11: 'Not built: no idempotent Drive importer, dry-run or size/MD5/PDF/SHA verification.',
   12: 'Not built: no source/R2/metadata reconciliation report.',
   13: 'Partial: listing via CMS catalogue; keyset pagination not found.',
   14: 'Partial: Public/Signed-in/Entitled access + protected viewer exist via CMS; D29 fail-closed tier not production-tested (0 papers published).'}.items()},
}
TESTPASS = {  # genuine Razorpay TEST acceptance on the isolated TEST environment (not production)
 'C08.19': ('Dashboard Payment history on TEST 4a7c8720 @ 5656420 (0027 on DEV): own paid orders equal DB for 5 accounts, unpaid excluded, other student refused, revoked access keeps history, stale session refused, desktop and phone OK, no leak in logs/cache. Not in production: needs owner design review and its own 0027 approval after D59', 'handover-20261110/c08-19-hosted-20261110/RESULT.md'),
 'C08.01': ('Razorpay Standard Checkout opened from the app; two genuine TEST payments completed', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C08.02': ('Bound key pair authenticates with Razorpay Test Mode: create-order 200 returned a genuine TEST order', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C08.03': ('create-order 200: genuine Razorpay TEST order, 49900 paise INR', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C08.04': ('Two genuine captured TEST payments (test Mastercard via Razorpay test bank page, Success)', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C08.06': ('Card payment completed end to end in Razorpay checkout', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C08.09': ('Server verifies callback signature (signatureValid true) and grants only via the server-verified webhook', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C08.07': ('Genuine TEST netbanking payment (HDFC test bank page, Success): order verified, one 180-day entitlement, buyer PDF 200, other student 404 (11/11)', 'handover-20261110/d59-test-genuine-20261110/pay-netbanking-success.log, handover-20261110/d59-test-genuine-20261110/verify-nb.txt'),
 'C08.08': ('Genuine TEST wallet payment (PayZapp test page, Success): order verified, one 180-day entitlement, buyer PDF 200, other student 404 (11/11)', 'handover-20261110/d59-test-genuine-20261110/pay-wallet-success.log, handover-20261110/d59-test-genuine-20261110/verify-wallet.txt'),
 'C08.10': ('Genuine provider-signed payment.captured accepted (191c219d); forged/missing/zero/tampered refused 4/4 (e38c98d0, same source e1d77bf)', 'handover-20261110/d59-test-genuine-20261110/RESULT.md, webhook-negative.txt'),
 'C08.11': ('payment.captured processed: order verified, entitlement created in one transaction', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C08.12': ('Signed duplicate replays answered duplicate; entitlement count, expiry and audit unchanged', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C08.13': ('Exactly one active paid entitlement linked to the order, exact plan/course, 180 days', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C08.14': ('Razorpay failed payment: order stays created, never verified, 0 entitlements', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C08.15': ('Checkout exit confirmed: "Payment was not completed"; no access', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C08.16': ('Token-guarded reconciliation (401 without/wrong token): 10 orders checked against Razorpay, all not_captured, no access gained', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C10.08': ('HMAC: genuine provider signature accepted (191c219d); forged/tampered rejected (e38c98d0, same source e1d77bf)', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C04.12': ('Paid purchase grants exactly one active 180-day entitlement for the purchased course only', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C05.21': ('Paid course PDF readable by the buyer after purchase through the protected route', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C05.23': ('After purchase: buyer 200 on protected PDF; other student 404', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C14.11': ('G11: genuine Razorpay TEST capture verified', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C14.12': ('G12: webhook grant, duplicate protection and entitlement verified', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
 'C13.19': ('Payment acceptance evidence (TEST environment) recorded with redacted logs and screenshots; independent review 2026-11-10 redacted a Razorpay checkout session token in one log, pack re-scanned clean (gitleaks + project patterns)', 'handover-20261110/d59-test-genuine-20261110/RESULT.md'),
}
FAILS = {'_none': ('Bound Razorpay credentials used by create-order on TEST', 'create-order 503 PAYMENT_UNAVAILABLE without a Razorpay call: bound key ID is not an rzp_test_ key (handover-20261110/d59-test-acceptance-20261110.md, d59-test-tail-createorder-20261110.json). Owner must re-enter Test Mode keys.')}
D29 = {f'C06.{n:02d}' for n in range(8, 15)}
out, counts = [], collections.Counter()
for r in rows:
    rid = r['id']; status, prior = prev[rid]
    if rid in D78PASS:
        outcome, (test, ev), env, dep = 'PASS', D78PASS[rid], 'production', CUR
    elif rid in D75PASS:
        outcome, (test, ev), env, dep = 'PASS', D75PASS[rid], 'production', D75CUR
    elif rid in LIVEPASS:
        outcome, (test, ev), env, dep = 'PASS', LIVEPASS[rid], 'production', LIVECUR
    elif rid in D74PASS:
        outcome, (test, ev), env, dep = 'PASS', D74PASS[rid], 'production', D74CUR
    elif rid in D72PASS:
        outcome, (test, ev), env, dep = 'PASS', D72PASS[rid], 'production', D72CUR
    elif rid in D71PASS:
        outcome, (test, ev), env, dep = 'PASS', D71PASS[rid], 'production', D71CUR
    elif rid in D70REMOVED:
        outcome, (test, ev), env, dep = 'REMOVED', D70REMOVED[rid], 'production (anonymous)', D70CUR
    elif rid in D68PASS:
        outcome, (test, ev), env, dep = 'PASS', D68PASS[rid], 'production', D68CUR
    elif rid in D66PASS:
        outcome, (test, ev), env, dep = 'PASS', D66PASS[rid], 'production', D66CUR
    elif rid in D65PASS:
        outcome, (test, ev), env, dep = 'PASS', D65PASS[rid], 'production', D65CUR
    elif rid in D63PASS:
        outcome, (test, ev), env, dep = 'PASS', D63PASS[rid], 'production', D63CUR
    elif rid in PROMOTE:
        outcome, (test, ev), env, dep = 'PASS', PROMOTE[rid], 'production (anonymous)', PROD
    elif 'Verified' in status:
        outcome, test, ev, env, dep = 'PASS', 'Production readback recorded in prior audit', prior, 'production', PROD
    elif rid in D63REMOVED:
        outcome, test, ev, env, dep = 'REMOVED', 'Client decision; removal verified on served production pages', D63REMOVED[rid], 'production (anonymous)', D63CUR
    elif rid in D59PASS:
        outcome, (test, ev), env, dep = 'PASS', D59PASS[rid], 'production', D59CUR
    elif rid in TESTPASS:
        outcome, test, ev, env, dep = 'PASS', TESTPASS[rid][0], TESTPASS[rid][1], 'TEST (finance-psu-d59-test, dev DB, Razorpay Test Mode)', '191c219d-a6fa-4694-81bf-c6e57cd93981 @ e1d77bf'
    elif rid in FAILS:
        outcome, test, ev, env, dep = 'FAIL', FAILS[rid][0], FAILS[rid][1], 'TEST (finance-psu-d59-test, dev DB)', '7a09b8d3-1222-476e-a027-f61971fa1174 @ e1d77bf'
    elif 'Removed' in status:
        outcome, test, ev, env, dep = 'REMOVED', 'Client decision; removal verified on served production pages/scripts', 'Removal live in ' + PROD + '; ' + LIVE, 'production (anonymous)', PROD
    else:
        outcome, test, ev, env, dep = 'BLOCKED', 'Not production-accepted', LIVENOTES.get(rid, NOTES_D63.get(rid, NOTES.get(rid, prior))), 'source/dev only' if 'Partial' in status else 'not executed', '-'
    origin = 'D29 engineering subrequirement (not in owner checklist)' if rid in D29 else 'owner checklist'
    counts[outcome] += 1
    out.append({'id': rid, 'requirement': r['requirement'], 'origin': origin, 'implementation': r.get('source') or '-', 'test': test,
                'outcome': outcome, 'environment': env, 'deployment': dep, 'evidence': ev})
assert len(out) == 287 and sum(counts.values()) == 287
json.dump({'production': CUR, 'earlier_rows_verified_on': PROD, 'counts': dict(counts), 'decision': 'NO-GO', 'rows': out}, open(E / 'REGISTER-287.json', 'w'), indent=1)
cell = lambda s: str(s).replace('|', '/').replace('\n', ' ')
md = ['# Finance PSU Guide — 287-row acceptance register (30 November 2026)', '',
      f'Production: `{CUR}` (D78 signed-in / multi-device header and hero alignment, CSS only, 30 Nov; rollback D77 `{D77CUR}` (Study Material chapters (a) Summary Notes / (b) MCQs / (c) Mind Maps), then D76 `{D76CUR}` (mock tests from PDF, Subject -> Chapter, Practice again, never-stale notification bar; migrations 0030+0031), then D75 `{D75CUR}`, then LIVE `{LIVECUR}`; all four keep LIVE on). Under them: D75 homepage module cards follow published content; under it: LIVE Razorpay payments `{LIVECUR}`, activated and rehearsed with a Rs 1 LIVE purchase, refund and revocation on 29 Nov; then D74 `{D74CUR}`, which turns LIVE off. Under it: D74 client review — Web Receptionist, Model Question Sets hero copy, site-wide announcement bar, owner I–IV guide — on D73 hero polish + D72 unified hero + D71+D70+D68+D67+D69, verified 29 Nov; then D73 `{D73CUR}`, then D72 `{D72CUR}`, then D71 `{D71CUR}`, then D70 `6832a7f8-a819-4015-a338-cdd26fb2bebd @ e85413a`, then D68 `5f2f9612-fd09-4ab9-88d1-ff4cc5098a78 @ 3e7e573`, D69 `da6223c2-05f4-41f0-b6d7-98cd048c1540 @ 17f5724`; D71 rows, including the owner/student signed-in production pass of 23 Nov 22:08-22:33 IST, on `{D71CUR}`; D66 rows on `{D66CUR}`; D65 rows on `{D65CUR}`, D63 rows on `{D63CUR}`, D59 rows on `{D59CUR}`). Rows verified earlier name `{PROD}`; public surface re-checked on D59 152/0.  Counts: **{dict(counts)}**. Decision: **NO-GO** for complete delivery.', '',
      'PASS only with named production evidence. BLOCKED = not accepted in production (reason in Evidence). REMOVED = client decision. '
      'C06.08-C06.14 are D29 engineering subrequirements, so the owner checklist itself has 280 rows.', '',
      '| ID | Requirement | Origin | Implementation | Test performed | Outcome | Environment | Deployment | Evidence |', '|---|---|---|---|---|---|---|---|---|']
md += [f"| {o['id']} | {cell(o['requirement'])} | {o['origin']} | {cell(o['implementation'])} | {cell(o['test'])} | **{o['outcome']}** | {o['environment']} | {cell(o['deployment'])} | {cell(o['evidence'])} |" for o in out]
(E / 'REGISTER-287.md').write_text('\n'.join(md) + '\n')
print(dict(counts), 'promoted today:', len(PROMOTE))
