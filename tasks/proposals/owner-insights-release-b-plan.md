# Release B — Owner Insights (13 sections) — PLAN FOR CHECK-IN (not started)

Requirement: REQ-ANALYTICS-01 (extended) · Decision: D38 amendment (D38-14…) or new D39 — **client/owner to choose**
Ships with collection still OFF (D38-13 gate covers every new student write); activation stays a separate release.

## Why this is a separate release from the safe-mode gate
It adds NEW kinds of personal data (satisfaction score, recommend score, "one thing to improve", testimonial
permission, improvement suggestions, first-touch traffic source on the profile). The privacy draft the client is about
to approve does not cover them, so the draft must be extended FIRST, or the client approves twice.

## Feasibility of the requested metrics
| Ask | Plan | Data |
|---|---|---|
| Overview KPIs (16) | all from existing/0017 data; collection-dependent ones show "Collection not enabled yet" | existing + 0017 |
| Traffic: visitors, sessions, page views, daily trend, new vs returning, top pages, device, referrer | already in 0017 | 0017 |
| Pages per session | page views ÷ sessions (aggregate) | 0017 |
| Landing pages | NEW: beacon marks the first page of a session; daily counter only | 0019 counter |
| **Exit pages** | **NOT supportable without storing per-session page sequences (a row per action) — contradicts D38-6. Propose: omit.** | — |
| Users: registered/verified/unverified/new 1/7/30d, DAU/WAU/MAU, returning registered, with course/mock activity, with entitlements | existing tables + 0017 active marks | existing + 0017 |
| Demographics: age, employment, exam interest; combinations | 0017; combinations only as 2-way table with every cell ≥ 5 (else suppressed) | 0017 |
| "Preparing-for category" | reuse exam_interest (free text) — or a fixed list if the client provides one | 0017 |
| Content: top courses/topics, resource opens by kind (MCQ_PDF/STUDY_PDF/PAPER_PDF), blog views, least-used, trend | join counters' content id to cms.assets.kind | 0017 + join |
| Announcement interactions | NEW allow-listed event `announcement_click` (counter) | 0019 |
| Practice & mocks: starts, completions, rate, popularity, average submitted score (≥5 attempts), incomplete attempts, trend | existing cms.mock_attempts; practice starts from 0017 events | existing |
| Reviews: total, average, 5..1 distribution, by course, newest, queue | 0017 | 0017 |
| **Testimonials** | NEW: student ticks "You may publish this review as a testimonial" (default off); owner approves separately; never public without both | 0019 columns on cms.reviews |
| Feedback: + FEATURE_REQUEST, BUG_REPORT; + PLANNED, CLOSED; optional improvement suggestion; trend, top complaint category | 0019 (widen CHECKs, add column) | 0019 |
| **Satisfaction**: CSAT 1–5, "recommend" 0–10 (NPS-style promoters/passives/detractors), "one thing to improve" | NEW table, one row per student (editable), rate-limited, gated by D38-13 | 0019 |
| Conversion: course views → sign-ups → checkout starts → verified orders; paid vs unpaid; entitlements | existing + 0017 | existing |
| Acquisition by source; registrations/conversion by source | NEW: first-touch referrer category kept in the browser (consented visitors only) and sent once at sign-up → `profiles.signup_source` | 0019 column |
| Retention: first-time vs returning, 7/30-day return rate, active trend, weekly cohorts | session-days (90 days) + active marks; 30-day rate under-counts because the id rotates every 30 days — labelled | 0017 |
| System/ops: sign-in rate-limit trend, payment/webhook health, collection status, last aggregate update | D32 counters (counts only), cms.orders/payments states, max(day) | existing |

## Steps (each verified before the next)
1. Decision row(s) + REQ text; extend the privacy draft (satisfaction, testimonial permission, improvement text,
   sign-up source) → check-in with you/client.
2. Migration 0019 (additive) + rollback + SQL tests (gated by D38-13 activation files, extended).
3. Worker/owner API: extended `cms_owner_analytics` sections, testimonial + feedback status moderation.
4. UI: Analytics tab regrouped into the 13 sections; student satisfaction form + testimonial tick (hidden while off).
5. Browser suite OFF/ON; full gate; cms-dev preview; production (collection still off).

## Decisions needed
- D38 amendment vs D39.
- Omit exit pages (recommended) or accept raw per-session sequences (cost + privacy).
- Fixed "preparing-for" list or keep free text.
- Approve extending the privacy draft before it goes to the client.
