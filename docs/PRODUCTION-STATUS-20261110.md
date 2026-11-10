# Current production record — 10 November 2026

Supersedes `PRODUCTION-STATUS-20261109.md`, which describes the failed `3b933555` release before its rollback.

- Origin: https://financepsuguide.com only.
- Canonical deployment `fef98a5d-2cd2-460a-8ee5-64273de2cc64`, source `4690e34aeccc0808ca0f75854011fc49cc165619`. Deployed 9 November 16:33 UTC through the guarded wrapper (commit message `release-image-led-remediation-20261108`, clean).
- Read-only acceptance 152/0. Production browser acceptance 942/0. Strict domain and immutable HTML match the source; no Insights beacon.
- `RAZORPAY_ALLOW_LIVE=false`; 0 paid plans; ledger 23 applied / 0 pending (0025 and 0026 not applied).
- Separate environments: production uses Neon `ep-odd-hill-azmr9yq0` and R2 `finance-psu-content`; development uses `ep-twilight-voice-b3jjivst` and `finance-psu-content-dev`. Both buckets have public r2.dev access disabled.
- Rollback target: `59b06198-ec10-4f55-9614-2d7cce1516a1` (source `93ba5a24`).
- Public content: one course (AAI Finance Course Bundle, empty description), 26 chapter-wise MCQ PDFs, 0 mocks, 0 blog posts, 0 previous papers.
- Pending releases (each needs its own approval): premium homepage `1830d2e`; D59 payments `e1d77bf` + 0025; D62 phone auth + 0026; Razorpay LIVE.
- Acceptance register: 287 rows with per-row evidence, maintained outside the repository in the handover evidence pack.
