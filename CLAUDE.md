# CLAUDE.md

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## Workflow Orchestration

### 1. Plan Mode Default

- Enter plan mode for ANY non-trivial task (3+ steps or architectural decisions).
- If something goes sideways, STOP and re-plan immediately - don't keep pushing.
- Use plan mode for verification steps, not just building.
- Write detailed specs upfront to reduce ambiguity.

### 2. Subagent Strategy

- Use subagents liberally to keep main context window clean.
- Offload research, exploration, and parallel analysis to subagents.
- For complex problems, throw more compute at it via subagents.
- One task per subagent for focused execution.

### 3. Self-Improvement Loop

- After ANY correction from the user: update `tasks/lessons.md` with the pattern.
- Write rules for yourself that prevent the same mistake.
- Ruthlessly iterate on these lessons until mistake rate drops.
- Review Lessons at session start for relevant project.

### 4. Verification Before Done

- Never mark a task complete without proving it works.
- Diff behavior between main and your changes when relevant.
- Ask yourself: "Would a staff engineer approve this?"
- Run tests, check logs, demonstrate correctness.

### 5. Demand Elegance (Balanced)

- If a fix feels hacky: "Knowing everything I know now, implement the elegant solution."
- Skip this for simple, obvious fixes - don't over-engineer.
- Challenge your own work before presenting it.

### 6. Autonomous Bug Fixing

- When given a bug report: just fix it. Don't ask for hand-holding.
- Point at logs, errors, failing tests - then resolve them.
- Zero context switching required from the user.
- Go fix failing CI tests without being told how.

## Task Management

1. **Plan First**: Write plan to `tasks/todo.md` with checkable items.
2. **Verify Plan**: Check in before starting implementation.
3. **Track Progress**: Mark items complete as you go.
4. **Explain Changes**: High-Level summary at each step.
5. **Document Results**: Add review section to `tasks/todo.md`.
6. **Capture Lessons**: Update `tasks/lessons.md` after corrections.

## Core Principles

- **Simplicity First**: Make every change as simple as possible. Impact minimal code.
- **No Laziness**: Find root causes. No temporary fixes. Senior developer standards.
- **Minimal Impact**: Changes should only touch what's necessary. Avoid introducing bugs.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:

- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:

- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:

- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:

- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:

```text
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

## Finance PSU Project Guardrails

Added after the documentation freeze (DECISIONS.md D9/D10/D11); updated for the Phase 9 architecture amendment (DECISIONS.md D18–D30) and the Neon replacement of Supabase (D31). These are load-bearing for this specific project — read `/docs` first, but treat these as the rules that survive any single doc going stale.

- `/docs` is the engineering source of truth after freeze.
- No feature without a `REQ-*` ID or an explicitly approved engineering decision (`DECISIONS.md`).
- Never promote example/"can"/"could" wording from a source document into contractual scope without labeling it as a retained implementation choice, not a mandate.
- Never use rejected architecture drafts (the Fastify/Node or Next.js/Vercel stacks — DECISIONS.md D1) as requirements, even for "inspiration" on an unrelated detail. The D18/D31 target (Pages/Neon/Workers/R2) is a direct client decision, not a revival of either draft — nothing from the rejected Next.js/Vercel/Neon draft is carried in.
- Every protected endpoint authorizes server-side — never client-side-only gating.
- Browser-reported payment success never grants access; only a verified server-side webhook does, and only for the exact `payment.captured` event **and** `status == "captured"` together — never either alone (REQ-PAY-02, DECISIONS.md D11.1).
- Payment processing must be atomic and idempotent (one database transaction + row lock + unique constraints): `transaction.atomic()`/`select_for_update()` in the Django reference, and a single server-only Postgres function with `SELECT … FOR UPDATE` called by the webhook Worker under D18 — see API.md §2/§10.2.
- Every mutating `Attempt` operation (checkpoint/autosave, submit, deadline finalization) locks the row (`select_for_update()` / `FOR UPDATE`) *before* checking `submitted_at` or the deadline — not just "the deadline is server-authoritative" as a principle, but enforced under real concurrency (API.md §5/§10.4, DECISIONS.md D11.2, D21). Browser score, deadline, and entitlement are never trusted; formal mock answer keys never leave the server (D23).
- No permanent/public premium-PDF URLs — presigned, time-limited, entitlement-gated only; the viewer loads the full file into memory once per open, not via ongoing Range requests against the short-lived URL (DECISIONS.md D11.4).
- No secrets in repo, logs, fixtures, or prompts.
- Schema changes require migrations and tests — not a documentation update alone.
- Every implementation task identifies its requirement ID(s) and the tests that verify it before it's considered done.
- Do not introduce technology outside the approved stack without explicit client approval. **Production (D18):** Cloudflare DNS/CDN/WAF/Pages/Workers/R2, Neon (Neon Auth, PostgreSQL, Data API, RLS — D31), Razorpay, Brevo, GitHub Actions. Workers only for secret-bearing/security-sensitive operations — never ordinary reads. **Non-production only:** the Django/PostgreSQL/Docker implementation remains the functional reference until the Phase 9J gate and may serve as operator-only migration tooling (D25/D29) — never a production runtime. No VPS/OCI/self-hosted runtime, no Redis, Celery, queues, microservices, event bus, or Supabase dependency (Supabase is superseded by D31). Workers/Pages Functions never connect as the database owner — only a least-privilege role that executes named server-only functions (D31.3).
- Google Login (REQ-ACC-04, DECISIONS.md D14, D19) is additive only — never remove, degrade, or gate local email/password login/signup/password-reset behind it. Under D19 email is the login identifier (username is display-only) and Google runs through Neon Auth's provider (`<NEON_AUTH_BASE_URL>/callback/google`) behind the same-origin `/api/auth/*` proxy (D31.1); an unverified provider email must never reach an existing account. No other social provider (GitHub/Facebook/Apple/Microsoft) without separate explicit client approval. No custom identity table beyond `profiles`. Google OAuth credentials live only in provider configuration, never in the repo or browser.
- Single active session (D20): newest login wins; the Worker `POST /api/session/claim` issues `profiles.active_session_nonce` only for the user's newest `neon_auth.session`, and every protected table policy and protected function checks the `x-psu-session` header against it (D31.2); a stale session loses access on its next protected request and lands on `/accounts/login/?error=session_conflict`.
- Every user-sensitive table has RLS; `SECURITY DEFINER` functions live in a non-exposed schema with a pinned `search_path` and explicit grants. No file bytes in Postgres — bytes live in private R2 (D22).
- Previous Papers (D29): preserve source bytes and provenance, invent no metadata, importer idempotent with dry-run and reconciliation; the access tier is Open and fails closed until the client decides it.
- No destructive deletion of attempt detail without a client-confirmed retention policy (D28). No routine server administration after handover; the client owns every account (D30).