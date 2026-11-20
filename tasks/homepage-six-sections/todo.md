# Six-section homepage revision on accepted D57

Scope: REQ-WEB-01/02/03; D48/D51 CMS; D53 themes; D56 free AAI; D57 directory; D60 design; latest client six-section brief.

- [x] Verify Cloudflare exact production deployment/source and inspect reviewed homepage work.
- [x] Verify public catalogue, free-course flags, zero paid plans and approved WhatsApp provenance.
- [x] Port reviewed homepage-only changes and revise all six sections/CMS mappings and tests.
- [x] Run full automated, browser responsive/axe/theme/keyboard/CTA and CMS checks.
- [x] Prove D57/protected files unchanged; build/audit; record screenshots and claims.
- [ ] Commit, run exact-SHA test-only CI, reverify production and run check-only release guard.
- [ ] Stop before owner-authorized deployment.

Plan check-in: new isolated D57 worktree. Unsupported categories will be clearly labelled proposed syllabus areas, not available course coverage. The previous guard's fixed-count failure requires structured test-result validation in the new wrapper, with regression tests; no failed guard is reused or bypassed.

## Review
Independent reviewer found no material blocker. Local suite1,104 PASS;browser130 PASS;CMS16 PASS;guard8 PASS. Exact-SHA CI/preflight follow frozen commit, with immutable source and external logs. No release authorization.
