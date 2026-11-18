# Finance PSU Guide — owner operating guide

This guide describes existing controls, not completed authenticated acceptance. Use https://financepsuguide.com for production and a separately verified development alias for test fixtures. Keep real account/password/provider credentials out of Git, screenshots, chat and logs. Current production/approval facts: [PRODUCTION-STATUS-20261109.md](PRODUCTION-STATUS-20261109.md).

## Everyday owner tasks

1. Sign in with the existing email/password account or Google. A verified owner lands in `/admin/`; other students must receive an owner-access refusal. A newer login displaces the older session; sign out when finished. Never give an ordinary student owner permissions for testing.
2. **Homepage:** open Homepage. The banner has nine text fields; use **Save banner text**. Empty overrides restore original wording. Module fields use **Save card**; Available Now/Coming Soon must reflect actual publication. Use **Restore original artwork** when needed, and preserve all six compulsory client images, full ratios and the availability/contact caption. Saved edits appear after the public cache interval (about90 seconds). Test save/readback/reset in development first. Do not use this editor to reintroduce score promises.
3. **Courses:** **Create as unpublished**, then **Save details**. Manage subjects (the approved Book/Subject grouping), chapters/topics and course links. Publish only confirmed content with rights; a draft or archived item must not be available to a student. Check the actual course route after publication.
4. **Study resources/Previous papers:** upload original PDFs only, with actual names/metadata and rights evidence. New files start unpublished. Do not infer year/organisation/exam from ambiguous filenames, remove watermarks, change source bytes or invent licence attestations. Publication/access settings are separate: Entitled is the safe default. Do not publish the Previous Papers collection until its source/import/provenance/rights gaps are reconciled. Manual upload is not the one-off Drive importer.
5. **Free AAI:** registered users receive the existing free entitlement. Draft/rights-pending files remain unavailable. A manually revoked free entitlement is not silently recreated. Do not create a paid plan on the free AAI course.
6. **Prices/access:** forms exist, but do not activate paid plans until prices, access periods and commercial policies are approved and genuine payment acceptance passes. An owner grant is an owner grant, never a verified payment. Use a reason for access grants, end-date changes and revocations; verify the audit trail. Never remove historical payment/reconciliation/security records.
7. **Students:** use search and filters. Each student shows their PIN Code, or "PIN Code not provided yet" until they sign in and add it (D67). The list shows masked phone values; **Reveal number** fetches the owner-authorized audited record, and **Copy number** provides a status announcement. A blank/unverified directory is expected while real phone verification is inactive. Full phone access must remain owner-only; verify another student cannot retrieve the record. Do not copy full numbers into issue comments or screenshots.
8. **Blog:** draft with **Save as unpublished**, edit with **Save changes**, then **Publish/Unpublish**. Never add fabricated exam notifications or outcomes. Published content appears after the public cache interval. The current public list is empty; that is not missing software.
9. **PDF reader:** signed-in students open authorized chapter resources. Previous/Next, zoom and fullscreen use the in-memory document. Pending client-checklist release adds **Print current page**, explicitly one displayed PDF page at a time. It does not add Download. Browser printing can itself save a printout as PDF; protection is access control and best-effort copy/save deterrence, not DRM.
10. **Account support:** password reset is available from login and the pending dashboard recovery link. Do not edit identity tables or manufacture email addresses for phone users. General established-profile editing is not delivered by the current `set_username` recovery RPC; use only a separately approved compatible profile/identity change.
11. **Analytics — daily reports (D68):** open **Analytics**. It opens on **Today**; choose **Yesterday**, **7 days**, **30 days**, or enter two dates and **Apply custom range**. Wait until the figures load (the download buttons stay disabled while loading).
    - **Download CSV** saves `finance-psu-analytics-<from>-to-<to>.csv`. It opens directly in Excel or Google Sheets (File → Import → Upload) with ₹ and — shown correctly. A cell that would start with `=`, `+`, `-` or `@` begins with an apostrophe, so a course title can never run as a spreadsheet formula.
    - **Save as PDF** opens the browser's print dialog. Set **Destination** to **Save as PDF**, paper **A4**, then **Save**. The report lists the dates, generated time and collection status, then every metric; the column headings repeat on each page. On a phone, use the share/print option and choose Save as PDF (or Save to Files).
    - Both files hold the same aggregated figures as the screen: no names, e-mails, phone numbers, PIN codes, review or feedback text. Demographic groups under 5 people stay hidden; the file only says how many were hidden. "Not collected" means visitor-event collection is not switched on; "—" means the figure is not available. Figures labelled "today", "last 7 days" or "total" describe the moment the report is generated, not the chosen range.
    - The files are private business records: store them in the client's own drive, not in public chats.

## Acceptance checklist for the owner

Use an authorized owner and two distinct development students. Record timestamp, alias, deployment UUID/fullSHA and test fixture IDs without passwords or full phone values. Verify login/Google, save/reload/reset, course draft/publication, original images, phone reveal/copy/audit, ordinary-student admin denial, free AAI access, expired/revoked/foreign-course denial and protected PDF bytes. Restore any test content and do not alter production paid plans or student history. Physical Android/iPhone and screen-reader journeys need actual devices/users; a desktop viewport is not that evidence.

## Recovery: exceptional operations only

There is no VPS/SSH/Docker runtime to administer. Client owns Cloudflare, Neon, R2, Razorpay, Auth0/MSG91 and GitHub accounts. Keep account recovery and billing with the client.

For this incident, the prepared rollback is `/Users/taylor/Desktop/finance-psu-handover/tools/mobile-remediation-20261109/rollback_prepared.py`. Default is read-only. `--execute` is forbidden until the owner supplies exactly:

```text
ROLLBACK MOBILE RELEASE 3b933555-2425-45ac-9b98-10d0dfcc016e TO 59b06198-ec10-4f55-9614-2d7cce1516a1
```

Its identity/LIVE/accepted-byte checks run again before its sole rollback POST. After execution verify canonical UUID/fullSHA, LIVE=false, read-only ledger, immutable and custom-domain HTML. The domain injection may survive rollback. Read the exact RUM site and rules before preparing auto_install=true→false; that setting change needs its own approval. Never normalise away the beacon or relax CSP.

A production database restore is destructive and must never be inferred from permission to back up, rehearse or roll back application code. Backups are encrypted; retain the manifest, checksum and Keychain key. Validate target, freshness and restore proof before an approved migration. Current 0025 rehearsal manifest expires at16:12:02 IST on9November; refresh thereafter. 0026 and production issuer cutover need their own compatibility proof/backup/rehearsal/approval.

The repository backup workflows are currently manual, not verified nightly automation. Confirm client-owned backup credentials, first hosted run/restore, recurrence, quota and failure-notification ownership before enabling schedules. No routine server administration or unverified capacity promise is part of handover.
