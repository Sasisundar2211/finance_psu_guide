# Original-image and production-integrity remediation

Production is unchanged in this remediation task. The unaccepted deployment remains `3b933555-2425-45ac-9b98-10d0dfcc016e`; accepted rollback reference remains `59b06198-ec10-4f55-9614-2d7cce1516a1`. Rollback is prepared and verified, not executed: explicit owner confirmation is pending. No new production deployment, migration, D59/D62 change, Razorpay/phone-auth setting change or PR merge occurred.

## Exact integrity diagnosis

For the failed candidate `54542d46dc6425f47a68e80e5110544450d0c768`, Git HTML, the local build and the immutable Pages response are byte-identical, SHA256 `29ee4deada22192db1cb9ffbed8931ad575470b79274823d7fa4849c659a1773`. The custom domain adds a Cloudflare Insights module beacon immediately before `</body>` after the established email-only transformation is reversed. This is the sole remaining byte difference. It is not a CMS injection, local build difference or wrong immutable artifact in these captures.

The beacon is **not normalized away**. The new importable verifier preserves the established email-only reversals. Five regression tests prove valid email normalization and continued rejection of this incident, altered content/attributes and unexpected scripts. CSP is unchanged and is not widened to execute the beacon.

Pages analytics fields are unset. Account Web Analytics/RUM and zone configuration-rule reads returned403, so the exact account setting is not confirmed; proxy-level automatic analytics injection is consistent with the response and Cloudflare documentation. Owner inspection/disable of automatic snippet injection is requested. Rollback alone may leave the domain-level modification active. [Four-way captures, hashes and exact diff](evidence/integrity/diagnosis.md).

## Original imagery restored

All six original client PNGs were located, verified against Git/manifest hashes and left unchanged. No stock, generated or substitute visuals were introduced. All four module cards show their exact corresponding artwork, with Available Now for AAI and Coming Soon for each unavailable collection. The original hero is restored in full2048×768 aspect rather than the historical right-side crop. Prepare for Success is visibly restored in its intended study-guide section.

[Image-by-image source and delivery inventory](images.md) · [Machine-readable dimensions, provenance and hashes](images.json).

Full hero delivery uses new `hero-art-full-*` URLs. The homepage stylesheet also uses a content-hash query version, so a cached prior layout cannot crop the restored full banner. A regression test requires the query version to match the actual stylesheet bytes. Four legacy cropped URLs retain byte-identical old files, so returning visitors cannot select a cached crop through the revised markup. This also requires updating only the CMS banner preview URL and dimension description in `admin/model.js`; all its other bytes, including directory/auth-related code, are protected by a dedicated negative control.

Original artwork includes promotional counts, illustrative interfaces, planned resources and historic contact details. It is not altered or represented as working functionality. Visible availability labels and a study-art caption distinguish current resources and direct users to the current support link. The three Coming Soon cards remain non-links. Approved six-section wording, nine hero CMS fields, typography, navy/blue/white/gold branding and the free-AAI CTA remain.

## Before and after

| Width | Before: four tools | After: original four images | Full after page |
| --- | --- | --- | --- |
|375|[Before](evidence/before/375-four-tools.png)|[After](evidence/after/375-four-tools.png)|[Full](evidence/after/375-light.png)|
|768|[Before](evidence/before/768-four-tools.png)|[After](evidence/after/768-four-tools.png)|[Full](evidence/after/768-light.png)|
|1440|[Before](evidence/before/1440-four-tools.png)|[After](evidence/after/1440-four-tools.png)|[Full](evidence/after/1440-light.png)|

The before capture is the failed candidate's local public markup; after is this revised local source. API responses are empty local fixtures, not real authenticated/provider evidence.

## Verification

- Full JS suite: **1,114 PASS / 0 FAIL** locally. Clean CI normally has one fewer dynamic D43 test because ignored generated config.js is absent until build.
- Browser regression: **523 PASS / 0 FAIL**, at320/375/768/1440/1920, both themes, normal and200% text. Includes all six loaded/visible originals, full aspect ratios, contain/no masks/no filters, four truthful labelled cards, one prominent CTA, reflow/clipping, WCAG text spacing, maximum CMS text, actual keyboard Tab/Enter, focus visibility/contrast, touch targets and synthetic owner-navigation fixtures.
- Axe WCAG2.2AA rules: no violations; contrast-incomplete cases receive explicit worst-gradient/photo-extrema review. This is targeted automated acceptance, not full-site accessibility certification.
- Original delivery check: **26 files match six originals**. Two CI integration tests run source PNG hash/dimension checks plus the15 offline release/integrity controls using the existing workflow; no new dependency.
- Negative controls: **10 release +5 integrity PASS**. Failed SHA is rejected; wrong production identity, missing image evidence, unrelated CMS/auth changes and beacon injection remain failures.
- Performance: three local samples each at375/1440, **0 FAIL / 0 WARN**, no broken requests, zero layout shift. Transfer361.8KiB/754.7KiB; images219KiB/611.9KiB. [Performance evidence](evidence/performance.json).

The previous hiding assertions were explicitly replaced by stronger original-image visibility, full-banner size/cache URL and availability/CMS contract assertions. This implements the new compulsory-image directive; authorization/payment/security assertions were not removed or weakened. Historical guards, pins, audit results and failed-candidate evidence remain unchanged.

## Generic design audit — not green

Fresh scan: **32 FAIL /11 WARN**, versus34/10 for the previous final scan. The Four Tools cards no longer have missing-image findings. Remaining image flags concern text-only subject/package sections, the study-step text list and image-area percentages under full original aspect ratios. The checker also objects to the necessary historic-art caption, natural section heights, approved wording, one primary CTA and semantic grid/footer conventions. These are disclosed in [raw output](evidence/design-audit.json) and [per-group dispositions](evidence/audit-dispositions.json); they are not passing checks or inherited owner approval for this new candidate. No stock imagery, cropping, duplicate section art or misleading copy was added to satisfy a heuristic.

The scan preceded only cache-version URL corrections; image pixels/layout are identical. Final browser checks validate the final image and stylesheet URLs. Performance uses the same final image/style bytes; the stylesheet query tag was added afterward and changes no asset payload. Intermediate crops/logs are retained in the operator folder `~/Desktop/finance-psu-handover/tools/mobile-remediation-20261108/`.

## Release controls and outstanding production actions

A new standalone guard refuses the failed SHA, preserves old release pins and requires a new external candidate pin/evidence. It verifies exact original hashes/full aspect, narrow source/asset changes, exact-SHA CI, all non-image runtime invariants and the CMS two-field-only change. It requires canonical production to be the accepted rollback deployment and requires exact immutable/custom-domain HTML after **email-only** normalization. Current unaccepted identity and unexpected beacon therefore block production readiness.

The prepared rollback control is external: `~/Desktop/finance-psu-handover/tools/mobile-remediation-20261108/rollback_prepared.py`. It defaults to read-only preparation; `--execute` requires an exact typed confirmation and rechecks both source identities before Cloudflare's standard rollback POST. It has not been executed. Owner confirmation and separate Web Analytics inspection/disable remain pending; neither elapsed time nor “continue” is treated as permission to mutate production.

After the new commit is pushed, CI and guarded check-only results are recorded outside the immutable candidate in the operator folder and the workspace result report. **NO-GO for production deployment until production safety/integrity gates pass, the remaining design findings are reviewed and the owner separately approves the new SHA.** The failed SHA must never be redeployed as a fix.

Not checked: genuine hosted signup/login/Google, real owner/student data, physical devices or screen readers. No production data writes are part of this task.
