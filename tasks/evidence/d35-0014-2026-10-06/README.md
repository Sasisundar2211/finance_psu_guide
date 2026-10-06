# Migration 0014 (D35 per-number SMS send limits) — phase9-development — 2026-10-06

Network: 5432 via Cloudflare WARP (hotspot blocks 5432).
1. **Encrypted pre-0014 backup** kept: `D:/financepsu-backups/2026-10-06-pre-0014/phase9-development-20261006T205030.dump.enc`
   (outside the repo; sha256 enc `7360c02c…53c2e1`, plaintext `eec7c122…8f8af8`; passphrase in its owner-only keys file).
2. **Restore rehearsal PASS** (`rehearsal.log`): wrong passphrase refused; 39 tables identical (counts + digests);
   step 14: 0014 up → first send allowed, immediate resend denied 60 s, reconcile 0 → down → up; 35 other tables unchanged.
3. **Dry run** (`neon_dev.py migrate --dry-run --upto 0014`): only `0014_d32_sms_limits.sql` pending (sha256 f0c502eaa463).
4. **Applied** (`neon_dev.py migrate --upto 0014`).
5. **Verifier PASS 18/18** (`verify_0014.txt`, read-only).
6. **Affected tests:** vitest phone-auth + neon-webhook + d32-worker 93/93; SQL d32 limiter/concurrency/sms 101/101.

Fail-closed without an SMS provider: unit-tested (no/incomplete MSG91 config → webhook 503; provider error never
reported as sent; numbers outside allowed countries refused before MSG91).

**EXTERNAL BLOCKER:** real hosted OTP send + verify needs the client's MSG91 account, DLT registration (template +
sender) and credentials, plus the Neon Auth phone plugin + `send.otp` webhook configured. Not PASS until then.
