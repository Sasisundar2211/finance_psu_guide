# DECISIONS.md — Finance PSU Learning Platform

> **Current contract and deployment state (9 November 2026):** [PRODUCTION-STATUS-20261109.md](PRODUCTION-STATUS-20261109.md) takes precedence over historical Django/Supabase/runtime examples and stale availability statements below. It distinguishes actual production from unaccepted release candidates, the score-tracking cancellation, the new current-page printing permission, and provider/backup/approval gaps. See [HANDOVER-ACCEPTANCE.md](HANDOVER-ACCEPTANCE.md) for requirement-by-requirement evidence.


## D1 — Which technology stack document is authoritative — *[Runtime choice superseded by D18; document-authority ruling still in force]*

**Context:** Three technical-stack documents exist in the client's Google Drive:
1. `technical_stack_specification.pdf` — Python 3.12/Django 5.2 LTS, PostgreSQL 18, Oracle Cloud Always-Free VM, Docker, django-allauth, Cloudflare R2, PDF.js+boto3, Razorpay, Brevo, GitHub Actions backups. Located **inside** the "Finance psu guide" project folder, alongside the invoice and workflow doc. Modified 2026-09-12 (most recent of the three).
2. "Finance PSU Platform Architecture Plan" — Node.js/Fastify, PostgreSQL 16 + PgBouncer, Valkey 8.1, Hetzner CPX32 VPS. Located outside the project folder. States total dev fee ₹24,000, which does **not** match the invoice's ₹25,000.
3. "Vasu CMA - Technical Architecture Blueprint" — Next.js 15+ on Vercel/Cloudflare Pages, Neon serverless Postgres, Drizzle ORM, Better Auth, pg-boss. Located outside the project folder. Implies recurring hosting cost (e.g. Vercel Pro), which conflicts with both other documents' ₹0-base-cost framing.

**Decision:** Use **document 1** (`technical_stack_specification.pdf`) as the sole approved stack. Confirmed directly by the client in this session.

**Rationale surfaced to the client before the decision:**
- It's the only one physically filed inside the project folder with the invoice and workflow doc.
- It's the most recently modified.
- Its ₹0 base-cost framing is internally consistent (no conflicting recurring-fee stack).
- The invoice's frontend requirement — "Bootstrap and lightweight JavaScript" — matches a server-rendered Django app far better than a Next.js/React SPA (doc 3) or an unspecified Fastify frontend (doc 2).

**Consequence:** Documents 2 and 3 are treated as rejected drafts/explorations, not requirements. Nothing from them was carried into REQUIREMENTS.md, ARCHITECTURE.md, or DATA_MODEL.md, except as this decision record and the out-of-scope note in REQUIREMENTS.md §5 (forensic watermarking, which appeared in doc 2/3-style thinking but not in doc 1 or the invoice).

## D2 — Fee discrepancy between the rejected Architecture Plan (₹24,000) and the invoice (₹25,000)

**Decision:** The invoice (`Finance_PSU_Invoice_Vasu_With_Fee_Breakdown.pdf`) is the commercial source of truth — it's the actual billing document addressed to the client, itemized, and dated most recently among the fee-bearing documents. The ₹24,000 figure in the rejected Architecture Plan doc is disregarded.

## D3 — Single active session enforced via PostgreSQL, not Redis/Valkey — *[Mechanism superseded by D20; PostgreSQL-only reasoning still in force]*

**Context:** REQ-ACC-02 requires one active login session per account. The rejected Fastify stack draft used Valkey (Redis-compatible) for this; the approved Django stack has no in-memory store at all.

**Decision:** Implement via request middleware backed by PostgreSQL (ARCHITECTURE.md §3.2), rather than introducing Redis/Valkey solely for this feature.

**Rationale:** Adding an entirely new infrastructure component (and its own container, memory budget, and failure mode) to satisfy one feature contradicts the approved stack's own stated goal — "avoiding distributed microservice complexity" and staying on a ₹0 base-cost footprint. Postgres already holds session state via Django's session framework; extending it is the smaller change.

**Update (REQUIREMENTS.md §7 item 3, client-frozen):** the client's own resolution puts the tracked session key directly on a `UserProfile` model (`active_session_key`) rather than the standalone `ActiveSession` table this decision originally proposed — same PostgreSQL-only mechanism, simpler shape. DATA_MODEL.md and ARCHITECTURE.md §3.2 now reflect `UserProfile`, not `ActiveSession`. The exact conflict-handling behavior (`session.flush()` + `logout()` + redirect to `/login/?error=session_conflict`) is also now frozen — see REQ-ACC-03. **[Route superseded by D17 below — the canonical redirect is `/accounts/login/?error=session_conflict`; the flush/logout/redirect behavior itself is unaffected and still stands.]**

## D4 — Autosave is server-synced, not client-only — *[Granularity superseded by D21]*

**Context:** The invoice says "autosave" without specifying mechanism. The rejected Next.js stack draft assumed pure client-side `localStorage` autosave with only the final submission hitting the server.

**Decision:** REQ-MOCK-04 requires periodic server-side persistence of in-progress answers (API.md `/autosave/` endpoint), not `localStorage`-only.

**Rationale:** A `localStorage`-only design loses all progress if the student switches devices/browsers or clears storage — which directly undermines the stated purpose of autosave ("preserve progress"). It's the only reading of "autosave" consistent with the feature's evident intent.

**Resolution source (out-of-folder, disclosed):** The rejected "Vasu CMA" Next.js draft (not in the approved project folder) explicitly took the opposite approach — client-only `localStorage`, synced to the server only on final submit. Having that alternative in hand, read in full, sharpens rather than weakens this decision: that approach was rejected specifically because it's the weaker design for the stated goal (progress must survive a device switch), not because the source was unclear on what "autosave" should do.

**Status:** Resolved as final default — no longer contingent on client confirmation. REQUIREMENTS.md updated to drop this from the open-questions list.

## D5 — Origin web server: Nginx + Gunicorn, Cloudflare Full (Strict) — *[Superseded by D18]*

**Context:** `technical_stack_specification.pdf` (approved, in-folder) jumps from "Cloudflare WAF/CDN" directly to the Django/Gunicorn container without naming an origin-side reverse proxy or describing the Cloudflare↔origin TLS mode.

**Decision:** Nginx + Gunicorn behind Cloudflare Full (Strict) with a Cloudflare Origin CA certificate on the VM.

**Resolution source (out-of-folder, disclosed):** The rejected "Finance PSU Platform Architecture Plan" doc (Fastify/Node stack, not in the approved project folder) independently arrived at the identical origin topology for the same 10,000-user target — its architecture diagram shows Cloudflare doing edge TLS 1.3 termination, then an explicit "NGINX HIGH-PERFORMANCE REVERSE PROXY" on the origin VM with "SSL Strict Snippets" (i.e. Cloudflare Full-Strict with an origin cert), in front of the app process. That diagram is app-framework-agnostic — it describes the edge/proxy/app layering, not anything specific to Fastify — so it transfers cleanly to the approved Django/Gunicorn stack. Two independent architecture passes landing on the same topology is enough signal to stop treating this as an open question.

**Status:** Resolved and adopted as final. ARCHITECTURE.md and DEPLOYMENT.md updated accordingly; recorded in REQUIREMENTS.md §6 (Resolved Since First Draft), removed from the §7 open-questions list.

## D6 — Django admin as the default admin/authoring interface — *[Superseded by D25]*

**Context:** REQ-MOCK-03 requires admin controls for questions/tests/content/access; REQ-WEB-05 requires a blog. No custom admin UI or CMS was specified anywhere.

**Decision:** Use Django's built-in admin site for both, rather than building a custom admin dashboard or integrating a CMS.

**Rationale:** Builds nothing beyond what's requested (CLAUDE.md "Simplicity First"), fits the 14-day window, and is standard practice for a Django app of this scope. Confirmed by direct client freeze (REQUIREMENTS.md §7 item 4) — no longer an open assumption.

## D7 — Load-test target numbers proposed as a default, then retracted

**Context:** No source document — approved or otherwise — states numeric pass/fail thresholds for the load test called for in REQ-OPS-04. Leaving this fully blank made the requirement untestable.

**Decision:** Adopt the following as a *proposed default* target, not yet client-signed-off, added to TESTING.md §3:
- Cloudflare-cached public pages (homepage, catalog, blog): p95 response < 100ms at the edge, 0% origin load.
- Authenticated dynamic requests (dashboard, session check, entitlement check): p95 < 300ms at the origin, error rate < 1%.
- Payment webhook processing: 0 dropped/timed-out webhooks under load (money-correctness takes priority over latency here).
- Overall: system remains responsive (no 5xx cascade, no DB connection-pool exhaustion) through a simulated ~90/10 split — roughly 9,000 of 10,000 simulated users on cached catalog/browsing traffic, the remainder on authenticated dashboard/PDF/mock-test actions — reflecting the actual described usage pattern (most traffic is browsing, not concurrent test-taking).

**Resolution source (out-of-folder, disclosed):** These targets are adapted from the rejected "Vasu CMA" Next.js draft's traffic-tier breakdown (its own tier-specific numbers — e.g. "<50ms edge", "<2ms indexed session lookup" — were written for a serverless/Neon stack and are not directly portable, so the numbers above are deliberately loosened/adapted for a single-VM Django/Gunicorn/Postgres deployment rather than copied). The *shape* of the analysis (most load is cache-absorbed browsing, not authenticated write traffic) is framework-agnostic and matches how the approved stack doc itself frames Cloudflare's role.

**Status: RETRACTED.** The client explicitly rejected this — instructed to "strip out all invented performance targets like the 90/10 split and Lighthouse numeric limits" and to use only the invoice's own rule instead: capacity must be verified through simulated load testing before scale launch, with no prescribed numeric target. Every reference to these target numbers (TESTING.md §3, ARCHITECTURE.md §5, DEPLOYMENT.md §8, REQUIREMENTS.md REQ-OPS-04/REQ-WEB-06/§6/§7) has been removed or rewritten to state that no numeric target is asserted, only the invoice's own verify-via-load-test language. This entry is kept, not deleted, so the reasoning that produced the (rejected) proposal and the client's correction both stay traceable. The load-test *timing* question this was originally bundled with was separately resolved — see §7 item 6 in REQUIREMENTS.md.

## D8 — 14-day delivery timeline sourced from the session prompt, not the invoice

**Context:** The invoice has no delivery date beyond "Due: Upon Handover"; the workflow doc has no dates at all. The 14-day figure came directly from the client's instruction at the start of this session.

**Decision:** Recorded as NFR-05 in REQUIREMENTS.md, tagged Confirmed (it *was* explicitly stated) but noted as sourced outside the two formal documents, with no start date given — so the window's end date remains open. (Load-testing's relationship to this window was separately settled by client freeze — REQUIREMENTS.md §7 item 6.)

## D9 — Architectural correction pass (client-mandated, this session)

**Context:** After the §7 freeze (D1–D8), the client issued eight direct corrections to close gaps and fix inaccuracies the assistant-authored defaults had introduced. All are implemented as final, not proposals.

1. **Dashboard progress tracking was unmodeled.** REQ-DASH-01 needed "course progress %" and "completed topic count" but no entity computed them. Added `UserChapterProgress` (`user`, `chapter`, `is_completed`) to DATA_MODEL.md; flips to `True` when a student's chapter signed-URL request succeeds (API.md).
2. **`DATABASE_URL`/`dj_database_url` was inconsistent with the rest of the doc set** — `.env` already listed five discrete `DB_*` variables, but the Python snippet read a `DATABASE_URL` that was never actually defined anywhere. Fixed: `DATABASES` is now built directly from `DB_NAME`/`DB_USER`/`DB_PASSWORD`/`DB_HOST`/`DB_PORT`, keeping `CONN_MAX_AGE=0` and `OPTIONS.connect_timeout=15` (DEPLOYMENT.md §3).
3. **PDF protection was incomplete.** REQ-COURSE-03 and SECURITY.md §5 covered download-blocking but not print or text-copy — both now explicit: a `beforeprint` handler blocks printing, and the PDF.js text layer's selection/copy is unbound. **[Print-blocking superseded by D15 below — printing is now intentionally permitted; this entry's text-copy and download-blocking content is unaffected and still stands.]**
4. *[Superseded by D26]* **Backup design implicitly required Postgres to be network-reachable from GitHub's runners**, which the client rejected. Redesigned: GitHub Actions SSHes into the OCI host and triggers a host-local `docker compose exec db pg_dump`, encrypted and uploaded to R2 entirely from inside the VM — port 5432 is never published. This also *shrinks* the GitHub Actions secrets surface (SSH creds only; R2/passphrase stay host-side) — see SECURITY.md §2.
5. **Nginx provisioning read as a host-level package install.** Corrected: Nginx is exclusively the `proxy` service inside `docker-compose.prod.yml`; the host installs nothing but Docker/Compose (DEPLOYMENT.md §1–2).
6. **Webhook handling had no explicit duplicate-delivery guard**, even though `Order.razorpay_payment_id` already existed as a field. Made the uniqueness explicit (unique DB constraint) and specified idempotent handler behavior: an already-`verified` `razorpay_payment_id` short-circuits to a 200 with no further writes (API.md §2, DATA_MODEL.md `Order`, SECURITY.md §4).
7. **ARCHITECTURE.md §4 previously implied all state lived on R2**, conflating object storage (PDFs) with the live database. Corrected: the Postgres volume on the OCI VM *is* the live data; R2 only holds off-host encrypted daily backup snapshots. The VM is therefore not freely disposable the way that phrasing suggested.
8. **Numeric performance targets (D7) were an assistant invention the client didn't ask for and explicitly rejected** — retracted per D7 above. The only standard now is the invoice's own language: capacity is verified via simulated load testing before scale launch, no baked-in number.

**Status:** All eight applied across REQUIREMENTS.md, ARCHITECTURE.md, DATA_MODEL.md, API.md, SECURITY.md, DEPLOYMENT.md, and TESTING.md as final (not proposals pending further confirmation) — these are direct client instructions, not assistant defaults.

## D10 — Second architectural correction pass: engineering review of D9's output

**Context:** After D9 shipped, a detailed engineering review of the resulting doc set found fourteen further issues — some outright bugs (a webhook lookup that could never succeed on a first delivery), some unmodeled requirements (course-included mock tests, "recently accessed course" had no data source), some design gaps the D9 pass left underspecified (mock-test deadline enforcement, the backup mechanism's exact shape, admin PDF upload). All fourteen are corrected as final engineering decisions, not proposals — authoritative inputs were REQUIREMENTS.md §7 / D9 itself, the three approved source documents, and engineering judgment only where those don't specify implementation detail. Rejected architecture drafts were not consulted for any of this.

1. **Razorpay webhook lookup key was wrong.** The handler claimed to look up `Order` by `razorpay_payment_id` — but that field is `NULL` until the very webhook that's supposed to set it, so the lookup could never succeed on a first delivery. This supersedes D9 item 6, which correctly identified the need for idempotency but didn't catch this. Fixed: `Order` is created (with `razorpay_order_id` already set) *before* checkout opens; the webhook verifies the signature against the **raw body** first, then looks up by `razorpay_order_id`, processes inside `transaction.atomic()` with the row `select_for_update()`-locked, and validates amount/currency against the immutable server-captured values before ever touching state. Money is now stored as `amount_paise` (integer), never `amount_inr`, removing unit ambiguity at the one place a mistake would be a money bug. See API.md §2, SECURITY.md §4, DATA_MODEL.md `Order`.
2. **`User.is_admin` contradicted "Django's built-in User model."** You can't have both a stock `User` and a custom field on it without a custom `AUTH_USER_MODEL`, which nothing required. Fixed: built-in `User`, unmodified; admin authorization is native `is_staff`/`is_superuser`/permissions. Also made explicit: `ACCOUNT_EMAIL_VERIFICATION = "mandatory"` (django-allauth) — the approved stack doc's "email confirmations" line was previously only ever tested as password-reset, not registration verification. See DATA_MODEL.md `User`, REQ-ACC-01.
3. **Course-included mock tests had no model.** The workflow doc says a purchased course unlocks "Notes / MCQs / Mock Tests," but only standalone `MockTestEnrollment` existed. Added `CourseMockTest` (course↔mock-test join) and one centralized `can_access_mock_test(user, mock_test)` helper — true via standalone enrollment *or* an active course enrollment reaching the test through this join — used by every mock-test route, never re-implemented per view. UX split (standalone → "My Mock Tests", course-included → inside the course) is flagged explicitly as an assumption, not assumed to be a client-frozen merge. New requirement REQ-MOCK-05.
4. **"Recently accessed course" had no data source.** REQ-DASH-01 needed it; nothing tracked access time. Rather than a second tracking table, extended the existing `UserChapterProgress` with `last_accessed_at`, updated on every valid chapter access (not just the first, unlike `is_completed`). "Recently accessed course" = the course of whichever row has the latest `last_accessed_at`.
5. **Mock-test autosave only checked "unsubmitted," not "before deadline."** After the timer visually expires, the old autosave rule would still have accepted answers. Fixed: `deadline = started_at + time_limit_minutes`, computed server-side at request time; every autosave/submit call checks the server's own clock against it first. Past deadline: the answer is rejected and the attempt is lazily auto-finalized on that same request — one documented path, no Celery/Redis/background worker. Submit is now explicitly idempotent (second call returns the stored score, never rescoring).
6. *[Superseded by D26]* **Backup design depended on an unversioned host script.** D9 already moved backups off a publicly-reachable Postgres and onto SSH+`docker compose exec`, but still relied on a hand-maintained `scripts/backup.sh` living on the host outside any container image. Replaced with a dedicated `backup` Compose service — the backup logic (pg_dump, OpenSSL AES-256/PBKDF2, boto3 upload, cleanup, non-zero exit on failure) lives inside that service's own image. GitHub Actions' entire job shrinks to one command: `docker compose -f docker-compose.prod.yml run --rm backup`. Postgres `5432` stays unpublished either way. See DEPLOYMENT.md §5.
7. **Brevo vs. Razorpay receipt language conflicted.** ARCHITECTURE.md's component table said Brevo sends "payment receipts," while REQUIREMENTS.md §7 item 7 says Razorpay's own receipts are used and no custom GST/invoice system is built. Reconciled without deleting either source requirement: Razorpay sends the actual payment receipt; Brevo sends only signup verification, password reset, and an optional plain purchase-confirmation notice — never called or treated as a receipt/invoice. See SECURITY.md §7, ARCHITECTURE.md §2, API.md §8.
8. *[Django Admin placement superseded by D25; key-only, no-public-URL rule still in force]* **Admin PDF upload mechanism was undefined.** `Chapter.pdf_object_key` existed, but nothing said how an admin actually gets a PDF into R2. Defined: a non-model `FileField` on the Chapter `ModelAdmin` form (not a model-level `FileField`/storage-backed field), server-side upload via `boto3` to a deterministic private object key on save — no public URL ever stored or generated. See API.md §7.
9. **R2 CORS and Cloudflare cache boundaries were never written down**, despite being load-bearing for both PDF.js (needs Range-request CORS) and student data privacy (an edge-cached dashboard/webhook response would leak across students). Documented explicitly: R2 CORS scoped to production origins, GET-only, Range-request headers allowed/exposed; a hard list of routes that must never be edge-cached, with Django sending `Cache-Control: private, no-store` on all of them. See SECURITY.md §9.
10. **Some REQUIREMENTS.md entries overstated their source.** The workflow doc uses "can contain"/"can show" (illustrative) for some course-card and dashboard fields; REQ-WEB-03 and REQ-DASH-01 had tagged the full field lists as flatly `[Confirmed]`, implying the source mandated them. Fixed the *label*, not the *content* — every field the client is retaining stays in the build; the tag now reads "[Resolved implementation baseline — client-retained during planning]" with a provenance note, rather than misattributing a firm mandate to hedged source wording.
11. **Chapter/Topic conflation was true in practice but never stated.** The invoice says "chapter/topic"; the model has only `Chapter`. No `Topic` table was added (nothing asked for a fourth level) — but the mapping is now stated explicitly in DATA_MODEL.md and REQ-COURSE-01, so no one later assumes a separate `Topic` model exists.
12. **The approved stack doc's Django 5.2 LTS maintenance note was never carried into DEPLOYMENT.md.** Added as an explicitly-labeled "Post-Handover Maintenance" section — the April 2028 patch-support horizon and the early-2028 upgrade-planning note, nothing more invented, explicitly not a 14-day-scope item or a handover blocker.
13. **The `Order.item_type`/`item_id` polymorphic design had no DB-level FK integrity**, and was flagged as needing either an explicit acknowledgment or a safer replacement. Chose the replacement: `Order.course_pricing_plan`/`Order.mock_test_pricing_plan`, both nullable FKs, with a DB `CHECK` requiring exactly one set. This one design is now used consistently everywhere `Order`'s target is discussed (DATA_MODEL.md, API.md, SECURITY.md) — the polymorphic approach is fully retired, not left as an alternate description anywhere. A consolidated constraints table now lives in DATA_MODEL.md §3. Stack stays a plain Django/Postgres monolith throughout — no Redis, Celery, microservices, or event bus were introduced by any of the above.
14. **CLAUDE.md had no Finance-PSU-specific guardrails.** Added a short project section (below this decision) capturing the load-bearing rules this whole doc set now depends on, so future work — including actual implementation — doesn't have to rediscover them from `/docs` alone.

**Status:** All fourteen applied across REQUIREMENTS.md, ARCHITECTURE.md, DATA_MODEL.md, API.md, SECURITY.md, DEPLOYMENT.md, TESTING.md, and CLAUDE.md, as final corrections — not proposals. No application code or migrations were written in this pass; DATA_MODEL.md's `Order` redesign, `CourseMockTest`, and `UserChapterProgress.last_accessed_at` are schema *descriptions*, not migrations.

## D11 — Third correction pass: independent Codex freeze audit

**Context:** An independent Codex audit of the frozen doc set (post-D10) found eight substantiated issues — one exploitable payment-verification gap, one concurrency gap in mock-test scoring, one backup design that wasn't actually executable as written, one PDF-loading design at odds with the approved 60-second URL, one privacy leak in the "recently accessed course" derivation, two provenance/wording overclaims, and a cross-reference audit that found several broken section pointers the earlier REQ-ID/D#-only grep passes didn't catch (because the tokens existed, they just pointed at the wrong place) — plus one additional engineering correction (a constraint that was being enforced at the wrong layer). This entry supersedes only the specific D10 details each item touches; it does not rewrite D10's history, and D9/D10's other content stands unchanged.

**D11.1 — Razorpay: exact event AND status, not either.** The webhook handler accepted `status == "captured"` **or** the `payment.captured` event — unsafe, since Razorpay documents that a `payment.authorized` webhook can be delivered while the payment entity's *current* status already reads `"captured"`. Fixed: both conditions required. A non-`payment.captured` event is now explicitly ignored (200, no grant, no retry provoked) before status is even inspected. See API.md §2, SECURITY.md §4, ARCHITECTURE.md §3.3, REQUIREMENTS.md REQ-PAY-02, TESTING.md (new `payment.authorized`-with-captured-status test).

**D11.2 — Mock test: every mutation locks the `Attempt` row first.** The deadline/`submitted_at` checks and the answer writes/scoring were described without a shared transaction + row lock, so two near-simultaneous requests on the same attempt weren't actually guaranteed to serialize. Fixed: `Attempt.objects.select_for_update()` inside `transaction.atomic()`, acquired before checking `submitted_at`, before computing/checking the deadline, before accepting an answer, before auto-finalizing, before scoring — for autosave *and* submit alike. No Celery/Redis/background worker; the lock is a plain Postgres row lock held for one short request. See API.md §5, ARCHITECTURE.md §3.5, DATA_MODEL.md `Attempt`, TESTING.md (three new concurrency tests).

**D11.3 — Backup/restore made actually executable.** *[SSH/Compose mechanism superseded by D26; dump-format, encryption and fail-loudly rules still in force]* Three concrete bugs: the backup command hard-coded `-h db` while `.env` specifies `DB_HOST=psu_data_engine_db` — a mismatch that would simply fail to resolve; the command never exported `PGPASSWORD`, and libpq does not read `DB_PASSWORD` on its own; and the restore path was described as "e.g. `restore.py`" — an unspecified script name, not a real interface. Fixed: the `db` service carries the Compose-network alias `psu_data_engine_db` so `DB_HOST` resolves identically for `web` and `backup`; every command reads `-h "$DB_HOST"`, never a literal `db`; `PGPASSWORD` is exported inside the ephemeral container from `DB_PASSWORD`, never exposed outside it; the backup image owns one versioned entrypoint with exactly two subcommands, `backup` and `restore <r2-object-key>`; the dump format is `pg_dump --format=custom --no-owner --no-acl` consistently, restored with matching `pg_restore` flags into a fresh/empty target by default. See DEPLOYMENT.md §2/§5, SECURITY.md §8.

**D11.4 — PDF loading redesigned around the approved 60-second expiry, not against it.** *[Loading model still in force. The "no Cloudflare Workers" and "Django mints the URL" details are superseded by D24, which allows Worker signing as the fallback.]* The prior design implied `Range` requests continuing throughout a reading session — which could break mid-read once the 60-second URL lapsed. Fixed, without extending the expiry, proxying through Django, adding Cloudflare Workers, or building URL rotation: the browser performs **one** complete GET immediately after the signed URL is issued, loads the full response into PDF.js (`getDocument({ data })`), and all further page navigation works off those in-memory bytes — no further R2 requests, so expiry can't interrupt an already-loaded document. A failed initial fetch retries once with one fresh URL. Also corrected an inaccurate claim: the short expiry limits how long a *leaked* URL is usable, it doesn't mean "the URL stops working once viewing starts" — anyone holding it can use it until it expires, same as any presigned URL. R2 CORS simplified accordingly (plain GET, not Range-specific). See API.md §3, ARCHITECTURE.md §3.4, SECURITY.md §9, TESTING.md (Range-request test replaced).

**D11.5 — "Recently accessed course" must come from currently-active access.** The derivation picked the newest `UserChapterProgress.last_accessed_at` without checking whether the underlying course `Enrollment` was still active — so an expired course could surface as "recently accessed" merely because its access history was newest. Fixed: the query now restricts to courses with a currently active (`expires_at__gt=now()`) `Enrollment`; if none qualify, the field is empty/null rather than showing stale expired access. See DATA_MODEL.md `UserChapterProgress`, API.md §3, ARCHITECTURE.md §3.4, REQUIREMENTS.md REQ-DASH-01, TESTING.md (two new tests).

**D11.6 — Provenance overclaims, corrected without changing the selected behavior.** Three instances: (a) mandatory email verification was tagged as though the approved stack doc specified "mandatory" — it only says allauth performs "email confirmations"; the mandatory/blocking mode is an engineering decision, now labeled `[Resolved implementation baseline — production security decision]` rather than misattributed; (b) the ARCHITECTURE.md diagram's Brevo box said "receipts," directly contradicting the client-frozen "Razorpay owns receipts" decision from D10 item 7 — fixed to "purchase confirm(ation), NOT a receipt"; (c) REQUIREMENTS.md described PDF protection scope as invoice-mandated "no download button only" — the invoice only mandates no-download; print/copy stripping comes from the approved stack, not the invoice — REQ-COURSE-03 and the Out-of-Scope note now split that provenance explicitly. No behavior changed in any of the three — only the claimed source of each behavior. See REQUIREMENTS.md REQ-ACC-01/REQ-COURSE-03/§5, SECURITY.md §3, ARCHITECTURE.md diagram + component table.

**D11.7 — Cross-reference audit found broken semantic pointers the REQ-ID/D# grep passes didn't catch.** Grepping for `REQ-*` and `D#` tokens only confirms the *token* resolves somewhere — it doesn't confirm the specific section number/name at the end of the pointer is correct. Found and fixed: API.md §4 and DATA_MODEL.md's `CourseMockTest` both cited "REQUIREMENTS.md §7 item 3" (which is the *Profile* item) for course-included mock tests — corrected to "DECISIONS.md D10 item 3" / REQ-MOCK-05. DATA_MODEL.md's `Chapter` pointed to "§3 'Admin PDF Upload'" — DATA_MODEL.md §3 is Database Constraints and has no such section — corrected to API.md §7. REQUIREMENTS.md §7 items 4 and 7 pointed to "API.md §5–6" and "API.md §6" respectively for Admin and Receipts — those sections are actually API.md §7 and §8 after D10's restructuring — both corrected. REQUIREMENTS.md's own header referenced a section called "Unresolved Questions," a name that no longer exists anywhere in the document (renamed across earlier passes) — corrected to point at NFR-05. ARCHITECTURE.md's component table referenced "§7 receipts note below" ambiguously, which would misread as this file's own (nonexistent) §7 — corrected to name SECURITY.md §7 explicitly. **Going forward, a REQ-ID/D#-token grep is necessary but not sufficient** — a semantic check (open the target, confirm it says what the pointer claims) is required whenever a section gets renumbered or renamed, which the D9/D10 passes' verification steps didn't do thoroughly enough.

**D11.8 — `Question`'s exactly-one-target invariant belongs at the DB layer, not application code.** The prior reasoning ("spans two FK'd tables, needs a trigger") was simply wrong for this specific invariant — `mock_test` and `chapter` are both columns on the same `Question` row, so Postgres can enforce "exactly one set" directly via a `CheckConstraint`, no trigger needed. Fixed: documented as a Django `CheckConstraint` in DATA_MODEL.md, moved out of the constraints table's "application-enforced" bucket into "DB-enforced." The genuinely cross-table invariant (`AttemptAnswer.question.mock_test == Attempt.mock_test`) correctly stays application-enforced — that one really does span two FK-related-but-different rows via a join, which a single-table `CheckConstraint` can't express. See DATA_MODEL.md `Question` and §3, TESTING.md (three new constraint tests).

**Status:** All eight applied across REQUIREMENTS.md, ARCHITECTURE.md, DATA_MODEL.md, API.md, SECURITY.md, DEPLOYMENT.md, TESTING.md, and CLAUDE.md, as final corrections — not proposals, and not a redesign of anything else in the frozen architecture. No application code, migrations, or Django scaffolding were created in this pass.

## D12 — Final documentation consistency cleanup after freeze audit

A second Codex pass on the D11 output found six documentation-only consistency defects (0 blocker, 0 high, 3 medium, 3 low) — no architecture change, no behavior change:

1. *[Command superseded by D26]* Six operational statements gave the backup command without its required `backup` subcommand (`run --rm backup` instead of `run --rm backup backup`) — standardized everywhere against the canonical two-subcommand interface fixed in D11.3.
2. Mandatory email verification was still worded in DATA_MODEL.md as if the approved stack doc specified it — corrected to match the accurate provenance already used in REQUIREMENTS.md/SECURITY.md (stack doc = allauth confirmations; *mandatory* mode = this project's own implementation baseline, D11.6).
3. Three broken section pointers survived the D11.7 audit: API.md §3 cited "DATA_MODEL.md D11.5" (D-numbers only exist in DECISIONS.md); API.md §7 had a bare "§7 item 5" with no file name; DATA_MODEL.md's preamble cited "REQUIREMENTS.md §7 item 6" (Load-Testing Schedule) to justify the no-Redis/no-Celery monolith stance, which that item never discussed — replaced with the actual provenance (DECISIONS.md D9/D10/D11).
4. The payment webhook's documented step order let `Step 2` read `status`, `amount`, and `order_id` together as "parse the payload," before the event check — behaviorally harmless, but not the same *sequence* as "read event, branch, only then read anything else." API.md, ARCHITECTURE.md, and SECURITY.md now all narrate the same explicit order: raw body → verify signature → parse JSON → read `event` only → branch → only for `payment.captured` read `status`/amount/order_id and continue. TESTING.md's tests already matched this order.
5. REQUIREMENTS.md's tag legend still defined `[Open]` as a live, blocking state pointing at §7, even though §7 has been fully frozen since the D10 pass and no `[Open]` tag was actually in use anywhere. Replaced with `[Confirmed]` / `[Resolved implementation baseline]` / `[Assumption]` and an explicit statement that no unresolved requirements remain in the frozen baseline.
6. ARCHITECTURE.md §5 was still titled "Open Architectural Questions" even though both its entries (capacity, backup restore) are operational verification tasks against an already-frozen design, not open design questions. Renamed to "Operational Verification & Go-Live Checks"; both entries reworded to state what's *defined* vs. what remains to be *measured/rehearsed*.

**Status:** All six applied across REQUIREMENTS.md, ARCHITECTURE.md, DATA_MODEL.md, API.md, SECURITY.md, DEPLOYMENT.md, and TESTING.md. D9/D10/D11 history is unchanged — this entry corrects only forward-facing wording, not the decisions themselves. No application code or migrations were created.

## D13 — django-allauth account settings, against the stock User model — *[Superseded by D19]*

**Context:** D11.6 froze `ACCOUNT_EMAIL_VERIFICATION = "mandatory"` but didn't specify the rest of allauth's account configuration — how a student actually logs in, which signup fields are required, or which allauth settings API (legacy vs. modern) applies to the pinned `django-allauth==65.1.0` in `requirements.txt`.

**Decision:**
```python
ACCOUNT_LOGIN_METHODS = {"username"}
ACCOUNT_SIGNUP_FIELDS = ["username*", "email*", "password1*", "password2*"]
ACCOUNT_EMAIL_VERIFICATION = "mandatory"
```
Stock Django `User` model throughout — no custom `AUTH_USER_MODEL`, no custom login-identifier field.

**Rationale:**
- **No email-only login invented.** No source document specifies how students authenticate — only that signup/login exist and email gets verified. `ACCOUNT_LOGIN_METHODS = {"username"}` keeps allauth's own out-of-box default rather than adding a constraint nobody asked for.
- **Email is still collected and verified** via `ACCOUNT_SIGNUP_FIELDS`'s `"email*"` (required at signup) and the unchanged `ACCOUNT_EMAIL_VERIFICATION = "mandatory"` — verification gates login regardless of which field (`username`) identifies the account.
- **Modern settings, not deprecated ones.** `ACCOUNT_LOGIN_METHODS`/`ACCOUNT_SIGNUP_FIELDS` replace the older `ACCOUNT_AUTHENTICATION_METHOD`/`ACCOUNT_EMAIL_REQUIRED`/`ACCOUNT_USERNAME_REQUIRED` trio, deprecated in allauth 0.63. The pinned `65.1.0` is well past that transition, so the modern API is what's documented — **but that version string is unverified against PyPI** (no live internet access this session); confirm it's real and still on this settings API before relying on it at implementation time.

See SECURITY.md §3 for the full settings block and field-by-field rationale, DEPLOYMENT.md §3 for the `.env`/settings snippet, DATA_MODEL.md `User` for the field list (now includes `username` explicitly, since it's the confirmed login credential).

**Status:** Applied to SECURITY.md, DEPLOYMENT.md, DATA_MODEL.md. Documentation only — no `settings.py` or other application code exists yet; this is the specification to implement against.

## D14 — Google Login added by client after the v1 freeze — *[allauth settings, Case A and callback path superseded by D19; scope/additive/verified-email rules still in force]*

**Context:** After `docs-baseline-v1` was tagged, the client explicitly approved adding Google as an additional login/signup method (REQ-ACC-04). This is a genuine post-freeze scope change, not a reinterpretation of anything already frozen — it does not touch, retract, or reopen D1–D13.

**Numbering note:** the client's own instruction for this change referred to it as "D13 — Google Login." At the time this instruction was received, **D13 was already assigned** to the immediately preceding decision (django-allauth account settings against the stock `User` model, recorded just above). Renaming/renumbering that existing D13 was not an option — "do not reinterpret or rewrite unrelated frozen decisions" forbids it, and it is a real, already-applied decision (SECURITY.md §3, DEPLOYMENT.md §3, DATA_MODEL.md `User`). This entry is therefore recorded as **D14**, the next available number, with this substitution called out explicitly here and in the final report for this task rather than silently resolved.

**Decision:**
- Google Login is added as a client-approved, **additive-only** authentication method (REQ-ACC-04). Local username/password login, signup, and password-reset (REQ-ACC-01) are unchanged and remain fully available — Google is an alternative, not a replacement.
- **Google is the only social provider added.** No GitHub, Facebook, Apple, or Microsoft OAuth is introduced.
- **Stock Django `User` model, unchanged.** No custom `AUTH_USER_MODEL` — django-allauth's own `socialaccount` framework (its `SocialAccount`/`SocialApp`/`SocialToken` tables) links a Google identity to a stock `User` row; no Finance-PSU-designed `GoogleAccount` table was created (DATA_MODEL.md `User`, new note).
- **Implementation:** `django-allauth[socialaccount]` + the Google provider (`allauth.socialaccount.providers.google`), added to `INSTALLED_APPS` — a dependency addition, not yet an actual edit to `requirements.txt` in this pass (that stays untouched per this task's explicit instruction; the pin is documented as the future install target, SECURITY.md §3).
- **Credentials are environment-only:** `GOOGLE_OAUTH_CLIENT_ID`/`GOOGLE_OAUTH_CLIENT_SECRET`, read via `SOCIALACCOUNT_PROVIDERS["google"]["APP"]` from `.env` — never hardcoded, never committed, never a duplicate DB-backed `SocialApp` row carrying production secrets (SECURITY.md §2–§3, DEPLOYMENT.md §3–§4).
- **Identity-only scopes:** `profile` + `email` only — no Gmail/Drive/Contacts/Calendar or any other Google API scope.
- **PKCE enabled** (`OAUTH_PKCE_ENABLED = True`).
- **No offline access, no token persistence:** `access_type: "online"`, `SOCIALACCOUNT_STORE_TOKENS = False` — Finance PSU never requests or stores a Google refresh/access token. This is distinct from the `SocialAccount` relationship row itself, which *is* expected to exist for a Google-authenticated identity (Case B below) — only *token* persistence is disabled.
- **Verified-email-only matching is Google-provider-scoped, not global — corrected this pass (post-D14 Codex review, MEDIUM finding 1).** `SOCIALACCOUNT_PROVIDERS["google"]["EMAIL_AUTHENTICATION"] = True` (not a project-wide `SOCIALACCOUNT_EMAIL_AUTHENTICATION = True`) + `SOCIALACCOUNT_EMAIL_AUTHENTICATION_AUTO_CONNECT = False` — a Google-verified email authenticates into the matching existing local `User` (never creating a duplicate, never leaving a new `SocialAccount` connection on that existing `User`), but only as an explicit login action, never as an implicit background link, and only for Google — no other provider is configured, so none receives this trust automatically if one is added later without a separate decision.
- **Route contract, made explicit this pass (MEDIUM finding 2):** allauth's URLs are mounted via `path("accounts/", include("allauth.urls"))`. With `SOCIALACCOUNT_LOGIN_ON_GET = False`, Google login initiation is a CSRF-protected `POST` to `/accounts/google/login/` (a form/button, not a link) — a bare `GET` does not start the OAuth handshake. The callback, `GET /accounts/google/login/callback/`, is the one URL in this doc set that is not illustrative once configured — it must match the Google Cloud Console redirect URI exactly (API.md §1, DEPLOYMENT.md §4).
- **Unverified-email guarantee, narrowed this pass (MEDIUM finding 3) — previously overstated.** The guarantee is that an unverified Google-asserted email must never authenticate or link to an **existing** Finance PSU account via email matching — the account-takeover-relevant protection. It is not a promise that no pending row can ever be created by stock allauth for an unmatched, unverified identity; `SOCIALACCOUNT_AUTO_SIGNUP` keeps its allauth default and no custom `SocialAccountAdapter` was added solely to forbid that, since it isn't the risk this control exists to close.
- **`SocialAccount` row behavior clarified this pass (LOW finding, TESTING.md):** Case A (existing local `User`, Google-verified-email match) — authenticates the existing `User`, no duplicate, and `AUTO_CONNECT = False` means no new `SocialAccount` connection row persists on it from this login. Case B (brand-new student, first Google signup) — a new stock `User` is created and a `SocialAccount` row recording the Google identity is expected as part of that signup; `SocialToken` persistence still stays disabled in both cases.
- **Single-session rule is universal:** REQ-ACC-02/03's one-active-session enforcement applies identically regardless of which method (local or Google) established the session — no Google-specific session-handling path exists.
- **Finance PSU's own Postgres database remains the system of record** for the account; Google is consulted only at the moment of sign-in to assert a verified identity, never as a store of entitlement, profile, or session state.

**Rationale:** Client-driven scope addition intended to reduce signup friction and improve account portability, without weakening anything already frozen — additive by design, fails closed on every case that actually matters for account takeover (unverified email reaching an *existing* account, provider error, invalid callback state, missing credentials), and introduces no new technology outside `django-allauth`'s own already-approved package (no new infra, no Redis/Celery/microservices, no custom adapter).

**Post-D14 correction (Codex review, this pass — 0 blocker/high, 3 medium, 3 low; documentation-only, no renumbering):** the three medium findings above (global-vs-provider-scoped email trust, the POST/route contract, and the overstated unverified-email guarantee) and three low findings (a stray "§3.7" cross-reference in ARCHITECTURE.md §3.2a corrected to "§3.6"; an abbreviated `SECRET` reference in ARCHITECTURE.md §3.6 corrected to the canonical `GOOGLE_OAUTH_CLIENT_SECRET`; TESTING.md's `SocialAccount` fixture assertions made explicit for the Case A/Case B distinction) are corrected in place, in this same D14 entry and across ARCHITECTURE.md, API.md, SECURITY.md, and TESTING.md — **not** recorded as a new D15, since Codex did not flag the D13/D14 numbering itself as a finding in this review and no unrelated frozen decision needed reopening.

**Status:** Documentation only, applied to REQUIREMENTS.md (REQ-ACC-04, REQ-WEB-07), ARCHITECTURE.md (§3.2a, §3.6, component table), API.md (§1), DATA_MODEL.md (`User` note), SECURITY.md (§2, §3, §10), DEPLOYMENT.md (§3, §4), TESTING.md (15 new integration tests + manual QA items — corrected this pass from a numbering duplicate to 14 named + 1 renumbered, no content loss), and CLAUDE.md (guardrail bullet, below). No application code, migrations, or Django scaffolding were created; `requirements.txt` and `docker-compose.yml` were **not** edited in this pass, per explicit instruction. `docs-baseline-v1` was not altered — this work is on a separate branch, uncommitted.

## D15 — PDF printing enabled by explicit client decision

**Context:** The `docs-baseline-v2` implementation baseline (REQ-COURSE-03, SECURITY.md §5, D9 item 3, D11.6) blocked printing outright — a `beforeprint` handler intercepting Ctrl+P/menu/`window.print()`, alongside the no-download-button and text-copy deterrence. After that freeze, the client explicitly changed the print policy.

**Decision:**
- **Printing is now enabled.** The PDF reader no longer intercepts or blocks the browser/OS print action in any way — no `beforeprint` handler, no canvas-blanking, no print-dialog suppression.
- **No normal Download control remains** — this part of the prior baseline is unchanged. No download button, no `<a download>`, no direct file link; the PDF is still only ever reachable through the entitlement-checked, presigned-URL flow.
- **Text-copy deterrence remains unchanged** — the PDF.js text layer stays disabled or unselectable, exactly as before. This decision touches printing only.
- **Entitlement, R2 privacy, and the presigned-URL design are entirely unchanged.** Authentication, a non-expired `Enrollment`, and a freshly minted 60-second presigned R2 URL are still required for every chapter open; R2 stays private with no public URL ever generated; Django still never proxies or streams PDF bytes itself (ARCHITECTURE.md §3.4, API.md §3).
- **Accepted limitation:** because printing is enabled, the browser/OS print dialog's own "Save as PDF" destination cannot be reliably prevented — there is no technical control in this stack (short of blocking printing entirely, which the client has explicitly declined) that distinguishes "print to paper" from "print to a PDF file." The client explicitly accepts this as a known residual limitation, not a defect to engineer around.
- **This decision supersedes conflicting print-blocking language** from D9 item 3 and D11.6, and any other prior passage describing printing as blocked or intercepted. D9's and D11's own historical reasoning is left as-is and is not rewritten — the record of what the baseline *was*, and why, stays traceable; this entry records what changed and when.

**Rationale:** Client-driven policy change, made after weighing that reliable print-blocking was never fully achievable against "Save as PDF" in the first place, and deciding the platform is better served by allowing normal printing (a legitimate study-material use case) than by maintaining an interception mechanism that only partially achieves its goal. No new technology, infrastructure, or schema change is introduced — this is a client-side viewer behavior change only.

**Status:** Documentation only, applied to REQUIREMENTS.md (REQ-COURSE-03, §2.1, §5 Out of Scope), SECURITY.md (§5, §10), TESTING.md (§1, §4, manual QA checklist), API.md (§3). DATA_MODEL.md is unchanged — no model/schema is affected. No application code, migrations, or tests were changed in this pass.

## D16 — 5–10 year maintainability objective — *[Django/Docker wording superseded by D18; intent restated in D30]*

**Context:** The client explicitly confirmed a long-term operational expectation for Finance PSU that hadn't previously been written down as its own principle: the platform should remain maintainable and operable for roughly 5–10 years, not just through the 14-day build and initial handover.

**Decision:**
- **Intended operational lifetime: 5–10 years.** This is an expectation about how the system should be built and operated, not a fixed end-of-life date.
- **Today's exact dependency/framework versions are not frozen for that period.** Supported/LTS software and routine framework/security upgrades are expected over the platform's life — this is a continuation of, not a departure from, the Django 5.2 LTS upgrade-planning note already recorded in DEPLOYMENT.md §9.
- **The simple, conventional architecture already approved is preferred, not replaced.** Django/PostgreSQL/Docker Compose, relational and migration-backed data structures, and minimal unnecessary dependencies remain the standard — favoring long-term maintainability is a reason to keep this architecture simple, not a reason to add speculative infrastructure for anticipated future scale.
- **Deployment should remain reproducible and portable.** The existing Git-and-Docker-Compose deploy process (DEPLOYMENT.md §6) and the stack's stated zero-vendor-lock-in framing (R2's S3-API compatibility, standard Postgres — NFR-03) both already serve this; nothing new is required to satisfy it.
- **Automated regression tests for critical behavior, and restore-tested encrypted backups, are what make upgrades safe.** Both already exist in this doc set (TESTING.md Tier 1, SECURITY.md §8/§10 backup-restore rehearsal) — this decision reinforces their ongoing importance rather than adding new ones.
- **No new infrastructure is introduced because of this principle.** Explicitly: no Redis, no Celery, no Kubernetes, no microservices, no React/DRF rewrite, no Dokploy/Coolify/1Panel or other management panel dependency. A management panel may be considered later as optional operational tooling, but Finance PSU must never depend on one to function (ARCHITECTURE.md §4).

**Rationale:** A long operational horizon is best served by keeping the system boring, conventional, and well-tested rather than by pre-building for scale or flexibility it doesn't yet need — consistent with this project's existing "Simplicity First" stance (CLAUDE.md) and the approved stack's own zero-vendor-lock-in framing. Recording it as an explicit principle here means future maintenance work has a stated client expectation to work against, rather than an implicit assumption.

**Status:** Documentation only, applied to REQUIREMENTS.md (NFR-07, §2.1), ARCHITECTURE.md (§4), DEPLOYMENT.md (§9). No schema change — DATA_MODEL.md's 16 models are unaffected. No application code, migrations, or tests were changed in this pass.

## D17 — Canonical displaced-session login route

**Context:** REQUIREMENTS.md REQ-ACC-03, ARCHITECTURE.md §3.2, and TESTING.md's displaced-session redirect all referenced `/login/?error=session_conflict`. That path was never accurate: allauth is mounted exclusively via `path("accounts/", include("allauth.urls"))` (API.md §1, `config/urls.py`), and this project introduces no custom authentication URL or view. The actual, and only, standard login route is `/accounts/login/`.

**Decision:**
- The canonical displaced-session redirect is `/accounts/login/?error=session_conflict`.
- This is a route-contract correction only — no separate `/login/` alias is introduced to satisfy the stale path.
- The behavioral semantics of REQ-ACC-02/REQ-ACC-03 are entirely unchanged: one `User` has exactly one active authenticated session; the newest successful login wins; the displaced session's next request still triggers `request.session.flush()` + Django `logout()`; the displaced user still lands on the login page carrying `error=session_conflict`; this applies identically to local and Google-authenticated sessions.
- This supersedes the `/login/?error=session_conflict` route text in D3's update note, and the same stale path previously in REQUIREMENTS.md REQ-ACC-03/§7 item 2, ARCHITECTURE.md §3.2, and TESTING.md. D3's own reasoning (PostgreSQL over Redis/Valkey for session tracking, and the `UserProfile.active_session_key` shape) is unaffected and not rewritten.

**Rationale:** The route was an unverified assumption carried forward from before the URLconf was frozen to allauth's single `accounts/` mount point; no code ever implemented a bare `/login/` path, and inventing one solely to match stale documentation would contradict API.md's own "no custom auth view or URL pattern is written by this project" statement. Correcting the documented route to match the frozen URLconf is the smaller, correct fix.

**Status:** Documentation only, applied to REQUIREMENTS.md (REQ-ACC-03, §7 item 2), ARCHITECTURE.md (§3.2), TESTING.md (§2 unit-test note, Google Login integration item 7, manual QA checklist). API.md required no change — it already correctly described the `accounts/` mount with no separate login route. DATA_MODEL.md is unchanged. No application code, migrations, or tests were changed in this pass — no view/middleware implementing this redirect exists yet in Phase 2's scope.

---

# Phase 9 Architecture Amendment — D18–D30 (free serverless production target)

**Context (applies to D18–D30):** OCI Always-Free capacity for the approved VM (D1, ARCHITECTURE.md §4) was unavailable. The client also changed the production requirement to *zero recurring infrastructure cost, with no routine server administration after handover*. A read-only Phase 9A assessment of `main` @ `3239d5f` returned NO-GO pending eleven client decisions (B1–B11). The client then authorized this documentation-only amendment and resolved those blockers as recorded below.

**How to read this block:**
- **D1–D17 remain as written.** They are the historical record of what the baseline *was* and why. Where a D18+ entry supersedes part of one, the superseded behavior is named explicitly here and marked in-place in the affected doc. Nothing earlier is deleted or rewritten.
- **The Django implementation on `main` (Phases 1–9) remains the functional reference implementation.** Its behavior is the parity oracle for the replacement. It stays intact until the replacement passes the Phase 9J gate (D27, TESTING.md §6).
- **Provenance.** The new production target is a direct client instruction in this session. It is **not** derived from the rejected Fastify/Node or Next.js/Vercel/Neon drafts (D1). Using a JavaScript runtime (Cloudflare Workers) or browser-side storage (IndexedDB) does not re-open either rejected draft, and nothing from them is carried in as a requirement.
- **Tags** follow REQUIREMENTS.md's legend:
  - **[Client decision]** is a direct client resolution of a Phase 9A blocker.
  - **[Resolved implementation baseline]** is an engineering detail settled here so implementation is testable. A later decision can revise it without re-opening the client decision above it.
  - **[Open]** is explicitly not decided, and fails closed until it is.

## D18 — Production runtime architecture [Client decision]

**Decision:** The approved production target is:

| Layer | Service |
|---|---|
| Domain registrar | Spaceship (nameservers delegated to Cloudflare) |
| Edge | Cloudflare DNS, CDN, WAF and TLS (Free) |
| Frontend | Cloudflare Pages (Free): static HTML, Bootstrap and lightweight vanilla JS (REQ-WEB-06 unchanged: no heavy SPA framework) |
| Identity and data | Supabase (Free): Supabase Auth, PostgreSQL, Row Level Security (RLS), PostgREST/RPC |
| Trusted server boundary | Cloudflare Workers (Free), **only** for operations that must hold a secret or are security-sensitive (D18.2) |
| Object storage | Cloudflare R2: private buckets for PDFs, previous papers, practice/static payloads, archival attempt detail where appropriate, and backups |
| Transactional email | Brevo SMTP, configured as Supabase Auth's custom SMTP |
| Payments | Razorpay (unchanged provider) |
| Scheduled automation | GitHub Actions (backups, deploys), with least-privilege, client-owned secrets (D26) |

**D18.1 — Excluded.**
- No VPS, no OCI, no self-hosted production runtime.
- No Docker Compose production stack, no Nginx/Gunicorn origin, no SSH-based operations.
- Still excluded from D1/D10/D16: Redis/Valkey, Celery, queues/event buses, microservices, Kubernetes, and any server-management panel.
- Supabase Realtime is **not** a dependency for any core function.

**D18.2 — What runs where.**
- **Cloudflare Pages (static):** public pages and page shells, pre-built at deploy time. Public catalog content is generated at build time from published rows and served statically: home, courses, course details and pricing, mock-test listing and details, blog. Browsing never calls Supabase.
- **Supabase** (browser → PostgREST/RPC, under RLS):
  - every ordinary authenticated read;
  - every authoritative state change that needs no third-party secret (dashboard and library data, session claim, mock start/checkpoint/submit, progress).

  Security-sensitive state changes run as `SECURITY DEFINER` functions in a non-exposed schema, called through narrow exposed wrappers.
- **Cloudflare Workers:**
  - Razorpay order creation (holds `RAZORPAY_KEY_SECRET`);
  - the Razorpay webhook (holds `RAZORPAY_WEBHOOK_SECRET`);
  - R2 URL signing, if D24's spike selects the Worker.

  Ordinary page and data reads must **not** go through a Worker.
- **R2:** bytes only (D22), delivered directly from R2 to the browser after authorization.

**D18.3 — Deployment mechanism.** This supersedes REQUIREMENTS.md §7 item 1 and DEPLOYMENT.md §6's manual SSH + `git pull` + `docker compose` procedure. With no host to SSH into, deployment uses versioned CI workflows:
- Pages and Workers deploy automatically from `main`.
- Supabase SQL migrations are applied by a CI job that requires manual approval (a protected environment).
- Database changes are still never push-to-deployed without human approval.

This supersedes a client-frozen item. That is done under the client's explicit authorization of this amendment and D30's no-server-administration requirement.

**D18.4 — Payment conflict audit persistence [Resolved implementation baseline].** Free-tier logs are short-lived. A conflicting-payment anomaly (API.md §2) is therefore recorded in a server-only `payment_anomalies` table, instead of an application log line. This serves existing REQ-PAY-02 behavior. It is not a new feature.

**D18.5 — Stack guardrail wording.** CLAUDE.md's approved-stack list is updated to this target. The Django/Docker/OCI stack remains approved only as:
- the functional reference implementation, until Phase 9J;
- migration-time, operator-only tooling, where D25/D29 allow it.

It is never a production runtime.

**Supersedes:**
- D1's *runtime* choice. D1's *document-authority* ruling stands: which requirements documents are authoritative, and that the rejected drafts stay rejected.
- D5 (Nginx/Gunicorn origin), entirely.
- D16's "Django/PostgreSQL/Docker Compose remain the standard" sentence. D16's maintainability intent is re-stated in D30.
- ARCHITECTURE.md §1–§4, and DEPLOYMENT.md §1–§2 and §6.

## D19 — Authentication [Client decision]

**Decision:**
- **Email is the login identifier.** Supabase Auth email + password replaces username login.
  - The `username` value is kept as a **profile/display identity only**: unique, collected at signup, never used to authenticate.
  - This supersedes D13's `ACCOUNT_LOGIN_METHODS = {"username"}`.
- **Mandatory email verification stays** (REQ-ACC-01, D11.6).
  - Supabase "Confirm email" is enabled; an unconfirmed account cannot obtain a session.
  - Password reset uses Supabase's recovery flow.
  - Local email/password login, signup and password reset remain fully available alongside Google. REQ-ACC-04's additive rule is unchanged.
- **Google OAuth** uses Supabase's Google provider, with identity-only scopes (`openid`, `email`, `profile`) and PKCE.
  - No Google access or refresh token is persisted by Finance PSU.
  - Google remains the only social provider.
- **Callback change.** This explicitly supersedes the callback contract in D14, API.md §1 and DEPLOYMENT.md §4.
  - The Google Cloud Console authorized redirect URI becomes Supabase's callback: `https://<supabase-project-ref>.supabase.co/auth/v1/callback`.
  - `https://financepsu.guide/accounts/google/login/callback/` is no longer used.
  - The site's own post-login landing URL is configured in Supabase's redirect allow-list. Only production and staging origins are allowed.
  - Google's consent screen shows the `supabase.co` domain. A custom Supabase auth domain is a paid add-on, excluded by D27's cost rule.
- **Identity linking.**
  - Automatic linking is allowed **only where Supabase itself treats a verified email as the same identity**.
  - An unverified provider email must never authenticate into, or link to, an existing account. This account-takeover guarantee is carried over unchanged from D14.
  - D14 Case A's "no permanent `SocialAccount` connection is left" cannot be reproduced on Supabase, which records a linked identity row. That difference is accepted and superseded.
- **Stock identity model.** `auth.users` (Supabase-managed) replaces Django's stock `User`. There is no custom identity table other than the `profiles` row (DATA_MODEL.md §4).
- **Credentials.** The Google client secret is configured only in the Supabase dashboard. It is never in the repo and never in browser code (SECURITY.md §2).

**Supersedes:** D13 (login method), and D14's allauth-specific settings, its Case A connection rule and its callback path. D14's scope, additive-only, verified-email-only and single-session-universality rules are **not** superseded.

## D20 — Single active session [Client decision; mechanism = Resolved implementation baseline]

**Decision:** Newest login wins, with unchanged semantics (REQ-ACC-02/03, D17 route). This is enforced by the application, because Supabase's built-in single-session setting is a paid feature.

**Mechanism:**
1. `profiles.active_session_id` (uuid) holds the current authoritative session.
2. After any successful login (email or Google), the client calls `claim_session()`, a `SECURITY DEFINER` function.
   - It locks the caller's `profiles` row and sets `active_session_id` to the JWT's `session_id` claim.
   - The claim succeeds **only if** the claiming session was created at or after the currently active session (checked against Supabase's session record).
   - A displaced session can therefore never re-claim control. Only a genuinely newer login can.
3. The client then revokes other sessions' refresh tokens (`signOut({ scope: 'others' })`) as defense in depth. Enforcement does **not** depend on this step.
4. Every protected read and write is gated by `app.is_current_session()`.
   - It compares `auth.jwt()->>'session_id'` with `profiles.active_session_id`.
   - It is checked inside RLS policies on every protected table, and at the start of every protected RPC.
   - Worker endpoints perform the same check through the database.
5. A stale session therefore loses access to protected Finance PSU data **on its next protected request**, even while its access token has not yet expired.
   - Page-level RPCs raise a dedicated error code (`PSU01`, "session_conflict").
   - On that error, the client clears its local session and redirects to `/accounts/login/?error=session_conflict`. That is the D17 route, served as a static page.
   - A client modified to skip the claim gains nothing, because RLS only admits the claimed session.
6. The access-token lifetime is shortened (target: 15 minutes). This limits the exposure window of a token that has not been claimed. It is not the enforcement mechanism.

**Verification requirement:** reading Supabase's session record from a `SECURITY DEFINER` function must be proven in the 9B schema slice. If it cannot be done safely, the fallback is a server-side trigger on session creation. Either way, the semantics above are the contract.

**Supersedes:** D3's Django-session/middleware mechanism, and the `UserProfile.active_session_key` field shape (renamed `active_session_id`, uuid). D3's "no Redis, PostgreSQL-only" reasoning stands.

## D21 — Mock-test autosave [Client decision]

**Decision:**
- Every answer change is persisted **immediately** to IndexedDB in the browser, keyed by user and attempt.
- A **complete answer snapshot** is sent to the server by `checkpoint_attempt`:
  - periodically, target every **120 seconds**;
  - on page-lifecycle opportunities where reliable (visibility becomes hidden, `pagehide`), using `fetch` with `keepalive`;
  - shortly before the deadline (target: 15 seconds before).
- **Final submission is server-authoritative.** `submit_attempt` carries the final snapshot. The server then:
  - locks the attempt row first (D11.2 discipline, unchanged);
  - if the attempt is already submitted, returns the stored result and never re-scores;
  - if the server clock is before the deadline, merges the snapshot and then scores in the database;
  - if the server clock is at or after the deadline, ignores the snapshot and scores only answers persisted before the deadline.
- **Checkpoints follow the same lock-first order.** They carry a monotonically increasing sequence number, and an older sequence can never overwrite a newer snapshot.
- **Never trusted from the browser:** score, deadline, remaining time, question-to-test membership, entitlement.
- **Accepted limitation (documented):** cross-device or crashed-device recovery may lag by up to one autosave interval. Answers are not scored if they were not yet checkpointed when a device was lost, or were still unsynced when an offline device reached the deadline.

**Resolved implementation baseline:**
- Server-side answers are stored as one compact snapshot per attempt, not one row per question.
- Question membership is validated on every write inside the locked function. This preserves the `AttemptAnswer` invariant (DATA_MODEL.md).
- The exact column layout is fixed by the 9B migration and its tests.

**Supersedes:** D4's per-answer server autosave, and REQUIREMENTS.md REQ-MOCK-04's "periodic server persistence" granularity. D4's rationale (progress must survive a device switch) is honored up to one interval. REQ-MOCK-04's deadline and idempotency rules are not superseded.

## D22 — Content delivery [Client decision]

**Decision:** Bulk, read-heavy content avoids Supabase egress where practical.
- **Private R2 holds:**
  - chapter PDFs;
  - previous papers (D29);
  - practice payloads (D23);
  - large immutable mock-test payloads, where safe: question text and options only, never answer keys;
  - archival attempt-detail objects, only if database-size pressure requires them (D28);
  - backups (D26).
- **Supabase holds** compact relational metadata and all authoritative transactional state: accounts, profiles, catalog metadata, entitlements, orders, attempts and scores, progress.
- **No file bytes are ever stored in Postgres.**
- **Public catalog content** is served from static Pages output built at deploy time. Publishing a content change triggers a rebuild. *[Amended by D22.1 (2026-09-30): live database-backed catalogue with a short edge cache; no rebuild.]*

### D22.1 — Live public catalogue with a short edge cache [Client decision, 2026-09-30; mechanism = Resolved implementation baseline]

**Amends:** the last D22 bullet ("static Pages output built at deploy time; publishing triggers a rebuild"). The owner CMS (D25.1) must make publishing and unpublishing visible **without a deployment or developer action**.

**Decision:**
- The public, non-personalised catalogue (published courses/packages with their price plans and content outline, published mock tests, published blog posts) is read **live from Postgres** and may be cached briefly.
- Publishing or unpublishing becomes visible **automatically**, by cache expiry. There is no rebuild, purge or other manual step.
- Authenticated or personalised responses (the owner CMS, "My Courses", readable-resource lists, PDF bytes) stay `Cache-Control: private, no-store`.
- Checkout never trusts cached or browser price data. Razorpay order creation always reads the current authoritative server-side price record (REQ-PAY-02, REQ-CMS-07).

**Implementation (resolved baseline):**
- `GET /api/courses` (course catalogue) and `GET /api/catalog` (library resource listing), each a Pages Function (`psu_worker`, one published-only `SECURITY DEFINER` read), answer with `Cache-Control: public, max-age=30, s-maxage=60` and is stored in the Cloudflare edge cache through the Workers Cache API (`caches.default`), keyed by URL. A cached copy is served without touching Postgres.
- **Invalidation is time-based only:** an edge copy lives at most 60 s and a browser copy at most 30 s, so a publish or unpublish is visible to everyone within **about 90 s** at worst. The owner's own CMS views read live (`no-store`), so the owner sees the change at once.
- Course thumbnails are served by `GET /api/thumbs/<object id>` with `Cache-Control: public, max-age=31536000, immutable`. A new image always gets a new object id, and therefore a new URL, so no purge is ever needed. Only the thumbnail of a **published** course is served.
- Postgres load from anonymous catalogue traffic is bounded to about one query per edge location per minute, whatever the traffic volume.
- **Limit (to verify):** the Workers Cache API only takes effect on a custom domain. On `*.pages.dev` (`cms-dev`) it may be a no-op. Responses stay correct, just uncached. Each response carries `x-psu-cache: hit|miss` so staging (custom domain) can show the hit rate.
- **Residual (Public resources):** a Public-policy PDF opens without signing in, so an anonymous PDF request costs one database lookup (it cannot be answered from the cookie alone, unlike the R1 rule for signed-in routes). It is bounded by the per-IP Cloudflare rate rule (P-1).
- **Relation to D18.2 ("Workers never for ordinary reads"):** this one public, non-personalised, edge-cached endpoint is the approved exception. It exists so that Postgres is not hit per page view. Every other ordinary read keeps D18.2.

## D23 — Practice security [Client decision]

**Decision:** A chapter's practice payload (untimed Practice MCQs, REQ-COURSE-05) **may** include correct answers and explanations inside an entitled, private, short-lived R2 payload.

This is allowed because it does not weaken the practical security model beyond current behavior. The existing `practice_check` endpoint already returns `correct_option` and `explanation` for any submitted option. Any entitled student can therefore already harvest the full key with one request per question.

Immediate green/red feedback (REQ §7 item 8) then happens client-side.

**Formal mock-test answer keys remain server-side only.** They must never appear in:
- any downloadable client payload;
- any R2 object readable by students;
- any RPC response for an unfinished attempt;
- any static asset.

Scoring happens only in the database.

**Supersedes:** API.md §6's "correct answers withheld", for **practice** payloads only.

## D24 — PDF authorization [Client decision]

**Decision:**
- **The R2 buckets remain private.** There is no public bucket, no public custom domain on a content bucket, and no permanent or public premium-PDF URL anywhere.
- **Every open of a chapter PDF or previous paper requires an authorization step.**
  - The user must be authenticated, on the current session (D20), and entitled.
  - That step issues a short-lived presigned GET (target: 60 seconds, the D11.4 value).
  - The browser performs one complete GET and renders from memory. The D11.4 loading model is unchanged.
- **The signing location is not frozen.** The candidates are:
  - (a) signing inside Postgres, with a narrowly scoped, read-only R2 credential in Supabase Vault;
  - (b) signing in a Worker.

  A dedicated implementation spike in the 9F PDF-delivery slice must compare them for secret exposure, request cost against the shared Workers daily quota, and failure behavior.
  - **Worker signing is the accepted fallback.**
  - "Sign inside Postgres" must not be adopted until the spike proves it safe.

**Supersedes:** API.md §3's Django endpoint shape. D11.4's loading model and D15's print policy are unchanged.

## D25 — Admin and content operations [Client decision; final approach decided 2026-09-30 — see D25.1]

**Decision:**
- **Production must require no routine server administration** (D30).
- **Normal client tasks must be available through a supported admin/content workflow.** These tasks are:
  - course, book and chapter CRUD, and PDF upload;
  - question entry;
  - mock tests and their course links;
  - blog;
  - publishing;
  - viewing and adjusting a student's access;
  - previous-paper metadata and publishing.
- **During migration, Django Admin may remain as an operator-only local tool.** It runs on an operator workstation, connects to Supabase with a dedicated least-privilege content role, and uploads PDFs to R2 server-side. It is never a production runtime.
- **It cannot be the final client dependency**, unless it is explicitly documented and accepted as a client-operable, supported workflow.
- **The final admin approach must be defined, decided and recorded before handover.** It is a handover gate (DEPLOYMENT.md §7), not a blocker for starting implementation.

**Supersedes:** D6 and REQUIREMENTS.md §7 item 4's "Django Admin Dashboard" as the production admin interface.

**Not superseded:** §7 item 5 (manual MCQ entry, no bulk importer). D29's importer is a one-off migration and provenance tool for previous-paper files, not a question-bank importer.

### D25.1 — Final admin approach: client-operable owner CMS [2026-09-30; release-blocking]

**Source:** relayed on 2026-09-30 by the project lead as a client-confirmed requirement from a client call transcript. The transcript is not stored in this repo.

**Decision:**
- The D25 "final admin approach" is an **in-app owner CMS**, used in a browser, specified as REQUIREMENTS.md §3.9, **REQ-CMS-01…10**. The existing owner CMS on `build/owner-cms-dev` (migrations 0003/0004, `/admin/`) is its starting point, not its completion.
- The owner must be able to run the content business **without developer help, SQL, Git, a shell, the R2 console or manual database edits**. That covers courses and packages, the content hierarchy, document resources, ongoing previous-paper uploads, practice MCQs, mock tests, pricing, the blog, student lookup and access adjustments.
- REQUIREMENTS.md §5's "content authoring tooling beyond basic admin CRUD" exclusion **does not exclude this workflow**. Bulk/AI question import stays excluded unless separately approved.
- **Completion gate:** the browser acceptance journey (REQ-CMS-10) must pass on hosted `cms-dev`, and again at production acceptance. APIs or database functions existing on their own are not completion.
- **Release-blocking:** it comes before production handover (DEPLOYMENT.md §10.5).

**Priority order** (as instructed on 2026-09-30):
1. The owner CMS, functional on `cms-dev` (REQ-CMS-10 passes).
2. The mock-test engine.
3. Razorpay test-mode end-to-end.
4. The approved D32.
5. Fixing and running the k6 stages.
6. Production Cloudflare/R2/DB/secrets/alerts.
7. Production acceptance and security checks.
8. The approved 5,000-active-user capacity validation, before scale launch.

D32 approval and planning continue in parallel, but they do not delay the CMS work.

**Guarantees carried in unchanged:**
- private R2 with no permanent or public file URL (D11.4, D22, D24);
- metadata and object keys only in Postgres;
- formal mock keys server-side only (D23);
- the server-authoritative price, with the browser amount never trusted (REQ-PAY-02, D11.1);
- the single-session nonce on every protected call (D20/D31.2);
- CMS tables in the non-exposed `cms` schema with RLS on and no direct grants, reached only through pinned-`search_path` `SECURITY DEFINER` functions that re-check the owner and the current session;
- D29 provenance and no invented paper metadata;
- no destructive deletion of attempt detail (D28).

**Resolved implementation baselines** (engineering choices, labeled per the guardrails; the client may change them):
- **Hierarchy:** subjects are linked to courses (many-to-many, ordered), keeping the CL-09 "link, not copy" reuse rule.
- **Safe delete:** archive (hidden and restorable) for anything ever published or linked. Hard delete only for a never-published, unlinked draft, which also removes its private object.
- **Replace:** a replacement file gets a new server-generated key; the previous object is kept, never overwritten, and reported like D29 superseded objects.
- **Upload types:** PDF for resources; JPEG, PNG or WebP for thumbnails. Types are checked by content signature. Size limits are configured server-side and checked both before and after parsing.
- **Manual access grants:** a distinct entitlement source (`owner-grant`), with validity, reason and the acting owner recorded in the audit log. Never derived from a browser payment signal.
- **Owner provisioning:** the client's owner status is granted once at environment setup. It is a setup step, not routine work.
- **Rights and editorial attestation** (current CMS publish rule): kept as an owner-performed step inside the CMS publish flow. The client may choose to simplify it.

**Still open (client):**
- ~~A1: mock-test rule values and semantics.~~ Resolved by D25.2 item 4: per-test owner data.
- ~~A4: previous-paper access tier.~~ Resolved by D25.2 item 3: per-resource Public / Signed-in / Entitled, default Unpublished + Entitled.
- A5: real content and names.

**Resolved by this decision:**
- A2 behavior: practice keeps the existing immediate feedback, with correct/incorrect plus the explanation, and the source is manual CMS entry.
- A3 as a blocker: prices are owner-entered data now, not developer constants. Real prices are still the client's to enter.

**Supersedes:** D25's "final approach = Open", and the REQUIREMENTS.md §5 CMS exclusion.

### D25.2 — Owner CMS resolved decisions [Client decisions, 2026-09-30]

**Source:** the project lead's instruction of 2026-09-30, relaying client decisions.

1. **File replacement of a published resource:**
   1. the owner uploads the replacement;
   2. the server validates it completely (signature, type, size);
   3. the owner re-confirms the content-rights statement;
   4. it is stored under a **new, collision-safe, immutable object key** (never the old key);
   5. **only after** the object is stored, one database transaction switches the resource to the new key and records the rights re-confirmation.
   - The resource may stay published throughout.
   - If validation, upload or the database switch fails, the published resource is unchanged, and a new object left behind by a failed switch is deleted.
   - The currently good object is **never overwritten or deleted** by a replacement. Every previous object is kept as a version, for rollback and archive, until a client-confirmed retention policy says otherwise (same rule as D28/D29).
2. **Pricing (REQ-CMS-07):** no client price is hard-coded. The owner creates and edits, in the CMS:
   - the course/package price plans (validity with a price for each);
   - the standalone mock-test price plans;
   - each plan's sale status;
   - the product's publish status.

   Razorpay reads these server-side records only.
3. **Previous-paper and resource access (removes A4 as a development blocker):** each resource, previous papers included, has an owner-editable access policy:
   - **Public**: anyone, without signing in;
   - **Signed-in**: any signed-in student;
   - **Entitled**: students with active access to a course that contains the resource.

   A new upload defaults to **Unpublished + Entitled**. Nothing becomes visible until the owner publishes it, and nothing becomes broader than Entitled unless the owner chooses so explicitly.
4. **Mock-test configuration (A1 is now owner data, not a build blocker):** there is no single hard-coded marking scheme. Each mock test stores and validates:
   - its question membership and count;
   - its duration;
   - marks for a correct answer;
   - the negative marks deducted for a wrong answer;
   - the marks for an unanswered question;
   - the allowed attempts;
   - when results become visible;
   - when solutions and explanations become visible.

   Scoring is server-authoritative (D21, D23). Formal mock answer keys never reach an unfinished attempt or any practice payload. Mock questions are therefore kept separate from practice questions, whose answers may be delivered (D23).
5. **Development migrations 0008–0011:** approved for `phase9-development` **only**, with `cms-dev` redeployed slice by slice. Before each migration:
   - confirm the development target;
   - take and verify a backup or rollback point;
   - run the migration tests;
   - apply;
   - verify the invariants;
   - rehearse the rollback where the plan requires it;
   - then redeploy.

   **Not** approved for production.

## D26 — Backups [Client decision]

**Decision:** No SSH-based backup workflow.

**Nightly GitHub Actions job:**
1. `pg_dump --format=custom --no-owner --no-acl` of the Supabase database through the Supabase connection pooler, using a **read-only** export role.
2. AES-256/PBKDF2 encryption (same parameters as D11.3).
3. Upload to a **dedicated R2 backup bucket**, using an R2 API token scoped to write to that bucket only.
4. Removal of plaintext files, and a non-zero exit on any failure.

**Secrets and scope:**
- Credentials are least-privilege and **client-owned**. They live in the client's GitHub organization's secrets and are created in the client's own accounts.
- They are never used by the application runtime.
- They can never write to content buckets or modify the database.

**Also covered:**
- A weekly copy of R2 content objects (chapter PDFs, previous papers) to the backup bucket. Keys are immutable or deterministic, so only new objects are copied.
- The nightly job keeps the database active, which avoids free-tier inactivity pausing.

**Restore testing:**
- A restore rehearsal is required before handover, then **monthly**. The latest backup is decrypted and restored into an isolated target: a second free Supabase project, or a disposable local Postgres.
- The rehearsal must verify table row counts, a sample entitlement and attempt query, and that the restored data is readable.
- A failed rehearsal is an incident.
- The backup client's `pg_dump` major version must be ≥ the Supabase server's.

**Supersedes:** D9 item 4, D10 item 6, D11.3's `backup` Compose service invoked over SSH, D12 item 1, and SECURITY.md §2's "GitHub holds only SSH credentials". The D11.3 dump-format, encryption and fail-loudly rules carry forward.

## D27 — Capacity and the free-tier constraint [Client decision]

**Decision:** For the new architecture, the capacity target is re-stated as:

> "4,000–5,000 concurrently-online users is the production target. Capacity is accepted only after production-like load testing. Zero recurring infrastructure cost is required while usage stays within current free-tier quotas. If quotas or provider pricing change, the client chooses whether to reduce usage, change architecture, or pay the provider."

- **This is a target, not a guarantee.** Nothing in `/docs` claims 5,000 simultaneous dynamic writes. "Concurrently online" means a mix of static browsing, PDF reading from memory and periodic checkpoints. It does not mean 5,000 parallel database writes.
- **No numeric latency or error-rate threshold is invented.** D7's retraction stands. The load test *measures* capacity against the target, and reports the quota headroom it implies.
- **Provider quota figures in `/docs` are indicative.**
  - They must be re-verified against each provider's current published pricing and limits during the production-integration slice (9I), and again at the 9J gate.
  - The Phase 9A assessment estimated that Supabase Free egress and database-size limits are the binding constraints at this target. D22's offloading exists to address that. The 9J load test must confirm or refute it.

**Supersedes:** NFR-01, and REQUIREMENTS.md §2/§2.1's 10,000-user target, **for this architecture**. The historical target stays visible, marked superseded. REQ-OPS-04's principle is unchanged: capacity is verified by load test before scale launch.

## D28 — Database retention [Client decision]

**Decision:** **No destructive 30-day (or any) deletion of attempt detail is approved.**
- Postgres keeps a compact attempt summary: timing, `submitted_at`, score, total questions, and the compact answer snapshot (D21).
- **If** database-size pressure requires it, finalized attempt detail may be **archived** to a private R2 object.
  - The summary row stays in Postgres.
  - The archive is verifiable against it.
  - The archive is included in backups (D26).
- **Destructive deletion** of attempt detail from every copy requires an explicit retention policy, **confirmed by the client first**. Until then, no deletion job exists.

## D29 — Previous Papers [Client decision; access tier = Open]

**Source:** Google Drive folder `1oqTwXJkogmD1SEoXQlE1lj0hQ_QN52TX`. Drive is an **import source only, never a production serving path**.

**Known inventory (client-verified):**
- 128 PDFs, about 564.6 MB total.
- Filenames cover Paper 1–128. Paper 30 is absent.
- Paper 90 is duplicated, as `Paper 90.pdf` and `Paper 90_NLC.pdf`.
- Several files are named `*-watermark.pdf`.

This inventory is **not independently verified** by the engineering team: the Drive connector could not authenticate during the Phase 9A assessment. The importer's first read-only dry-run is the independent verification.

**Decision:**
- **Storage:**
  - Source bytes are preserved exactly. Watermarks are never modified or stripped.
  - Production bytes go to **private R2**, under `previous-papers/`.
  - Supabase stores **metadata only**. No PDF bytes are ever stored in Postgres.
  - Delivery is direct from R2 after the D24 authorization step, into the D11.4/D15 viewer (no Download control, printing allowed).
- **Provenance:** the Google Drive file ID and original filename are stored for every file.
- **Numbering:**
  - Duplicate paper numbers are supported: there is no uniqueness on paper number.
  - Missing numbers are valid and never block import.
  - No metadata that isn't present in the source is invented: no year, exam, organization, subject or page count. `NLC` is kept as a raw filename suffix and is not expanded.
- **Listing:** lightweight and pagination-ready (keyset on `paper_number NULLS LAST, id`). Its access policy is defined **separately** from file-byte delivery.
- **Import:**
  - Idempotent and safe to rerun.
  - A **dry-run** mode performs zero writes.
  - Each file is verified before and after upload: Drive size, Drive MD5, PDF header and SHA-256.
  - A failure on one file never corrupts or aborts the rest.
  - Every run produces a **reconciliation report** covering:
    - Drive file count and bytes;
    - R2 object count and bytes;
    - Supabase metadata count and bytes;
    - failures;
    - duplicates (same number, same content, same filename);
    - missing-number observations;
    - unparseable names;
    - superseded and orphan objects.

**Resolved implementation baselines** (conservative; they invent nothing):
- **Object key:** `previous-papers/v1/<drive_file_id>/<sha256>.pdf`. This is deterministic, collision-safe and never overwritten. A changed source yields a new key, and the old object is reported, not deleted.
- **Write order:** the metadata row is written only after the R2 object is verified, so no row can reference a missing object.
- **Display defaults:**
  - `display_title` defaults to the original filename without `.pdf`.
  - `is_published` defaults to **false**.
  - The importer never overwrites later admin edits to either.
- **Importer placement:** operator-run tooling, outside the production runtime. It reads Drive with a **read-only** Drive credential (a service account shared on the folder) that is environment-only and client-owned.
- **Production import** happens only in the production-integration slice (9I), after a passing staging reconciliation, and with explicit approval.

**[Open — client decision required] Access tier.** This decides who may list and open previous papers. The options are:
- public;
- any verified student with a current session;
- students with an active course or mock-test entitlement;
- a separately purchasable product (this would require pricing, an order-target change and a new decision).

**Until it is decided, the access policy is fail-closed:** no student can list or open papers. This gates only exposing papers to students. It does not block the schema, the importer, or any other slice.

## D30 — No-maintenance handover [Client decision]

**Decision:**
- **The client owns every production account:** Spaceship, Cloudflare (Pages, Workers, R2, DNS/WAF), Supabase, Razorpay, Brevo, Google Cloud (OAuth, Drive import credential) and GitHub.
- **No Linux, SSH, Docker or Postgres server administration is required after handover.** The platform is managed services plus versioned CI.
- **Developer intervention is not part of normal operations.**
- **Exceptional events, not routine maintenance:** provider changes (pricing, quotas, API deprecations), security incidents, future features and quota overruns. Each is handled under D27's client-chooses rule, or by a new decision.
- **D16's intent is carried forward:** a 5–10 year lifetime, supported/LTS dependencies, regression tests for critical behavior, migration-backed schema changes, and restore-tested backups. Its Django/Docker-specific wording is superseded by D18.
- **Handover prerequisites:**
  - a client-operable admin workflow (D25);
  - a quota and usage dashboard, or an alert path, that the client can read without developer help;
  - documented runbooks for the exceptional events above;
  - a passed restore rehearsal (D26).

**Supersedes:** REQUIREMENTS.md REQ-OPS-05's VM/SSH-oriented handover contents, and DEPLOYMENT.md §7–§9's OCI-specific steps. REQ-OPS-05's intent stands: independent ownership and portable standard technology.

NFR-03 portability is re-stated:
- the Postgres schema and data stay standard and exportable;
- R2 stays S3-compatible;
- Cloudflare Workers and Supabase Auth are accepted managed-service dependencies.

## D18–D30 cross-reference: superseded earlier content

| Earlier item | Status | Superseded by |
|---|---|---|
| D1 runtime choice (OCI VM + Django runtime) | Superseded; document-authority ruling stands | D18 |
| D3 mechanism (middleware + `active_session_key`) | Superseded; PostgreSQL-only reasoning stands | D20 |
| D4 per-answer server autosave | Superseded in granularity | D21 |
| D5 Nginx/Gunicorn/Full-Strict origin | Superseded (Cloudflare TLS to Pages/Workers/Supabase) | D18 |
| D6 Django Admin as production admin | Superseded | D25, D25.1 (owner CMS) |
| D9.4, D10.6, D11.3, D12.1 SSH/Compose backup | Superseded; format/encryption rules stand | D26 |
| D11.4 Django presign endpoint | Endpoint superseded; loading model stands | D24 |
| D13 username login | Superseded | D19 |
| D14 allauth settings, Case A, callback path | Partly superseded; scope/additive/verified-email rules stand | D19 |
| D16 Django/Docker standard wording | Superseded; intent restated | D18, D30 |
| D2, D7, D8, D10 (other items), D11.1/.2/.5/.6/.7/.8, D12 (other items), D15, D17 | **Unchanged and in force** | — |

## D31 — Neon replaces Supabase as the identity and data provider [Client decision, 2026-09-26; mechanisms = Resolved implementation baseline]

**Context:** The Phase 9A assessment found Supabase Free insufficient for this project. The client created a Neon project (AWS `ap-southeast-1`) with a `production` branch and a `phase9-development` branch. It is set up with Neon Auth (managed Better Auth), mandatory email verification by link, Google OAuth with client-owned credentials, and Brevo as custom SMTP. The client approved this replacement on 2026-09-26, together with a same-origin auth proxy.

**Unchanged (still the contract):** every requirement and guarantee in D18–D30. That covers:
- serverless only; Workers only for secret-bearing or security-sensitive work (D18);
- email as login identifier, username display-only, mandatory verification, Google additive-only, and no unverified provider email reaching an existing account (D19);
- newest login wins, enforced on the next protected request, via the D17 route (D20);
- lock-first attempts and server-side scoring (D21, D23);
- private R2 with a 60-second presigned GET and the D11.4 loading model (D22, D24);
- D25–D30 in full;
- REQ-PAY-02, D11.1 and D11.2 atomicity and idempotency.

**Substitutions.** Wherever D18–D30-derived text in `/docs` names a Supabase mechanism, read it as follows:

| D18–D30 text | Read as (D31) |
|---|---|
| Supabase Auth, `auth.users` | Neon Auth; users live in the Neon-managed `neon_auth` schema, per branch |
| Supabase PostgREST/RPC under RLS | Neon Data API (PostgREST-compatible, per branch), role `authenticated`, identity from `auth.user_id()`. **"Grant public schema access" stays off**; grants are explicit per object. |
| Google callback `https://<ref>.supabase.co/auth/v1/callback` | `<NEON_AUTH_BASE_URL>/callback/google`, registered per branch in Google Cloud Console |
| Supabase redirect allow-list | Neon Auth **trusted domains**, per branch: exact origins only; no wildcard in production |
| Supabase custom SMTP | Brevo SMTP configured in Neon Auth (Console only) |
| Supabase Vault / sign in Postgres (D24 option a) | Not available; **Worker signing** (D24 option b, already the accepted fallback) |
| Supabase connection pooler (D26) | Neon pooled/direct connection strings; `pg_dump` uses the direct string with a read-only role |
| Supabase inactivity pause / keep-alive (D26) | No keep-alive duty is assumed; Neon's current inactivity behavior must be re-verified in 9I (D27 rule) |
| Supabase Free quotas (D27) | Neon Free quotas; indicative only, re-verified at 9I and 9J |

**D31.1 — Same-origin auth proxy [Client decision].**
- Neon Auth's session cookie is cross-site when called directly (`SameSite=None` on a `neon.tech` host). Browsers that block third-party cookies would therefore break login.
- All auth traffic goes through a Pages Function at `/api/auth/*`. It mirrors `@neondatabase/auth`'s own server proxy (`handleAuthRequest` / `handleAuthResponse`):
  - it forwards only the allow-listed request headers, the request `Origin`, and `__Secure-neon-auth.*` cookies;
  - it forwards only the allow-listed response headers, including `set-auth-jwt`;
  - it re-issues cookies first-party, as `Secure; SameSite=Lax` with no `Domain`.
- The proxy holds no secret. It is a security-sensitive boundary, which is permitted under D18.2.
- Only an explicit allow-list of Better Auth paths is proxied.
- Google sign-in completes on the site's own origin through the SDK's `neon_auth_session_verifier` exchange.

**D31.2 — Single active session mechanism (replaces D20 steps 2 and 4; D20 semantics unchanged).**
- Neon Auth JWTs carry no session-id claim, so `auth.jwt()->>'session_id'` is unavailable. Instead:
  1. After any login, the browser calls the Worker endpoint `POST /api/session/claim`.
  2. The Worker reads the caller's `__Secure-neon-auth.session_token` cookie and resolves it to its `neon_auth.session` row, through a server-only function under a least-privilege role.
  3. It issues a new random `profiles.active_session_nonce` **only if** that session is the user's newest unexpired session. A displaced session therefore cannot re-claim; only a genuinely newer login can.
- Every protected RLS policy and protected RPC requires the request header `x-psu-session` to equal `profiles.active_session_nonce`. It is read from PostgREST's `request.headers`, together with `auth.user_id()`.
- A stale nonce receives `session_conflict` and lands on `/accounts/login/?error=session_conflict` (D17).
- **Verification requirement:** reading `neon_auth.session` from the server-only function must be proven on `phase9-development` in the 9B slice. If Neon changes that schema, the claim fails closed.

**D31.3 — Credentials.**
- Workers never use the database owner. They use a dedicated role that may only `EXECUTE` named server-only functions.
- The owner connection string is used only for operator-run migrations.
- Brevo SMTP credentials and the Google client secret live only in Neon Console.

**Supersedes:** every Supabase-specific mechanism in D18–D30 and in `/docs` sections derived from them, as listed above. Supabase is no longer part of the approved stack.

**Not superseded:** D1's rejection of the Next.js/Vercel/Neon draft. Neon is adopted here as a direct client decision for D18's identity/data layer. Nothing from that draft (Next.js, Vercel, its schema or its flows) is carried in.

## D32 — Per-account authentication limiter [Client decision, approved 2026-09-30]

**Specification:** `tasks/reviews/D32-security-spec-rev4.md` (revision 4, with amendments A1–A3), approved for implementation on 2026-09-30. Revision 3 (`D32-security-spec-rev3.md`) is kept unchanged as historical evidence.

| # | Decision | Approved |
|---|---|---|
| D32-1 | Proxy Worker plus the five granted server-only functions (rev 4 §6); HMAC keys; 16-shard exact cap with full-shard recovery; fixed overflow state; no new services | **Approved** |
| D32-2 | A limiter database error or timeout on a covered action | **Fail closed, 503** (Google sign-in unaffected) |
| D32-3 | Limits and the §7 state machine: 5 forwarded attempts per 15 min per account and per trusted device; cool-down 60 → 120 → 240 → 480 → 900 s with one recovery attempt after each; strikes decay after 24 h; e-mail 3 per hour and 10 per day per recipient; global 250 plus a 50 reset-only reserve (Brevo Free); exactly 1,000,000 stored rows; overflow 20 per 10 s per shard | **Approved as specified** |
| D32-4 | Response when capped | **429 with an accurate `Retry-After`** (sign-in ≤ 900 s; e-mail exact and unclamped) |
| D32-5 | Trusted device (epoch looked up by the account key; success clears that device's budget) and verified reset (epoch upsert; device rows expire naturally), with the documented residuals (§9 D32-5 (a) and (b)) | **Approved** |
| D32-6 | Turnstile | **Deferred** |

**Clarification C1 (client, 2026-10-04; not a redesign):** the trusted-device cookie is issued only after **both** an upstream 2xx sign-in **and** a successful `/api/session/claim`. The sign-in request calls `d32_success` exactly once and sets only a short-lived, MAC-bound, HttpOnly handoff cookie (`__Host-psu-tdh`, 120 s). The claim, only on success, consumes that handoff and issues `__Host-psu-td` with the original epoch. The claim never calls a `d32_*` function. Claim failure, or a missing, expired, replayed or mismatched handoff, issues no cookie. Google sign-in never yields one. Details: spec §1B.

**Scope:** development and testing only (migration **0012** — reserved; 0011 went to D33, see its numbering note — `phase9-development`, `cms-dev`). Production deployment is separately gated. The P-3 page parser is widened for D32's longer e-mail waits. The proxy's 0–3600 s validation of `Retry-After` headers **relayed from Neon Auth** is unchanged.

## D33 — Automatic entitlement renewal after a new verified purchase [Client decision, 2026-10-02; mechanisms = Resolved implementation choices]

**Client requirement (final release directive, 2026-10-02):** a successful renewal purchase extends access automatically, with no owner action. This is **not** recurring auto-debit: no Razorpay Subscriptions or mandates.

| # | Rule | Where |
|---|---|---|
| D33-1 | A renewal is an ordinary order paid through the same verified `payment.captured` + `status == "captured"` webhook (D11.1). Failed, authorized-only, mismatched or unverified payments renew nothing. | 0010 webhook, unchanged |
| D33-2 | New expiry = **max(current end, verification time) + purchased validity**. Expired, revoked or no entitlement → active from verification time. | `cms_grant_payment` (0010) |
| D33-3 | A permanent (no end date) entitlement is never replaced by finite access, and is not sold again (`ALREADY_ENTITLED`). | 0011 `cms_create_order` |
| D33-4 | An active **finite** course or standalone-mock entitlement may be bought again before it ends. A mock the student can already take through an active course is not sold again. *[Resolved implementation choice: selling it would charge for nothing.]* | 0011 `cms_create_order` |
| D33-5 | Price and validity are the owner's current plan values at order creation (REQ-CMS-07). | 0010, unchanged |
| D33-6 | A duplicate delivery extends exactly once (order row lock + guarded transition). Parallel renewals serialise on the entitlement row and each extends from where the last ended. | 0011 `cms_payment_captured` |
| D33-7 | The audit row for each grant keeps `previousState` (none/active/expired/revoked/permanent), `oldExpiresAt`, `newExpiresAt`, `validityDays`, Razorpay order and payment. | 0011 |
| D33-8 | Students see "Access until <date>" in My Courses and a **Renew** button on the course page when their access has an end date. | site, commit 0a5fdd9 |
| D33-9 | The standalone mock page offers **Renew** only for the student's own active **finite** standalone entitlement while an on-sale plan exists; never for permanent or course-included access; an expired one shows its end date and the ordinary Buy path; no plan on sale → no purchase control. The server reports this through two keys added to `mock_test_detail` — `accessSource` (`course` \| `standalone` \| `none`; `course` wins) and `accessExpiresAt` (own unrevoked entitlement's end; null when permanent, revoked, absent or course) — with no ids. Signature, security, `search_path` and grants unchanged; `cms_create_order` still decides. | 0013 `mock_test_detail`; site |

**Numbering note:** migration **0011** is this renewal slice. **0012 stays reserved** for the D32 limiter migration (not yet written); D32's approved behaviour is unchanged. The D33-9 mock-page metadata is migration **0013** (`0013_mock_access_metadata.sql`), so 0012 is never reused or renumbered.

## D34 — Mock tests: the client supplies the content, the platform supplies the engine [Client confirmation, 2026-10-05; mechanisms = Resolved implementation choices]

**Client confirmation (verbatim):** "questions, papers and mock test content we will only give, but we need that mock test implementation."

| # | Rule | Where |
|---|---|---|
| D34-1 | The **client** supplies questions, options, correct answers, explanations (where provided), papers and mock-test question sets. The platform **never** invents, generates or auto-corrects exam content; no AI-generated questions without separate approval. | owner CMS, import |
| D34-2 | The platform supplies the complete mock-test engine already built under D21/D23/D25.2/D33: per-test rules, course inclusion and standalone price plans, publish/unpublish, server-authoritative start/checkpoint/submit/deadline, scoring with negative and unanswered marks, result and solution visibility, attempt history and limits, answer keys server-side only. | 0009, 0010, 0013; `learn.js`; owner Mock tests tab |
| D34-3 | **Bulk ingestion** *[Resolved implementation choice]*: the owner imports a CSV (one question per row: question, 2–6 options, correct A–F, explanation) into a practice chapter or an unlocked mock test from the owner page. A dry run reports accepted / rejected (with reasons) / already-present counts before anything is written; every row passes the same rules as the one-question form and is re-validated by the server; exact repeats are skipped (re-import is idempotent); practice questions arrive unpublished and a mock stays unpublished until the owner publishes it. No SQL, Git or developer access is needed. | `public/admin/question-import.js`, `ui/question-import.js` |
| D34-4 | **No automatic mock assembly.** No approved requirement exists for it (REQUIREMENTS: the owner assembles mock tests), and it is not built. If the client later asks for it, it may only draw from client-supplied, approved questions by fixed rules, persist the final set, and never change a started attempt. | — |
| D34-5 | **Open (client decision):** mock questions carry no subject/chapter/topic field (practice questions map to a chapter). A supplied topic column is reported as "ignored, not stored". Storing it needs a migration and is not done without approval. | — |

**Acceptance:** coverage per clause in `tasks/evidence/mock-requirement-2026-10-05/coverage.md`; the hosted re-run with client-supplied content is pending the cms-dev deployment (P4 blockers).

## D35 — Phone number: link + verify after sign-up, then phone OTP sign-in [Client decision, 2026-10-05; mechanisms = Resolved implementation choices]

**Client decision (2026-10-05):** "use email/Google signup first, then link and verify a phone number using a proper SMS provider. Do not build insecure custom OTP." Phone auth is a **release blocker until hosted verification passes**.

| # | Rule | Where |
|---|---|---|
| D35-1 | Sign-up stays e-mail/password or Google (D14/D19, unchanged). A signed-in student links a phone number by OTP (`phone-number/send-otp` + `phone-number/verify` with `updatePhoneNumber: true`); afterwards they may sign in with phone + OTP. Neon Auth's Phone Number plugin is the only OTP generator/verifier (6 digits, expiry 60–600 s, 3 wrong codes invalidate); **no custom OTP code**, no second identity store. | Neon Auth plugin; `/api/auth/*` proxy |
| D35-2 | Delivery: Neon Auth's `send.otp` webhook (`delivery_preference: "sms"`) → our Pages Function `/api/auth-webhooks/neon` → the client's SMS provider through a provider adapter (DLT sender + approved template; no OTP in logs). | `lib/neon-webhook.js`, `lib/sms.js` |
| D35-3 | The webhook is accepted only with a valid **Ed25519 detached-JWS signature** (key from `<NEON_AUTH_BASE_URL>/.well-known/jwks.json`, by `kid`) and a timestamp at most 5 minutes old; anything else → 401, nothing sent. | `lib/neon-webhook.js` |
| D35-4 | Anti-abuse: a **sign-in** OTP is sent only to a number already linked to an account (Neon fires `send.otp` for unknown numbers too); unknown numbers get the same 2xx and no SMS (no enumeration, no SMS to strangers). Per-number and global daily SMS caps are enforced before forwarding, in the D32 style (fail closed). `send.otp` with `delivery_preference` other than `"sms"` is refused (this site uses no e-mail OTP). | proxy + webhook |
| D35-5 | **Open (client):** SMS provider account, DLT entity/sender/template registration, per-number and daily SMS budget values. Until these exist, phone auth cannot pass hosted verification and production stays blocked. | — |

## D36 — Public product structure and CMS announcements [Client decision, 2026-10-08; mechanisms = Resolved implementation choices]

**Client decision (2026-10-08):** restructure the public site around the client's commercial presentation (financecareer.in used as an information-architecture reference only — no text, images, branding or layout copied), add a CMS-managed announcement / exam-update strip, show real CMS values on course, mock-test, practice and blog cards, and let the owner manage all of it from `/admin/`. Migration 0015 approved as drafted (`tasks/proposals/0015_announcements_public_metadata.sql`).

| # | Rule | Where |
|---|---|---|
| D36-1 | `cms.announcements` (title, kind ∈ exam_update / course / mock_test / result / important / general, short message, optional link = site path or `https://` URL, priority 0–100, starts_at, optional expires_at, draft/published, version). Owner CRUD + publish/unpublish/schedule through owner functions; delete only if never published. Public: at most 5 published announcements inside their window, highest priority first. Homepage strip above the header; rotates if several; hidden if none; no pop-up. | migration 0015; `/api/announcements`; `/api/admin/announcements*`; admin "Announcements" |
| D36-2 | Optional owner-entered metadata, `NULL` = not configured = not shown: `price_plans.original_price_paise` and `mock_price_plans.original_price_paise` (must exceed the price; the discount shown is computed from the two), `mock_tests.exam_pattern`, `mock_tests.highlights`, `blog_posts.category`. | migration 0015 |
| D36-3 | Cards and detail pages show **real values only**: counts are computed from published rows (study PDFs, practice questions, linked published mocks); a course or mock without an active plan shows "Pricing to be announced" and offers no checkout. Nothing is invented: no prices, counts, sections, test series or exam facts. | public catalog functions; `learn.js` |
| D36-4 | Out of scope for RC6: practice progress (practice records no attempts by design — no server-side, device-only or estimated progress), mock-test series/sections. | — |
| D36-5 | Previous Papers stay fail-closed (client exception, compliance row 18): the public site shows a presentation shell only — no metadata, no listing of papers, no bytes; owner metadata management unchanged. | homepage; `/admin/` |
| D36-6 | Google: login shows "Continue with Google", signup shows "Sign up with Google" — the same production Neon Auth Google provider and flow (D14/D19); local e-mail/password stays on both pages. | `accounts/login`, `accounts/signup` |
| D36-7 | **RC6.2 (client decisions 1a/2a/3a, 2026-10-08).** The 28 AAI files (client ZIP `AAI_Topics_1_30…`, Topics 3–30, Topic 4 has two) are **chapter-wise MCQ e-books**, not Previous Papers: stored as `MCQ_PDF` ("Chapter-wise MCQ e-book", now a current owner upload type), reclassified from `STUDY_PDF` by a guarded, audited data script; the importer uses `MCQ_PDF` directly. Chapter "Topic 4" → "Topic 4 — Auditing + Overheads"; Topics 1, 2, 10 stay "Topic n — Not specified". Public catalogue counts per category from **published rows only** (migration 0016: `mcqPdfs`, `notesPdfs` = STUDY/SUMMARY/MIND_MAP, `previousPapers`; `studyPdfs` unchanged); drafts are never counted or named. Course pages separate chapter-wise MCQs / study materials & notes / mock tests / previous papers and show only categories with data. The homepage no longer shows the "130+ Previous Papers" artwork (a quantity production data does not back); its original stays in `design/client-assets`. Previous Papers stay a separate, fail-closed category (D36-5); none come from this ZIP. No price, validity, eligibility, exam year or quantity is invented. | 0016, `scripts/reclassify_aai_mcq.py`, `learn.js`, `index.html` |

## D37 — Final release scope correction and closing directive [Client decision, 2026-10-08]

| # | Rule | Where |
|---|---|---|
| D37-1 | **Client content scope.** The only client content package is `AAI_Topics_1_30_Beautiful_Clean_With_WhatsApp - Copy.zip` (seed content: AAI Finance Course Bundle, 30 topics, 28 MCQ PDFs, all `MCQ_PDF`, all draft/private, Topic 4 = Auditing + Overheads — D36-7). All future content (MCQ e-books, notes/study material, previous papers, mock tests, questions, blog posts, announcements, pricing plans) is owner-managed through the CMS. The absence of a Previous Papers, notes or mock dataset is **not** a release blocker. | `tasks/FINAL_GREEN_BOARD.md` |
| D37-2 | **Previous Papers.** Supersedes the "ENGINEERING GAP" of compliance row 18: the D29 Drive importer is operator tooling for a dataset the client did not supply, so it is not built. Acceptance is the owner CMS path (REQ-CMS-04): upload `PAPER_PDF` with the name only (number, organisation, exam, year/date optional and blank unless the owner enters them), draft by default, Entitled by default, private R2 key, link to course, publish/unpublish, public counts from published rows only (0016). D36-5 stands: no public listing, metadata or bytes beyond the access policy. | `public/admin/ui/papers.js`; `test/cms-owner-api.test.js`; `test_0008`, `test_0016` |
| D37-3 | **Razorpay Standard Checkout callback.** Adds `POST /api/checkout/verify-payment` (signature check of the success callback, grants nothing) and a browser `payment.failed` handler. D11.1 is unchanged: only the verified `payment.captured` webhook with `status == "captured"` grants access. | `lib/checkout.js`, `functions/api/checkout/verify-payment.js`, `learn.js`, API.md §10.2 |
| D37-4 | **Phone sign-in (D35)** is a provider-optional feature: built, hidden and fail-closed until the client activates MSG91 + DLT. Not a release blocker. | `b4d169d` |

## D38 — Owner analytics, reviews, feedback and optional demographics [Client decision, 2026-10-10; mechanisms = Resolved implementation choices]

Implements REQ-ANALYTICS-01. Analytics, not surveillance: first-party, aggregate, least data.

| # | Rule | Where |
|---|---|---|
| D38-1 | **First-party only.** No third-party analytics, advertising or tag scripts; nothing is sent to an external network. Owner sees aggregates only; no individual browsing history is stored or exposed. | `static/js/analytics.js`, 0017 |
| D38-2 | **Opt-in consent.** No usage event is sent before the visitor chooses "Accept analytics" in a small non-blocking banner; "Continue without analytics" records nothing. The choice is kept in the visitor's browser and can be changed any time ("Analytics preferences" in the footer). Login, study access, purchases and content never depend on it. | banner, footer |
| D38-3 | **Collection switch.** Event collection is OFF until the revised privacy wording is approved and live: server `ANALYTICS_COLLECTION` (Worker var) and public `PUBLIC_ANALYTICS_COLLECTION` (config.js) must both be `on`; production stays `off` until then. Off → the collect endpoint refuses (`404 COLLECTION_OFF`) and no banner is shown. Existing-data metrics work regardless. The same activation also gates the student forms (D38-13). | `wrangler.toml`, `build-config.mjs` |
| D38-4 | **What is collected.** Allow-listed events only: `page_view`, `course_view`, `blog_view`, `resource_open`, `practice_start` (mock starts/completions and checkout starts are read from `cms.mock_attempts` / `cms.orders`, never duplicated). Properties: normalised path (no query except a blog slug), optional content id, device class (mobile/tablet/desktop from viewport width), referrer category (direct/internal/search/social/other), signed-in yes/no. Any other name or property is refused. | `lib/analytics.mjs`, 0017 |
| D38-5 | **No identity from the device.** A random pseudonymous session id (rotated every 30 days) lives in the browser; the server stores only its SHA-256 per day. No fingerprinting, no raw IP address stored for analytics, no IP-derived location. Active-user counts use a once-a-day server-verified mark (D20 session) holding only (day, user). | 0017 |
| D38-6 | **Bounded writes.** One batched beacon per page; daily counter upserts instead of a row per action; per-session daily cap (500 events) and a global daily cap (300,000 events), beyond which events are dropped. | 0017 |
| D38-7 | **Retention.** Pseudonymous session-days and active-user marks: 90 days. Daily aggregate counters: 24 months. Pruned automatically on the first event of each day (tested). Reviews and feedback are kept as customer content until the owner deletes them or the account is deleted. | 0017 |
| D38-8 | **Reviews.** Signed-in, email-verified students; one review per course (editing resubmits it for moderation); rating 1–5, optional text ≤ 2000 characters; public only after the owner publishes it. Eligibility is one function (`app_private.review_eligible`) so purchaser-only can be added later. | 0017 |
| D38-9 | **Feedback.** Signed-in students only; categories COURSE, CONTENT, MOCK_TEST, PAYMENT, WEBSITE, SUPPORT, OTHER; message ≤ 2000 characters; at most 5 per hour and 20 per day per account; status NEW → REVIEWED → RESOLVED, owner-only, audited. | 0017 |
| D38-10 | **Optional demographics.** `age_bracket`, `employment_status`, `exam_interest` on the student's own profile, self-reported only, "Prefer not to say" always available, never required, never inferred, no date of birth. Owner sees distributions only; any bucket with fewer than 5 people is suppressed; empty → "No data yet". | 0017, dashboard |
| D38-11 | **Owner-only reporting.** Every analytics/moderation API uses the existing owner authorization (anonymous 401, student 403, owner 200) and SECURITY DEFINER functions with `cms_actor`; bounded date ranges (≤ 366 days). | `lib/cms/http.mjs` |
| D38-12 | **Privacy policy.** The client-supplied policy is not edited by engineering. A proposed addition is drafted for client approval (`tasks/proposals/privacy-policy-analytics-addition.md`); it is published, and the policy test updated, only once the client approves the wording. | proposal |
| D38-13 | **Student collection gate (safe-mode release, 2026-10-10).** Until activation the optional About-you answers (D38-10), course reviews (D38-8) and feedback (D38-9) are neither asked for nor accepted: the dashboard and course page hide those forms unless `PUBLIC_ANALYTICS_COLLECTION` is `on`, and migration 0018 revokes EXECUTE on `set_my_demographics`, `submit_review` and `submit_feedback` from `authenticated`, so the database refuses them (42501) even for a hand-made Data API call. Reads of a student's own answers, published reviews, owner reporting and moderation stay available. Activation re-grants exactly those three (`db/activation/d38_collection_on.sql`; development: `neon_dev.py d38-collection-on`; production: shipped as its own migration in the activation release, after the approved policy is live). | 0018, `pages.js`, `learn.js` |

## D41 — AAI Model Question Sets: canonical layout and the Model Set Questions page [Owner decision, 2026-10-14; mechanisms = Resolved implementation choices]

Supersedes the AAI chapter layout of D36-7 and D37-1 ("Topic 4 — Auditing + Overheads", "Topic n — Not specified"); everything else in D36-7/D37-1 stands. Number reserved after D39 (`feature/release-b-owner-insights`) and D40 (`release/rc8-client-meeting`).

| # | Rule | Where |
|---|---|---|
| D41-1 | **Same 28 files, no re-upload.** The client's "Ready for Integration" package (2026-10-14) carries the same 28 PDFs, byte for byte (SHA-256 and file name), as the D37-1 package already stored in private R2, plus the same artwork. The existing 28 private objects are reused; the package's own object paths are not created (they would duplicate them). Source bytes are never rewritten. | `content-imports/` (untracked, never committed) |
| D41-2 | **Canonical layout.** Subject "Model Question Sets" (renamed from "AAI Topics 1–30") under the existing "AAI Finance Course Bundle"; one chapter per supplied file, ordered by topic; Topic 4 keeps **both** PDFs as two chapters, "Topic 4 — Auditing" and "Topic 4 — Overheads"; Topics 1, 2 and 10 have no supplied PDF, so their placeholder chapters are archived (not deleted) and nothing is shown as available for them until authentic files are supplied. Applied by a guarded, dry-run-by-default owner-API script with a typed confirmation; cms-dev first, production only on the owner's explicit approval. | `scripts/restructure_aai_mqs.py`, `import_aai_topics.py`, `verify_aai_dev.py` |
| D41-3 | **Publication.** The 28 resources stay `MCQ_PDF`, access "entitled", private R2. Publishing uses the existing owner publish endpoint with the owner's rights attestation; the licence basis (`--license-kind`) and the rights-record reference are chosen and supplied by the owner, never inferred by engineering. | `restructure_aai_mqs.py --publish` |
| D41-4 | **Model Set Questions page.** New static page `/courses/aai-junior-executive/model-question-sets/` and a "Model Set Questions" nav entry. It lists the published "Model Question Sets" `MCQ_PDF` rows from the public catalogue (published metadata only, never keys) in owner chapter order; topics without a published set are named "Not yet available", never linked. Artwork: the supplied `3_PSU Finance Model Question Sets.png` through the existing responsive image pipeline (the 2.2 MB original is not deployed). | `public/courses/aai-junior-executive/model-question-sets/`, `pages.js`, `partials/header.html` |
| D41-5 | **No new access path.** "View Questions" opens the existing in-page reader (D11.4: one authorized GET, PDF.js from memory, no download control), which authorizes every open server-side. No change to payment, authentication, single-session, entitlement policy, RLS or the API. | `/library/read/` |

## D42 — Homepage four-module structure; Model Question Sets as an exam-based module [Client correction, 2026-10-14; mechanisms = Resolved implementation choices]

Supersedes the navigation part of D41-4 (the top-level "Model Set Questions" link); D41-1…3 and D41-5 stand.

| # | Rule | Where |
|---|---|---|
| D42-1 | **Homepage.** The hero banner and its calls to action are unchanged; the next content section is "Everything You Need for PSU Finance Exams" with exactly four modules in this order: Study Materials (`/library/`), Previous Papers (`/library/#previous-papers`, the existing published `PAPER_PDF` list), Model Question Sets (`/model-question-sets/`), Mock Tests. Mock Tests is a non-link "Coming Soon" card; no mock inventory is shown on the homepage. Popular courses, the homepage Mock tests cards, Practice modules and the duplicate Previous-papers teaser are no longer homepage sections — presentation only: courses, mock tests, practice questions, their pages, APIs, CMS tabs, purchases and the Mock Tests navigation are unchanged. Previous Papers has no approved artwork (the "130+" poster stays withdrawn, RC6.2), so its card uses a plain brand panel; the AAI bundle poster is no longer delivered (original kept in `design/client-assets`). | `public/index.html`, `learn.js` (`home`), `site.css`, `optimize_client_images.py` |
| D42-2 | **No top-level nav entry.** The "Model Set Questions" header link (D41-4) is removed; the header is again exactly the RC7 header. The module is reached from its homepage card and from internal links (folder page ↔ exam page breadcrumb). | `partials/header.html`, `scripts/build-pages.mjs` (RC7 versions) |
| D42-3 | **Hierarchy: Model Question Sets → Examination → question-set PDFs.** A separate learning-resource module — not a mock test (no timed attempt, no answer data), not Previous Papers. `/model-question-sets/` shows one folder per examination; AAI Junior Executive (D41) is the first and opens the existing `/courses/aai-junior-executive/model-question-sets/` page (28 sets, both Topic 4 sets, Topics 1/2/10 named as not yet available), unchanged reader and access checks. | `public/model-question-sets/`, `pages.js` |
| D42-4 | **Later examinations without a new schema.** An examination folder is an existing CMS subject: "Model Question Sets" (AAI, D41) or "Model Question Sets — <Exam name>" for any later exam. The owner creates that subject in the CMS, links it to the course that grants access, adds "Topic N — Title" chapters, uploads each PDF as a Chapter-wise MCQ e-book (`MCQ_PDF`, access Entitled) and publishes it with the rights attestation; the folder appears on `/model-question-sets/` once it has a published set and lists them at `/model-question-sets/?subject=<id>`. No placeholder or empty exam folders are created. No migration: subjects, chapters, resources, course links and the public catalogue already carry everything needed. | `pages.js` |
| D42-5 | **Naming (open).** The supplied AAI PDFs' covers and the AAI course poster say "AAI Manager Finance"; the client brief and the 2026-10-14 package manifest say "AAI Junior Executive". Labels follow the brief until the client confirms; content identifiers, storage keys and PDF bytes are never changed for a label. | report |

## D43 — No print or download in the document reader; final homepage modules [Client policy change, 2026-10-15; mechanisms = Resolved implementation choices]

**Supersedes D15's print permission** (and the P5 print layout built for it). D15's history, and the earlier print-blocking record it superseded, stay as written. Also supersedes the D42-1 module list; D42-2…5 stand.

| # | Rule | Where |
|---|---|---|
| D43-1 | **One reader policy: view only.** The only student-facing document viewer is the in-page PDF.js reader (`/library/read/`, used by Study Materials, Previous Papers, Model Question Sets and the owner's `?preview=1`). It offers no Print and no Download control: the Print button, its `window.print()` handler and the P5 print-to-one-sheet CSS are removed; there was and is no download control, `<a download>`, blob/object URL or browser PDF viewer. Page navigation, zoom and fullscreen are unchanged. | `library/read/index.html`, `reader.js`, `site.css` |
| D43-2 | **Best-effort print deterrence on the reader only.** The print stylesheet leaves the rendered page and controls out of any printout (only "Printing is not available for study material." prints); Ctrl/⌘+P and Ctrl/⌘+S are refused while the reader is open; the canvas context menu ("Save image as…") is refused. Other pages print normally; every other key (Tab, arrows, shortcuts) is untouched. | `reader.js`, `site.css` |
| D43-3 | **Delivery unchanged.** One authorized GET through the Worker (`/api/assets/<id>/pdf`, login + current session nonce + entitlement) into memory; private R2; no public, permanent or presigned URL ever reaches the browser. | D11.4, D22, D24 |
| D43-4 | **Limitations (stated, not engineered around).** A web page cannot stop screenshots, screen recording, OS-level or browser-menu printing of what is on screen in every browser, developer-tools inspection, or extraction of the bytes the browser necessarily receives. This is deterrence, not DRM. | SECURITY.md §5 |
| D43-5 | **Homepage modules, in order:** 130+ Previous Papers (Coming Soon), Study Material (Coming Soon), Model Question Sets (Available → `/model-question-sets/`), Mock Tests (Coming Soon), each with its client artwork through the existing optimizer (WebP 480/960/1440 + JPEG 960, each < 300 KB). Coming Soon cards are not links. "130+ Previous Papers" is the client's label for an upcoming collection, not a published count — it appears only on that Coming Soon card (the RC6.2 withdrawal of that artwork is superseded for this use only). Underlying products, purchases, pages, mock-test engine, CMS and the top navigation are unchanged. | `public/index.html`, `optimize_client_images.py` |
| D43-6 | **Model Question Sets browsing is text-only.** The folder page and the AAI topic page carry no promotional image; breadcrumb Home → Model Question Sets → exam. The artwork remains on the homepage card. | `model-question-sets/`, `courses/aai-junior-executive/model-question-sets/` |

## D44 — Owner student directory and read-only student details [Client request, 2026-10-15; mechanisms = Resolved implementation choices]

Extends REQ-CMS-08 (owner Students tab). Read-only for student data; access changes stay the existing audited grant / change / revoke actions.

| # | Rule | Where |
|---|---|---|
| D44-1 | **Directory.** Server-side filtered and paginated (25 a page, newest first): All students, Verified students, New registrations today; optional search (2–254 characters) by name, e-mail or phone. "Verified" and "today" are exactly the Analytics tiles' definitions (0017: e-mail verified and not an owner; registered on the current India Standard Time day), and those two tiles open the Students tab with that filter. | migration 0019 `cms_student_list`, `students.js`, `analytics.js` |
| D44-2 | **Read-only student record ("View details").** From existing sources of truth only: `neon_auth.user` (name, e-mail, e-mail verification, registration, suspension), `public.profiles` (username; last sign-in = newest claimed session, D20), course and standalone mock-test access (same records as the access tools), orders (product, amount, status, dates). Anything not recorded is shown as "Not provided" / "Not recorded" — never inferred. Course progress is not recorded (no progress table exists). | 0019 `cms_student_detail` |
| D44-3 | **Phone.** No phone number is recorded today: Neon Auth's phone-number plugin (D35) is not enabled on development, so `neon_auth.user` has no phone column; the record says "Not recorded". The functions read the phone through `to_jsonb()`, so a number appears (and is searchable) automatically once the plugin is enabled — no migration needed then. A number is never shown as verified unless the auth record says so. No phone collection, SMS/OTP sign-in or messaging is added. | 0019 |
| D44-4 | **Security.** Owner-only on every route (Worker owner gate first, then `cms_actor(..., owner)` in the database; anonymous 401, student 403; D20 session nonce required). Responses `private, no-store`. Never returned: passwords, tokens, session ids or nonces, IP addresses, user agents, OAuth or Razorpay identifiers. Each "View details" is recorded in `cms.audit` (target `student`, action `view`). No bulk export. Functions are `SECURITY DEFINER`, executable by `psu_worker` only. | `http.mjs`, 0019 |
| D44-5 | **Schema change.** Migration 0019 is additive: two functions, one helper, and `student` added to the audit targets; no table, row or column changes. Its rollback drops the functions and keeps the audit target (audit history is never deleted by a rollback). | `db/migrations/0019_…`, `db/rollback/0019_…` |

## D45 — Model Question Sets: every topic in numeric sequence, missing topics as disabled cards in place [Owner correction, 2026-10-16; mechanism = Resolved implementation choice]

Amends the presentation part of D41-4 / D42-3 ("topics without a published set are named 'Not yet available', never linked" — previously one text line after the grid). Everything else in D41–D44 stands: no data, access, R2 or CMS change.

| # | Rule | Where |
|---|---|---|
| D45-1 | **One card per topic, Topic 1 to the highest topic, numeric order.** The range ends at the subject's highest live topic (public course outline `/api/courses`; archived chapters are not in it), so a topic whose set is still a draft keeps its place. Several sets in one topic keep catalogue (owner chapter) order — Topic 4 Auditing, then Topic 4 Overheads. Topic 10 sits between 9 and 11. | `pages.js` `renderModelSets` |
| D45-2 | **Missing topics are disabled cards in their position:** "Not yet available", no link, `aria-disabled`; an unpublished live topic shows its chapter title, an archived/absent one shows "Not yet available". Nothing is unarchived and no placeholder PDF exists. A placeholder disappears by itself when that topic's set is published (no duplicate card). AAI today: 28 sets + Topics 1, 2, 10 = 31 cards. | `pages.js` |
| D45-3 | **No access change.** Sets still open only through the reader and the server-side entitlement check; placeholders carry no asset id. If the outline cannot be read, the range falls back to the published sets. | `pages.js` |

## D46 — Owner full learning access without payment [Client decision, 2026-10-17; mechanisms = Resolved implementation choices]

The client confirms the sole authorized owner account (financepsuguide@gmail.com, today the one `cms.owners` member) has permanent, free access to every published course and learning resource. Students still need a valid entitlement; anonymous visitors are unchanged. Owner membership itself is not changed by this decision.

| # | Rule | Where |
|---|---|---|
| D46-1 | **Owner = `cms.owners` membership of a server-verified actor.** The actor is the uuid already proven by `cms_actor` / `require_current_session` (Neon Auth session + claimed D20 nonce). No e-mail comparison anywhere, server or browser; removing the membership removes the access on the next request. | migration 0020 |
| D46-2 | **Reading.** `cms_can_read` (the one readability rule, D25) grants the owner every resource that `cms_is_visible` allows — published, cleared, approved, not archived. Drafts stay reachable only through the existing audited owner preview routes; private R2 objects stay private (same entitlement-gated reader, no new URL). | 0020 `cms_can_read` |
| D46-3 | **Mock tests and practice.** `cms_can_take_mock` (published tests) and `cms_can_practice` (live chapters) also admit the owner. `mock_test_detail` reports `accessSource` `owner` when ownership is the only source. | 0020 |
| D46-4 | **My Courses.** `my_courses` returns the owner's real grants as before plus every published course the owner holds no active grant for, with `ownerAccess: true` and no grant or end date, so the course page shows "You have access" instead of a price and no renewal is offered. Students' rows carry `ownerAccess: false`. | 0020 `my_courses` |
| D46-5 | **No payment artefacts.** No order, payment or entitlement row is created; `cms_create_order` and the Razorpay webhook path are unchanged. | 0020 |
| D46-6 | **Schema change.** Migration 0020 replaces five function bodies (same signatures, security, `search_path`, grants); no table, row or column change. Its rollback restores the previous bodies verbatim. Because the browser reads access only from these server functions, no Pages redeploy is required. | `db/migrations/0020_…`, `db/rollback/0020_…` |

## D47 — Technical SEO: canonical host, sitemap, descriptions, favicon, no indexing of Pages hosts [Owner approval, 2026-10-20, after the read-only production audit of 2026-10-18; mechanisms = Resolved implementation choices]

No REQ-* covered these; the owner approved them as a narrowly scoped engineering decision. Static files, page `<head>` tags and one `_headers` rule only: no change to authentication, the CMS, entitlement checks, the PDF reader, private R2, payments, analytics settings (D38 collection stays OFF) or the CSP. No Pages Functions route, database object or new technology. Independent of D46 / migration 0020 (separate release).

| # | Rule | Where |
|---|---|---|
| D47-1 | **Sitemap of the public indexable pages only:** `/`, `/courses/`, `/model-question-sets/`, `/courses/aai-junior-executive/model-question-sets/`, `/mock-tests/`, `/library/`, `/blog/` and the three policy pages, as `https://financepsuguide.com/…` URLs. Never `/accounts/*`, `/admin/*`, `/dashboard/*`, `/my/*`, the reader, practice, attempt pages or `?id=` detail pages (course, mock, blog post). No `lastmod` (no invented dates). `robots.txt` contains only `Sitemap: https://financepsuguide.com/sitemap.xml`; on the custom domain Cloudflare's managed robots.txt is prepended to it and keeps the zone owner's rules. | `public/sitemap.xml`, `public/robots.txt` |
| D47-2 | **Canonical host `https://financepsuguide.com`.** Each D47-1 page carries exactly one `<link rel="canonical">` to its own path on that host. No other page has a canonical (a wrong canonical is worse than none; the `?id=` pages would need a per-item URL). | page `<head>` |
| D47-3 | **One description per D47-1 page**, 50–160 characters, unique, restating the page's own visible lead text (no new claims). The homepage keeps its existing description. | page `<head>` |
| D47-4 | **Favicon = the existing brand mark** (`.brand-mark`: navy `#0b1f3a` tile, gold `#f2b01e` "FP", gold bottom edge). `favicon.svg` plus `favicon.ico` (16/32/48 px PNG frames rendered from that SVG), linked from every page; same origin, so the CSP is unchanged. | `public/favicon.svg`, `public/favicon.ico`, every page `<head>` |
| D47-5 | **The Pages hosts are never indexed:** `X-Robots-Tag: noindex` for `https://:project.pages.dev/*` (production alias) and `https://:version.:project.pages.dev/*` (cms-dev and other branch aliases, per-deployment URLs). A host placeholder matches one DNS label, so neither rule can match `financepsuguide.com` or `www.financepsuguide.com`; `/admin/*` keeps its own noindex. | `scripts/build-config.mjs` → `public/_headers` |
| D47-6 | **Out of scope (not decided here):** Open Graph / structured data, `noindex` on private shell pages, a single-hop `http://www` redirect, HSTS changes, the Refund §2 wording (client text, owner approval pending) and the Cloudflare Web Analytics beacon (zone setting, owner action — never fixed by loosening the CSP). | — |

## D48 — Owner-managed homepage banner and module cards; CMS CRUD completion [Client decision, 2026-10-22; mechanisms = Resolved implementation choices]

Post-freeze scope addition approved by the client on 2026-10-22 after the owner CMS CRUD audit (`tasks/cms-crud-audit-2026-10-22.md`): routine homepage changes must not need a developer or a redeploy. Amends D43-5 only in that the four cards' wording, status and artwork are now owner-editable; the shipped values stay the defaults. Not a website builder: no new sections, layouts, links or scripts can be added. D46 (migration 0020) and D47 are recorded on their own branches; this decision is independent of both.

| # | Rule | Where |
|---|---|---|
| D48-1 | **Five fixed places.** The banner image and the four module cards (Previous Papers, Study Material, Model Question Sets, Mock Tests) are rows seeded by the migration; the owner can only read, update or restore them (no create/delete). Empty/NULL = the shipped `index.html` value, so an untouched table renders today's homepage unchanged and every change can be undone with "restore original". | `0021_homepage_content.sql`, admin **Homepage** tab |
| D48-2 | **What a card can change:** title (≤ 60), short text (≤ 200), status Coming Soon / Available, artwork. Available makes the card a link to its FIXED target (`/library/#previous-papers`, `/library/`, `/model-question-sets/`, `/mock-tests/`); the owner never types a URL, so navigation cannot be broken. The banner takes an image only (its text is part of the artwork). | `home-content.js`, `validation.mjs`, SQL CHECKs |
| D48-3 | **Images** use the course-thumbnail path (0008): JPEG/PNG/WebP by content signature, ≤ 2 MB, server key `<env>/images/<uuid>.<ext>` in private R2, served by `/api/thumbs/<uuid>` only while a slot uses it. A description (alt text, 1–250) is required. Replaced images are kept (not deleted) for the audit trail. Owner images keep the shipped shape (8:3 banner, 1672:941 cards) and are shown whole, never cropped (client UI directive 2026-10-04). The banner swaps only after the new image has loaded. | `service.mjs`, `site.css` |
| D48-4 | **Live, not drafted.** A saved change shows within ~90 s (D22.1 edge cache); the Homepage tab says so and asks for confirmation before an image goes live. The homepage reads announcements and homepage changes in ONE edge-cached call (`GET /api/home`), so no Worker invocation is added (D27). | `http.mjs`, `learn.js` |
| D48-5 | **Security:** owner gate before any body is read; owner + current session nonce re-checked in each SQL function; version lock; one `cms.audit` row per change (target `homepage`). RLS on, no policies; Data API roles have no access. | `0021`, `test_0021_homepage_content.py`, `homepage-api.test.js` |
| D48-6 | **CMS CRUD completion fixes (no new scope):** (a) an examination folder for Model Question Sets is created with a checkbox that writes the exact `Model Question Sets — <Exam>` title, and its chapters with a Topic-number form (`Topic N — Title`); the public pages also accept `-`/`–` as the separator (D42-4 unchanged); (b) the owner can preview an unpublished blog post as readers will see it (`/blog/post/?preview=<id>`, owner-only list); (c) `/library/` sections carry ids so `#previous-papers` scrolls to the papers. | `course-outline.js`, `pages.js`, `learn.js`, `blog.js` |
| D48-7 | **Release order:** production applies migrations as an in-order prefix, so 0021 goes to production only after 0020 (D46) is applied, or is renumbered in its release if D46 is withdrawn. 0021 and 0020 touch no common object. | `DEPLOYMENT` plan |

## D49 — "Read on Website" is the reader entry label [Owner directive, 2026-10-26; mechanism = Resolved implementation choice]

The owner's final production requirements (2026-10-26) require the normal reading workflow to show **Read on Website**.
Copy change only; amends the button wording of D41-5 ("View Questions") and of the Study Materials list ("Open PDF").

| # | Rule | Where |
|---|---|---|
| D49-1 | Every link into the in-page reader (Study Materials list, course-filtered library, Model Question Sets cards) reads **Read on Website**. The target, the "Course access required" badge for documents the session may not open, and the disabled "Not yet available" cards are unchanged. | `pages.js` |
| D49-2 | **No access change.** The reader keeps D11.4/D43: one authorized GET per open, PDF.js from memory, no Download or Print control, print shortcuts refused. The label is wording, not a security boundary: every open is authorized server-side (`/api/assets/<id>/pdf`; anonymous 401, no entitlement or draft 404). | `reader.js`, `functions/api/assets` |

## D50 — Public and owner UX features [Owner directive, 2026-10-26 and 2026-10-31; mechanisms = Resolved implementation choices]

Implements `tasks/d50-ux-audit-2026-10-27.md` from the deployed D48 commit `a13a1d0`, not by merging `feat/d50-ux`, which carries unrelated backup, security and dependency changes. Item-by-item status: `tasks/d50-requirements-status-2026-10-31.md`. No migration, no Worker or API change, no new dependency, CSP unchanged.

| # | Rule | Where |
|---|---|---|
| D50-1 | **One sync script from the shared header** (`ux.js`) applies theme and text size before first paint and exposes `window.PSUUX`. Every page works without it. | `partials/header.html`, `static/js/ux.js` |
| D50-2 | **Light only until the client approves the dark look** (owner decision, 2026-10-31): the toggle stays hidden and `DARK_MODE_ENABLED` is false, so a stored choice is ignored. Once approved, dark is a visitor's explicit choice stored on the device; the system setting never switches it, and the PDF page stays on white. Before the flag is flipped, the D51 hero and header logo need dark treatment: their navy text is literal and would sit on a dark ground. | `ux.js`, `site.css` |
| D50-3 | **Stale-while-revalidate for exactly four public paths** (`/api/catalog`, `/api/courses`, `/api/mock-tests`, `/api/blog`), in sessionStorage, for at most 10 minutes, always followed by a server read. Session-specific answers (`readable`, entitlements), PDFs and owner data are never stored. No service worker, no Cache Storage. | `ux.js`, `pages.js`, `learn.js` |
| D50-4 | **Recently viewed ships switched off** until the client approves it. When on it holds public course and article titles only, on the device, through an allow-list of paths. | `ux.js` |
| D50-5 | **The command menu navigates only.** Every action still passes its own screen, confirmation and server authorisation. | `admin/ui/command-menu.js` |
| D50-6 | **Owner form drafts live in sessionStorage**, this tab only, never localStorage; files and passwords are left out; sign-out and forced session exits clear them; a draft is offered, never applied silently. | `admin/ui/common.js`, `psu-auth.js` |
| D50-7 | **One shared notification** with polite status, alert for errors, no focus theft, a pause on hover or focus, and a Dismiss button. Undo exists only where the server can reverse the action: blog and announcement status, course status, and archive, whose action says "Restore as unpublished" because that is what the server does. Undoing a first publish returns the item to unpublished but it can no longer be deleted (the server keeps first publication; the message says so). An undo reads the current version first, so it overwrites a status change made elsewhere meanwhile. Permanent delete and resource unpublish (republishing needs the rights confirmation) have no Undo. | `admin/ui/common.js`, `admin/app.js` |
| D50-8 | **Optimistic display only for blog and announcement status,** marked "(saving…)" and rolled back on refusal. Never for money, access, plans or course publication. | `admin/ui/blog.js`, `announcements.js` |
| D50-9 | **Not built, by decision:** public pre-rendering (item 6: edge rendering conflicts with D18's "Workers never for ordinary reads" and a build snapshot needs database access at build, so skeletons plus D50-3 stand in until the client chooses) and the FAQ (item 17: no client text exists; none is invented). Phone OTP autofill stays N/A while phone login is off (D35). View transitions (item 7) are withheld: Chrome raised page errors on redirects during load. | — |

## D51 — Homepage hero as real HTML with owner-editable text [Owner directive, 2026-10-31; mechanisms = Resolved implementation choices]

Amends D48-2 ("the banner takes an image only") and D48-3 for the hero only. The client's approved **Homepage Banner** (`Finance PSU Guide_ Homepage Banner.png`, D42-1) is rebuilt with the same composition, wording, colours and hierarchy, but its words are page text. Awaiting the client's screenshot acceptance; layout-equivalent, not pixel-identical (the site fonts (Poppins for headings, D52), gold darkened for contrast).

| # | Rule | Where |
|---|---|---|
| D51-1 | **Text is real.** One `h1`, the tag line and the four highlights are text in nine fixed places (`line1`, `line2`, `tag1`–`tag3`, `feature1`–`feature4`), each at most 40 characters. An empty place keeps the shipped wording. No new sections, links, layouts or scripts. | `index.html`, `home-content.js`, `validation.mjs` |
| D51-2 | **Storage.** Additive `cms.homepage_slots.hero_text`, on the hero slot only, re-validated in SQL. The five fixed slots, `hero_image_only`, the owner gate, version lock and audit row are unchanged. | `0022_homepage_hero_text.sql` |
| D51-3 | **Picture.** Only the banner's text-free right side is delivered, as a described image; an owner upload replaces that picture and should carry no words. This is the one exception to "artwork is never cropped". | `optimize_client_images.py`, `site.css` |
| D51-4 | **Not copied from the other artwork.** `Finance PSU Guide Hero Banner.png` is an unused alternative. Its phone number, statistics ("5000+ MCQs", "500+ Memory Maps", "100+ Mock Tests") and website line are not on the approved banner and are not added. | — |
| D51-5 | **Release.** Requires its own release after D48: 0022 first (old code ignores `heroText`), then the application, each with separate authorization. Before it, confirm the hero slot has no owner image: an image with words in it would repeat the banner text. Rollback: Pages instant rollback; `db/rollback/0022_homepage_hero_text.down.sql`. | deployment plan |

## D52 — Premium visual system drawn from the approved banner [Owner directive, 2026-10-31; mechanisms = Resolved implementation choices]

Visual only. No access, price, entitlement, payment, API or copy rule changes. The client's approval of the look is still required before release.

| # | Rule | Where |
|---|---|---|
| D52-1 | **Source.** Palette, type and signature all come from the approved Homepage Banner (D42-1): navy and gold tokens stay; the banner's waves and gold curve appear in the page header, sign-in pages and footer. No new brand, palette or claim. | `static/css/site.css` |
| D52-2 | **Type.** Poppins 600 and 700, latin subset, self-hosted under SIL OFL 1.1 (`@fontsource/poppins` 5.2.7), for headings, buttons and the brand. Body text stays on the system stack. No font CDN and no CSP change. | `static/fonts/` |
| D52-3 | **Logo.** The site header uses the banner's book-and-bars mark. The favicon stays as D47-4 decided. | `partials/header.html` |
| D52-4 | **Motion.** Hover lift, a once-only hero arrival and a loading pulse, transform and opacity only, all off under `prefers-reduced-motion`. | `static/css/site.css` |
| D52-5 | **Release.** Ships with D51 after migration 0022, under its own authorization. | `tasks/handover-2026-10-31/` |

## D53 — Site-wide dark mode, premium components, performance and load-test scope [Owner directive, 2026-11-01; mechanisms = Resolved implementation choices]

The owner calls this release "D52". It is recorded as D53 because D52 above already names the premium visual system that shipped with D51.

| # | Decision | Where |
|---|---|---|
| D53-1 | **Dark mode.** Complete across public, signed-in and owner pages, from the banner's navy and gold. The client's photograph stays, dimmed. A PDF page stays white. Light remains the default; dark applies only when a visitor chooses it. The owner confirms client approval of the premium UI and site-wide light and dark themes (2026-11-02), which satisfies D50-2: `DARK_MODE_ENABLED` is `true`. | `static/css/site.css`, `static/js/ux.js` |
| D53-2 | **Components.** One finish for alerts, cards, badges, lists, tables, pagination, progress bars and menus, using banner colours only. | `static/css/site.css` |
| D53-3 | **Performance.** Measured first: pages were already fast, repeat visits re-checked every file. Fonts and images are cached for a week and styles and scripts for five minutes, in public static folders only; pages, `/api` and PDFs are unchanged (SECURITY.md §9). The heading font is preloaded. Phones no longer preload the hero photograph, which sits below the fold there. | `scripts/build-config.mjs`, `public/**/*.html` |
| D53-4 | **Load testing.** Local contract runs only. A capacity run needs the separate Cloudflare account, budget and Neon clearance in `capacity-plan-5000.md`, because a test on the client's Free account would spend production's shared daily quota. No capacity figure is claimed (D27), and no numeric pass mark is asserted (D7). | `serverless/loadtest/` |
| D53-5 | **Release.** No production deployment and no migration without a separate guarded authorization. | `tasks/handover-2026-10-31/` |
| D53-6 | **Reader for screen readers.** The current page's words are placed in a visually hidden region, as text, after the same authorized fetch. One page at a time; no new route, no download or print control. A page with no extractable text says so. | `static/js/reader.js` |
| D53-7 | **Bootstrap from this site.** A/B tests showed first paint waiting on the third-party CSS. Byte-identical 5.3.3 files, same integrity hashes, and `cdn.jsdelivr.net` removed from the CSP, which makes it stricter. | `static/vendor/bootstrap-5.3.3/` |
| D53-8 | **Launch gate.** Production-scale launch stays blocked until signed-in load tests meet explicit reliability and latency targets. Proposed targets are the capacity plan's §5, restated in `tasks/handover-2026-10-31/d53-load-test.md`; they bind once the client approves them (D7). | `tasks/handover-2026-10-31/` |

## D54 — Remember which session a cookie belongs to [PROPOSED, not approved, not released]

Load tests found managed Neon Auth answering 429 on `get-session` near 1-2 calls per second, and every protected Worker request makes that call. `app_private.cms_actor` already checks on every request that the session row exists, is unexpired, is the active session and matches the nonce. So for rows that exist, `get-session` per request mainly maps a signed cookie to its ids, which does not change. Invalidation that leaves the row in place, such as rotating Neon Auth's secret, takes up to 10 minutes per isolate: revoke by deleting `neon_auth.session` rows. Requests without a session cookie no longer call upstream. This remembers that mapping for 10 minutes per isolate, as a SHA-256 of the cookie. The checkout routes and the sign-in path are not changed. Fails closed. Needs its own review, its own release and the owner's decision.

## D55 — Client palette and animated hero [Client decision, 2026-11-02, issue #27]

| # | Rule | Where |
|---|---|---|
| D55-1 | Palette: white `#F9F9F9`, blue `#004E72`, orange `#FF6E42`, navy `#092634`. Every other colour is a tint or contrast variant of these. Supersedes the navy and gold of D52 and D53. The PDF page stays true white. | `static/css/site.css` |
| D55-2 | Orange is never text on the page ground (2.9:1 with white): orange backgrounds carry navy text (5.6:1) and orange text uses `--psu-accent-ink` (5.2:1). Danger and success have their own tokens because Bootstrap's stock values fall below 4.5:1 on `#F9F9F9`. *[Resolved implementation choice]* | same |
| D55-3 | Hero: navy ground in both themes, two decorative glows drifting by `transform` only, off under reduced motion. The nine owner-editable text places (D51) are unchanged. Button labels are fixed in the page, not owner-editable. | `index.html`, `site.css` |
| D55-4 | The client's hero photograph still contains its original gold curve. It is dimmed, not repainted; the owner can replace it through the existing homepage slot. No "Free AAI" call to action ships until the free entitlement does. | `index.html` |

## D56 — Free AAI access for every signed-up user [Client decision, 2026-11-02, issue #27]

| # | Rule | Where |
|---|---|---|
| D56-1 | **Scope.** The free offering is the one course titled "AAI Finance Course Bundle". On production on 2026-11-02 that is 28 chapters and 28 `MCQ_PDF` files, 26 published and 2 draft with rights pending, plus 0 mocks and 0 practice questions. Drafts stay unreadable until the owner publishes them. Anything the owner later links to this course is free too. | `0023` |
| D56-2 | **Mechanism.** An ordinary permanent `cms.entitlements` row, source `free-registered`. New accounts get it when their profile is created, which needs a verified session claim; existing profiles are backfilled. Read, practice, mock and My Courses rules are unchanged. PDFs stay private and presigned. | `0023` |
| D56-3 | **Revocation.** The owner's per-student revoke applies, and neither the migration nor the trigger grants a revoked row again. Paid and owner rows are left as they are. | `0023` |
| D56-4 | **No checkout.** A live price plan on a free course is refused by a trigger, so no order can exist for it. Payment functions are unchanged. | `0023` |
| D56-5 | **Owner analytics.** "With course access" now counts every registered account that holds this row, not paying students. *[Recorded effect, not changed]* | `0017` |

## D57 — Owner-only verified-phone directory [Client decision, 2026-11-02, issue #27]

| # | Rule | Where |
|---|---|---|
| D57-1 | The owner's Students tab gains "Verified phones": accounts with a verified number, owner-only and paginated. Each view, and every directory search (a search also matches the phone field), is audited without the search text. | `0024`, `students.js` |
| D57-2 | Every directory row carries a masked number (last four digits), built in the database. A full number comes only from the existing audited student record. A malformed value is hidden. | `0024` |
| D57-3 | Numbers stay in Neon Auth's tables; none are copied. While the phone plugin is off (production and development, 2026-11-02) the list is empty. The field names follow D44's reading of the plugin and have not been seen on a real plugin schema. | `0024` |
| D57-4 | **Phone OTP remains off.** D35-5 stands: MSG91 account, DLT sender and template, and enabling Neon Auth's plugin are client inputs. The sign-in and link forms stay hidden and the send path fails closed until real delivery has been verified on a real phone. | `wrangler.toml`, `accounts/login`, `dashboard` |

## D60 — Restore the D53 blue-and-white look [Owner directive, 2026-11-05; visual only]

| # | Rule | Where |
|---|---|---|
| D60-1 | **Supersedes D55's palette and hero.** The palette returns to D52/D53: navy `#0B1F3A`, blue `#1A3F86`, white and warm off-white, with the D53 gold kept for the primary call to action only. No orange or coral token remains. Dark mode is D53's blue-family dark theme. | `static/css/site.css`, favicons |
| D60-2 | **Hero.** The image-led D51/D53 hero returns: the approved banner photograph on the light ground, the nine owner-editable text places unchanged, no drifting glows. D56's calls to action and their routes stay; only their styling returns to D53 (gold primary, outline secondary). *[Resolved implementation choice]* | `index.html` |
| D60-3 | **Base.** Built on D56 `c89aa40`, the last guarded release, so D56's free AAI access, which the 2026-11-05 interactive-hero deploy `d961010` (built on D54) left out of production, is served again. That interactive hero is not carried forward. No Worker, SQL, auth, payment or configuration change. | release tooling |

## D61 — Per-IP OTP send limit; owner "Reveal number" in the directory [Owner directive, 2026-11-06; no schema change]

| # | Rule | Where |
|---|---|---|
| D61-1 | Every `phone-number/send-otp` is counted **per client IP first** (`CF-Connecting-IP`, HMAC key `d32:sms-ip:v1:`, 20/hour, 50/day, the `d32_sms_hit` maxima), **then per number** (D35-4, unchanged). IP refused → 429, the number is not counted, nothing is forwarded. No client IP or any limiter failure → 503. Reuses the 0014 counter; no migration. Carrier-grade NAT can share one IP; raise the limits if real users hit 429. | `lib/auth-proxy.js`, `lib/d32.js` |
| D61-2 | The directory still lists only the database-masked number (D57). A per-row **Reveal number** loads the existing owner-only student record (`cms_student_detail`, `cms_actor(..., true)`, audited as `view` with actor, time and student; `private, no-store`). The record and the revealed row offer an accessible **Copy number** (announced through `role="status"`). Nothing is logged or stored in the browser. | `public/admin/ui/students.js` |
| D61-3 | **Not in D61, pending owner review:** a directory-wide "show all full numbers" switch and server-side sorting change `cms_student_list` (a new migration), and phone-first sign-up is not offered by Neon Auth (its Phone Number plugin is sign-in only). Phone OTP sign-in stays hidden and fail-closed (D35-5) until MSG91 delivery is verified. | — |

## D63 — Google sign-up with a required profile; phone OTP cancelled [Client directive, 2026-11-12; supersedes the D62 proposal]

| # | Rule | Where |
|---|---|---|
| D63-1 | **Phone OTP sign-up and sign-in are cancelled.** No Auth0, MSG91/SMS OTP, Worker-issued token or D62 migration 0026 is built, merged or deployed. The D62 branch and proposal are obsolete. The existing D35 phone forms stay hidden and fail closed. | — |
| D63-2 | Sign-up is the existing Neon Auth Google flow ("Sign up with Google", D19/D31.1); email/password sign-up, login and password reset are unchanged (REQ-ACC-01/04). | `accounts/signup`, `psu-auth.js` |
| D63-3 | After any sign-in, a student whose profile is not complete is sent to `/accounts/complete-profile/` before the dashboard: **Full Name** (required, prefilled from the Google name, editable), **Email** (read-only, the verified sign-in address, never accepted from the browser), **Mobile No.** (required 10-digit Indian mobile, stored as +91…, **not verified by OTP** and labelled so), **Qualification** and **How did you hear about us?** (required dropdowns). Owners are never asked. Existing students are asked on their next sign-in or dashboard visit; no account, entitlement, order or session changes. | `0028`, `pages.js`, `complete-profile` |
| D63-4 | Answers live in `public.profiles` (the one identity-adjacent table D19 allows), written only through `complete_my_profile()` and read through `my_student_profile()`: SECURITY DEFINER in `app_private`, current session only (D20), own row only. The server re-validates every field; the table repeats the checks. | `0028` |
| D63-5 | The owner directory shows the five answers with the mobile **masked** (D57); the full mobile is in the audited student record, with Reveal/Copy (D61-2). Search also matches the profile name and mobile and stays audited. | `0028`, `students.js` |
| D63-6 | *[Retained implementation choice, pending client confirmation]* Qualification: CA, CMA, CS, MBA (Finance), M.Com, B.Com, Pursuing CA/CMA/CS, Other. How did you hear: Google search, YouTube, Instagram, Telegram, WhatsApp, LinkedIn, Friend or colleague, Other. Changing a list needs a migration; one test keeps the database, form and owner page in step. | `0028`, `test/profile-completion.test.js` |
| D63-7 | The prompt is a routing gate, not an access control: course access, PDFs and payments stay authorized exactly as before (server-side). If the profile RPC is unavailable, sign-in still reaches the dashboard. Rollback: promoting the previous Pages deployment is enough (old pages never call the new RPCs). The 0028 down migration refuses to run once any answer exists (D28). | `psu-auth.js`, `0028.down` |

## D64 — Premium homepage: hero art layer, chapter panel, subjects cards [Client directive, 2026-11-12; visual only]

| # | Rule | Where |
|---|---|---|
| D64-1 | **Hero.** Supersedes D60-2's light ground. The approved banner stays the real `<img>` (LCP preload, alt text and the owner's CMS banner swap are unchanged). It becomes a full-bleed art layer under a navy gradient that is solid behind the text column and opens onto the banner's photograph on the right. The banner's own baked-in text is covered by the gradient by design (client direction). Headline white and gold; gold CTA with depth; the four editable feature places become glass chips. Text, places, links and CTA are unchanged. | `static/css/home-mobile.css` |
| D64-2 | **Study Chapter by Chapter.** A navy panel. The artwork is shown **in full** as a framed banner (its text stays legible; nothing is cropped or blurred). The three steps become numbered cards. A real CTA is added (the existing "Try Free AAI Question Sets" text and route), because the artwork's "Start Your Preparation" button is only pixels. | `index.html`, `home-mobile.css` |
| D64-3 | **After Four Tools.** The page alternates dark hero → light tools → dark chapter panel → light subjects, with a gold hairline; the two subject groups become elevated cards (dark-theme variants included). | `home-mobile.css` |
| D64-4 | D60 palette (navy, blue, white, gold for the primary CTA) is kept. No Worker, SQL, auth, payment, PDF or configuration change. | — |

## D65 — UI refinement: restrained homepage, one button language, admin canvas [Client directive, 2026-11-13; visual only; supersedes D64's effects]

| # | Rule | Where |
|---|---|---|
| D65-1 | **Hero.** Solid navy text column; the banner `<img>` (owner-swappable LCP image, unchanged bytes) is an artwork layer on the right from 1024px behind one plain scrim, and a square books-and-desk band after the CTA below 1024px. No live text sits on the banner's own lettering. D64's glass chips, glowing CTA, radial light and entrance animation are removed. | `home-mobile.css` |
| D65-2 | **Chapter section.** Neutral surface; artwork shown whole in a plain bordered frame; the three steps are a numbered sequence (the order is real information); one gold CTA (D64-2). **Four Tools:** each card's link sits at its foot. **Subjects:** plain bordered cards. | `home-mobile.css` |
| D65-3 | **Buttons.** No glow shadows; 44px minimum (36px for dense `btn-sm`, 24px floor for inline link-buttons); pressed `scale(.98)` (none under reduced motion); 3px gold focus outline; disabled shows `not-allowed`. Destructive actions keep their existing `btn-danger`/confirmation. Header gold rule and CTA band are flat. | `site.css` |
| D65-4 | **Admin.** Cause of the cramped layout: Bootstrap `.container` caps (1140px at 1366, 1320px at 1920), ten tabs wrapping to 2–6 rows, an always-rendered empty panel, and an unstyled empty editor pane. Fix: a 100rem canvas with proportional gutters; tabs on one row that scrolls inside itself when needed, with the current tab kept in view; empty panels collapse; the empty editor pane is a placeholder. No role, action or data path changes. | `site.css`, `admin/app.js` |

## D67 — PIN Code on the student profile form [Client directive, 2026-11-13; GitHub issue #47; extends D63]

| # | Rule | Where |
|---|---|---|
| D67-1 | The D63 profile form gains **PIN Code**: required, a six-digit Indian postal PIN whose first digit is 1–9 (`^[1-9][0-9]{5}$`; Indian PINs never start with 0, so `012345` is refused, owner decision 2026-11-13). Stored as `text` in `public.profiles.pin_code`, never as a number. Spaces are ignored; there is no length cap on the input, so a mistyped seventh digit is refused rather than silently truncated into another PIN. Numeric keyboard on mobile (`inputmode="numeric"`, `autocomplete="postal-code"`). No address lookup, location service or OTP. | `0029`, `complete-profile`, `pages.js` |
| D67-2 | Validated in the browser and again by the server (`complete_my_profile` 5-argument overload, own row, current session, row lock) and by a table CHECK. Nothing is saved unless every field, the PIN included, is valid. | `0029` |
| D67-3 | **Backward compatible during release.** 0029 is additive (one nullable column, one new function overload, replaced read/owner bodies). `my_student_profile().required` keeps its D63 meaning and the 4-argument save is untouched, so the D66 pages keep working on a migrated database and an application rollback to D66 needs no database rollback. A separate `pinCodeRequired` flag drives the new pages. Order: **migrate, then deploy**. | `0029`, `psu-auth.js` |
| D67-4 | Existing students are asked only for the missing PIN on their next sign-in or dashboard visit; their other answers are prefilled and kept, and no account, entitlement, order or session changes. Owners are never asked. Like D63-7, this is a routing gate, not an access control. | `psu-auth.js`, `pages.js` |
| D67-5 | The owner directory list and the audited student record show the PIN behind the existing owner check; opening the record is audited as before (D57). The PIN is not masked (it identifies a postal area, not a person) and is not a search key. | `0029`, `students.js` |
| D67-6 | The 0029 down migration refuses once any PIN exists (D28) and otherwise restores the exact 0028 bodies; migration 0028 itself is unchanged. | `0029.down` |
| D67-7 | *[Closed 2026-11-14 — owner-approved text]* The owner supplied the "Collection and Use of Postal PIN Code" subsection verbatim (`design/client-assets/legal/Finance_PSU_Guide_Privacy_Policy.amendment-2026-11-14.md`) and decided its placement (section 1, after Account Information) and the new date ("Last Updated: 14 November 2026"). `scripts/build_legal_pages.py` applies it to the extracted PDF text; the PDF remains the original 3 October document until the client supplies a revised PDF. The generator now also emits the published head tags (favicon, description, canonical), which it previously dropped. | `privacy-policy`, `build_legal_pages.py` |

## D68 — Owner daily analytics export: CSV and print-ready PDF [Client directive, 2026-11-13; extends REQ-ANALYTICS-01; no schema or Worker change]

| # | Rule | Where |
|---|---|---|
| D68-1 | The Analytics tab offers **Download CSV** and **Save as PDF** for the selected range (Today — now the default — Yesterday, 7 days, 30 days, custom). Both are built in the owner's browser from the one owner-only aggregate response already shown on screen (`GET /api/admin/analytics`, D38-11); no new endpoint, no raw events. | `admin/ui/analytics.js` |
| D68-2 | One row set feeds both files, so they always carry the same figures. Contents are aggregates only: no student identity, contact, PIN, review or feedback text. Demographic groups under 5 stay suppressed by the database (D38-10); the export states only how many groups were hidden. Missing figures are "—", uncollected event metrics "Not collected"; nothing is invented. | `analytics.js`, `test/analytics-export.test.js` |
| D68-3 | CSV: UTF-8 with BOM, CRLF, RFC 4180 quoting; any cell beginning with `=`, `+`, `-`, `@`, tab or CR (after optional whitespace) is prefixed with `'` (OWASP CSV injection). | `analytics.js` |
| D68-4 | PDF uses the browser's own print → **Save as PDF** destination with an A4 print stylesheet; no PDF library, CDN or server rendering. The print-only report is removed after printing so a later Ctrl+P never prints stale data. | `site.css`, `analytics.js` |
| D68-5 | Access is unchanged: the data comes only from the owner-authorized endpoint; students receive 403 and anonymous visitors 401. | `functions/api/admin/*` |

## Score tracking cancellation [Client directive, 2026-11-09]

Supersedes score/progress tracking portions of REQ-DASH-01, REQ-MOCK-01/04/05 and any earlier roadmap or API proposal. No student score history, progress dashboards, performance analytics, historical marks reports, improvement charts or future score-tracking commitments. Do not advertise automatic mock-test scoring as available. Retain unrelated student records, historical attempts and scores, course entitlements, payment transactions, security audits and reconciliation logs. This directive authorizes interface and copy removal, not destructive data/schema removal. Existing server-side authorization, deadline locks and legacy integrity protections remain. No replacement tracking feature is requested.

## D59 — Reconcile captured payments that no webhook delivered [Owner decision, 2026-11-03, issue #29; amends D11.1]

| # | Rule | Where |
|---|---|---|
| D59-1 | **Amends D11.1.** A paid grant now comes from either the verified `payment.captured` webhook **or** an authenticated server-to-server read of the order's payments from Razorpay's Payments API, using the key secret. Both go through the unchanged `cms_payment_captured`, which locks the order and checks `status == "captured"`, the Razorpay order, the amount and the currency in one transaction. **Browser callbacks still never grant.** | `lib/razorpay-reconcile.js`, `0025` |
| D59-2 | **Own order.** While a page waits (about 15, 45 and 90 s in), it may ask the server to check the signed-in student's own order. The page sends the order id only, never a payment, amount or result. The server checks only an order of that student, awaiting payment, at least 15 s old. | `POST /api/checkout/reconcile` |
| D59-3 | **Sweep.** A scheduled job calls a bearer-token endpoint every 15 minutes, which checks orders awaiting payment for 10 minutes to 7 days, least recently checked first, 10 per run, five at a time. A student's own order is checked at most once per 30 s. Without a configured token of 32 or more characters it refuses (503). | `POST /api/razorpay/reconcile`, `payment-reconcile.yml` |
| D59-4 | A webhook arriving after reconciliation answers `duplicate`. A second captured payment on a settled order answers `anomaly` and grants nothing. Logs carry outcome words and HTTP statuses only. | `0011`, `razorpay-reconcile.js` |
| D59-5 | Order creation failures now log Razorpay's HTTP status and error code (no ids, amounts, keys or bodies), so a bad key can be told from an outage. | `lib/checkout.js` |
## Final checklist reconciliation [Client directive, 2026-11-09]

Printing is permitted for authorized reader content, superseding D43-1/2 only for printing. Pending implementation prints the current displayed page with an explicit label; native browser Print is no longer intercepted. **[Print permission superseded by D70 (2026-11-20): the reader again offers no print; the rest of this entry stands.]** No normal Download button, source URL, extra fetch or weakened server authorization. Score tracking remains cancelled, while separate mock-test workflows and their historical records/integrity controls are retained. Shared copy may claim only verified published AAI PDFs; other resources retain Coming Soon labels. This decision does not authorize deployment, schemas, identity cutover, analytics settings, paid plans, LIVE or new dependencies.

## D70 — No printing in the document reader; print deterrence restored [Client mandate, 2026-11-20; restores D43-1/2; mechanisms = Resolved implementation choices]

**Supersedes D15's print permission and the print permission in "Final checklist reconciliation" (2026-11-09)**, and with them the current-page Print control built for that checklist. D15, D43 and the 9 November entry stay as written as history; D43-3…6 and the rest of the 9 November entry are unchanged.

| # | Rule | Where |
|---|---|---|
| D70-1 | **View only.** The in-page PDF.js reader (`/library/read/`, also the owner's `?preview=1`) offers no Print and no Download control: the "Print current page" button, its `window.print()` handler and the print-only layout are removed. There is still no download control, `<a download>`, blob/object URL or browser PDF viewer. Page navigation, zoom, fullscreen and the screen-reader text region (D53-6) are unchanged. | `library/read/index.html`, `reader.js` |
| D70-2 | **Best-effort print deterrence on the reader only.** The print stylesheet leaves the viewer and the canvas out of any printout (only "Printing is not available for study material." prints); `beforeprint` hides the canvas from script and `afterprint` restores it (a web page cannot cancel a print, only blank it); Ctrl/⌘+P and Ctrl/⌘+S are refused while the reader is open; the canvas context menu ("Save image as…") is refused. Other pages, including the owner analytics PDF export (D68), print normally; every other key is untouched. | `reader.js`, `site.css` |
| D70-3 | **Unchanged.** Text-copy deterrence (no selectable PDF.js text layer), delivery (one authorized GET through the Worker: login + current session nonce + entitlement, into memory; private R2; no public, permanent or presigned URL in the browser), payments, authentication, single session and the database. No migration. | D11.4, D20, D22, D24 |
| D70-4 | **Limitations (stated, not engineered around).** As D43-4: screenshots, screen recording, OS-level or browser-menu printing in every browser, developer tools and extraction of the bytes the browser receives cannot be prevented by a web page. Deterrence, not DRM. | SECURITY.md §5 |


## D71 — Public pages after the design critique: hero, modules, naming and phone length [Owner decisions, 2026-11-20/21; extends D41–D43, D48, D51; frontend only; mechanisms = Resolved implementation choices]

Applied on branch `design/critique-fixes-20261120` and reviewed on the isolated TEST preview before any production release. Public HTML, CSS and page-rendering JS under `serverless/public/` only: no Worker, `lib/`, database, migration, authentication, single-session, payment or reader (D70) change; `RAZORPAY_ALLOW_LIVE` stays `"false"`; the six client artworks are served byte-identical.

| # | Rule | Where |
|---|---|---|
| D71-1 | **One header, whole banner.** Every page, the homepage included, uses the shared header and footer. The client's 2048×768 hero banner is shown whole at its own shape at every width and theme (no crop, mask, fade, dimming or rounded clip); the text hero sits on navy above it. | `scripts/build-pages.mjs`, `index.html`, `home-mobile.css`, `site.css` |
| D71-2 | **One gold action per band.** The hero has one button, "Try Free AAI Question Sets", with "Browse Courses" as a text link and no hero sign-up; the closing band has one gold "Create Your Free Account" plus its WhatsApp line. | `index.html` |
| D71-3 | **Model Question Sets is the feature.** Its card carries the live count of published topics and a drawn look at the website reader listing their titles, both from the public catalogue (`/api/catalog`, titles only; hidden when it is unavailable or the module is Coming Soon). Previous Papers, Study Material and Mock Tests sit in a "Coming next" row with their artwork whole; the row heading reads "More modules" once the owner opens one. The four D48 owner-editable cards keep their markup and slots. | `index.html`, `learn.js`, `home-content.js` |
| D71-4 | **One name (supersedes D36-7's public wording only).** Public pages call the free PDFs "question sets" (module: "Model Question Sets"; unit: "topic"); "e-book", "MCQ e-book" and "chapter-wise" are retired from public text, and the unoffered "instant answer explanations" is withdrawn. The `MCQ_PDF` storage meaning and the owner's admin labels are unchanged. The hero point default becomes "Topic-wise practice question sets" (owner-editable, D51). | `index.html`, `courses/`, `library/`, `pages.js`, `learn.js`, `admin/model.js` |
| D71-5 | **Upcoming lists agree.** Everywhere: Study material (notes, summaries and mind maps), Previous papers, Mock tests. Study Materials no longer announces "Model questions" (it read as the Model Question Sets; the section still appears if such documents are published). | `index.html`, `pages.js` |
| D71-6 | **Shorter phone homepage.** Subjects split into "Available now" and "Planned"; the per-subject coverage caveats move word for word to `/courses/#coverage`. Steps carry their order as numerals. The Prepare for Success caption names the out-of-date phone number printed in that artwork (current number in the footer). 390 px homepage: 7,867 → 6,985 px. | `index.html`, `courses/index.html`, `home-mobile.css` |
| D71-7 | **Inner pages.** Courses shows each course at full width with its topics; Study Materials lists readable items first with "Coming soon for <subject>" folded and topics labelled "Topic N (Title)"; Mock Tests has an honest empty state. Body text 16 px at full contrast; flat tints in place of outlines and hairlines; no eyebrow labels; reduced-motion respected for every animation; no word left alone on a line; the phone menu's active link is a tint, not a side stripe. | `site.css`, `pages.js`, `learn.js` |

## D72 — One unified homepage hero over the client banner [Owner decision, 2026-11-23; supersedes D71-1's "no fade or dimming" for the wide-screen hero only; frontend only; mechanisms = Resolved implementation choices]

Applied on branch `design/hero-unified-bg-20261123` (from `main` 8ace7e7) and reviewed on the isolated TEST preview before any production release. Homepage HTML/CSS and one homepage test only: no Worker, `lib/`, database, migration, authentication, single-session, payment or reader (D70) change; `RAZORPAY_ALLOW_LIVE` stays `"false"`; the six `hero-art-full-*` files are served byte-identical (C01.05–C01.07).

| # | Rule | Where |
|---|---|---|
| D72-1 | **One hero, no card.** The hero is a single full-bleed navy section; the client's 2048×768 banner is part of it at full width and its own 8:3 shape at every width and theme (no crop, distortion or rounded clip; C01.06). The banner `sizes` hint is `100vw` for both the preload and the `<source>`. | `index.html`, `home-mobile.css` |
| D72-2 | **Wide screens (≥1240px): the banner is the hero's picture.** The banner stays in flow in the same grid area as the words, so the hero is never shorter than the banner and nothing is clipped; one `linear-gradient(90deg)` navy scrim on the hero's `::after` (solid to 52%, clear by 68%) covers the banner's own baked-in lettering and leaves the books, desk and plant clear. The words sit in the left half, entirely on solid navy (worst measured text contrast 9.84:1, light and dark). The scrim is never applied to the `<img>`, so the owner's CMS replacement still works. | `home-mobile.css` |
| D72-3 | **Narrower screens (<1240px, down to 320px): words above, banner below.** At 8:3 the banner is too short to hold the hero's words below 1240px (measured: 288px tall at 768px against about 500px of copy), so overlaying would need a crop or unreadable text. There the navy words sit flush on top of the full-width, uncropped banner with no gap or border. This extends the owner's "<768px" stacking rule to the width where the overlay stops fitting; if the owner's CMS hero text later grows, the wide layout shows navy above and below the banner rather than clipping. | `home-mobile.css` |
| D72-4 | **Motion unchanged.** The hero entrance animation still runs only under `prefers-reduced-motion: no-preference`. | `site.css` (unchanged) |

Tests: `serverless/test/design-system.test.js` pins the `100vw` sizes and the D72 scrim/whole-banner rules; `site-content.test.js` pins the stylesheet content version.

## D73 — Homepage hero polish on D72 [Owner decision, 2026-11-23 (unslop audit, polish mode); builds on D72; frontend only; mechanisms = Resolved implementation choices]

Applied on branch `design/hero-polish-d73-20261123` (from D72 `71d6f96`), to ship after D72. Homepage only: `index.html`, `home-mobile.css`, the topic-count function in `learn.js`, two homepage tests and this record. In the hero nothing is removed: the client banner, the hero copy, both actions, the note and the four points are unchanged; the only removal is the reader look beside the Model Question Sets card (D73-4); no Worker, `lib/`, database, migration, authentication, payment or reader (D70) change; `RAZORPAY_ALLOW_LIVE` stays `"false"`.

| # | Rule | Where |
|---|---|---|
| D73-1 | **Hero headline at weight 600** (was 700), the other self-hosted Poppins weight, so no new font file. | `home-mobile.css` |
| D73-2 | **Gold only where it means the outcome.** The gold stays on the one action and the "Exam Faster." line; the four point markers become navy-grey `#8fa3c0` and the hero link underlines white at 50%. Focus rings stay gold. | `home-mobile.css` |
| D73-3 | **4px grid.** The phone gap between the four points is 8px (was 10px). | `home-mobile.css` |
| D73-4 | **No reader look beside Model Question Sets (supersedes D71-3's "drawn look at the website reader" only).** The figure listing the published topics is removed with its CSS. The card keeps its live count of published topics from `/api/catalog` (`learn.js` `topicCount`, which replaces `readerPeek`; no payment, session, entitlement or PDF line changes). From 992px the one feature card takes the full measure: the client's artwork whole on the left (7/12, `sizes` updated to match), its text centred on the right, so no empty column is left. Phones and tablets keep the one-column card. | `index.html`, `home-mobile.css`, `learn.js`, `test/home-content.test.js`, `test/site-content.test.js` |

## D74 — Client review call: Web Receptionist, hero copy, site-wide announcement bar, admin guide to the four sections [Client review call with Srinivas Narishetty, 2026-11-29; builds on D73; frontend only; mechanisms = Resolved implementation choices]

Applied on branch `feat/d74-client-review-20261129` (from D73 `808c30c`, production deployment `7e929717`, which is the rollback target). Static pages, `ux.js`, a new `receptionist.js`, `learn.js` (the announcement strip moves out; nothing else), `site.css`, the shared header/footer partials, the owner page's `index.html`/`app.js`, tests and this record. No Worker, `lib/`, database, migration, authentication, single-session, payment, entitlement or reader (D70) change; `RAZORPAY_ALLOW_LIVE` stays `"false"`; the client artworks are served byte-identical.

| # | Rule | Where |
|---|---|---|
| D74-1 | **Web Receptionist, first-party only.** An "Ask us" launcher (bottom right; back to top moves above it) opens a small non-modal help panel on every public page: six common questions whose answers repeat only what the site already states, a question box matched in the browser against those answers and the published topic titles from the public `/api/catalog`, and a WhatsApp hand-off to `https://wa.me/919010397696` with the visitor's own question pre-filled (WhatsApp sends nothing until the visitor presses Send there). No third-party script, frame, AI service, cookie, storage or tracking; nothing is sent to the server except the existing public catalogue read; CSP is unchanged (`script-src 'self'`, no inline style). Escape or × closes it and returns focus to the launcher; it is left out of print and is not loaded on the reader, a timed mock attempt or the owner pages. The D40 `feature/help-chat` branch (a third-party chat frame on a help origin) is **not** restored. | `static/js/receptionist.js`, `partials/footer.html`, `site.css` |
| D74-2 | **Hero: "Try Free Model Question Sets".** The hero action (and the same action lower on the homepage) reads "Try Free Model Question Sets" and the hero note "Free model question sets for registered students." (client: no "AAI" in the hero action); the destination is unchanged. The hero entrance animation is removed (client preference for a still page; supersedes D72-4); the banner, scrim and D72/D73 layout are unchanged. Other pages' links that name the AAI sets are unchanged. | `index.html`, `site.css` |
| D74-3 | **Announcement bar at the very top of every page.** The D36-1 strip moves from the homepage into the shared header (first after the skip link), so a published, in-window announcement shows on every page; the homepage hands it the copy it already reads from `/api/home`, other pages read `/api/announcements`; none → hidden. Not filled on a timed mock attempt. Rotation, pause and reduced-motion rules are unchanged (D36-1). | `partials/header.html`, `static/js/ux.js`, `static/js/learn.js` |
| D74-4 | **The four client sections need no schema change; the owner page names them.** Verified against the CMS: I. Previous Papers = the *Previous papers* tab (`PAPER_PDF`, one flat list); II. Study Material = course → subject → topic (chapter) with Summary, Mind Map, Study Material / Notes and MCQ PDFs per topic (*Courses* + *Study resources*); III. Model Question Sets = one examination folder per exam (AAI, NMDC, BHEL…) created with the existing "examination folder" option (D41/F2), topics "Topic N — Title"; IV. Mock Tests = the *Mock tests* tab. A short guide listing I–IV with the tab for each is shown to the owner above the tabs. | `admin/index.html`, `admin/app.js` |
| D74-5 | **Mobile alignment audit.** Every public, account and owner page was measured at 320, 375, 390, 430, 768 and 1440px in light and dark: no horizontal overflow and no axe WCAG 2.2 AA violation (with the receptionist open as well); public sections and the footer share one 24px phone inset. The one drift found was the owner page, whose wide workspace (`max-width: 100rem`, `clamp(1rem, 3vw, 2.5rem)` padding) sat 4px (phones) to 13px (768px) off the shared header and footer; on that page the header, announcement bar and footer now use the same box. | `site.css` |

Tests: `serverless/test/d74-client-review.test.js` (hero copy and stillness, one bar in every page's shared header drawn from the real `{ announcements }` response, the receptionist on every page with no third-party origin/storage and its matching run in a DOM shim, the I–IV guide against the real tab names, the owner-page shell box); `site-content.test.js` updated for the new hero copy.

## D75 — Homepage module cards follow published content; admin-to-site propagation audit [Owner request, 2026-11-30; builds on the LIVE release `7be2922` (D74 + LIVE); frontend + tests only; mechanisms = Resolved implementation choices]

Applied on branch `feat/d75-homepage-sync-20261130` (from `7be2922`, production deployment `1556e2cc`, which is the rollback target and keeps LIVE on; `RAZORPAY_ALLOW_LIVE` stays `"true"`). `home-content.js`, `learn.js` (homepage only), data hooks in `index.html`, the owner Homepage tab wording, tests and this record. No Worker, `lib/`, database, migration, authentication, payment, entitlement or reader change.

| # | Rule | Where |
|---|---|---|
| D75-1 | **Each homepage module card follows what is published.** On each homepage load the four cards count published, cleared items from the public `/api/catalog` and `/api/mock-tests`: Previous Papers = `PAPER_PDF`; Study Material = `STUDY_PDF` + `SUMMARY_PDF` + `MIND_MAP_PDF`; Model Question Sets = distinct topics with an `MCQ_PDF` (as D71); Mock Tests = published mock tests. Any count above 0 makes the card **Available Now**, a link to its fixed target (D42/D43), with the live count ("3 previous papers published."); 0 makes it **Coming Soon** with no link. When a card changes state on its own and the owner wrote no short text, a factual line replaces the shipped one, which would otherwise be untrue. A list that cannot be read changes nothing (the shipped card stands). Practice MCQs are not counted (they are not in the public catalogue). The package section follows the cards: a module whose card is open moves from "Coming next" to "Available now" (the heading hides once nothing is left), and "No paid courses or prices are available yet." becomes "N paid course(s) on sale now, from ₹X." while `/api/courses` lists a published course with an on-sale plan above ₹0 (it stays as shipped when there is none or the list cannot be read). `index.html` gains data hooks only, no wording. `learn.js` calls `pillarCounts?.(…)`: scripts are cached 5 min each, so an older cached `home-content.js` gets no counts instead of an error. | `static/js/home-content.js`, `static/js/learn.js`, `index.html` (hooks) |
| D75-2 | **The owner's choice wins.** A status set in Admin → Homepage (Available / Coming Soon) overrides the count either way; the card still shows the live count while it is Available. The empty choice, previously "As originally shipped", is now "Automatic". Title, short text and image overrides are unchanged (D48/D51). | `admin/ui/homepage.js` |
| D75-3 | **Propagation needs no deploy; the bound is the D22.1 cache.** Audit 30 Nov 2026, with production headers checked read-only. Every public page reads the database live through least-privilege SQL that returns published rows only. The public JSON (`/api/catalog`, `/api/courses`, `/api/mock-tests`, `/api/blog`, `/api/announcements`, `/api/home`, `/api/reviews`) is `public, max-age=30, s-maxage=60`, so a publish shows within about 90 s; HTML pages are `max-age=0, must-revalidate`. Everything personal or owner-only is `private, no-store`: student, admin, checkout, verify-payment, reconcile, auth, `/dashboard/`, `/admin/`. Entitlement grants and revocations are therefore immediate. The amount charged is always read from the database by `cms_create_order`, so a cached price can never change a charge. There is no `/api/homepage`: the homepage read is `/api/home`. Not changed: purging the edge cache on publish would need a zone purge token (outside D18 scope). | `lib/cms/http.mjs` (unchanged) |

Tests: `test/home-content.test.js` D75 block (counts per card, unread lists leave the shipped markup, open / close / singular wording, owner override both ways, owner text kept, hero untouched when `/api/home` fails, `learn.js` wiring); `db/tests/test_d75_public_sync.py` (course publish/price/sale/unpublish → catalogue and `cms_create_order` at once; each pillar kind in and out of the published catalogue; mock and announcement publish/unpublish).

## D76 — Mock tests from PDF, Practice again, immediate notification bar [Client requirements, 2026-11-30; builds on D75 `9f49c19`; migration 0030 (additive); mechanisms = Resolved implementation choices]

Applied on branch `feat/d76-mock-import-20261130` (from `9f49c19`, production deployment `767cb625`, which is the rollback target; `RAZORPAY_ALLOW_LIVE` stays `"true"`). Score tracking stays cancelled (9 Nov 2026): nothing here shows or stores a new score view.

| # | Rule | Where |
|---|---|---|
| D76-1 | **Import Mock Test from PDF, saved in one transaction.**<br>• **Reading:** Admin → Mock tests reads an MCQ PDF in the owner's own browser with the vendored PDF.js, using the same files and options as the reader. Nothing is uploaded, no AI or other service is called, and the CSP is unchanged: `default-src 'self'` already covers the module and its worker.<br>• **Layouts:** both found in the client's 28 AAI sets. Numbering is `Q12.` or `12.`; options are `A.`/`A)` to D (up to F); then `Correct Answer: X` (also `Answer:`/`Ans:`, with or without a ✓), then an optional `Logic:`/`Explanation:`/`Solution:`.<br>• **What is dropped:** page furniture (lines repeated across pages, ignoring their page number), ALL-CAPS section headings, lettered headings out of sequence, answers printed inline on an option line, and numbered topic lists with no options.<br>• **Checks shown to the owner:** a ✓ printed on an option is checked against the stated answer, and a mismatch is shown. Scanned or image-only PDFs are refused. Numbering gaps and a ₹ sign read as "I" are listed.<br>• **One validator:** every question goes through the CSV importer's `checkImport`, so it meets the rules of a typed question. The owner reviews, edits or removes questions in a grid, and Save stays disabled until all pass.<br>• **Saving:** `POST /api/admin/mocks/import` → `cms_import_mock` (migration 0030). It creates the test, adds every question in order, links the chosen courses and optionally publishes, all in ONE transaction: one bad question or an unknown course writes nothing.<br>• **Import rules:** unlimited attempts, results and solutions `on_submit`. The course free for registered students is pre-ticked, because a test is only takeable through a held course (`cms_can_take_mock`).<br>• **Homepage:** a published test appears in `/api/mock-tests` and opens the homepage Mock Tests card (D75). | `admin/pdf-mcq.js`, `admin/ui/pdf-import.js`, `admin/ui/mocks.js`, `lib/cms/*`, `db/migrations/0030_mock_import.sql` |
| D76-2 | **Right and wrong answers, and Practice again.** When a test's rules show solutions, each submitted question is labelled Correct, Wrong or Not answered, next to the right option, the student's option and the explanation (server-side review, D23; no score). Under the result, **Practice again** starts a fresh attempt whenever the server allows one: access held, no attempt running, attempts left. It shows "unlimited retakes" or "N left". `mock_start` still decides. | `static/js/learn.js` |
| D76-3 | **The notification bar is never stale.** `/api/announcements` is now `private, no-store, max-age=0` and kept out of the D22.1 edge cache. The bar fetches it with `cache: "no-store"`, and the homepage's bar and "latest updates" read it too, instead of the copy inside the cached `/api/home`. A published or edited notification shows on the next page load. Order is unchanged: highest priority first, newest first within a priority. **Cost: one database read per page view (exception to D22.1).** | `lib/cms/http.mjs`, `static/js/ux.js`, `static/js/learn.js` |
| D76-5 | **Mock tests by Subject → Chapter (Pillar 4; migration 0031, additive).**<br>• **Placement:** a test may be placed under a subject and, optionally, one of its chapters. These are the same subjects and chapters as Study Material (Courses tab), for example Accounts → Chapter 1. The owner sets placement in Admin → Mock tests ("Where it appears") or while importing a PDF, in the same transaction.<br>• **On `/mock-tests/`:** tests are grouped by subject (h2), then chapter (h3), in the owner's order. Subject-wide tests come first as "Whole subject", and unplaced tests last as "Other mock tests". Search covers group titles and hides groups it empties. With no placed test the page stays the plain grid.<br>• **Archived and deleted:** archived subjects and chapters are never shown publicly. Deleting a chapter or an emptied subject is never blocked by a placed test (`ON DELETE SET NULL`).<br>• **Unchanged:** access is still by course link. | `db/migrations/0031_mock_placement.sql`, `lib/cms/*`, `admin/ui/mock-placement.js`, `admin/ui/mocks.js`, `admin/ui/pdf-import.js`, `static/js/learn.js` |
| D76-4 | **No Print and no Download in the reader: already in force since D70 (20 Nov 2026).** There is no Print or Download control; Ctrl/⌘+P and Ctrl/⌘+S are refused, the canvas is hidden on `beforeprint`, and the print stylesheet leaves the page out. D76 leaves `reader.js` and the reader page byte-identical; the release probe re-checks them. This is deterrence, not DRM (D70-4). | — |

Pillars 1–3, checked 30 Nov 2026 (production read-only; TEST for content production does not have yet):
- **Previous Papers:** a flat list (`/library/#previous-papers`); none are published on production.
- **Study Material:** Subject → Chapter, with each chapter's documents and its Practice MCQs link. **Open (client question):** documents inside a chapter are listed by title in publish order, not as labelled (a) Summary Notes, (b) MCQs, (c) Mind Maps. Also undecided: whether (b) means the MCQ PDFs (D74-4) or Practice MCQs. D75's Study Material card does not count MCQ PDFs.
- **Model Question Sets:** an exam-folder list, AAI only today (26 sets) → topic-wise sets. NMDC, BHEL and others appear when the owner creates their exam-specific courses (D74-4).
- **Artwork:** the Previous Papers card art says "130+"; the site itself makes no count claim.

Tests: `test/d76-pdf-mcq.test.js` (both layouts and each noise pattern, the scanned refusal, notes, CSV round-trip through `checkImport`); `test/d76-practice-again.test.js`; `test/cms-learn-api.test.js` (the import route: one SQL call, validation before any write; `/api/announcements` no-store and not edge-cached); `test/d74-client-review.test.js` updated for D76-3; `test/d76-mock-groups.test.js` and the placement route tests; `db/tests/test_0031_mock_placement.py` (place, move, clear; archived hidden; delete never blocked; import places atomically; owner only; down/up); `db/tests/test_0030_mock_import.py` (atomic import of 100 questions in order with course link and publish; nothing left by a bad question or unknown course; owner only; a registered student starts, sees answers and starts again three times; down/up). Real-PDF proof (not committed): all 28 client PDFs through the vendored PDF.js in Chrome yield 2,757 questions, all accepted; the 957 with a printed ✓ agree with their stated answer.

## D77 — Study Material chapters: (a) Summary Notes, (b) MCQs, (c) Mind Maps [Client decision, 2026-11-30, answering the D76 Pillar 2 question; frontend only; no database change]

Applied on branch `feat/d77-study-chapter-order-20261130`, on D76 `602783a`. It is released after D76, whose deployment is its rollback target. `RAZORPAY_ALLOW_LIVE` stays `"true"`.

| # | Rule | Where |
|---|---|---|
| D77-1 | **Each Study Material chapter lists its resources in the client's order, labelled.**<br>• **(a) Summary Notes:** summary PDFs, then study material / notes PDFs.<br>• **(b) MCQs:** the chapter's MCQ PDFs, then its interactive **Practice MCQs** link.<br>• **(c) Mind Maps.**<br>• **Other:** any other PDF, last.<br>• A group shows only when it has something; (b) always carries the Practice MCQs link. Read buttons are named "<group>: <chapter>" for screen readers.<br>• Model Question Sets folders ("Model Question Sets" / "Model Question Sets — <Exam>") keep their compact topic rows. | `static/js/pages.js`, `static/css/site.css` |
| D77-2 | **The homepage Study Material card counts Study Material MCQ PDFs** (an `MCQ_PDF` outside a Model Question Sets folder subject), plus summaries, notes and mind maps. The Model Question Sets card now counts only topics in those folders; before, any `MCQ_PDF` topic counted there. On production today both counts are unchanged: 26 Model Question Sets topics, 0 Study Material. | `static/js/home-content.js` |

Tests: `test/reader.test.js` D77 block (order and labels whatever the publish order; only non-empty groups; Practice MCQs in (b); Model Question Sets rows unchanged); `test/home-content.test.js` (a Study Material MCQ PDF and a later exam folder in `pillarCounts`).

## D78 — Signed-in and multi-device alignment [Owner request, 2026-11-30; builds on D77 `92e851c`; CSS only; no database change]

Applied on branch `feat/d78-responsive-signed-in-20261130`, on production D77 `92e851c` (deployment `76539d39`, the rollback target). `RAZORPAY_ALLOW_LIVE` stays `"true"`.

The audit (`tools/d78-release/signed_in_audit.mjs`) covered the site signed out, as a student and as the owner. It ran 24 pages at 320, 375, 390, 430, 768, 820, 1024, 1200, 1240, 1280, 1440 and 1920 px, in light and dark mode. Measured on D77: 51 of 250 light-mode checks failed, all in the shared header. One alignment fault on the homepage hero was found by eye and is now a check. After the fixes, all 600 checks pass. Faults and fixes:

| # | Fault (measured) | Fix | Where |
|---|---|---|---|
| D78-1 | **Signed in at 1400 px and wider, the header links left the bar.** Log out (student), or Admin, the theme toggle and Log out (owner), sat outside the header container. At 1440 px with the owner signed in, the page scrolled sideways (≈30 px). Cause: from 1216 px the container stops at 76rem, so wider screens give the links no more room. But the compact link sizing that makes up to ten signed-in links fit applied only at 1200–1399 px. | While signed in (`.site-nav:has(.nav-item[data-auth="in"]:not([hidden]))`), the compact sizing also applies from 1400 px. Signed out, with fewer links, the bar keeps its roomier spacing. | `site.css` |
| D78-2 | **On 320–359 px phones the menu button wrapped below the brand** on every page and in every state, so the bar was 110 px instead of 66 px. | From 359.98 px down: smaller mark (2.1rem), tighter gap, brand text .95rem and tagline .625rem. Brand and button share one row. | `site.css` |
| D78-3 | **From 1240 px the homepage hero's words started 24 px left of the brand** and of every other section's edge. The D72 hero grid's middle columns spanned the container's outer 76rem; the header content sits inside the 1.5rem gutters. | The middle columns are 36.5rem each, matching the container's content width; the banner, scrim and breakpoints are unchanged. `home-mobile.css?v=` is re-stamped with its content hash. | `home-mobile.css`, `index.html` |

Unchanged, and checked: no horizontal overflow and 0 axe WCAG 2.2 AA violations at any width or state. The tablet drawer (768–1199 px) keeps brand and button on one row. Header, body and footer share one left and right edge, the owner pages within their own wider box (D74-5). Cards on a row share top and height.

Tests: `test/d78-responsive.test.js` (the compact rule covers every desktop width while signed in; the narrow-phone brand rule; the hero columns equal the container's content width; the CSS version stamp). The browser audit with its before/after logs is recorded with the release.

## D79 — Client review polish: Study resources Subject → Chapter, student dialog, notification popup, numbered Model Question Sets, homepage heading [Client review, 2026-12-03; builds on main `bccd32e`; frontend + tests only; no database change; mechanisms = Resolved implementation choices]

Applied on branch `feat/client-review-d79`, on main `bccd32e`. Migrations 0001–0031, auth/session enforcement, Razorpay checkout/webhook logic and the D70 reader protections are unchanged; CSP (`script-src 'self'`, `style-src 'self'`) is unchanged. `RAZORPAY_ALLOW_LIVE` is untouched.

| # | Rule | Where |
|---|---|---|
| D79-1 | **Admin › Study resources: Subject → Chapter → materials on one tab.** The owner chooses or creates a subject (optionally adding it to a course), then chooses or creates a chapter under it (Model Question Sets folders keep the "Topic N — Title" form, D45), then uploads and manages its PDFs. The list is grouped in the D77 order: (a) Summary Notes (summaries, then notes), (b) MCQs, (c) Mind Maps, then Other; reordering moves within a group. The resource kinds are unchanged. No thumbnail is asked for on materials, papers or subjects (only courses carry an optional one). | `admin/ui/resources.js`, `admin/ui/course-outline.js` (forms exported) |
| D79-2 | **Admin › Students: "View details" and "View access" open in a modal dialog** in the current viewport (native `<dialog>`, `role="dialog"`, `aria-modal="true"`, labelled; Escape, backdrop and Close all close it; focus returns to the opener or the student's row). The audited detail read, masked-number reveal/copy and grant / change end date / revoke controls are unchanged. While it is open, the toast region moves inside it so results stay visible and announced. Wide tables scroll inside a keyboard-reachable region. | `admin/ui/students.js`, `site.css` |
| D79-3 | **Latest-notification popup.** From the uncached `/api/announcements` feed (and the homepage's same read), the highest-priority active announcement not yet closed on this device opens once in a centred, dismissible modal dialog. Not on the owner page, a timed attempt, the reader or practice. Dismissal is kept in `localStorage` (`psu.announcement.dismissed`) under `<id>:<version>`. **Retained choice:** the public feed carries no `updated_at` (migration 0015) and this release adds no migration, so `<version>` is a hash of every field the feed returns: an owner edit or a new announcement shows it again; unpublishing and republishing it unchanged does not. Admin › Announcements states that publishing or updating triggers the popup. | `static/js/ux.js`, `site.css`, `admin/ui/announcements.js` |
| D79-4 | **Model Question Sets cards are numbered 1, 2, 3 …** in a badge in the card's top-right corner (exam list and each exam's sets, placeholders included); the card's content is unchanged. The badge is hidden from screen readers, which announce the list position (`role="list"`). | `static/js/pages.js`, `site.css` |
| D79-5 | **Homepage section heading:** "Four Ways to Prepare for Finance PSU Exams" (was "Four Tools Built for PSU Finance Papers"). The heading is static; the Admin › Homepage slots (banner and four cards) are unchanged. | `index.html` |
| D79-6 | **Editable support WhatsApp number: not done.** The only homepage JSON (`cms.homepage.hero_text`) is whitelisted by the `hero_text_valid` CHECK (migration 0022), so a `whatsapp_number` key needs a migration; the number stays `+91 9010397696`. | — |

Tests: `test/d79-client-review.test.js` (popup dialog semantics, dismissal and version key, backdrop, excluded pages; student dialog; Subject → Chapter flow and groups; no thumbnail; numbering CSS; heading), `test/pages.test.js` (numbers 1…31 on the Model Question Sets grid), `test/site-content.test.js` (heading). Browser run on the local UI mock at 320, 390 and 1440 px, light and dark: 38/38 checks, 0 axe WCAG 2.2 AA violations, no horizontal overflow.

## D80 — Owner self-service: 3-step mock-test PDF flow, batch chapter upload, safe delete, Free / Paid pricing, tab subtitles [Owner request, 2026-12-03; builds on main `c08f151`; migration 0032 DRAFT — not applied anywhere until the owner approves it; mechanisms = Resolved implementation choices]

| Item | Decision | Where |
|---|---|---|
| D80-1 | **Mock Tests: 3-step PDF flow.** Step 1 Upload PDF & Placement (one "Upload MCQ PDF" button; title from the file name; Subject → Chapter; Course / Pricing with every Free course ticked and Paid courses unticked). Step 2 Auto Time Limit & Quiz Rules: `max(5, round(questions × minutes-per-question))`, capped at the server's 600; presets 0.5 / 1 / 1.5 min per question or own minutes; the practice rules in one plain line. Step 3 Review & Publish: "X questions extracted · Y need attention", Show only issues / Show all, collapsible rows (problems open). "Publish Mock Test (All Questions & Answers)" and "Save as Draft" each send the existing one-transaction import (0030) — no new server path. "Create blank mock test" stays as the secondary action. The PDF is still read in the browser only. | `admin/ui/pdf-import.js`, `admin/ui/mocks.js` |
| D80-2 | **Study Resources: batch upload.** One picker takes many PDFs; each file gets a queue row with its title (file name without `.pdf`), a category ((a) Summary Notes / (b) MCQs / (c) Mind Maps / Other), its own status and Remove. Each file is checked in the browser first (`.pdf` name, ≤ 15 MB, `%PDF-` signature); uploads go one at a time ("Uploading 2 of 5…"), each to the unchanged upload endpoint, so one failure never blocks the rest and a failed file can be retried. The subject shows its course(s) and price ("Free" or ₹ / validity) with **Set / Change Pricing** in a dialog (the same Free/Paid switch and plan editor as Courses & Pricing). | `admin/ui/resources.js` |
| D80-3 | **Safe delete.** Every Delete opens an accessible confirmation (`<dialog>`, `role="dialog"`, `aria-modal`, labelled and described; Cancel focused first; Escape/backdrop = no) that says what goes. When the server refuses, the owner sees why in plain English and a one-click fallback (Unpublish / Archive / Remove from sale). New in 0032: `cms_delete_course` (refused for any order, entitlement — revoked included —, review, or a Free course; plans and links go, subjects/files/mocks stay; the unused thumbnail file is removed from R2 after commit), `cms_delete_plan` (refused once any order used it), `cms_delete_mock` (refused for any attempt — D28 —, order or mock entitlement). `cms_delete_node` now refuses a chapter with practice MCQs as `IN_USE` instead of a raw FK error. Resources keep their existing rule: only a never-published, unlinked draft is deleted (row, then its R2 objects); published ones show a one-line "archive instead" note. Blog/announcement drafts keep their rule and get the dialog. Payment rows, entitlements of students, attempts and audit rows are never deleted. | `0032`, `lib/cms/*`, `admin/ui/common.js` and each tab |
| D80-4 | **Free / Paid.** Free uses the existing `free_for_registered` flag (0023), now with an owner switch (`cms_set_course_free`), because `price_plans` refuses ₹0 (₹1–₹1,00,000 CHECK) and 0023 already grants free access correctly. **Defaults pending owner confirmation:** (Q1) Free ON archives the course's live plans in the same transaction and grants every existing profile once (revoked rows are not re-granted); (Q2) Free OFF stops new grants and keeps the free entitlements already given; (Q3) a student who paid keeps their paid row and expiry. Paid is any ₹ amount with validity days through the existing plans (e.g. ₹499 / 180 days, ₹4,999 / 365 days). | `0032`, `admin/ui/courses.js`, `course-plans.js` |
| D80-5 | **Tab names and subtitles.** Courses & Pricing, Study Resources, Previous Papers, Practice MCQs, Mock Tests, …; each tab opens with one plain line (e.g. "Import MCQ PDFs into interactive quizzes"). Owner screens say "course" (not "package") and "Chapter-wise MCQs" (not "e-book"); student pages are unchanged. | `admin/index.html`, `admin/app.js`, `model.js` |

Release impact: **not frontend-only.** 0032 brings the production ledger to 29; it needs a backup, an up/down/up rehearsal on a Neon branch and a D80 release tool before deploy. Rollback: `db/rollback/0032_admin_safe_delete_free_toggle.down.sql` (drops the four functions; restores the 0008 bodies of `cms_delete_node` and `cms_admin_course_json`). Until 0032 is applied, the new Delete / Free buttons answer with a server error and change nothing.

Tests: `test/d80-admin-self-service.test.js` (auto time limit and presets; 3-step flow and atomic import; batch queue validation, sequential upload, failure isolation, retry; Free/Paid routes and price line; delete routes, refusals and owner gate; the dialog and fallback in a DOM shim; subtitles and naming), `db/tests/test_0032_admin_safe_delete_free_toggle.py` (allowed and refused deletes, Free on/off grants, practice-chapter IN_USE, owner gate, grants, rollback — runs in CI on Postgres 18). Browser run on the local UI mock with the production CSP enforced at 320, 390 and 1440 px, light and dark: 37/37 owner checks and 9/9 student checks (answer, submit with a wrong and a blank answer, Correct / Wrong / Not answered with the right answer and explanation, Practice again), 0 axe WCAG 2.2 AA violations, no horizontal overflow.

## D81 — Delete from the "Your courses" list [Owner request, 2026-12-04; builds on D80 main `2a197e0`; frontend only; no database change; needs D80 + 0032 live]

| Item | Decision | Where |
|---|---|---|
| D81-1 | Each row of **Your courses** shows a **Delete** button beside its status badge, so a mistake course can be removed without opening it (the editor's Delete stays). Both call one shared `deleteCourse()`: the D80 dialog names the course; on confirm it calls `cms_delete_course` (0032) and the list redraws at once; when 0032 refuses (Free, orders, students, reviews) the dialog explains why in plain English and offers one click to **Unpublish** (published course) or **Archive** (draft). Each button's accessible name is "Delete <course>". On a narrow row the title wraps by words and the badge + Delete move together to their own line. | `admin/ui/courses.js`, `admin/admin.css` |

Tests: `test/d81-course-row-delete.test.js` (shared action, exact course + version, fallback per status, row markup, no-squeeze layout). Browser run on the local UI mock with the production CSP enforced at 320, 390, 1440 and 1920 px, light and dark: 14/14 checks (row layout, dialog naming, Esc + focus return, delete refreshes the list, refused Free course → Unpublish), 0 axe WCAG 2.2 AA violations, no horizontal overflow.

## D82 — Owner full delete control and a three-level Study resources view [Owner request via the developer, 2026-12-04; migration 0033; builds on D81 main `f4353bb`]

| Item | Decision | Where |
|---|---|---|
| D82-1 | **Any course can be deleted**, including a Free course and one with students, paid students, orders or reviews. In one transaction 0033's `cms_delete_course` removes the course's entitlements (every source, **paid included**: answer "Remove all, with warning"), reviews, mock links, price plans and the course (subject, file and analytics links cascade). Subjects, chapters, files and mock tests stay. The confirmation dialog first says what students lose, using real counts from the owner record's `deleteImpact`: live now, Free for everyone, N students with access, M of them paid (refund from Razorpay), R reviews. | `0033`, `admin/model.js deleteWarning`, `ui/courses.js` |
| D82-2 | **Any mock test can be deleted, attempts included.** This amends D28 for owner-initiated deletion only: deleting a mock deletes its attempts permanently. The developer recorded it as confirmed for the client on 2026-12-04; **Srinivas's own written confirmation is required before 0033 is applied to production.** No scheduled or automatic deletion of attempt detail exists or is approved. The dialog states how many results, from how many students, and how many attempts are running right now. | `0033`, `ui/mocks.js` |
| D82-3 | **Financial records are never deleted or rewritten.** The four product foreign keys on `cms.orders` are dropped, following the existing rule for `user_id` ("the financial record outlives the account"). Every order keeps its original course, plan and mock ids and its snapshot (title, days, amount). The snapshot CHECK and the immutability trigger are unchanged. The delete's `cms.audit` row lists each removed paid entitlement (student, order, expiry) and every order that referenced the product, so refunds can be traced. | `0033` |
| D82-4 | **A checkout paid after its product was deleted** is recorded (order `verified`, because the money arrived). Nothing is granted; one `product_deleted` payment anomaly flags it for a refund. The function returns `anomaly`, which the webhook and reconcile already treat as settled, so there is no retry loop. The product row is locked `FOR KEY SHARE`, so a delete running at the same moment either completes first (anomaly) or waits and then records the grant in its audit row. | `cms_payment_captured` (0011 body + guard) |
| D82-5 | **Study resources is a three-level drill-down.** Level 1, All Subjects: a card per subject with course price badges (Free / ₹ lowest live plan / No price), chapter count, Open, Delete, and **+ New Subject**. Level 2: breadcrumb `All Subjects › Subject`, **Set / Change Pricing** (the D80 dialog for each linked course), chapter cards with file count, Open, Delete, and **+ New Chapter**. Level 3: breadcrumb `All Subjects › Subject › Chapter` and four folder cards, (a) Summary Notes, (b) MCQs, (c) Mind Maps, Other, each listing its files with status, Publish/Unpublish, Delete and order, plus **+ Batch Upload PDFs** in the folder (the D80 queue, limited to that folder's kinds). Subject and chapter Delete keep the D80 `IN_USE` refusal; no force delete was asked for. | `ui/resources.js`, `admin.css` |

Rollback: `db/rollback/0033_owner_full_delete.down.sql` restores the foreign keys, the anomaly kinds and the 0011/0032/0031 function bodies byte for byte. It **refuses** once any order points at a deleted product; in that case roll back the application only (D81 ignores the new JSON keys). Tests: `db/tests/test_0033_owner_full_delete.py` (9) and the 0032 refusal tests now run on a database unwound to 0032; `test/d82-owner-full-control.test.js` (10).

## D83 — New mock tests default to unlimited attempts [Owner request, 2026-12-05; frontend only; no database change; builds on D82 main `d1d9575`]

| Item | Decision | Where |
|---|---|---|
| D83-1 | **(REQ-CMS-06) A new mock test made in Admin → Mock Tests starts with unlimited attempts.** "Attempts allowed (blank = unlimited)" now starts blank instead of 1, so "Practice again" (D76-2) is offered after every submission; the owner can still type 1–100. Existing tests keep their saved value. The PDF importer already saved unlimited (D76-1) and is unchanged. The database column was always NULL = unlimited. | `admin/ui/mocks.js` |

Tests: `test/d83-demo-readiness.test.js` (2). Razorpay LIVE, CSP, auth/session, the homepage and the D70 reader are untouched.

## D85a — Four independent product tabs, a four-card homepage row, and an MCQ PDF importer that reads the client's sample formats [Client requirements Part 1, 2026-12-05; frontend only; no database change; builds on main `669cd7b`]

| Item | Decision | Where |
|---|---|---|
| D85a-1 | **(REQ-CMS-04) Model Question Sets is its own owner tab.** Tabs are grouped Bundles (*Courses & Pricing*) / The four products (*Study Resources*, *Previous Papers*, *Model Question Sets*, *Mock Tests*) / Site. The new tab is the D82 drill-down in a `sets` mode: exam folders → topics → question-set (`MCQ_PDF`) files; a new folder is saved as "Model Question Sets — <Exam>", the title the public pages already read (D42). Study Resources no longer lists exam folders. Retained implementation choice: one shared module, no server change. | `public/admin/index.html`, `app.js`, `ui/resources.js`, `ui/question-sets.js` |
| D85a-2 | **(REQ-WEB-01) The homepage shows the four products in one row** in the client's order (Study Material, Previous Papers, Model Question Sets, Mock Tests): 4 columns from 1100 px, 2 × 2 from 768 px, stacked below; the D75 live counts and owner overrides are unchanged. Replaces the D71/D73 feature card + "Coming next" row. | `public/index.html`, `static/css/home-mobile.css`, `static/js/home-content.js` |
| D85a-3 | **(REQ-MOCK-01) The MCQ PDF importer reads the client's Dec 2026 samples.** Adds `Q.1` numbering, numeric `Ans 1.`–`4.` options (response sheets; `Chosen Option` is never taken as the answer), several options on one line, `48.` with no space, a lone `150.`, figure-only options, and an end-of-paper answer key (`1 D 51 A 101 E`; `E`/missing → left for the owner). Nothing is guessed: answers printed only as tick images are left blank with a note. Zero questions can still never be saved (client check, import route, migration 0030). | `public/admin/pdf-mcq.js`, `ui/pdf-import.js` |
| D85a-4 | **(REQ-MOCK-01, REQ-CMS-04) Review fixes (PR #74).** Importer: an answer key counts only under a header ("Answer Key", "Question No Answer keys") or, with no header, after the last question, and a headed key in the middle no longer drops the questions after it; when numbering restarts per section, the n-th "1" in the key answers the n-th question 1, and a number whose count differs between questions and key is left for the owner with a note; a note just above the key ("*E stands for grace marks") never joins the last option; key letters run to F, and E or F is an answer when the question has that option, unless the paper calls E a grace mark; "(a) … (b) …" statements in a stem go back to the stem when the real options start at "A)" in the other case; a cut inside a wrapped option ("as in (B) below") is undone when the real (B) follows, and a label in another style is never a cut. Owner tabs: a second exam folder for the same exam (archived or not, any case) is refused; a folder whose course link fails is still shown, with an alert; archived subjects and exam folders are listed with Restore; a request that ends after a tab switch no longer moves the other tab's position; the group labels also show in the phone tab strip. | `public/admin/pdf-mcq.js`, `ui/resources.js`, `admin.css` |

Tests: `test/d76-pdf-mcq.test.js` (synthetic text of every new pattern; the sample PDFs hold a candidate's personal details and are not committed), `test/admin-modules.test.js`, and updated D74/D80/D82/home/site tests. Real-PDF proof (not committed): in headless Chrome with the vendored PDF.js, the 150-question booklet goes from 139 unanswered to 149 read / 148 ready, and the 120-question response sheet from 1 to 120 read (answers to choose). The 28 AAI PDFs (D76) were not on this machine to re-run. Razorpay LIVE, CSP, auth/session, D70 reader and brand colours are untouched.
Tests: `test/d76-pdf-mcq.test.js` (synthetic text of every new pattern, and one case per D85a-4 importer fix; the sample PDFs hold a candidate's personal details and are not committed), `test/admin-modules.test.js`, `test/d85a-question-sets-tab.test.js` (the tab through its real render path on a DOM fake), and updated D74/D80/D82/home/site tests. Real-PDF proof (not committed): in headless Chrome with the vendored PDF.js, the 150-question booklet goes from 139 unanswered to 149 read / 148 ready, and the 120-question response sheet from 1 to 120 read (answers to choose). The 28 AAI PDFs (D76) were not on this machine to re-run. Razorpay LIVE, CSP, auth/session, D70 reader and brand colours are untouched.

## D85 — Previous Papers grouped by Subject / Category [Client requirements, 2026-12-05; migration 0034; builds on D85a (PR #74)]

| Item | Decision | Where |
|---|---|---|
| D85-1 | **(REQ-CMS-04, REQ-PAPERS-06) Every previous paper belongs to one owner-made Subject / Category folder** (e.g. AAI, NMDC, BHEL). 0034 adds `cms.paper_subjects` (title unique ignoring case, display order, one default) and `cms.paper_metadata.subject_id` (NOT NULL, default = the default subject). Existing papers, and every upload from an app that sends no subject (D84), land in the default **"General"**, which can be renamed but never deleted. A folder is an owner filing choice, not paper metadata: D29 / REQ-PAPERS-01 still hold (the importer invents no subject; a paper with no metadata row gets an empty one, nothing more). `cms.assets` and `cms.asset_objects` are untouched, so storage keys, SHA-256 checksums, provenance and the access tier are byte-identical (proved across up and down). | `db/migrations/0034_paper_subjects.sql` |
| D85-2 | **Owner: Admin → Previous Papers opens on All Subjects** with **+ New Subject**, **Rename** and **Delete** (not on the default). A subject opens its papers: batch PDF upload straight into it (no thumbnail), Publish / Unpublish, **Move** to another subject, the Public / Signed-in / Entitled access choice, and Delete or Archive under the existing D80 rule. Deleting a subject moves its papers to the default first and never deletes a paper or file. Display order is stored and served; there is no reorder button yet (not asked for). On a database before 0034 the page shows one fixed "General" folder and no subject controls. | `admin/ui/papers.js`, `admin/model.js paperFolders`, `lib/cms/*` (4 owner routes) |
| D85-3 | **(REQ-WEB-01, REQ-PAPERS-06) Public `/previous-papers/`** lists the subjects that have published papers, in the owner's order, with paper counts and **Open papers**; `?subject=<id>` lists that subject's papers with search / sort and **Read on Website** into the D70 reader ("Course access required" where the server says no). Both levels reuse the D84 ledger. Retained implementation choice: a query parameter, not `/previous-papers/<subject>/`, because Pages serves static files and a Worker is only for secret-bearing work (CLAUDE.md); owner-renamable titles would also make path slugs unstable. Before 0034 no paper has a subject, so the page lists the papers directly. `/library/#previous-papers` groups by subject too; the homepage card and the site assistant now link to `/previous-papers/`. | `public/previous-papers/`, `static/js/pages.js`, `site.css`, `home-content.js`, `receptionist.js`, `sitemap.xml` |

Rollback: `db/rollback/0034_paper_subjects.down.sql` restores the three 0008 function bodies (checked byte for byte; no migration between 0008 and 0034 redefines them), drops the four functions, the column and the table, and keeps paper-subject audit rows (target check restored NOT VALID). The D85 app on a rolled-back database falls back to the flat list. Tests: `db/tests/test_0034_paper_subjects.py` (8; the full SQL suite, 542, passes on Postgres 18), `test/cms-learn-api.test.js`, `test/pages.test.js` (6), `test/reader.test.js`, `test/admin-model.test.js`, `test/seo.test.js`. Browser run on the local UI mock, headless Chrome: 15/15 owner checks (create, upload into a subject, publish, move, rename, delete → papers to General, public levels follow) and 0 axe WCAG 2.2 AA violations with no horizontal overflow at 320, 390, 768 and 1440 px, light and dark, on 7 pages (56/56). Razorpay LIVE, CSP, auth/session, the D70 reader and brand colours are untouched. 0034 is **not applied** to production; it needs the owner's go-ahead and a backup first.

## D86 — Per-item Free / Paid pricing, single-item checkout, and bundles [Client requirements Part 2 ("D85b"), 2026-12-05/06; migration 0035; builds on D85 (PR #75)]

| Item | Decision | Where |
|---|---|---|
| D86-1 | **(REQ-PAY-01, REQ-CMS-04) Every level can be Free or carry its own ₹ price, set independently by the owner.** Course / bundle: the existing course plans and Free switch (D82). Subject and chapter: a new Free switch (`free_for_registered`) and an optional own price. Document, study resource, question set and previous paper: Free by "Who can open it" (Signed-in / Public, unchanged) or Paid with an optional own price. Mock test: the existing standalone plans plus a new Free switch. A price is `cms.item_prices` (one live row per item, integer paise ₹1–₹1,00,000, owner-set validity 1–3650 days, default 365, on/off sale). New items stay unpublished by default; the price fields sit in the upload and create forms. | `db/migrations/0035_item_pricing.sql`, `admin/ui/item-price.js`, `resources.js`, `papers.js`, `resource-row.js`, `course-outline.js`, `mocks.js` |
| D86-2 | **Unified access rule ("ANY of", chosen by the client, 2026-12-06): an item opens when it is Free, OR the student bought it, OR the student holds an active parent subject / chapter / course (bundle) entitlement.** A Free subject or chapter therefore opens everything inside it, like a Free course; the owner page says so next to the switch. One SQL rule (`cms_can_read` → `cms_item_covered`) feeds both the reader list and the R2 signed-URL key, so the UI lock and the file lock cannot disagree. Retained implementation choice: **placed mock tests are not unlocked by a subject or chapter purchase** (they open only through a course or their own plan, as before); fails closed. | `0035` §5 |
| D86-3 | **(REQ-PAY-02, D11.1) Single-item checkout reuses the existing payment path unchanged in its invariants.** The browser sends only `{targetType: "item", planId: <price id>}`; `cms_create_order` reads amount and validity from Postgres, refuses Free, off-sale, removed and already-covered items (`NOT_PURCHASABLE` / `ALREADY_ENTITLED`), and snapshots the item in the immutable order. The raw-body HMAC webhook (`lib/razorpay-webhook.js`, not modified) still requires `payment.captured` AND `status == "captured"`; `cms_payment_captured` locks the order `FOR UPDATE` first, compares the stored amount (tampering → `mismatch`, nothing granted), grants once under the unique `(user_id, target)` index, and a duplicate delivery writes nothing. Renewal adds the validity to an active grant (D33 rule). Course and mock orders and entitlements are untouched (proved by the rollback snapshot test). | `0035` §4, §6–§8, `lib/checkout.js` |
| D86-4 | **Student side:** every subject, chapter, document and paper shows **Free**, **₹X**, or **Locked · ₹X** with **Buy ₹X**, from the public `GET /api/prices` (edge-cached like the catalogue; on-sale items only, no internal flags). Badges are display only; access always comes from the server. A subject or chapter the student can already open in full (bought, or through a bundle) shows no Buy. A Free mock test shows "Free for signed-in students" and no plans to a signed-out visitor; signed in, the server's access check gives **Start**. **Buy** goes to the new `/buy/?price=<id>` page (noindex), which carries the same Razorpay checkout CSP as the course and mock detail pages; the strict site CSP is otherwise unchanged. | `public/buy/`, `static/js/pages.js`, `learn.js`, `scripts/build-config.mjs`, `functions/api/prices.js` |
| D86-5 | **Bundles are courses (no new model).** The Courses & Pricing tab already gives name, optional thumbnail, linked subjects, linked previous papers ("Add to course…" on each paper row), validity, sale price and **Original price** (0015), on / off sale and publish / unpublish; a bundle purchase opens everything it links (tested). | existing `admin/ui/courses.js`, `course-plans.js`, `resource-row.js` |
| D86-6 | **D29 Previous Papers tier:** the "Open, fails closed until the client decides" default is now decided per paper by the client (Free or Paid with a price). Paper bytes, R2 keys, SHA-256 and provenance are untouched. | — |
| D86-7 | **A bought subject or chapter cannot be deleted**, even when empty (`IN_USE`), so a paid grant never disappears and the owner never sees a bare "Not found". Documents were already protected (only never-published ones can be deleted). | `0035` §10 (`cms_delete_node`) |

Rollback: `db/rollback/0035_item_pricing.down.sql` **refuses while any item order or item entitlement exists** (financial records), otherwise restores the immediately previous bodies of `cms_orders_immutable`, `cms_order_json`, `cms_grant_payment` (0010), `cms_create_order` (0011), `cms_can_read`, `cms_can_take_mock` (0020), `cms_payment_captured` (0033) and `cms_delete_node` (0032), and drops the new functions, constraints, columns and tables. Rehearsed up → down → up on Postgres: access for course-, mock- and un-entitled students is identical before and after, and nothing of 0035 is left after down. Tests: `db/tests/test_0035_item_pricing.py` (12; full SQL suite 554 passes), `test/d86-item-pricing.test.js` (9), `test/checkout.test.js` (forged amount / item fields ignored), plus updated build-config, shell and route-inventory tests (Vitest 1414). Browser run on the local UI mock, headless Chrome: 24/24 owner + student checks (price a paper and a subject, chapter Free ↔ Paid, ₹0 refused, Locked · ₹49 → Buy → Razorpay stub opened with the server's 4900 paise → verified-grant stand-in → unlocked, re-buy refused, no Buy on a bought subject, Free mock without plans) and 0 axe WCAG 2.2 AA violations, no horizontal overflow, at 320 / 390 / 1440 px light and dark on 5 pages (30/30). Razorpay LIVE, auth/session, the D70 reader and brand colours are untouched. 0035 is **not applied** to production; it needs the owner's go-ahead and a backup first.

## D87 — Mock Test PDF importer reads the "PSU Finance Elite" question banks [client ZIP "part 65 to part 150", 2026-12-06; extends D76-1; no migration]

| Item | Decision | Where |
|---|---|---|
| D87-1 | **Why every Elite PDF read 0 questions:** they number questions on across parts (`Q1281.` … `Q6201.`), and the question pattern allowed at most 3 digits. A `Q`/`Question` prefix now allows 4 digits; a bare number stays 1–3 digits, so a year such as `2013.` never opens a question. Options `A.`–`D.`, `Answer: X` and `Explanation:` already matched. | `admin/pdf-mcq.js` (`Q_RE`) |
| D87-2 | **₹ printed as a box.** These PDFs were made without a ₹ glyph and print a ZapfDingbats ■ there (PDF.js reads it as `n`: "n1,500 lakh"). `pageLines(items, styles)` reads a lone `n` in a font with no metrics (a built-in symbol font) as ■, and as **₹** right before an amount (`■1,500`, `■(580)`); any other ■ is kept as printed (one, a missing superscript). Without `styles` the output is unchanged. | `admin/pdf-mcq.js`, `admin/ui/pdf-import.js` |
| D87-3 | **Verified on the real files (not committed; vendored PDF.js 6.3.289):** 107 PDFs (105 unique; `Part65 (1)` and `Part80 (1)` are byte-identical copies), 2,142 questions, each with 4 options, an answer matching the PDF's own `Answer:` line and an explanation, 0 notes; 2,522 amounts restored as ₹. The 28 AAI PDFs (2,757 questions) give byte-identical results to the previous parser. The scanned-PDF refusal and the "no questions, nothing can be saved" stop are unchanged. | `test/d87-pdf-elite.test.js` |
| D87-4 | **Content facts for the client (importer reproduces them faithfully):** the correct answer is **A** in 2,093 of 2,142 questions (B in the other 49; never C or D); Parts 309 and 311 each print a 21st question (`Q6161`, `Q6201`) whose number is reused by a different first question in Parts 310 and 312. | — |

## D88 — Strict paywall, Study Material without Model Question Sets, and subject / chapter Publish [client hotfix request, 2026-12-06; migration 0036; amends D86 for document access policies]

| Item | Decision | Where |
|---|---|---|
| D88-1 | **"Paid content opens for free" — cause.** The server was already refusing unpaid students (production check: 0 of 9 students could read the ₹1 "leases" document), but the page looked for a price on the *document* only. A document under a priced **chapter or subject** therefore showed **Read on Website** to signed-out visitors (and "Course access required" with no Buy to students), and the owner, who opens everything, saw no price at all. The page now takes the price of the document, else its chapter, else its subject (`priceOf`) for Locked · ₹ / Buy, and the Model Question Sets cards use the same rule. | `public/static/js/pages.js` |
| D88-2 | **A file's access policy never beats a price (client rule; amends D86, where the document's own policy decided).** `public` / `authenticated-free` open a document only when it has no live (non-archived, on sale or not) price on itself, its chapter or its subject, and it is not in a course that is not Free and has a live plan (`cms_asset_paid`). Otherwise the `entitled` rule applies: own purchase, bought or **Free** parent (the D86 Free subject/chapter toggles keep their precedence), or a bundle. A priced document is therefore sold whatever its policy (`cms_create_order`), and the public catalog reports it as `entitled` so no page labels it Free. | `0036_subject_publish_paid_lock.sql` |
| D88-3 | **Study Material shows Study Material only.** `/library/` no longer lists the Model Question Sets folders (`Model Question Sets`, `Model Question Sets — <Exam>`); they live on `/model-question-sets/`. A course's own library view (`/library/?course=`) still follows that course's outline. The homepage counts already separated them (D77). | `pages.js` renderLibrary |
| D88-4 | **Subject and chapter Publish / Unpublish.** `cms.subjects.published_at` (existing subjects backfilled as published; **new subjects start unpublished**) and `cms.chapters.published_at` (existing and new chapters published; a chapter can be unpublished on its own). `cms_is_visible` requires both, so catalog, reader, counts and public prices follow; an unpublished subject or chapter is not sold, and a course's public outline (`cms_public_catalog`) no longer names it. Admin → Study Resources and Model Question Sets folders: a Published / Unpublished badge and a Publish / Unpublish button on every subject card, the subject page and each chapter row (`POST /api/admin/node-published/(subject|chapter)/:id`). Publishing makes a subject visible on Study Material at once, without a course. Previous Papers subjects (D85, `cms.paper_subjects`) are folders only: each paper keeps its own Publish. | 0036, `lib/cms/*`, `admin/ui/resources.js` |
| D88-5 | **Owner preview.** On public pages the owner (psu-auth marker, display only; the server still decides) sees "Owner preview: students see Buy ₹X" beside priced items. | `pages.js`, `site.css` |
| D88-6 | **Not changed:** the free AAI bundle (5 of 5 readers of the Model Question Sets are its holders; working as designed, D41/0023); a refused document read still answers **404 "Document unavailable"** (D-era choice that hides whether a paid file exists; R2 is never read), while a refused mock start answers 403 (42501); Razorpay live mode, CSP, D70 reader. Rollback `0036…down.sql` restores the exact 0034/0035/0008 bodies and grants (test-proven byte-identical). | — |

## D89 — The homepage follows publishing within seconds; a published subject with no published file is flagged [client hotfix request, 2026-12-07; no migration]

| Item | Decision | Where |
|---|---|---|
| D89-1 | **Why "Accounting" was missing (read-only production check, 2026-12-07).** The homepage sync was working. Accounting and its chapter were published, but the chapter's only file had been unpublished on 2026-12-06 21:57 IST and never republished; the later Publish clicks were the D88 *subject* button. `/api/catalog` therefore had no Study file, and the card correctly said Coming Soon. No homepage card is pinned (Admin → Homepage holds only a hero override). | — |
| D89-2 | **Rule kept (client choice):** a card is Available Now while at least one item a visitor can open is published (Study Material: a study file outside the Model Question Sets folders; Model Question Sets: a topic with a published set; Previous Papers: a paper; Mock Tests: a mock), unless the owner pins it in Admin → Homepage. A published subject with no published file does not open the card. | `home-content.js` (unchanged rule; new tests) |
| D89-3 | **Admin says so.** A published subject, exam folder or chapter whose chapters hold no published file shows "No published files: students see nothing in this … yet" beside its Published badge (a chapter of an unpublished subject is not flagged: its subject's Unpublished badge already says it). | `admin/ui/resources.js` |
| D89-4 | **Freshness (client choice; amends D22.1).** The public catalogue reads (`/api/home`, `/api/catalog`, `/api/courses`, `/api/mock-tests`, `/api/prices`, `/api/blog`, `/api/reviews`) answer `public, max-age=0, s-maxage=10`: no browser copy and an edge copy of at most 10 s (was 30 s + 60 s ≈ 90 s). Owner messages now say "about 10 seconds". `/api/announcements` stays `no-store`. | `lib/cms/http.mjs` |
| D89-5 | `/library/` lead text no longer speaks of AAI question sets (moved off this page by D88-3); its per-subject line counts chapters, not topics. | `library/index.html`, `pages.js` |

## D90 — Study Materials and checkout say exactly what is bought; one document per row; empty items hidden [client request, 2026-12-07; no migration, no server change]

| Item | Decision | Where |
|---|---|---|
| D90-1 | **Layout (amends D71/D77 presentation).** On `/library/` every document is one full-width row: title and type ("Summary · PDF") on the left, one single-line action on the right, hairline dividers, rows ≥ 44 px. Below 576 px the action moves under its title; each control still stays on one line. Previous-paper rows use the same layout. Scoped to `#library`; the D84 question-set lists are unchanged. | `pages.js`, `site.css` |
| D90-2 | **Explicit purchase scope (amends the D86/D88 labels).** Subject header: "N chapters · M documents · Free / Unlocked / Paid / Partly paid", then "Complete subject: X — Includes all N chapters (M documents)" with **Buy full subject · ₹…**. Chapter: "Chapter: X — Includes all N files in this chapter" with **Buy full chapter · ₹…**. A file with its own price: "Locked · ₹9" with **Buy this file · ₹9**. A file locked only by its chapter's or subject's price says "Locked · in this chapter / subject" and has no Buy of its own, so a file row never sells more than the file. Owner: one line, "Owner preview · Students see: Buy full subject ₹1,000" (replaces D88-5's wording). Display only: the server still decides access and amount. | `pages.js` |
| D90-3 | **`/buy/` "What you are buying"** before the Pay button: type (Full Subject, Full Chapter, Single Document, Previous Paper; courses and mock tests keep their own checkout pages), exact title, Subject › Chapter, included contents from the public catalogue (a subject's published chapters with document counts; a chapter's documents; or "1 PDF document (in-site protected reader)"), access period and price. `startCheckout` and its payload are unchanged. | `learn.js`, `site.css` |
| D90-4 | **Empty items hidden (amends REQ-COURSE-05 / D77-(b)).** "(b) MCQs" shows only for a chapter with an MCQ PDF or at least one published practice question; the Practice MCQs link only with ≥ 1 question. Counts come from the public course outlines (`/api/courses`), so a chapter in no published course shows no Practice MCQs (fail closed; production has 0 practice questions on 2026-12-07). "Coming soon for X" appears only when a chapter with practice questions has no document yet; the guessed "Not published yet: …" kinds line (D71) is removed. | `pages.js` |
| D90-5 | **Admin.** Each chapter row in Study Resources / Model Question Sets says "Practice MCQs: N questions — shown on site" or "0 questions — hidden on site", read from the same public outline the site uses. | `admin/ui/resources.js` |
| D90-6 | **Not changed:** database (ledger 33/33), Workers / server files, RAZORPAY_ALLOW_LIVE, CSP, D88 paid lock, Study Material / Model Question Sets split, D70 reader, brand colours. | — |

## D91 — A priced Mock Test is locked to everyone who has not paid for it [urgent security fix, 2026-12-07; migration 0037]

Production finding (read-only, aggregates only): the newest published Mock Test had a ₹1 standalone plan but was linked, by the PDF importer's default tick, to the Free "AAI Finance Course Bundle". Every student holds a `free-registered` entitlement to that course, so `cms_can_take_mock` opened the test to all of them. 0 orders, 0 standalone grants; 1 submitted attempt by 1 non-owner student, which is kept (D28). No priced document or chapter sits under a subject of a Free course, so Study Resources are unaffected.

| Item | Decision | Where |
|---|---|---|
| D91-1 | **The rule (amends D86-3 / D76-1 for mock tests only).** A non-owner may take a published test only when: (a) it is marked Free **and** has no non-archived price; (b) they hold an active standalone purchase; or (c) they hold an active entitlement to a linked course **that is not a `free-registered` signup grant** — a paid, bought or owner-granted course still includes it. A price is any non-archived `mock_price_plans` row, on sale or not (D88 precedent); it is the only Mock Test price (`item_prices` has no mock kind). A Free course, subject or chapter never opens a priced test; a test's Subject → Chapter placement only groups it on the page and grants nothing. | `0037_mock_paywall.sql` (`cms_mock_paid`, `cms_mock_via_course`, `cms_can_take_mock`) |
| D91-2 | **One rule everywhere.** `mock_test_detail`, `my_mock_tests`, `mock_start` and `cms_create_order` follow D91-1: a Free-course student can buy the priced test (no ALREADY_ENTITLED, no NOT_PURCHASABLE), the verified webhook then opens it. `cms_public_mocks` adds `free`, and a priced test no longer lists Free courses under "Included in"; `cms_public_item_prices` no longer lists a priced test as Free. Running attempts are not re-checked (none were running). | 0037 |
| D91-3 | **Free and a price never coexist.** Marking a test Free archives its prices; adding a price clears the Free flag. Either takes effect on the next request. | 0037 `cms_set_item_free`, `cms_create_mock_plan`; admin `item-price.js` note |
| D91-4 | **Importer.** No course is pre-ticked; Free or Paid (₹, days) is required; "Save as Draft" is the primary action. The test is imported as a draft in one transaction (0030), then made Free or priced, and published last — a failure part-way leaves an unpublished test, never an open one. Create Mock Test already saved unpublished with a Free / Paid choice. | `admin/ui/pdf-import.js` |
| D91-5 | **Public UI.** A priced test the viewer cannot take shows "Locked · ₹X" and "Buy Mock Test · ₹X" (to the detail page's checkout), never Enroll / Start; the list asks `my_mock_tests` for a signed-in student. The owner sees one line: "Owner preview · Students see: Buy Mock Test · ₹X". A Free test says "Free for signed-in students". The lock is the server's; the page only labels it. | `static/js/learn.js` |
| D91-6 | **Practice MCQs** under an unpublished subject or chapter are refused to non-owners (D88 publishing applied to `cms_can_practice`). | 0037 |
| D91-7 | **Audit.** Every `/api/admin/*` route (read from the router) answers 401 logged out and 403 for a student, with `private, no-store`; public catalogue reads keep `public, max-age=0, s-maxage=10` (D89). | `test/d91-admin-route-audit.test.js` |
| D91-8 | **Not changed:** payment / auth Worker files, webhook verification, RAZORPAY_ALLOW_LIVE, CSP, D20, D70 reader, D88 document lock, D86-3 for subjects / chapters / documents. Rollback `0037_mock_paywall.down.sql` restores each function's earlier body and grants byte-for-byte. | — |

## D92 — Live owner analytics, homepage save confirmation, and no Free parent over a price [2026-12-07; migration 0038]

Production finding (read-only, aggregates only, 7 Dec 2026): 113 priced files, 0 readable by a non-payer, 0 readable anonymously; 2 priced chapters, 0 Free subjects or chapters, 1 Free course, 0 priced papers. Nothing was exposed. The rules still had a latent gap (D86 precedence, kept by D88-2): a **Free subject or chapter, or a Free course's signup grant**, opened a document, chapter or practice set that had **its own price**. A single owner click could have opened paid content. 0038 closes it before it can happen.

| Item | Decision | Where |
|---|---|---|
| D92-1 | **A Free parent never opens a priced child (amends D86-3 / D88-2).** A Free chapter covers only files with no price of their own. A Free subject covers only files whose file and chapter are unpriced. A Free course (`free-registered` entitlement) covers only items with no price on the file, chapter or subject. Paid and owner-granted course entitlements, item purchases and bought subjects/chapters still open everything they include. The same rule applies to Practice MCQs (`cms_can_practice`). A priced chapter under a Free subject is for sale. | 0038 `cms_item_covered`, `cms_can_practice`, `cms_create_order` |
| D92-2 | **Free and a price never coexist on a subject or chapter** (as D91-3 for tests). Marking one Free archives its own prices; setting a price clears Free. | 0038 `cms_set_item_free`, `cms_set_item_price` |
| D92-3 | **Previous Papers.** A priced paper ignores its Public / Signed-in tier (D88-2, unchanged) and reads "Locked · ₹X" with "Buy this paper · ₹X". A refused signed-in read answers 404 before any R2 read; a refused anonymous read answers 401, also before any R2 read (D88-6, unchanged). The paper opens after its verified purchase or through a paid bundle that includes it. File-row owner notes read "Owner preview · Students see: …". | `pages.js`; 0036 `cms_can_read` |
| D92-4 | **Owner analytics summary.** `cms_owner_analytics` adds `summary`, computed live on every request. It holds: students, verified, new sign-ups in range and paying students (active paid course, item or test access, owners excluded); active paid bundles, items and tests; verified orders and revenue all time; published Study Resources, Previous Papers, Model Question Sets and Mock Tests, counted from the same public functions the homepage reads. The route stays owner-only and `private, no-store`. | 0038; `analytics.js` |
| D92-5 | **Analytics page.** Three card groups: Users; Revenue & orders (₹ in Indian grouping); Content & learning (including pending reviews and unresolved feedback). Also "Last synced: HH:MM:SS IST", a Refresh now button, and a quiet refresh every 60 s while the tab is open and visible (paused while hidden, stopped when the owner leaves the tab). Range filter, CSV (OWASP formula guard) and Save as PDF are kept. | `analytics.js` |
| D92-6 | **Website traffic stays off.** Collection needs the D38-12 Privacy Policy wording, which is not approved, so it is not switched on. Until it is, a single note replaces every event-based row in the page, the CSV and the PDF. No "Not collected" walls; the CSV carries one "Website traffic" status line. | `analytics.js` |
| D92-7 | **Homepage.** Every banner place and card field was audited: saves write to Neon and `/api/home` (s-maxage 10) applies them over the static markup, and clearing a field restores the shipped wording (the browser cache follows the server). Admin shows "View live homepage ↗" and confirms each save with "Saved — live on homepage within ~10 seconds". | `homepage.js` |
| D92-8 | **Fixed in passing.** On the owner's library at 320–390 px, the file-row preview note no longer forces sideways scroll (CSS specificity). | `site.css` |
| D92-9 | **Not changed:** payment / auth Worker files, raw-body HMAC webhook (`payment.captured` and `status == "captured"`), integer `price_paise`, RAZORPAY_ALLOW_LIVE, strict CSP, D20, D70 reader, D91 mock rule. Rollback `0038_paid_lock_items_analytics.down.sql` restores the six functions' 0017/0035/0037 bodies and grants byte-for-byte. **Open for the client:** a subject or chapter purchase does not open that chapter's Practice MCQs (practice still follows courses, as before). | — |
