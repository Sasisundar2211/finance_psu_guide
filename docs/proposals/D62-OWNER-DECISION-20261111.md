# D62 owner decision proposal — PHONE-ONLY IDENTITY (UNAPPROVED)

**Status:** PROPOSED ONLY — not a modification of approved DECISIONS.md. Requires explicit owner/client signoff.  
**Prepared:** 2026-11-11. **Production baseline:** Cloudflare `a7d68818-8d3a-4e53-ab78-307b66640fe4` / source `9a56aad234122ca25b76d88acbf103a528864992`, LIVE=false.  
**Related:** `docs/proposals/D62-phone-first-identity.md` and draft PR #39. No migration/deployment is authorized by reviewing this file.

## Decision request 1 — add Auth0/MSG91 as a client-approved exception

**Proposed:** Allow a client-controlled Auth0 tenant as the OIDC identity provider for *genuinely phone-number-only* student accounts, with MSG91 SMS delivery under an approved Indian DLT sender/template. Existing Neon Auth email/password/Google sessions and accounts must remain functional during an additive, reversible transition. No fabricated e-mail, no stored OTP plaintext, no assumption that a Google user has a verified phone.

**Prerequisites:** Verify that the purchased Auth0 plan supports the necessary SMS passwordless/custom phone provider and that real Auth0/MSG91/DLT delivery works end to end in TEST on real owner-controlled phones. Client must review provider charges, identity data transfer and data-handling/privacy notices. Store secrets only in provider-managed secrets; no production configuration until acceptance.

## Decision request 2 — student tokens and the Neon Data API

**Proposed engineering direction, conditional on validation:** Use a tightly scoped, audited Worker-issued student token with cryptographic signing and explicit `iss`, `aud`, `sub`, `role`, expiry and session/nonce, for all student Data API access; accept only allowlisted Auth0/Neon provider assertions at the Worker after issuer/audience/signature/expiry verification. Never mint owner privileges from user-supplied claims. Bind every student's token `sub` to a stable local principal ID; preserve or migrate all existing account mappings and RLS policies. Implement secure token rotation, short lifetime, session invalidation and single-active-session semantics. Expose only controlled public JWKS; no signing secrets or private keys in browser, logs or repository.

**Hard gate:** Development proof must show the Neon Data API can verify the exact Worker-issued issuer/JWKS/token shape while safely preserving existing Google/email students. A simulated JWT, unit test or source-only implementation is insufficient. If the one-provider JWKS bridge cannot provide issuer-safe behavior, redesign before implementation; do not weaken Neon RLS or silently replace production authentication.

**Scope:** Dashboard; `my_profile`, course/R2 entitlement, mocks; student directory and details; checkout; owner role checks; revoked/stale session; account linking and duplicate identity. Require genuine owner plus two distinct student sessions and negative cross-account tests.

## Decision request 3 — owner directory, verified phone and login evidence

**Proposed:** Owner dashboard lists actual students from the stable principal model regardless of identity provider, with display name, email if genuinely provided, verified-phone status, masked phone, identity methods, last successful login time, and audit-safe account status. Default list masks phone. Only the authorized owner can reveal/copy a complete verified number, with an immutable audit entry. Student self-view may show their own verified number. Display `Not provided` / `Not verified` for email/Google accounts without one. Do not conflate a "last login" field with a full login history; the latter requires a separate scope/retention decision.

## Decision request 4 — account deletion, retention and purge: CLIENT POLICY NEEDED

**Existing D28 rule:** No unapproved destructive deletion of attempt details. Because proposed 0026 redirects foreign keys from Neon Auth users to stable principals, deletion of a Neon Auth user must NOT silently orphan personal data, and must NOT trigger uncontrolled cascading deletion.

**Safest interim proposal:** Disable automatic destructive principal purge. On an authenticated deletion request, immediately revoke sessions, unlink/revoke login identities, and suspend access; create an owner-reviewed, audited erasure/retention workflow. Do not represent this as complete legal erasure. Do not publish/execute a destructive job until the client approves (a) which identity/profile/phone/audit/content/attempt/order/payment records can be erased or anonymized; (b) the lawful reasons and durations for retaining receipts, transaction/audit records and backup copies; (c) how entitlements and financial reconciliation remain correct; (d) how erasure propagates to Auth0/Neon/MSG91/backups; (e) access rights, completion confirmation and a reversible operational runbook where possible. This must be consistent with D28 and applicable Indian privacy/accounting obligations as confirmed by the client's counsel. No arbitrary number of retention days is implied.

## Development and release safety

- **Proposed migration 0026 is DEVELOPMENT-ONLY until separately approved.** Run backed-up up/down/up rehearsal in an isolated development branch and test existing users, role authorization and payment linkages. Any live production migration, switch of Data API identity provider, or auth cutover needs a new explicit owner authorization with exact SHA/rollback.
- Do not merge draft PR #39 to production while Auth0/MSG91/DLT acceptance, Worker-issued token bridge, directory, checkout, retention policy and real-user tests remain blocked.
- Continue Google/email/password login through current production auth. Razorpay LIVE remains `false`; 0 paid plans.
- Update acceptance register only for genuinely validated TEST/production rows. No invented 160 PASS.

## Owner signoff (choose each explicitly)

- [ ] **Approve D62 provider addition** (Auth0 + MSG91/DLT, conditional on provider verification).
- [ ] **Approve conditional Worker-issued student token architecture for development implementation only**, subject to real Neon Data API/RLS acceptance; production switch separately authorized.
- [ ] **Approve owner directory data/phone reveal/audit behavior** described above.
- [ ] **Approve interim no-automatic-purge approach** while a formal erasure/retention schedule is drafted (does NOT imply approval of indefinite storage or legal compliance).
- [ ] **Approve separately** the final deletion/retention matrix, after legal review.
- [ ] **Approve separately** application of proposed migration 0026 to development, with backup/rehearsal and no production changes.

**Client signature / dated approval:** ____________________

**This proposal is not itself an authorization.**
