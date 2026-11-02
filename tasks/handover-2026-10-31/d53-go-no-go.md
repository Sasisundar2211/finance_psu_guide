# D53 GO/NO-GO, 2026-11-02

Candidate `00a3f2d8d1906b86c5c5b4b14302d06c9b47c398`, draft PR #24. **Not deployed.** Production stays on D51 `e8fb7cc1`, ledger 21/0, `RAZORPAY_ALLOW_LIVE="false"`, 0 price plans.

| Decision | Status |
|---|---|
| Release D53 (dark mode, components, caching, reader text) | **GO, subject to the owner's typed authorization** and the conditions below |
| Public launch at scale, or any capacity claim | **NO-GO** ([load test](d53-load-test.md)) |
| Razorpay LIVE | **NO-GO**, out of scope |

## Conditions the owner accepts by authorizing

1. **Client approval of dark mode** rests on the owner's statement of 2026-11-01. No client document was seen.
2. **Reader text.** The current page's words are now in the page for screen readers. Print, select-all and browser storage are clean, but browser Save As, translation tools, extensions and developer tools can reach that one page's text. Access control is unchanged.
3. **Student access on production** remains NOT VERIFIED; tested on `cms-dev` only.
4. **Screen readers.** Verified by the browser's accessibility tree on the real stack. No person has tested with VoiceOver or NVDA. Production PDFs without a text layer will announce that they have no readable text; how many there are is unknown.

## Results on the candidate

| Item | Result |
|---|---|
| A/B against production D51 code | Repeat visits about 40% faster in both runs. First visits are unchanged in calm conditions and faster under network jitter. See below |
| Routes, themes, widths | 36 routes, 7 widths (320-2560 px): light 266/266 (on `33527ac`; later changes are dark-only), dark 266/266 |
| Real data, both themes | 66/66 walk, real mock attempt and answered practice questions: all pass, after fixing 4 dark contrast defects this found |
| Storage blocked, reduced motion | PASS, on the real stack |
| Reader access | Owner and entitled student read; unentitled student 404; anonymous and logged-out refused; all without page text |
| Regression | Reader 7/7, hero 19/19, mobile 24/24 (on `39fbe18`; later changes are dark CSS). Main suite 53 + 1 FAIL: "toggle hidden", now an outdated expectation |
| Tests | Vitest 1083, SQL 427, tooling 71 |
| CI | serverless-ci success, runs 41449731628, 41449719565 |
| Gitleaks | Exit 0, staged and `6577815..HEAD` |
| Dependency audit | Production: 0 vulnerabilities |
| Headers | CSP without unsafe-inline, unsafe-eval or jsDelivr; X-Frame-Options, nosniff, referrer and permissions policies present |
| Caching | Login, dashboard, admin and PDF routes no-store. Other pages always revalidate and hold no personal data. Public static folders only are cached |
| Independent review | No critical issues in the site. Serious load-test flaws and smaller UI defects found, all fixed |
| Gate dry run | PASS on this commit, nothing deployed. `--deploy` itself not yet exercised |

## Performance, slow phone profile, median of 9 alternating samples

| Page | Measure | D51 → D53, calm run | D51 → D53, noisy run |
|---|---|---|---|
| `/` | First paint, first visit | 1288 → 1120 ms | 1944 → 1372 ms |
| `/courses/` | First paint, first visit | 1016 → 1052 ms | 1784 → 1428 ms |
| `/courses/` | Main content, first visit | 1172 → 1128 ms | 2068 → 1592 ms |
| `/courses/` | First paint, repeat visit | 392 → 228 ms | 688 → 304 ms |

The earlier 1944 ms `/courses/` figure was an empty edge cache, not a regression. In calm conditions first paint is limited by the 1.6 Mbps link, and the remaining +36 ms is small. Going further means trimming Bootstrap's CSS, which is not safe this close to release. Both hosts are `*.pages.dev`, so the custom domain was not part of this comparison.

## Rollback

- **Application:** promote Cloudflare Pages deployment `e8fb7cc1` (retained, answers 200). The action itself has not been exercised.
- **Database:** none. D53 has no migration, so no data is at risk.
- **Cache after rollback:** returning visitors may hold new styles and scripts for up to 5 minutes. The reader tolerates this. No fonts or images changed.

## Open items

- Cloudflare beacon console error (I1): owner setting.
- Neon question: client to send. See the load test.
- Real email journeys and Google consent untested.
- Phone OTP: separately under Issue #22, no work started.
