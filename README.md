# Finance PSU Guide (`financepsuguide.com`)

An online learning and mock-test platform built for PSU and government finance exam aspirants (AAI, SPMCIL, CONCOR, MECL, PFRDA, CMA, and related exams). Designed around a portable, low-maintenance serverless architecture with zero base infrastructure cost inside free-tier quotas, strict server-side authorization, and protected in-browser document delivery.

---

## Core Architecture & Stack

* **Edge, Hosting & Compute:** Cloudflare DNS/WAF, Cloudflare Pages (static frontend + edge-cached public routes), and Cloudflare Pages Functions / Workers (isolated to secret-bearing and security-sensitive operations).
* **Database & Auth:** Neon Serverless PostgreSQL (`28` tracked SQL migrations, numbered `0001–0031`, with `25` guarded `.down.sql` rollback scripts) and Neon Auth (email/password with mandatory email verification + additive Google OAuth).
* **Protected Storage & Reader:** Private Cloudflare R2 buckets (`content` and `backup`, zero public bucket URLs) paired with short-lived, entitlement-gated presigned URLs and an in-browser PDF.js viewer with download and print controls removed.
* **Payments & Email:** Razorpay Checkout with atomic, idempotent server-side HMAC webhook verification (`payment.captured`), plus Brevo transactional email.
* **Automated Backups:** Scheduled GitHub Actions workflow producing AES-256-encrypted `pg_dump` archives stored in private R2 and verified via restore rehearsals.

---

## Platform Capabilities

1. **Four-Pillar Study Catalog**
   * **Previous Papers:** Flat, paginated exam paper archive delivered inside the protected browser viewer.
   * **Study Material:** Structured by **Subject → Chapter** with automatic grouping into **(a) Summary Notes**, **(b) MCQs** (chapter PDFs + interactive practice), and **(c) Mind Maps**.
   * **Model Question Sets:** Exam-specific folders (such as AAI) organized into topic-wise practice sets.
   * **Mock Tests:** Subject- and chapter-grouped timed/untimed MCQ tests with client-side PDF-to-quiz import, server-authoritative submission, right/wrong explanations, and unlimited retakes (**Practice Again**).
2. **Owner CMS (`/admin/`)**
   * Server-authorized administration panel (`cms.owners`) for managing courses, study resources, previous papers, mock tests, blog posts, instant top announcements, homepage hero/card visuals, student course entitlements/revocations, and analytics.
3. **Responsive & Accessible UI**
   * Audited across `320px–1920px` (mobile, tablet, laptop, and wide desktop) in both light and dark modes against WCAG 2.2 AA standards.

---

## Repository Layout

```text
├── serverless/
│   ├── public/            # Static pages, CSS, and client-side JS (reader, auth, admin UI)
│   ├── functions/         # Cloudflare Pages Functions (/api/* endpoints)
│   ├── db/
│   │   ├── migrations/    # Ordered forward SQL migrations (0001–0031)
│   │   └── rollback/      # Guarded rollback SQL scripts
│   ├── scripts/           # Build, backup/restore rehearsal, Neon operator, and probe tooling
│   └── test/              # Vitest unit and integration suites
├── docs/                  # Requirements, architecture, data model, API, security & decision log
└── handover/              # Acceptance register, status ledger, and operational handover notes
```

The repository root also keeps the Django/PostgreSQL reference implementation (`core/`, `config/`, `templates/`, `tests/`). It is non-production only (DECISIONS.md D18/D25).

---

## Local Development & Verification

1. **Install dependencies:**

   ```bash
   cd serverless
   npm ci
   ```

2. **Configure environment variables:**
   See the exact variable names and where each one lives in [`serverless/README.md`](serverless/README.md#environment-variables-exact-names). Local values go in the git-ignored `serverless/.dev.vars`. Never commit real secrets. Production secrets live only in Cloudflare Pages / Workers, GitHub Actions environment stores, and the Neon Console.

3. **Run the test suites:**

   ```bash
   # Unit and integration tests (Vitest)
   npm test

   # Static page build
   node scripts/build-pages.mjs
   ```

---

## Security & Operational Guardrails

* **Zero Secrets in Source:** No API keys, database URLs, webhook secrets, or OAuth credentials are committed to Git. Every release runs automated secret-scanning checks (`gitleaks`).
* **Server-Side Enforcement:** Every protected API route, admin mutation, mock-test submission, and R2 presigned URL check is enforced server-side with least-privilege database roles (`psu_worker`).
* **Idempotent Payments:** Course entitlements are granted exclusively by verified server-side Razorpay `payment.captured` webhooks inside a single locked database transaction.
* **Guarded Releases & Rollbacks:** Production deployments run behind pre-flight CI, migration-ledger, CSP, and live-checkout probes, with instant Cloudflare Pages deployment rollback checkpoints.

---

## Documentation

* [`docs/REQUIREMENTS.md`](docs/REQUIREMENTS.md) — Functional and non-functional requirements baseline
* [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — System boundaries, caching rules, and Phase 9 serverless topology
* [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md) — PostgreSQL schema, constraints, and least-privilege roles
* [`docs/SECURITY.md`](docs/SECURITY.md) — Authentication, CSP, R2 isolation, payment integrity, and secrets handling
* [`docs/DECISIONS.md`](docs/DECISIONS.md) — Chronological architectural decision log (D1–D78)
