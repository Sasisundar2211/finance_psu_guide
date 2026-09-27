# Manual authentication checks — OWNER-CONFIRMED (not automated)

- Preview: `https://cms-dev.finance-psu-guide.pages.dev` (Neon `phase9-development`)
- Recorded: 2026-09-28, from the client's own statement in the working session
  ("I personally completed all three tests on the hosted cms-dev preview").
- Performed by: the client, personally, with their own browser and inbox.
- Evidence type: **owner attestation**. No screenshots, logs or inbox copies were supplied or stored here, and
  none were produced by the automated runner. These results are not automated test results and must not be
  counted as such.

| Check | What it covers | Result (owner-confirmed) | Automated counterpart |
|---|---|---|---|
| E7 | Google login through Neon Auth's provider on the hosted preview (real Google consent) | PASS | `e2e_live.py` checks only the start step (init hop + challenge cookie); consent cannot be automated |
| E3 | Email verification link received in a real inbox and completed | PASS | Automated run SIMULATED verification (test addresses only) |
| E6 | Password-reset email received in a real inbox, new password set, then login with it | PASS | Automated run read the token from the database (SIMULATED delivery) |

Together with `e2e-E1-E9-hosted.txt` (36 PASS / 0 FAIL / 3 MANUAL / 1 INFO), every E1–E9 item now has a
result on the hosted preview: 36 automated PASS + 3 owner-confirmed manual PASS.
