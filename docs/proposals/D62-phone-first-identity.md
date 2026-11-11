# D62 — Phone-number-only sign-up (Option C selected by the owner 2026-11-06; proof of concept, NOT approved for production)

Status: **proposal for owner/client decision.** Nothing here is implemented, migrated or configured. D35 remains in force
until the client approves a replacement in DECISIONS.md.

## 1. Verified facts (2026-11-06)

| Fact | Source |
|---|---|
| `neon_auth."user".email` is `NOT NULL` and `UNIQUE` on production (read-only `information_schema` query). | production branch `br-young-dawn-azdxcqct` |
| Neon Auth's Phone Number plugin is "sign-in only. There is no phone-first sign-up path." | https://neon.com/docs/auth/guides/plugins/phone-number |
| Better Auth's phone sign-up (`signUpOnVerification`) requires `getTempEmail`, i.e. a fabricated address. | https://better-auth.com/docs/plugins/phone-number |
| Eight tables reference `neon_auth."user"(id)` (0001, 0003 ×2, 0009 ×2, 0017 ×3). Workers authenticate with Neon Auth `get-session`; SQL functions check `neon_auth.session` and `profiles.active_session_nonce` (D20/D31.2). **Correction (2026-11-06): the student pages DO use the Neon Data API** (`PSU.rpc` → `PSU_CONFIG.dataApiUrl/rpc/my_courses`, `my_profile`, …) with Neon Auth's JWT; RLS checks `auth.uid()` and the `x-psu-session` nonce. The earlier statement was wrong. | `db/migrations`, `lib/session-claim.js`, `lib/cms/neon-adapters.js` |
| Production has 9 users; sign-in methods: 6 credential, 5 Google (some users have both). | read-only count, no identities read |
| Neon's Data API accepts JWTs from a custom JWKS provider, configured as **the** provider (one dropdown: Neon Auth or Other Provider + JWKS URL); a custom provider must add `role: authenticated`. | https://neon.com/docs/data-api/custom-authentication-providers |
| MSG91 SendOTP generates, stores and expires the code; Verify OTP checks it. | https://docs.msg91.com/otp/sendotp |
| Auth0 passwordless SMS supports a custom phone provider through the `custom-phone-provider` Action. | https://auth0.com/docs/authenticate/passwordless/authentication-methods/sms-otp |
| Firebase phone auth creates phone-only users but sends SMS only through Google's own service (Blaze plan, per-SMS billing). | https://firebase.google.com/docs/auth/web/phone-auth |

Installed dependencies (`serverless/package.json`): `vitest` 5.0.2 and `wrangler` 4.141.0 only. No auth SDK is installed; the
site talks to Neon Auth through its own proxy (`lib/auth-proxy.js`).

**Consequence:** no phone-only identity can be a Neon Auth user. Every genuine phone-first option needs (a) a principal
table that the eight foreign keys point to instead of `neon_auth."user"`, and (b) a session layer that the D20 checks accept
besides `neon_auth.session`. Those two changes are common to every option below.

## 2. Options

| | A. Keep D35 (no change) | B. Self-managed phone identity beside Neon Auth | C. Move all identity to Auth0 | D. Move all identity to Firebase Auth |
|---|---|---|---|---|
| Phone-only, no e-mail | **No** (e-mail or Google first, then link phone) | Yes | Yes | Yes |
| Existing Neon accounts | Untouched | **Untouched** | Migrated (9 users; passwords may need a reset) | Migrated (same) |
| MSG91 + DLT | Yes (Neon webhook) | Yes (MSG91 SendOTP/Verify) | Yes (Action) | **No** (Google's SMS only) |
| Who generates/checks OTP | Neon Auth | MSG91 | Auth0 | Google |
| Sessions, revocation, single session | Neon Auth (existing) | **Ours to build and maintain** | Ours (on top of OIDC tokens) | Ours (on top of ID tokens) |
| New vendor / outside approved stack | No | No | Yes | Yes |
| Schema change | None | Principal table + FK remap + phone session table | Principal table + FK remap | Principal table + FK remap |
| Ongoing security maintenance (D30) | None new | **Highest** | Vendor-managed | Vendor-managed |
| Silent account merge risk | None (link while signed in) | Must be designed | Auth0 linking is explicit | Firebase linking is explicit |

## 3. Recommendation

**If phone-only sign-up is mandatory: Option C (Auth0, custom phone provider = MSG91), with Neon Postgres kept as the data
store.** It is the only option that gives phone-only accounts with no fabricated e-mail, keeps MSG91 and DLT, keeps code
generation and checking with a managed provider (D35's "no insecure custom OTP"), and leaves no hand-built identity system
for a client with no operations staff (D30). Google and e-mail/password stay available as Auth0 connections.

Option B keeps existing accounts untouched, but it makes this project the author of a second identity provider: session
issuance, revocation, cookie security and account linking, maintained for ever by nobody after handover. That is the
riskiest long-term choice. Option D drops MSG91.

**If phone-only is not mandatory, Option A is the lowest-risk answer and is already built**: sign up with Google or e-mail,
verify the phone straight away, then sign in by phone OTP from then on.

### To confirm with Auth0 before approval (not verified here)
- Which plan includes passwordless SMS with a custom phone provider, and the price at the expected number of users.
- Whether bulk import accepts the Neon Auth (Better Auth) password-hash format; otherwise the 6 password users reset their
  password on first sign-in.
- Data-residency terms acceptable to the client for Indian students' phone numbers.

## 4. How existing users would be preserved (Option C)
1. New `public.principal(id uuid)` holds every internal user id; it is seeded with all existing `neon_auth."user".id`
   values, so **no existing id changes** and no entitlement, attempt or profile row moves.
2. The eight foreign keys move from `neon_auth."user"(id)` to `public.principal(id)` in one migration (rehearsed on a
   restored copy first, as with 0023–0025).
3. A mapping table `app_private.identity_link(provider, subject, principal_id, linked_at)`, unique on `(provider, subject)`
   and on phone, maps Auth0 subjects to principals. Existing users are linked by verified e-mail **only** (never by name or
   phone), as an explicit migration step with an audit row each.
4. New phone-only students get a new principal; the free AAI grant (0023, `cms_grant_free_courses`) runs for them exactly
   as for e-mail sign-ups.
5. Neon Auth stays enabled and untouched until every existing user is confirmed linked; only then is the switch made.

## 5. Migration and rollback
- **Forward:** backup + restore rehearsal → principal/FK migration (no data change; digests equal) → Auth0 tenant
  configured (client-owned) → hosted tests on cms-dev with real SMS → guarded release with the new login → existing users
  sign in and are linked by verified e-mail.
- **Rollback before the login switch:** drop the mapping table, then restore the eight FKs to `neon_auth."user"` (reversible:
  principal ids are the same values).
- **Rollback after the switch:** promote the previous Pages deployment; Neon Auth was never disabled, so e-mail and Google
  users sign in as before. Phone-only accounts created in between have no Neon identity: they keep their data under their
  principal id and regain access when Option C is re-enabled. This is why the switch needs explicit client sign-off.

## 6. Security risks and mitigations
| Risk | Mitigation |
|---|---|
| Account takeover by linking on an unverified attribute | Link only on verified e-mail or while signed in; never auto-merge by phone. |
| SMS pumping / cost abuse | Per-IP then per-number limits before delivery (D61), India-only numbers (`phoneAllowed`), Auth0 attack protection. |
| Enumeration | Same response for registered and unregistered numbers. |
| Session layer bugs (new code) | Reuse the D20 nonce model; sessions server-side, HttpOnly/Secure/SameSite cookies; revocation tests. |
| Lock-in / outage of a new vendor | Neon Postgres stays the system of record; the principal id is ours. |
| OTP or numbers in logs | Unchanged rule: only event type and outcome are logged. |

## 7. MSG91 / DLT configuration (any option that uses MSG91)
Secret names only, never values:
- `MSG91_AUTH_KEY` (secret), `MSG91_TEMPLATE_ID`, `MSG91_OTP_VAR`, `SMS_PROVIDER=msg91`
- Optional limits: `SMS_RESEND_SECONDS`, `SMS_MAX_PER_HOUR`, `SMS_MAX_PER_DAY`
- DLT (client, on the operator portal): principal entity ID, 6-character sender header, an approved OTP content template
  (with the code variable), the template linked to the sender inside MSG91.
- Option C keeps the same secrets inside the Auth0 Action's secret store instead of Pages secrets.

## 8. Proof of concept (branch `feat/d62-auth0-poc`) — what it shows and what it does not

| Area | Status | Evidence |
|---|---|---|
| Auth0 passwordless SMS creates phone-only users; custom phone provider covers passwordless, not only MFA | Documented by Auth0; **not yet seen in a real tenant** | relevant-api-endpoints, configure-a-custom-phone-provider, custom-phone-provider event object |
| Free plan includes passwordless + social; custom phone provider on Free | Passwordless/social: listed on auth0.com/pricing. Custom phone provider on Free: **not stated; confirm in the tenant** | auth0.com/pricing (2026-11-06) |
| OTP code field in the Action event | Documented as an optional OTP field; the Action reads `notification.code` and **drops** the message if absent. Confirm the name in the tenant's Action test. | event object page |
| Identity mapping, sessions, linking, free AAI, owner separation, rollback | PASS on throwaway PostgreSQL 18 (14 tests; negative control fails as expected) | `db/tests/test_proposed_0026.py` |
| Handler, ID-token verification, MSG91 Action | PASS with a mock provider (33 tests; 3 negative controls fail as expected) | `test/auth0-poc.test.js` |
| Browser flow (desktop/phone, light/dark, axe WCAG A/AA, no overflow) | PASS with a mock provider (109 checks) | `scripts/d62-poc/`, `evidence/d62-poc/` |
| Dashboard (`my_courses` etc.) for phone-only students | **BLOCKED**: the Data API trusts one JWT issuer. Needs a Worker-issued JWT (`sub` = principal id, `role: authenticated`) for **every** student and the Data API switched to that JWKS — a production auth-settings change. The SQL side is proven in emulation (`mine()` passes for a phone-only principal). | — |
| Owner directory listing phone-only students | **Not built**: `cms_student_list`/`detail` read `neon_auth."user"`; they must also read principals + `identity_link` (masked numbers, same audit). | — |
| Paid checkout for phone-only students | **Not built** (payments are out of scope; `lib/checkout.js` still uses Neon Auth sessions). | — |
| Real SMS, real Auth0, real Google through Auth0, real devices | **BLOCKED** on the owner's development tenant and MSG91/DLT. | — |

Known behaviour change in 0026: deleting a Neon Auth user no longer cascades to student rows (they hang on `principal`);
an explicit purge is needed (D28 retention policy).

## 9. Hosted development preview (2026-11-07)

- Preview alias `https://d62-auth0-poc.finance-psu-guide.pages.dev` (deployment `b712bbf3-4f03-419d-b996-d799c8d751f9`, source
  `2166f5c`), Preview environment → Neon development project `wandering-pine-77607644`, branch `phase9-development`
  (`br-wild-voice-b3s29q3b`). The team's `cms-dev` alias is untouched.
- `/api/auth0/*` answers 404 there until the Auth0 variables exist (fail closed, verified on the host). `/api/auth0/jwks` serves the
  development Neon Auth Ed25519 key plus the dev site key (public members only).
- **Data API facts (Neon docs, 2026-11-07):** "Only one provider can be configured at a time" per branch (`neon_auth`, or
  `external` + `jwks_url`); the role comes from the token's `role` claim (`jwt_role_claim_key` `.role`); Neon Auth signs EdDSA
  (Ed25519). The project-level JWKS list (`/projects/{id}/jwks`) is empty on development and is not what the Data API uses.
- **Superseded 2026-11-11:** the owner approved Option A (DECISIONS.md D62-3) and rejected this merged-JWKS candidate; its
  probe was removed. Kept below for the record only.
- **Candidate without a cut-over:** point the branch's Data API at the merged JWKS, so existing Neon Auth tokens keep verifying and
  site tokens verify too. **Unproven** until `scripts/d62-poc/data_api_probe.sh` runs on the development branch (owner-run; it needs a
  verified development student in the Keychain and always restores the saved provider). If a wrong `iss` is accepted, trust rests
  on the key alone; if Neon's keys rotate, the merged JWKS follows them (fetched live, cached 5 minutes).

### Owner setup (secret names only)
1. **Development student** (for the probe): `security add-generic-password -s psu-d62-dev-student -a <verified dev e-mail> -w`.
2. **Auth0 development tenant** (owner-created, after reviewing plan and charges; confirm the custom phone provider is allowed on
   the chosen plan before enabling it):
   - Application, type Regular Web Application; grants: Authorization Code, Passwordless OTP.
   - Allowed Callback URLs: `https://d62-auth0-poc.finance-psu-guide.pages.dev/api/auth0/callback`
   - Allowed Logout URLs: `https://d62-auth0-poc.finance-psu-guide.pages.dev/accounts/mobile/`
   - Allowed Web Origins: `https://d62-auth0-poc.finance-psu-guide.pages.dev`
   - Connections: Passwordless **sms** (OTP length 6, expiry and attempt limits as required), **google-oauth2** with the client's
     own Google OAuth client (redirect URI `https://<tenant>/login/callback`), enabled for this application.
   - Branding > Phone Provider > Custom: paste `serverless/auth0/actions/custom-phone-provider-msg91.cjs`; Action secrets
     `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`, `MSG91_OTP_VAR`; run the Action's test once to confirm the OTP field is `code`.
3. **Cloudflare Pages, Preview environment** (applies to every preview alias, including `cms-dev`): variables `AUTH0_POC=on`,
   `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`; secret `AUTH0_CLIENT_SECRET`. Then a redeploy of the alias.
4. **MSG91/DLT:** principal entity ID, 6-character sender header, approved OTP content template with the code variable, linked
   to the sender in MSG91.
5. **Approval to apply proposed 0026 to the development branch** (schema change: required before any real phone sign-up can
   complete; rehearsal and rollback as in section 5).
