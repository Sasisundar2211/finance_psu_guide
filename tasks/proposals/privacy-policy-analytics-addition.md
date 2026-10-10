# PROPOSED ADDITION — Privacy Policy (for client approval; NOT published)

Status: **DRAFT for client approval** (DECISIONS.md D38-12, D39-12). The live Privacy Policy is the client-supplied
text and is not changed by engineering. Analytics event collection stays OFF (D38-3) and the student forms stay hidden
and refused (D38-13, D39-2) until the client approves wording for these points and the revised policy is live.
Suggested placement: replace Section 9 ("Analytics") and add the points under Sections 1, 13 and 15. The client may
reword freely; the facts below must stay accurate.

Revision 2 (2026-10-10, D39 / Release B): adds satisfaction questions, testimonial permission, suggested improvements
and feature requests, the sign-up source, and the fixed "exam you are preparing for" list. One approval covers both.

---

## 9. Analytics (proposed replacement text)

Finance PSU Guide uses its own first-party usage analytics to understand how the website is used and to improve our
courses, content and services. We do not use third-party analytics or advertising services for this, and we do not
share analytics information with advertising networks.

**Your choice.** Usage analytics are collected only if you choose "Accept analytics" in the analytics banner. If you
choose "Continue without analytics", no usage analytics are recorded. You can change your choice at any time using
"Analytics preferences" at the bottom of every page. Your choice does not affect your access to your account, study
material, mock tests or purchases.

**What we record if you accept:**

- the pages and content you view on our website (for example a course page, a blog article, or opening a study
  resource or practice set), with the date;
- the type of device (mobile, tablet or desktop), the general type of website that referred you (for example a search
  engine or social media), and whether you were signed in;
- a random identifier stored in your browser that lets us count visits without knowing who you are. It is replaced
  every 30 days and we store only a one-way scrambled form of it;
- if you are signed in, that your account was active on a given day (not what you viewed);
- if you create an account, the general type of website that first brought you to us (direct, search engine, social
  media, another website, or our own site), recorded once with your account so we can see which sources bring
  students. We do not record the address of that website or any advertising or campaign identifier.

**What we do not do:** we do not use device fingerprinting, we do not store your IP address for analytics, and we do
not work out your location, age, employment or other characteristics from your browsing.

**How it is used:** only in aggregate form (totals, trends and distributions) by the website owner, to understand
traffic and improve the service.

## Additions to Section 1 (Information We Collect)

**Optional profile information.** You may choose to tell us your age bracket, employment status and the exam you are
preparing for (chosen from a list, for example AAI, SPMCIL, CONCOR, MECL, PFRDA or CMA, or "Other"). These answers are
optional, you may choose "Prefer not to say", and they are never required to create an account, sign in, study or
purchase. We use them only in aggregate to understand who our services help; groups of fewer than five people are not
shown, and we do not collect your date of birth for this purpose.

**Reviews and testimonials.** If you write a course review (a rating and optional comment), we store it with your
account so we can moderate reviews and prevent misuse. A review is shown on the website only after we approve it,
without your name or email address. We use a review as a testimonial (for example on our home page) only if you tick
"You may show this review as a testimonial" and we also approve it. You can withdraw that permission at any time, and
the review then stops being used as a testimonial.

**Feedback, feature requests and suggestions.** If you send us feedback — including a problem report, a feature
request or a suggested improvement — we store it with your account so we can respond, plan improvements and prevent
misuse. Only the website owner sees it.

**Satisfaction questions.** You may choose to answer how satisfied you are with Finance PSU Guide (1 to 5), how likely
you are to recommend us to another student (0 to 10), and the one thing we should improve. Answering is optional and
never affects your access. We use the answers only as totals and averages, shown only when at least five students
have answered; your individual answers are not published.

## Additions to Section 13 (Data Retention)

- Usage analytics linked to the random browser identifier, and records that an account was active on a day, are
  deleted after 90 days.
- Daily totals that contain no identifier are kept for up to 24 months.
- Reviews, feedback, feature requests and suggestions are kept until they are deleted by us or your account is
  deleted. Testimonial permission lasts until you withdraw it.
- Optional profile answers and satisfaction answers are kept until you change or clear them, or your account is
  deleted.
- The sign-up source is kept with your account and deleted with it.

## Addition to Section 15 (Consent)

Usage analytics are collected only with your consent, which you can withdraw at any time through "Analytics
preferences". Withdrawing consent stops further collection. A review is used as a testimonial only with your separate
permission, which you can withdraw at any time.

---

Engineering checklist before activation (D38-3, D38-13, D39-12): client approves this wording (or their own) → policy
page updated and the policy word-for-word test updated to the approved text → set `PUBLIC_ANALYTICS_COLLECTION=on` and
`ANALYTICS_COLLECTION=on` for production → grant the gated student functions (D38 and D39) by migration → full gate →
preview → deploy → verify the banner and collection.
