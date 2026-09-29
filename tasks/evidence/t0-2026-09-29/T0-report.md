# T0: how managed Neon Auth rate-limits sign-in (dev only), 2026-09-29

> **Status: PARTIAL** (client decision, 2026-09-29 15:10 IST). Direct-path limit measured; proxied path not
> limited at 8 requests; cause not established. The two-network attribution check (§3.4) is **deferred**
> until Neon answers the support question (`tasks/reviews/neon-support-question.md`, final text + source
> investigation of why proxied requests escape the limiter). Re-open only if Neon's answer leaves the key
> for direct traffic unclear.

Scope approved by the client on 2026-09-29:
- Small, stop-early probes against **dev only**: Neon branch `phase9-development`, preview `cms-dev.finance-psu-guide.pages.dev`.
- Every request used a never-registered throwaway address `t0-<run>-<role>@example.com` (a reserved domain), so no account was touched and no e-mail was sent.
- No client-IP header was set or spoofed.
- No Cloudflare, production, or Neon configuration change was made.

Tools:
- `serverless/scripts/t0_auth_config.py` reads the configuration, read-only, through the `neon_dev.py` branch guard.
- `serverless/scripts/t0_probe.py` runs the probes. It caps each series at 8 requests, stops at the first 429, and enforces a 90 s cooldown between runs.

Raw, sanitized evidence:
- `auth-config.json`: secrets, client ID and SMTP username are redacted.
- `probe.jsonl`: public IPs are masked to the first two octets, and cookies are never recorded.

## 1. What Neon states about the tenant's policy

| Source | Finding |
|---|---|
| Neon docs index (`neon.com/docs/llms.txt`), Auth overview, production checklist, "Manage Managed Better Auth via the API" (fetched 2026-09-29) | **No numeric rate limit is published** for Managed Better Auth's email and password endpoints. |
| `neon.com/docs/auth/guides/plugins/phone-number` | The only statement: phone endpoints are "limited to 10 requests per 60 seconds per IP, **in addition to Managed Better Auth's global rate limits**". So global limits exist, but they are not documented. |
| Neon API `GET …/branches/{id}/auth`, `/email_and_password`, `/email_provider`, `/plugins`, `/allow_localhost` on the dev branch (`auth-config.json`) | **No rate-limit field is exposed.** The documented configurable endpoints are email provider, email and password, users, plugins, webhooks, allow_localhost, and config (application name). |
| Better Auth's documented default (`/sign-in/email` 3 per 10 s) | **Does not match what we measured** (5 per window, see §2). The client was right that the upstream default must not be assumed. |

**The exact managed policy can only be confirmed by Neon.** A draft support request is in §5. It has not been sent, because contacting Neon is the client's account action.

## 2. Measured (network A = operator home broadband, BOM colo)

| Run | Path | Requests (all wrong password) | Result | Retry header |
|---|---|---|---|---|
| `s1-3935e2` 13:25 IST | **direct** to dev Neon Auth | 6 in 2.3 s | 1–5 → 401; **6th → 429** (`text/plain`) | `x-retry-after: 9` (only on the 429) |
| `s2-a40c06` 13:27 | **via cms-dev proxy** | 6 in 3.3 s | **all 401, no 429** | none |
| `s2-86b279` 13:30 | via cms-dev proxy | **8 in 4.6 s** | **all 401, no 429** | none |

- Neither the 401 nor the 429 carries `x-ratelimit-*` or standard `retry-after` headers.
- Each series used a different throwaway e-mail. This is why the direct limit points to per-client-IP counting rather than per-account counting.
- The throttling stayed within the intended bounds: one 429 from the direct series, as designed, and nothing else. No interference with other users or tests was observed.

## 3. What this establishes, and what it does not

1. **Direct callers are limited at 5 sign-ins per ~10 s window**, keyed by the caller, most likely by IP. This is confirmed by the per-e-mail change and the 9 s retry hint.
2. **Requests that come through our proxy were not limited at that rate.** 8 within 4.6 s is above the direct limit of 5. Consequences:
   - Coaching-centre bursts through the site are **not** blocked by Neon's per-IP limiter at this rate. That is good for students.
   - **Password guessing through our site currently has no effective Neon limit at this rate.** The only brakes are the Worker quota and whatever the hidden "global" limits are. That makes the zone rule (P-1) and a per-account limiter (D32, not implemented) more important than rev 2 assumed.
3. **Not established: why the proxied path escapes the limit.** Possible reasons:
   - Cloudflare egress addresses rotate per subrequest, spreading the count across keys.
   - Better Auth finds no usable client IP (for example a comma-separated forwarded chain) and skips limiting.
   - Neon treats `x-neon-auth-middleware: true` requests as server-side.

   Only Neon can say which. A client-side test cannot tell these apart without spoofing headers, which is out of scope.
4. **Not yet run: the two-network attribution check** (`t0_probe.py attribution`). It needs a genuine second network. This machine has one uplink: home Wi-Fi, reachable over IPv4 and IPv6 on the same line, so it doesn't count. The script is ready:
   - Connect a phone on **mobile data** by USB tethering, so it appears as a second adapter.
   - The script binds network B's requests to that adapter's local IPv4 address. That is routing, not spoofing.
   - It refuses to run if A and B show the same public prefix.
   - Sequence: A direct until the first 429, then immediately **B direct ×1, A proxy ×1, B proxy ×1**. That is at most 9 requests.

   Expected if the direct key is per IP: B direct → 401 while A is limited. The proxied probes → 401, confirming proxied traffic does not share the student's key.

## 4. Consequences for the proposal (rev 3 of `tasks/reviews/rate-limiting-proposal.md`)

- The rev 2 blocker ("Neon's limit keyed on a shared egress IP would block classrooms") is **not observed**. It is replaced by the opposite risk: **no effective upstream limit on proxied sign-ins**.
- P-3 keeps Neon's valid `x-retry-after` through the proxy. This is now implemented and tested with mocks (§6).

## 5. Draft question to Neon support (superseded by the final text in `tasks/reviews/neon-support-question.md`)

> Project `<project id>`, branch `phase9-development`, Managed Better Auth (`auth_provider: better_auth`).
> 1. What are the Managed Better Auth global rate limits for `/sign-in/email`, `/sign-up/email`,
>    `/request-password-reset`, `/send-verification-email` and `/reset-password` (window, max, key)?
> 2. Which client address do you key on when requests arrive from a same-origin server proxy on
>    Cloudflare Workers that sends `x-neon-auth-middleware: true` (the pattern of your own SDK's
>    server proxy)? We observe that direct calls are limited at 5 per ~10 s per IP but proxied calls are not.
> 3. Is there a supported way to pass the end-user IP so that per-user limits apply, and can limits be configured per project?
> 4. May we run a staged auth load test (up to N sign-ins per minute) against a separate Neon project
>    on the Launch plan? If so, what notice and limits do you require?

## 6. P3 (429 countdown), developed with mocks

- **Proxy** (`serverless/lib/auth-proxy.js`): relays `retry-after` and `x-retry-after` only when the value is whole seconds from 0 to 3600. Malformed values are dropped, including HTTP-dates, negatives, decimals, values over 3600, and empty strings.
- **Client** (`psu-auth.js`): a 429 gets a `retryAfter` value. The header is used when valid; otherwise it defaults to 10 s, the Free rule's timeout.
- **Pages** (`pages.js`), covering login, sign-up, password reset, set new password, and resend verification:
  - A countdown message is shown.
  - The form or button stays disabled for the wait.
  - A second submit while a request is in flight is ignored.
  - **Nothing is ever resent automatically.**
- **Tests:** vitest **220/220** (196 before, plus 24 new).
- **Mutation checks, all caught:**
  - removing the submit guard → 3 tests fail;
  - relaying raw headers → 6 fail;
  - auto-resubmitting after the wait → 1 fails;
  - not locking the form during the wait → 4 fail.
- **Real browser check** (gstack browse, local static server with a mocked `/api/auth` returning 429 and `x-retry-after: 5`):
  - The countdown was shown, and the button and inputs were disabled.
  - `requestSubmit()` during the wait sent nothing.
  - The page re-enabled with "You can try again now." after 5 s.
  - **Only 1 POST was sent in 27 s.** A deliberate click made it 2.
  - Screenshots: `p3-429-countdown.png`, `p3-429-mobile.png`.
- **Not deployed** to any preview.
