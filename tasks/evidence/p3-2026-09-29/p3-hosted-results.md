# P3 (429 countdown) + resend fix — review, deploy to cms-dev, hosted test (2026-09-29)

Scope: `cms-dev` preview alias only. Production, `phase9-dev`, DNS, payments untouched. No push.

## Review of P3 (before commit)

| Area | Finding |
|---|---|
| `auth-proxy.js` relay | Only `retry-after` / `x-retry-after` added; value must be 1–4 digits and ≤ 3600, otherwise dropped. No other upstream header newly exposed; `x-forwarded-for` still not forwarded (existing test). OK. |
| `psu-auth.js` | `retryAfter` only on 429; clamps to 1..3600; 10 s default when no header (Cloudflare-generated 429). OK. |
| `pages.js` countdown | No timer ever calls the API; re-enable only. Forms guarded against Enter/double-submit by the `locked` set. Google button is outside `#login-form`, so the "continue with Google" hint points at an enabled control. OK. |
| **Defect (task 5)** | Resend showed "a new verification link has been sent" for any answer (4xx/5xx), and after P3 a network error left the button disabled with no message. Fixed in `c1bced0`. |
| **Defect (found hosted)** | `busy()` took "has `querySelectorAll`" to mean "is a form"; a real `<button>` also has it, so the lone resend button was never visibly disabled (resends were still blocked by the `locked` set). The unit-test shim's fake button lacked `querySelectorAll`, which hid it. Fixed in `ac2e41e`; shim now models a real button. |
| Not changed (pre-existing, noted) | Login handler has no try/catch: a network error on sign-in leaves the login form disabled until reload. Pre-dates P3; not in this task's scope. |

## Commits (local, `build/owner-cms-dev`)

| Commit | Time (IST) | Content | Gate |
|---|---|---|---|
| `f6e07bb` | 14:57:51 | P3: Retry-After relay, client parsing, countdown on 5 forms, tests | gitleaks stdin, ~21 KB scanned, no leaks; vitest 220/220 |
| `c1bced0` | 14:58:11 | Resend false-success fix + 3 tests | ~3 KB scanned, no leaks; vitest 223/223; mutation (guard removed) → 2 fail |
| `ac2e41e` | 15:04:12 | Lone-button lock fix; shim models a real button | ~1.5 KB scanned, no leaks; red before fix, 223/223 after |

## Deployments (Preview environment, branch `cms-dev`)

| Deployment | Commit | Note |
|---|---|---|
| `4b714187` | `c1bced0` | first deploy; served `pages.js`/`psu-auth.js` sha256 = repo |
| **`7acf628e`** | `ac2e41e` | current; served `pages.js` sha256 `59d01cb1…` = repo |
| `aa760ab2` | `66304a2` | previous known-good (rollback target) |

## Hosted tests

| Check | Method | Result |
|---|---|---|
| E1–E9 regression (API level) | `e2e_live.py --app https://cms-dev…` 15:00:54–15:01:18, one run, no retries | **36 PASS / 0 FAIL**, 3 MANUAL, 1 INFO; 3 throwaway accounts deleted; no 429 seen (`e2e-E1-E9-hosted.txt`) |
| Real page, wrong password | 1 real request through the live proxy | 401 → "The email address or password is incorrect.", form re-enabled |
| Login 429 countdown | deployed page, `window.fetch` stubbed to 429 + `x-retry-after` (no request reaches Neon) | warning box counts down, whole form disabled, Enter during wait sends nothing, re-enabled after wait, **0 automatic requests in 20 s idle** (`hosted-429-login-countdown.png`, 390×844) |
| Resend 429 (after `ac2e41e`) | same stub | button disabled during wait, click during wait sends nothing, re-enabled after 4 s (`hosted-resend-429-locked.png`) |
| Resend 500 | stub | red error, no "has been sent", button re-enabled (`hosted-resend-500-error.png`) |
| Resend network error | stub throws `TypeError` | red error, button re-enabled, 0 requests in 15 s idle |

**Limit of this evidence:** the 429 itself was simulated in the browser. A genuine upstream 429 through
the proxy was not produced on purpose (it needs a burst, which is not approved). The relay path is
covered by `auth-proxy.test.js` (header relay + sanitising) and `retry-after.test.js`.
