# Interactive hero and motion production release

Explicit deployment authorization: user requested live deployment to financepsuguide.com. Requirements: REQ-WEB-01/03/04/06, REQ-COURSE-05, REQ-MOCK-01, NFR-02. Presentation additions explicitly requested in this session.

Base: exact deployed ecf935f7b95df1e16615c7d107768b4e0d088005, not diverged main or the older Django reference checkout. Rollback: Cloudflare production deployment e702531f-bf3c-4bdb-b59e-128905c6467d. Live project finance-psu-guide, production branch main.

Ported four progressively enhanced hero feature tabs and labelled standalone accounting demonstration with answer feedback/reset. Course-content guidance, published model-set route, mock catalogue and support/My Courses use existing functional destinations. No synthetic course metrics or availability claims. All sections remain readable without JavaScript. Owner hero text hooks, text cache, image override, module grid and shared header/footer remain functional. Original banner is available in an optional native disclosure, loaded lazily. Current production D55 palette, self-hosted Poppins and light/dark themes are preserved.

Shared 150ms color/160ms press feedback, pointer-only scale .97, feature scale .98 and fine-pointer hover arrows. Active preview reselect does not restart animation. Panel changes are interruptible, 220ms, transform/opacity only. Keyboard selection is immediate; reduced motion disables movement. Legacy perpetual hero glows and whole-card hover translation are suppressed for this composition.

Verification before release: 36 Vitest files, 1099 tests pass; 13 standalone Node hero tests pass. Tests now check optional responsive artwork rather than the superseded mandatory eager preload. The small home-content DOM parser handles self-closing SVG and the full nested hero; all owner-image and owner-text behavior tests pass. Build: shared pages current (0 changes); production config generated from the live public browser configuration, analytics false. JavaScript syntax check passes.

Actual headless Chrome pointer checks pass at 1440x900, 768x1024, mobile 390x844, reduced motion and dark mode: four preview transitions per non-reduced run, none in reduced motion, no replay on active selection; correct answer/reset verified; press scale .97 on fine pointers and none for touch/reduced motion; no horizontal overflow or runtime exceptions. Desktop/mobile/dark screenshots reviewed. Evidence in originating workspace .taste-skill/production-motion.

No Functions, SQL, secrets, authentication, checkout logic, production bindings or dependency changes. Full backend/screen-reader/physical-device acceptance is not claimed by this frontend release. Generated public configuration contains only existing public values; private credentials were not copied. Post-deploy identifiers and checks are recorded separately in the originating workspace deployment report.
