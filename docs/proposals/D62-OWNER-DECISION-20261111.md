# D62 owner decision — PHONE-ONLY IDENTITY (APPROVED FOR DEVELOPMENT 2026-11-11)

**Status:** Owner-approved for DEVELOPMENT on 2026-11-11 (boxes ticked below; recorded as DECISIONS.md D62 on PR #39). Not a production authorization.  
**Prepared:** 2026-11-11. **Production baseline:** Cloudflare `a7d68818-8d3a-4e53-ab78-307b66640fe4` / source `9a56aad234122ca25b76d88acbf103a528864992`, LIVE=false.  
**Related:** `docs/proposals/D62-phone-first-identity.md` and draft PR #39. No migration/deployment is authorized by reviewing this file.

## Decision request 1 — add Auth0/MSG91 as a client-approved exception

**Proposed:** Allow a client-controlled Auth0 tenant as the OIDC identity provider for *genuinely phone-number-only* student accounts, with MSG91 SMS delivery under an approved Indian DLT sender/template. Existing Neon Auth email/password/Google sessions and accounts must remain functional during an additive, reversible transition. No fabricated e-mail, no stored OTP plaintext, no assumption that a Google user has a verified phone.

**Prerequisites:** Verify that the purchased Auth0 plan supports the necessary SMS passwordless/custom phone provider and that real Auth0/MSG91/DLT delivery works end to end in TEST on real owner-controlled phones. Client must review provider charges, identity data transfer and data-handling/privacy notices. Store secrets only in provider-managed secrets; no production configuration until acceptance.

## Decision request 2 — student tokens and the Neon Data API

**Selected proposal for owner consideration: Option A (Worker-issued tokens for every student), NOT the merged-JWKS dual-token design currently prototyped in PR #39. This is not approved until the owner signs.** PR #39 currently attempts Option B: merging Neon Auth keys and Worker keys into the Data API’s single configured JWKS. Its `data_api_probe.sh` has not run and correct-issuer rejection has not been demonstrated. Option B must not be used as an implicit fallback; selecting B instead requires a separately amended, signed decision and a provider-verified issuer-negative probe. Under Option A, the Worker verifies upstream Neon Auth or Auth0 assertions and issues the *only* student bearer token accepted by the Neon Data API after cutover. All existing student sessions and Google/email flows must migrate safely and remain usable; rollback must restore the prior provider configuration and token issuance path without invalidating account data.

**Proposed engineering direction, conditional on validation:** Use a tightly scoped, audited Worker-issued student token with cryptographic signing and explicit `iss`, `aud`, `sub`, `role`, expiry and session/nonce, for all student Data API access; accept only allowlisted Auth0/Neon provider assertions at the Worker after issuer/audience/signature/expiry verification. Never mint owner privileges from user-supplied claims. Bind every student's token `sub` to a stable local principal ID; preserve or migrate all existing account mappings and RLS policies. Implement secure token rotation, short lifetime, session invalidation and single-active-session semantics. Expose only controlled public JWKS; no signing secrets or private keys in browser, logs or repository.

**Hard gate:** Development proof must show the Neon Data API can verify the exact Worker-issued issuer/JWKS/token shape while safely preserving existing Google/email students. A simulated JWT, unit test or source-only implementation is insufficient. If the one-provider Data API configuration cannot safely verify *only* Worker-issued tokens with issuer and audience constraints, STOP and redesign. The merged-JWKS bridge is an unapproved alternative, not permission to weaken Neon RLS or silently switch production authentication. Require adversarial wrong-issuer, wrong-audience, stale-session, unsigned/forged and owner-claim tests, plus proved Google/email continuity on development.

**Scope:** Dashboard; `my_profile`, course/R2 entitlement, mocks; student directory and details; checkout; owner role checks; revoked/stale session; account linking and duplicate identity. Require genuine owner plus two distinct student sessions and negative cross-account tests.

## Google login decision — one route for Google, distinct phone route

**Proposed:** Preserve the existing production **Neon Auth Google sign-up and sign-in** (D19/D31) and existing email/password flows. Auth0 shall be used **only for phone-number sign-up and OTP sign-in**, not as an additional Google login for launch. Remove/disable Auth0 Google connection and duplicate Google entry-point in the D62 integration before acceptance. A verified Google email may be linked to an existing account only under existing verified-email linking rules; phone-number matches alone must not auto-merge identities. Google-only accounts without a phone show `Not provided` until independently verified.

## Decision request 3 — owner directory, verified phone and login evidence

**Proposed:** Owner dashboard lists actual students from the stable principal model regardless of identity provider, with display name, email if genuinely provided, verified-phone status, masked phone, identity methods, last successful login time, and audit-safe account status. Default list masks phone. Only the authorized owner can reveal/copy a complete verified number, with an immutable audit entry. Student self-view may show their own verified number. Display `Not provided` / `Not verified` for email/Google accounts without one. Do not conflate a "last login" field with a full login history; the latter requires a separate scope/retention decision.

## Decision request 4 — account deletion, retention and purge: CLIENT POLICY NEEDED

**Current production behavior (risk requiring remediation):** deletion of a Neon Auth user currently cascades into student attempt and analytics records via existing foreign keys. This can destroy attempt detail despite the D28 prohibition on unapproved destructive deletion. Before D62 changes, prevent or guard unreviewed direct deletion and document an auditable alternative; do not claim the old behavior is retention-safe. Proposed 0026 changes the foreign-key relationship so a deleted Neon Auth identity no longer automatically deletes principal-owned data; that protects records but is not a completed account deletion workflow.

**Existing D28 rule:** No unapproved destructive deletion of attempt details. Because proposed 0026 redirects foreign keys from Neon Auth users to stable principals, deletion of a Neon Auth user must NOT silently orphan personal data, and must NOT trigger uncontrolled cascading deletion.

**Safest interim proposal:** Disable automatic destructive principal purge. **This workflow is NOT currently implemented. It is required D62 engineering work, not an existing safeguard.** Build a fail-closed request/authorization workflow that verifies the requesting principal, atomically disables access and prevents new sessions, revokes Worker and upstream sessions, unlinks/revokes external identities only after principal mapping is verified, suspends entitlements where policy permits, and records an owner-reviewable audit trail. Test repeated, interrupted, and cross-account requests. A request must not silently wipe payment/attempt records. Create an owner-reviewed, audited erasure/retention workflow. Do not represent this as complete legal erasure. Do not publish/execute a destructive job until the client approves (a) which identity/profile/phone/audit/content/attempt/order/payment records can be erased or anonymized; (b) the lawful reasons and durations for retaining receipts, transaction/audit records and backup copies; (c) how entitlements and financial reconciliation remain correct; (d) how erasure propagates to Auth0/Neon/MSG91/backups; (e) access rights, completion confirmation and a reversible operational runbook where possible. This must be consistent with D28 and applicable Indian privacy/accounting obligations as confirmed by the client's counsel. No arbitrary number of retention days is implied.

## Migration 0026 schema-review correction

The proposed `0026_auth0_identity.sql` currently rewrites eight existing foreign keys using `ON DELETE CASCADE` unconditionally. The existing eight happen to use CASCADE, but the script must save and recreate each original key definition (including its delete/update action, deferrability and validation), not hard-code policy. Add tests with a non-CASCADE synthetic key as a negative control, plus an explicit current-production cascade regression and rollback. Do not migrate until this is fixed and the exact development schema is rehearsed.

## Checkout and receipts for phone-only students

Phone-only students must be able to buy and receive their course entitlement **without a fabricated email**. Checkout must not require an email in order to authorize a verified phone-only principal. Where Razorpay supports a customer-contact phone, supply only the independently verified number with appropriate consent and data-minimization. **Do not promise an email receipt** for a user who has no email address. Show the order/payment reference and course access in the authenticated student's account, and provide the approved merchant-issued receipt/invoice through an owner-approved in-account or opt-in email collection workflow. Check the exact Razorpay checkout/receipt options in real TEST and reconcile C08.20; no production plans or LIVE activation are authorized by this decision.

## Development and release safety

- **Proposed migration 0026 is DEVELOPMENT-ONLY until separately approved.** Run backed-up up/down/up rehearsal in an isolated development branch and test existing users, role authorization and payment linkages. Any live production migration, switch of Data API identity provider, or auth cutover needs a new explicit owner authorization with exact SHA/rollback.
- Do not merge draft PR #39 to production while Auth0/MSG91/DLT acceptance, Worker-issued token bridge, directory, checkout, retention policy and real-user tests remain blocked.
- Continue Google/email/password login through **Neon Auth**. Do not add a second Auth0 Google login or duplicate Google buttons. Razorpay LIVE remains `false`; 0 paid plans.
- Update acceptance register only for genuinely validated TEST/production rows. No invented 160 PASS.

## Owner signoff (choose each explicitly)

- [x] **Approve D62 provider addition** (Auth0 + MSG91/DLT, conditional on provider verification).
- [x] **Approve Option A exclusively: Worker-issued student Data API tokens for every student (development implementation only)**; NOT the unproven merged-JWKS Option B. Real Neon provider/issuer/RLS acceptance and separate production switch authorization required.
- [x] **Approve preserving Neon Auth Google exclusively**, keeping email/password and existing verified-email account linking; Auth0 only for phone OTP.
- [x] **Approve owner directory data/phone reveal/audit behavior** described above.
- [x] **Approve adding the account-suspension, upstream/Worker-session revocation and verified identity-unlinking workflow as required engineering**, with no automatic destructive purge.
- [x] **Approve no fabricated email for phone-only Razorpay checkout; require verified-phone and owner-approved in-account receipt strategy**, tested separately.
- [x] **Approve interim no-automatic-purge approach** while a formal erasure/retention schedule is drafted (does NOT imply approval of indefinite storage or legal compliance).
- [ ] **Approve separately** the final deletion/retention matrix, after legal review.
- [x] **Approve separately** application of proposed migration 0026 to development, with backup/rehearsal and no production changes.

**Client signature / dated approval:** Owner approval given in writing on 2026-11-11 (Claude Code session), recorded as
DECISIONS.md D62 on PR #39: "I explicitly approve the revised D62 architecture in PR #41 for development implementation.
I approve Auth0 + MSG91/DLT for phone OTP, Option A (Worker-issued student tokens), retaining Google login through Neon
Auth, the unified admin student directory, verified phone-number visibility with audit logging, account-deletion
safeguards, and checkout without fabricated email addresses. I separately authorize migration 0026 on the isolated
development Neon branch only, after successful tests, backup and rollback rehearsal." **Development only.** The final
deletion/retention matrix (unticked) and every production migration, Data API switch and deployment remain unapproved.

**This proposal is not itself an authorization.**
