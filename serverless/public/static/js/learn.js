// Student-facing catalogue, practice, mock tests and blog (P2b; REQ-WEB-03/04/05, REQ-DASH-02/03,
// REQ-COURSE-01/04/05, REQ-MOCK-01/02/04/05; D18.2, D21, D22.1, D23). Selected by <body data-page>.
// Public lists come from the edge-cached Worker reads (/api/courses, /api/mock-tests, /api/blog);
// everything personal is a Data API RPC through PSU.rpc (current session checked by the database).
// The browser never decides access, price, score or deadline: it only shows what the server says.
// All text is set with textContent, so content can never become markup.
(function () {
  "use strict";
  const $ = (sel) => document.querySelector(sel);
  const params = new URLSearchParams(window.location.search);
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function link(href, text, cls = "") {
    const a = el("a", cls, text);
    a.href = href;
    return a;
  }
  function show(kind, text) {
    const box = $("#message");
    box.className = `alert alert-${kind}`;
    box.textContent = text;
    box.hidden = !text;
  }
  const loadError = (err) => (err && err.kind === "network"
    ? "We couldn't reach the server. Check your internet connection and reload the page."
    : "Something went wrong on our side. Please reload the page in a minute.");
  function signedIn() {
    try { return Boolean(localStorage.getItem("psu.session")); } catch { return false; }
  }
  const money = (paise) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  function validity(days) {
    if (days % 365 === 0) return `${days / 365} year${days === 365 ? "" : "s"}`;
    if (days % 30 === 0) return `${days / 30} month${days === 30 ? "" : "s"}`;
    return `${days} days`;
  }
  const date = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  // D90: /buy/ summary from the public catalogue (display only: the server re-reads the price and grants access).
  const DOC_KIND = { SUMMARY_PDF: "Summary notes", STUDY_PDF: "Study notes", MCQ_PDF: "MCQs", MIND_MAP_PDF: "Mind map", OTHER_PDF: "Document", PAPER_PDF: "Previous paper" };
  function purchaseSummary(p, catalog) {
    const docs = catalog.filter((a) => (p.kind === "subject" ? a.subjectId : p.kind === "chapter" ? a.chapterId : a.id) === p.targetId);
    const first = docs[0];
    const paper = p.kind === "asset" && first?.kind === "PAPER_PDF";
    const type = { subject: "Full Subject", chapter: "Full Chapter" }[p.kind] || (paper ? "Previous Paper" : "Single Document");
    const box = el("section", "panel buy-summary");
    box.setAttribute("aria-labelledby", "buy-what");
    const h = el("h2", "h5", "What you are buying");
    h.id = "buy-what";
    box.append(h, el("span", "badge buy-type", type), el("p", "buy-title h4", p.title));
    const crumb = paper ? [first.paper?.company, first.paper?.roleOrExam, first.paper?.year].filter(Boolean).join(" · ")
      : p.kind === "chapter" ? first?.subjectTitle || "" : p.kind === "asset" ? [first?.subjectTitle, first?.chapterTitle].filter(Boolean).join(" › ") : "";
    if (crumb) box.append(el("p", "buy-crumb small", paper ? crumb : `In ${crumb}`));
    box.append(el("h3", "h6", "Included"));
    if (p.kind === "subject" && docs.length) {
      const chapters = new Map();
      for (const a of docs) chapters.set(a.chapterId, [...(chapters.get(a.chapterId) || []), a]);
      box.append(el("p", "mb-1", `All ${plural(chapters.size, "published chapter")} (${plural(docs.length, "document")}):`));
      const ul = el("ul");
      for (const items of chapters.values()) ul.append(el("li", "", `${items[0].chapterTitle || "General"}: ${plural(items.length, "document")}`));
      box.append(ul);
    } else if (p.kind === "chapter" && docs.length) {
      box.append(el("p", "mb-1", `All ${plural(docs.length, "document")} in this chapter:`));
      const ul = el("ul");
      for (const a of docs) ul.append(el("li", "", `${a.title} (${DOC_KIND[a.kind] || "Document"})`));
      box.append(ul);
    } else if (p.kind === "asset") {
      box.append(el("p", "", "1 PDF document (in-site protected reader)"));
    } else {
      box.append(el("p", "", "No documents are published in it yet."));
    }
    const dl = el("dl");
    dl.append(el("dt", "", "Access"), el("dd", "", `${validity(p.validityDays)} from payment, read on this website`),
      el("dt", "", "Price"), el("dd", "", money(p.pricePaise)));
    box.append(dl);
    return box;
  }
  // D50-3: public lists paint this tab's last copy first; without ux.js they simply load.
  const swr = (path, load, draw) => (window.PSUUX ? window.PSUUX.swr(path, load, draw) : load().then((d) => draw(d, false)));
  const cardTitle = (n) => n.querySelector(".card-title")?.textContent || n.textContent;
  function setTitle(text) {
    $("#page-title").textContent = text;
    document.title = `${text} — Finance PSU Guide`;
  }

  // The only network boundary of these pages.
  const api = {
    async publicJson(path) {
      let res;
      try {
        res = await fetch(path, { credentials: "same-origin" });
      } catch {
        throw Object.assign(new Error("network"), { kind: "network" });
      }
      if (res.status === 404) return null;
      if (!res.ok) throw Object.assign(new Error(`HTTP_${res.status}`), { kind: "server" });
      return res.json();
    },
    courses: () => api.publicJson("/api/courses").then((d) => (d && Array.isArray(d.courses) ? d.courses : [])),
    mocks: () => api.publicJson("/api/mock-tests").then((d) => (d && Array.isArray(d.mocks) ? d.mocks : [])),
    blog: () => api.publicJson("/api/blog").then((d) => (Array.isArray(d) ? d : [])),
    post: (slug) => api.publicJson(`/api/blog/${encodeURIComponent(slug)}`),
    rpc: (name, args, opts) => PSU.rpc(name, args, opts),
    // P3: the server derives the amount from the plan; the browser names the plan only.
    async createOrder(targetType, planId) {
      const res = await PSU.apiFetch("/api/checkout/create-order", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ targetType, planId }) });
      if (!res) return null;  // leaving for the login page
      return { status: res.status, data: await res.json().catch(() => null) };
    },
    // D59: ask the server to check this order with Razorpay. The server decides; the page sends only the order id.
    async reconcile(orderId) {
      const res = await PSU.apiFetch("/api/checkout/reconcile", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orderId }) });
      if (!res) return null;
      return { status: res.status, data: await res.json().catch(() => null) };
    },
    // Standard Checkout callback: signature check only. Access comes only from the server (webhook, or D59 reconciliation).
    async verifyPayment(resp) {
      const res = await PSU.apiFetch("/api/checkout/verify-payment", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ razorpayOrderId: resp.razorpay_order_id, razorpayPaymentId: resp.razorpay_payment_id,
          razorpaySignature: resp.razorpay_signature }) });
      if (!res) return null;  // leaving for the login page
      return { status: res.status, data: await res.json().catch(() => null) };
    },
  };

  // Plans: "₹499 for 6 months"; empty → null.
  function priceLine(plans) {
    if (!Array.isArray(plans) || !plans.length) return null;
    const cheapest = plans.reduce((a, b) => (b.pricePaise < a.pricePaise ? b : a));
    return `${plans.length > 1 ? "From " : ""}${money(cheapest.pricePaise)} for ${validity(cheapest.validityDays)}`;
  }
  // ---- D36-3 card building blocks: REAL values only (nothing shown when the CMS has no value).
  const WHATSAPP = "https://wa.me/919010397696";
  const cheapestPlan = (plans) => (Array.isArray(plans) && plans.length
    ? plans.reduce((a, b) => (b.pricePaise < a.pricePaise ? b : a)) : null);
  // Price line + (only if the owner set one) the struck-through original price and the computed discount.
  function offerBlock(plans) {
    const box = el("div", "offer mb-2");
    const best = cheapestPlan(plans);
    if (!best) {
      box.append(el("span", "badge text-bg-light border offer-tba", "Pricing to be announced"));
      return box;
    }
    box.append(el("span", "fw-semibold offer-price", priceLine(plans)));
    if (best.originalPricePaise && best.originalPricePaise > best.pricePaise) {
      box.append(" ", el("s", "text-body-secondary small offer-original", money(best.originalPricePaise)), " ",
        el("span", "badge text-bg-success offer-off", `${Math.round((1 - best.pricePaise / best.originalPricePaise) * 100)}% off`));
    }
    return box;
  }
  const examBadge = (c) => el("span", "badge text-bg-primary-subtle text-primary-emphasis",
    c.offeringKind === "exam-specific" && c.examTag ? c.examTag : "All PSU exams");
  // The first paragraph, cut at a word near 160 characters.
  function shortText(text, max = 160) {
    const first = String(text || "").split(/\n{2,}/)[0].trim();
    if (first.length <= max) return first;
    return `${first.slice(0, first.lastIndexOf(" ", max) > 60 ? first.lastIndexOf(" ", max) : max)}…`;
  }
  // Content categories, in this order, each counted by the server from PUBLISHED rows only (0016; drafts never
  // appear). notesPdfs falls back to studyPdfs for a pre-0016 catalogue. A category with no rows is not shown.
  const categories = (k) => [
    [k.mcqPdfs, "question set"], [k.practiceQuestions, "practice MCQ"],
    [k.notesPdfs ?? k.studyPdfs, "study material / notes PDF", "study materials / notes PDFs"],
    [k.mocks, "mock test"], [k.previousPapers, "previous paper"],
  ].filter(([n]) => n > 0);
  // "28 question sets · 2 mock tests"; nothing published yet → "30 topics".
  function contentLine(k) {
    const parts = categories(k).map(([n, one, many]) => plural(n, one, many));
    if (!parts.length && k.chapters) parts.push(plural(k.chapters, "topic"));
    return parts.join(" · ");
  }

  function courseCard(c, headingTag = "h2") {
    const card = el("article", "card h-100 product-card");
    card.dataset.courseId = c.id;
    if (c.thumbnailId) {
      const img = el("img", "card-img-top");
      img.src = `/api/thumbs/${encodeURIComponent(c.thumbnailId)}`;
      img.alt = "";
      img.loading = "lazy";
      card.append(img);
    }
    const body = el("div", "card-body d-flex flex-column");
    const badges = el("div", "d-flex flex-wrap gap-1 mb-2");
    badges.append(examBadge(c));
    body.append(badges, el(headingTag, "h5 card-title", c.title));
    const blurb = shortText(c.description);
    if (blurb) body.append(el("p", "card-text small", blurb));
    const k = c.counts || {};
    const content = contentLine(k);
    if (content) body.append(el("p", "small text-body-secondary mb-2", content));
    if (c.freeForRegistered) {
      const box = el("div", "offer mb-2");
      box.append(el("span", "badge offer-free", "Free with a registered account"));
      body.append(box);
    } else body.append(offerBlock(c.plans));
    const best = cheapestPlan(c.plans);
    if (best) body.append(el("p", "small text-body-secondary mb-2", `Access for ${validity(best.validityDays)}`));
    const bar = el("div", "d-flex flex-wrap gap-2 mt-auto");
    bar.append(link(`/courses/detail/?id=${encodeURIComponent(c.id)}`, "View details", "btn btn-outline-primary btn-sm"));
    if (best) bar.append(link(`/courses/detail/?id=${encodeURIComponent(c.id)}#access`, "Enroll", "btn btn-primary btn-sm"));
    body.append(bar);
    card.append(body);
    return card;
  }

  // D71: "Topic 4 — Auditing" reads as "Topic 4 (Auditing)".
  function topicLabel(title) {
    const m = /^(Topic\s+\d+)\s+[—–-]\s+(.+)$/.exec(String(title || ""));
    return m ? `${m[1]} (${m[2].replace(/\s+[—–-]\s+/g, ": ")})` : String(title || "");
  }

  // D71: the catalogue shows each course at full width: its own cover, what it holds, and every topic that has a
  // published question set, so a single course never sits alone in a corner of an empty grid.
  function courseFeature(c) {
    const card = el("article", "course-feature");
    card.dataset.courseId = c.id;
    const art = el("div", "course-feature-art");
    if (c.thumbnailId) {
      const img = el("img");
      img.src = `/api/thumbs/${encodeURIComponent(c.thumbnailId)}`;
      img.alt = "";
      img.width = 1600;
      img.height = 900;
      img.decoding = "async";
      art.append(img);
      card.append(art);
    }
    const body = el("div", "course-feature-body");
    body.append(el("h2", "", c.title));
    const blurb = shortText(c.description, 260);
    if (blurb) body.append(el("p", "", blurb));
    const facts = [c.examTag, contentLine(c.counts || {})].filter(Boolean).join(" · ");
    if (facts) body.append(el("p", "course-facts", facts));
    if (c.freeForRegistered) body.append(el("p", "course-free", "Free with a registered account. No payment required."));
    if (!c.freeForRegistered) body.append(offerBlock(c.plans));
    const best = cheapestPlan(c.plans);
    if (best) body.append(el("p", "mb-3", `Access for ${validity(best.validityDays)}`));
    const bar = el("div", "course-actions");
    bar.append(link(`/courses/detail/?id=${encodeURIComponent(c.id)}`, "View course details", "btn btn-gold"));
    if (best) bar.append(link(`/courses/detail/?id=${encodeURIComponent(c.id)}#access`, "Enroll", "btn btn-primary"));
    else if (c.freeForRegistered && !signedIn()) bar.append(link("/accounts/signup/", "Create Free Account", "btn btn-outline-primary"));
    body.append(bar);
    card.append(body);
    const chapters = (c.subjects || []).flatMap((sub) => sub.chapters || []);
    const published = chapters.filter((ch) => (ch.mcqPdfs || 0) + (ch.resources || 0) > 0);
    if (published.length) {
      const topics = el("div", "course-topics");
      topics.append(el("h3", "", published.length === 1 ? "1 topic with a published question set" : `${published.length} topics with a published question set`));
      const ol = el("ol");
      for (const ch of published) ol.append(el("li", "", topicLabel(ch.title)));
      topics.append(ol);
      const rest = chapters.length - published.length;
      if (rest > 0) topics.append(el("p", "course-topics-note", rest === 1 ? "1 more topic on the outline is being prepared." : `${rest} more topics on the outline are being prepared.`));
      card.append(topics);
    }
    return card;
  }

  // D91: a priced test is locked until the student holds access (the server refuses mock_start the same way: 0037).
  const isOwnerView = () => {
    try { const s = localStorage.getItem("psu.session"); return Boolean(s) && localStorage.getItem("psu.owner") === s; } catch { return false; }
  };
  const mockPrice = (m) => (m.free ? null : cheapestPlan(m.plans));
  const BUY_MOCK = (best) => `Buy Mock Test · ${money(best.pricePaise)}`;

  function mockCard(m, headingTag = "h2", open = null) {
    const card = el("article", "card h-100 product-card");
    card.dataset.mockId = m.id;
    const body = el("div", "card-body d-flex flex-column");
    const badges = el("div", "d-flex flex-wrap gap-1 mb-2");
    badges.append(el("span", "badge text-bg-primary-subtle text-primary-emphasis", m.classification === "subject-wise" ? "Subject-wise" : "Full exam"),
      el("span", "badge text-bg-light border", `Timed · ${m.durationMinutes} min`));
    body.append(badges, el(headingTag, "h5 card-title", m.title),
      el("p", "small text-body-secondary mb-2", `${m.classification === "subject-wise" ? "Subject-wise" : "Full exam"} · ${plural(m.questionCount, "question")} · ${m.durationMinutes} minutes`));
    if (m.highlights) body.append(el("p", "small mb-2", m.highlights.split("\n")[0]));
    const included = (m.courses || []).length;
    const best = mockPrice(m);
    const owner = isOwnerView();
    const locked = Boolean(best) && !owner && !(open && open.has(m.id));
    if (m.free) body.append(el("p", "small fw-semibold mb-2 mock-free", "Free for signed-in students"));
    else if (m.plans && m.plans.length) body.append(offerBlock(m.plans));
    else if (!included) body.append(offerBlock([]));
    if (locked) body.append(el("p", "small fw-semibold mb-2 mock-locked", `Locked · ${money(best.pricePaise)}`));
    if (best && owner) {
      const note = el("p", "mb-2");
      note.append(el("span", "owner-preview-badge", `Owner preview · Students see: ${BUY_MOCK(best)}`));
      body.append(note);
    }
    if (included) body.append(el("p", "small mb-2", `Included in: ${m.courses.map((x) => x.title).join(", ")}`));
    const bar = el("div", "d-flex flex-wrap gap-2 mt-auto");
    bar.append(link(`/mock-tests/detail/?id=${encodeURIComponent(m.id)}`, "View details", "btn btn-outline-primary btn-sm"));
    if (locked) bar.append(link(`/mock-tests/detail/?id=${encodeURIComponent(m.id)}#take`, BUY_MOCK(best), "btn btn-primary btn-sm"));
    body.append(bar);
    card.append(body);
    return card;
  }

  // One article page, as readers see it (also the owner's draft preview): plain-text paragraphs, never markup.
  function renderPost(post) {
    setTitle(post.title);
    $("#page-lead").textContent = date(post.publishedAt);
    const root = $("#post");
    root.className = "panel";
    for (const para of post.body.split(/\n\s*\n/).filter((x) => x.trim())) root.append(el("p", "", para.trim()));
    root.append(link("/blog/", "← All articles", "small"));
    window.PSUUX?.enhanceReading(root, { readingTime: true });
    if (window.PSUUX?.recentEnabled) window.PSUUX.rememberRecent(window.location.pathname + window.location.search, post.title);
  }

  function blogCard(p, headingTag = "h2") {
    const art = el("article", "card h-100 product-card");
    art.dataset.slug = p.slug;
    const body = el("div", "card-body d-flex flex-column");
    const meta = el("div", "d-flex flex-wrap gap-2 align-items-center mb-2");
    if (p.category) meta.append(el("span", "badge text-bg-primary-subtle text-primary-emphasis", p.category));
    meta.append(el("span", "small text-body-secondary", date(p.publishedAt)));
    const h = el(headingTag, "h5 card-title");
    h.append(link(`/blog/post/?slug=${encodeURIComponent(p.slug)}`, p.title));
    body.append(meta, h);
    if (p.excerpt) body.append(el("p", "card-text small", p.excerpt));
    body.append(link(`/blog/post/?slug=${encodeURIComponent(p.slug)}`, "Read more", "btn btn-link btn-sm px-0 mt-auto align-self-start"));
    art.append(body);
    return art;
  }

  // D50-4: public titles this device opened, shown only once the client approves the feature.
  function recentlyViewed(before) {
    if (!window.PSUUX?.recentEnabled) return;
    const items = window.PSUUX.recentItems();
    if (!items.length) return;
    const box = el("section", "panel mb-3");
    box.append(el("h2", "", "Recently viewed"));
    const ul = el("ul", "mb-0");
    for (const r of items) {
      const li = el("li");
      li.append(link(r.path, r.title));
      ul.append(li);
    }
    box.append(ul);
    before.before(box);
  }

  // D76-5: published tests grouped Subject -> Chapter by sortOrder then title; subject-wide tests first in their subject;
  // unplaced tests (or ones whose subject is archived: the server sends no subject) last, as "Other".
  function mockGroups(mocks) {
    const by = (x, y) => (x.sortOrder ?? 0) - (y.sortOrder ?? 0) || String(x.title).localeCompare(String(y.title));
    const subjects = new Map();
    const other = [];
    for (const m of mocks) {
      if (!m.subject) { other.push(m); continue; }
      if (!subjects.has(m.subject.id)) subjects.set(m.subject.id, { subject: m.subject, chapters: new Map() });
      const key = m.chapter ? m.chapter.id : "";
      const chapters = subjects.get(m.subject.id).chapters;
      if (!chapters.has(key)) chapters.set(key, { chapter: m.chapter || null, mocks: [] });
      chapters.get(key).mocks.push(m);
    }
    const out = [...subjects.values()].sort((a, b) => by(a.subject, b.subject)).map((g) => ({ subject: g.subject,
      chapters: [...g.chapters.values()].sort((a, b) => (a.chapter ? 1 : 0) - (b.chapter ? 1 : 0) || (a.chapter && b.chapter ? by(a.chapter, b.chapter) : 0)) }));
    if (other.length) out.push({ subject: null, chapters: [{ chapter: null, mocks: other }] });
    return out;
  }

  function cardGrid(items, render, cls = "col-md-6 col-lg-4") {
    const grid = el("div", "row g-3");
    for (const it of items) {
      const col = el("div", cls);
      col.append(render(it));
      grid.append(col);
    }
    return grid;
  }
  // D38-8: published (owner-moderated) reviews; signed-in, verified students may rate the course once (editing
  // resubmits it for moderation). Text is shown with textContent only; no reviewer name or email is ever shown.
  const STARS = (n) => `${"★".repeat(n)}${"☆".repeat(5 - n)}`;
  function reviewsPanel(c) {
    const s = el("section", "panel");
    s.dataset.reviews = "";
    s.append(el("h2", "", "Student reviews"));
    const summary = el("p", "text-body-secondary", "Loading reviews…");
    const list = el("ul", "list-unstyled mb-3");
    s.append(summary, list);
    api.publicJson(`/api/reviews?course=${encodeURIComponent(c.id)}`).then((r) => {
      if (!r || !r.count) { summary.textContent = "No reviews yet."; return; }
      summary.textContent = `${Number(r.average).toFixed(1)} out of 5 · ${plural(r.count, "review")}`;
      for (const rv of r.reviews || []) {
        const li = el("li", "border-top pt-2 mt-2");
        li.append(el("div", "text-warning", STARS(rv.rating)), el("div", "small text-body-secondary", date(rv.date)));
        if (rv.body) li.append(el("p", "mb-0", rv.body));
        list.append(li);
      }
    }).catch(() => { summary.textContent = "Reviews could not be loaded."; });
    // D38-3: no review is asked for until collection is activated (privacy wording live).
    if ((window.PSU_CONFIG || {}).analyticsCollection !== true) return s;
    if (!signedIn()) {
      s.append(link("/accounts/login/", "Log in to review this course", "btn btn-outline-primary btn-sm"));
      return s;
    }
    const form = el("form", "review-form");
    form.noValidate = true;
    const rating = el("select", "form-select w-auto");
    rating.name = "rating";
    rating.id = "review-rating";
    for (const n of [5, 4, 3, 2, 1]) {
      const o = el("option", "", `${n} — ${STARS(n)}`);
      o.value = String(n);
      rating.append(o);
    }
    const body = el("textarea", "form-control");
    body.name = "body";
    body.id = "review-body";
    body.rows = 3;
    body.maxLength = 2000;
    const lr = el("label", "form-label", "Your rating");
    lr.htmlFor = "review-rating";
    const lb = el("label", "form-label mt-2", "Your review (optional)");
    lb.htmlFor = "review-body";
    const send = el("button", "btn btn-primary btn-sm mt-2", "Submit review");
    send.type = "submit";
    const status = el("p", "small mt-2 mb-0");
    status.setAttribute("role", "status");
    form.append(el("h3", "h6", "Rate this course"), lr, rating, lb, body, send, status);
    s.append(form);
    const mine = (r) => {
      if (!r) return;
      rating.value = String(r.rating);
      body.value = r.body || "";
      status.textContent = r.status === "published" ? "Your review is published." : r.status === "rejected"
        ? "Your review was not published. You can edit and resubmit it." : "Your review is waiting for moderation.";
    };
    api.rpc("my_review", { p_course: c.id }).then(mine).catch(() => {});
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      send.disabled = true;
      try {
        mine(await api.rpc("submit_review", { p_course: c.id, p_rating: Number(rating.value), p_body: body.value.trim() }));
        status.className = "small mt-2 mb-0 text-success";
        status.textContent = "Thank you. Your review will appear after moderation.";
      } catch (err) {
        status.className = "small mt-2 mb-0 text-danger";
        status.textContent = err && err.code === "42501" ? "Reviews are open to signed-in students with a verified email address."
          : err && err.code === "PSU29" ? "Please wait a minute before changing your review again."
            : err && (err.code === "23514" || err.code === "22023") ? "Please choose a rating and keep the review under 2000 characters."
              : loadError(err);
      } finally {
        send.disabled = false;
      }
    });
    return s;
  }

  function supportPanel() {
    const s = el("section", "panel support-panel");
    s.append(el("h2", "h5", "Questions before you enroll?"),
      el("p", "mb-2", "Message our support team on WhatsApp."),
      link(WHATSAPP, "Chat on WhatsApp", "btn btn-outline-success"));
    const a = s.querySelector("a");
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return s;
  }

  // ---- D36-1 announcement kinds (homepage update list). D74-3: the top announcement bar itself is ux.js
  // (every page); this file only hands it the homepage copy.
  const KIND = {
    exam_update: { label: "Exam update", cls: "text-bg-warning" }, course: { label: "Course", cls: "text-bg-primary" },
    mock_test: { label: "Mock test", cls: "text-bg-info" }, result: { label: "Result", cls: "text-bg-success" },
    important: { label: "Important", cls: "text-bg-danger" }, general: { label: "Update", cls: "text-bg-secondary" },
  };
  // Only a site path ("/x", never "//host") or an https URL becomes a link (the server enforces the same rule).
  function safeLink(href, text, cls = "") {
    const ok = /^\/(?![/\\])/.test(href) || /^https:\/\/[^\s/]/.test(href);
    if (!ok) return el("span", cls, text);
    const a = link(href, text, cls);
    if (href.startsWith("https://")) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
    return a;
  }

  // `buy`: (plan, button, statusBox) → starts checkout for that plan; omitted → price list only.
  // `label`: the button text ("Buy", or "Renew" for a student whose access has an end date — D33).
  function plansTable(plans, buy, label = "Buy") {
    const table = el("table", "table table-sm w-auto align-middle");
    const head = el("thead");
    const hr = el("tr");
    hr.append(el("th", "", "Access for"), el("th", "", "Price"));
    if (buy) { const action = el("th"); action.append(el("span", "visually-hidden", "Action")); hr.append(action); }
    head.append(hr);
    const body = el("tbody");
    const status = el("div", "small mt-2");
    status.setAttribute("role", "status");
    status.dataset.checkoutStatus = "";
    for (const p of plans) {
      const tr = el("tr");
      tr.dataset.planId = p.id;
      tr.append(el("td", "", validity(p.validityDays)), el("td", "", money(p.pricePaise)));
      if (buy) {
        const td = el("td");
        if (signedIn()) {
          const b = el("button", "btn btn-primary btn-sm", typeof label === "function" ? label(p) : label);
          b.type = "button";
          b.addEventListener("click", () => buy(p, b, status));
          td.append(b);
        } else {
          td.append(link("/accounts/login/", "Log in to buy", "btn btn-outline-primary btn-sm"));
        }
        tr.append(td);
      }
      body.append(tr);
    }
    table.append(head, body);
    const wrap = el("div");
    wrap.append(table, status);
    return wrap;
  }

  // ---- P3 checkout (Razorpay TEST MODE). Checkout's success callback is NOT proof of payment:
  // access appears only when the server has verified Razorpay's signed webhook (my_order -> verified).
  const CHECKOUT_JS = "https://checkout.razorpay.com/v1/checkout.js";
  function loadCheckout() {
    if (window.Razorpay) return Promise.resolve(true);
    return new Promise((resolve) => {
      const sc = document.createElement("script");
      sc.src = CHECKOUT_JS;
      sc.async = true;
      const t = setTimeout(() => resolve(false), 15000);
      sc.onload = () => { clearTimeout(t); resolve(Boolean(window.Razorpay)); };
      sc.onerror = () => { clearTimeout(t); resolve(false); };
      document.head.append(sc);
    });
  }
  const ORDER_ERRORS = {
    ALREADY_ENTITLED: "You already have access to this. Open it from My Courses or My Mock Tests.",
    NOT_PURCHASABLE: "This is not on sale right now. Please reload the page.",
    TOO_MANY_ORDERS: "Too many checkout attempts in the last hour. Please try again later.",
    PAYMENT_UNAVAILABLE: "Online payment is not available right now. Please try again later.",
  };
  function say(box, kind, text) {
    box.className = `small mt-2 text-${kind}`;
    box.textContent = text;
  }

  function startCheckout(product) {
    return async (plan, button, box) => {
      button.disabled = true;
      say(box, "body-secondary", "Preparing a secure checkout…");
      let r;
      try {
        r = await api.createOrder(product.targetType, plan.id);
      } catch (err) {
        button.disabled = false;
        return say(box, "danger", loadError(err));
      }
      if (!r) return;  // leaving for the login page
      if (r.status !== 200 || !r.data || !r.data.razorpayOrderId) {
        button.disabled = false;
        const code = r.data && r.data.error;
        return say(box, "danger", ORDER_ERRORS[code] || (r.data && r.data.message) || "Checkout could not start. Please try again.");
      }
      const order = r.data;
      if (!(await loadCheckout())) {
        button.disabled = false;
        return say(box, "danger", "The payment window could not load. Check your connection and try again.");
      }
      const rzp = new window.Razorpay({
        key: order.keyId, order_id: order.razorpayOrderId, amount: order.amountPaise, currency: order.currency,
        name: "Finance PSU Guide", description: `${order.title} — ${validity(order.validityDays)}`,
        theme: { color: "#0d6efd" },
        handler: (resp) => paymentReturned(resp, order, product, box),  // never grants: the webhook does
        modal: { ondismiss: () => { button.disabled = false; say(box, "body-secondary", "Payment was not completed. You can try again."); } },
      });
      rzp.on("payment.failed", (resp) => {
        button.disabled = false;
        const why = resp && resp.error && typeof resp.error.description === "string" ? ` ${resp.error.description.slice(0, 200)}` : "";
        say(box, "danger", `Payment failed.${why} You can try again.`);
      });
      rzp.open();
    };
  }

  // Signature check first (a tampered callback stops here); then wait for the server-side confirmation.
  async function paymentReturned(resp, order, product, box) {
    say(box, "body-secondary", "Payment submitted. Checking the payment signature…");
    let v = null;
    try {
      v = await api.verifyPayment(resp || {});
    } catch { /* network: fall through to the server confirmation, which alone decides */ }
    if (v && v.status === 200 && v.data && v.data.signatureValid === false) {
      return say(box, "danger", "This payment response could not be verified. If money was deducted, your access will appear automatically once Razorpay confirms the payment.");
    }
    return confirmOrder(order, product, box);
  }

  const CONFIRM_POLLS = 40;
  const CONFIRM_EVERY_MS = 3000;
  const RECONCILE_AT = Object.freeze([4, 14, 29]);
  async function confirmOrder(order, product, box) {
    say(box, "body-secondary", "Payment submitted. Confirming with the server — this usually takes a few seconds…");
    for (let i = 0; i < CONFIRM_POLLS; i += 1) {
      await new Promise((r) => setTimeout(r, CONFIRM_EVERY_MS));
      // D59: if the webhook is late, ask the server to check with Razorpay itself (about 15 s, 45 s and 90 s in).
      if (RECONCILE_AT.includes(i)) { try { await api.reconcile(order.orderId); } catch { /* the polling below decides */ } }
      let o;
      try {
        o = await api.rpc("my_order", { p_order: order.orderId });
      } catch {
        continue;
      }
      if (o && o.status === "verified") {
        box.className = "small mt-2 text-success";
        box.textContent = "Payment confirmed. ";
        box.append(product.targetType === "course"
          ? link(`/library/?course=${encodeURIComponent(product.id)}`, "Start learning")
          : product.targetType === "mock_test"
            ? link(`/mock-tests/detail/?id=${encodeURIComponent(product.id)}`, "Take the test")
            : product.kind === "asset"   // D86: one document or paper
              ? link(`/library/read/?id=${encodeURIComponent(product.id)}`, "Read it now")
              : link("/library/", "Open Study Materials"));
        box.dataset.confirmed = "true";
        return;
      }
    }
    say(box, "warning", "We have not received the payment confirmation yet. If money was deducted, your access will appear automatically once Razorpay confirms it — check My Courses or My Mock Tests in a few minutes.");
  }

  // id → the student's active course entry (my_courses: server-decided, includes expiresAt).
  async function myCourses() {
    if (!signedIn()) return new Map();
    try {
      const mine = await api.rpc("my_courses");
      return new Map(Array.isArray(mine) ? mine.map((c) => [c.id, c]) : []);
    } catch {
      return new Map();
    }
  }

  // D71: no mock test is published yet. Say so plainly, and offer what is available today.
  function mockEmpty() {
    const box = el("section", "mock-empty");
    box.setAttribute("aria-labelledby", "mock-empty-heading");
    const text = el("div");
    const h = el("h2", "", "No mock tests are published yet");
    h.id = "mock-empty-heading";
    text.append(h, el("p", "", "Timed mock tests are being prepared. Until they open, the free AAI Finance question sets let you practise topic by topic in the website reader."));
    const bar = el("div", "mock-empty-actions");
    bar.append(link("/courses/aai-junior-executive/model-question-sets/", "Try Free AAI Question Sets", "btn btn-gold"),
      safeLink("https://wa.me/919010397696", "Ask on WhatsApp", "btn btn-outline-primary"));
    text.append(bar);
    const pic = el("picture");
    const src = el("source");
    src.type = "image/webp";
    src.srcset = "/static/img/site/mock-tests-480.webp 480w, /static/img/site/mock-tests-960.webp 960w";
    src.sizes = "(min-width: 992px) 40vw, calc(100vw - 40px)";
    const img = el("img");
    img.src = "/static/img/site/mock-tests-960.jpg";
    img.width = 1672;
    img.height = 941;
    img.loading = "lazy";
    img.decoding = "async";
    img.alt = "Client artwork for upcoming mock tests; the pictured test interface is illustrative, not a live feature";
    pic.append(src, img);
    box.append(text, pic);
    return box;
  }

  const pages = {
    // ---- REQ-WEB-03: course catalogue
    async courses() {
      const root = $("#courses");
      const draw = (courses, again) => {
        if (again) root.replaceChildren();
        if (!courses.length) return root.append(el("p", "empty-state", "Courses are being prepared. Please check back soon."));
        for (const c of courses) root.append(courseFeature(c));
        return window.PSUUX?.listFilter(root, { items: "article.course-feature", label: "Search courses", titleOf: (n) => n.querySelector("h2")?.textContent || n.textContent });
      };
      try {
        await swr("/api/courses", api.courses, draw);
      } catch (err) {
        return show("danger", loadError(err));
      }
      recentlyViewed(root);
      // D71: the homepage links to #coverage, below the list drawn after load, so the browser could not scroll there itself.
      if (window.location.hash === "#coverage") document.getElementById("coverage")?.scrollIntoView();
    },

    // ---- D86: buy one subject, chapter, document or previous paper (/buy/ carries the checkout CSP).
    // D90: a "What you are buying" card first: type, exact title, where it sits, what it includes, access and price.
    // The page shows the public price; the database re-reads it when the order is created.
    async buy() {
      const id = params.get("price");
      const root = $("#buy");
      if (!UUID_RE.test(id || "")) return show("warning", "This item is not on sale.");
      let list;
      let catalog = [];
      try {
        const [res, cat] = await Promise.all([fetch("/api/prices", { headers: { accept: "application/json" } }),
          fetch("/api/catalog", { headers: { accept: "application/json" } }).catch(() => null)]);
        list = res.ok ? (await res.json()).prices : null;
        const out = cat && cat.ok ? await cat.json() : [];   // contents only; the price above is what decides
        if (Array.isArray(out)) catalog = out;
      } catch (err) {
        return show("danger", loadError(err));
      }
      const p = Array.isArray(list) && list.find((x) => x.id === id);
      if (!p) return show("warning", "This item is not on sale right now.");
      setTitle(`Buy: ${p.title}`);
      root.append(purchaseSummary(p, catalog));
      const box = el("section", "panel");
      box.append(el("h2", "h5", "Payment"), el("p", "", `${money(p.pricePaise)} for ${validity(p.validityDays)} of access.`));
      if (!signedIn()) {
        box.append(link("/accounts/login/", "Log in to buy", "btn btn-primary"));
        return root.append(box);
      }
      const pay = el("button", "btn btn-gold", `Pay ${money(p.pricePaise)}`);
      pay.type = "button";
      const status = el("p", "small mt-2");
      status.setAttribute("role", "status");
      pay.addEventListener("click", () => startCheckout({ targetType: "item", id: p.targetId, kind: p.kind })({ id: p.id }, pay, status));
      box.append(pay, status);
      root.append(box);
    },

    // ---- REQ-WEB-04: course details
    async "course-detail"() {
      const id = params.get("id");
      let courses;
      let mocks;
      try {
        [courses, mocks] = await Promise.all([api.courses(), api.mocks()]);
      } catch (err) {
        return show("danger", loadError(err));
      }
      const c = UUID_RE.test(id || "") && courses.find((x) => x.id === id);
      if (!c) return show("warning", "This course is not available.");
      setTitle(c.title);
      window.PSUAnalytics?.track("course_view", c.id);   // D38-4 (opt-in only)
      if (window.PSUUX?.recentEnabled) window.PSUUX.rememberRecent(window.location.pathname + window.location.search, c.title);
      $("#page-lead").textContent = "";
      const root = $("#course");
      const meta = el("div", "d-flex flex-wrap gap-2 mb-3");
      meta.append(examBadge(c));
      const k = c.counts || {};
      const content = contentLine(k);
      if (content) meta.append(el("span", "small text-body-secondary align-self-center", content));
      root.append(meta);
      const about = el("section", "panel");
      about.append(el("h2", "", "About this course"));
      for (const para of (c.description || "").split(/\n{2,}/).filter(Boolean)) about.append(el("p", "", para));
      root.append(about);

      // D36-3: included-content summary from the server's counts (published rows only).
      const summary = el("section", "panel");
      summary.dataset.summary = "";
      summary.append(el("h2", "", "What's included"));
      const facts = el("ul", "list-unstyled row row-cols-2 row-cols-md-4 g-2 mb-0 included-facts");
      for (const [n, one, many = `${one}s`] of [[k.chapters, "topic"], ...categories(k)]) {
        if (!n) continue;
        const li = el("li", "col");
        li.dataset.category = one;
        li.append(el("span", "d-block fs-4 fw-semibold", n), el("span", "small text-body-secondary", n === 1 ? one : many));
        facts.append(li);
      }
      if (facts.children.length) summary.append(facts);
      else summary.append(el("p", "empty-state mb-0", "The content list is being prepared."));
      root.append(summary);

      const outline = el("section", "panel");
      outline.append(el("h2", "", "What it covers"));
      if (!c.subjects || !c.subjects.length) outline.append(el("p", "empty-state", "The outline is being prepared."));
      for (const s of c.subjects || []) {
        const box = el("details", "topic-group");
        box.open = (c.subjects || []).length === 1;
        box.append(el("summary", "h6 mb-2", `${s.title} (${plural((s.chapters || []).length, "topic")})`));
        const ul = el("ul", "mb-2");
        for (const ch of s.chapters || []) {
          const bits = [];
          const mcq = ch.mcqPdfs || 0;
          if (mcq) bits.push(plural(mcq, "question set"));
          if (ch.resources > mcq) bits.push(plural(ch.resources - mcq, "study material"));
          if (ch.practiceQuestions) bits.push(plural(ch.practiceQuestions, "practice MCQ"));
          ul.append(el("li", "", `${ch.title}${bits.length ? ` (${bits.join(", ")})` : ""}`));
        }
        box.append(ul);
        outline.append(box);
      }
      root.append(outline);

      const included = mocks.filter((m) => (m.courses || []).some((x) => x.id === c.id));
      if (included.length) {
        const ms = el("section", "panel");
        ms.append(el("h2", "", "Mock tests included"));
        const ul = el("ul");
        for (const m of included) {
          const li = el("li");
          li.append(link(`/mock-tests/detail/?id=${encodeURIComponent(m.id)}`, m.title), ` — ${m.questionCount} questions, ${m.durationMinutes} minutes`);
          ul.append(li);
        }
        ms.append(ul);
        root.append(ms);
      }

      const buy = el("section", "panel");
      buy.id = "access";
      buy.append(el("h2", "", c.freeForRegistered ? "Free access" : "Access and price"));
      const own = (await myCourses()).get(c.id);
      if (own) {
        buy.append(el("p", "", own.expiresAt ? `You have access to this course until ${date(own.expiresAt)}.` : "You have access to this course."),
          link(`/library/?course=${encodeURIComponent(c.id)}`, "Continue Learning", "btn btn-primary"));
        // D33: renewing early adds the new period to the current end date (the server decides).
        if (own.expiresAt && c.plans && c.plans.length) {
          buy.append(el("p", "mt-3 mb-1", "Renew now — the new period starts when your current access ends:"),
            plansTable(c.plans, startCheckout({ targetType: "course", id: c.id }), "Renew"));
        }
      } else if (c.freeForRegistered) {
        // D56: the server grants this at sign-up; there is nothing to buy. Signed in without it means the owner revoked it.
        if (signedIn()) buy.append(el("p", "empty-state mb-0", "Your access to this course is not active. Please contact support."));
        else buy.append(el("p", "", "Free for every registered student. Create an account, verify your email, and it appears in My Courses."),
          link("/accounts/signup/", "Sign up free", "btn btn-gold me-2"), link("/accounts/login/", "Log in", "btn btn-outline-primary"));
      } else if (c.plans && c.plans.length) {
        buy.append(plansTable(c.plans, startCheckout({ targetType: "course", id: c.id })));
      } else {
        // D36-3: a deliberate state, not an empty checkout.
        buy.append(el("p", "empty-state mb-0", "Pricing to be announced. Enrolment opens as soon as the price is published."));
      }
      root.append(buy);

      const related = courses.filter((x) => x.id !== c.id && (x.examTag || "") === (c.examTag || "")).slice(0, 3);
      if (related.length) {
        const rel = el("section", "panel");
        rel.append(el("h2", "", "Related courses"), cardGrid(related, (x) => courseCard(x, "h3")));
        root.append(rel);
      }
      root.append(reviewsPanel(c));
      root.append(supportPanel());
    },

    // ---- REQ-MOCK-02: mock-test listing
    async "mock-tests"() {
      const root = $("#mocks");
      // D91: tests this student may take (the server's own rule); a priced test outside it shows Locked / Buy.
      const open = signedIn() && !isOwnerView()
        ? await api.rpc("my_mock_tests").then((r) => new Set((r || []).map((x) => x.id))).catch(() => new Set()) : null;
      const draw = (mocks, again) => {
        if (again) root.replaceChildren();
        if (!mocks.length) return root.append(mockEmpty());
        // D76-5 (0031): Subject -> Chapter, in the owner's order; unplaced tests under "Other mock tests" at the end. With no
        // placed test the page stays the plain grid it was.
        if (!mocks.some((m) => m.subject)) {
          root.append(cardGrid(mocks, (m) => mockCard(m, "h2", open), "col-md-6"));
          return window.PSUUX?.listFilter(root, { items: ".row > div", label: "Search mock tests", titleOf: cardTitle });
        }
        for (const g of mockGroups(mocks)) {
          const sec = el("section", "mock-subject mb-4");
          sec.dataset.subject = g.subject ? g.subject.id : "other";
          sec.append(el("h2", "h4", g.subject ? g.subject.title : "Other mock tests"));
          for (const c of g.chapters) {
            const list = el("div", "mock-chapter mb-3");
            if (c.chapter || g.chapters.length > 1) sec.append(el("h3", "h6 text-body-secondary mt-3", c.chapter ? c.chapter.title : "Whole subject"));
            const heading = c.chapter || g.chapters.length > 1 ? "h4" : "h3";
            list.append(cardGrid(c.mocks, (m) => mockCard(m, heading, open), "col-md-6"));
            sec.append(list);
          }
          root.append(sec);
        }
        return window.PSUUX?.listFilter(root, { items: ".row > div", label: "Search mock tests", groups: [".mock-chapter", ".mock-subject"], titleOf: cardTitle });
      };
      try {
        await swr("/api/mock-tests", api.mocks, draw);
      } catch (err) {
        return show("danger", loadError(err));
      }
    },

    // ---- REQ-MOCK-02/05: mock-test details, the student's access, start/resume
    async "mock-detail"() {
      const id = params.get("id");
      let mocks;
      try {
        mocks = await api.mocks();
      } catch (err) {
        return show("danger", loadError(err));
      }
      const pub = UUID_RE.test(id || "") && mocks.find((x) => x.id === id);
      if (!pub) return show("warning", "This mock test is not available.");
      setTitle(pub.title);
      $("#page-lead").textContent = pub.classification === "subject-wise" ? "Subject-wise test" : "Full exam test";
      const root = $("#mock");
      const info = el("section", "panel");
      info.append(el("h2", "", "About this test"));
      if (pub.description) info.append(el("p", "", pub.description));
      const rules = el("ul");
      rules.append(el("li", "", `${plural(pub.questionCount, "question")}, ${pub.durationMinutes} minutes`),
        el("li", "", pub.maxAttempts ? `You can attempt it ${plural(pub.maxAttempts, "time")}` : "Unlimited attempts"));
      info.append(rules);
      root.append(info);
      // D36-2: owner-entered text only; nothing shown when not configured.
      if (pub.highlights) {
        const h = el("section", "panel");
        h.append(el("h2", "", "Highlights"));
        const ul = el("ul", "mb-0");
        for (const line of pub.highlights.split("\n").map((s) => s.trim()).filter(Boolean)) ul.append(el("li", "", line));
        h.append(ul);
        root.append(h);
      }
      if (pub.examPattern) {
        const p = el("section", "panel");
        p.append(el("h2", "", "Exam pattern"));
        for (const para of pub.examPattern.split(/\n{2,}/).filter(Boolean)) p.append(el("p", "", para));
        root.append(p);
      }

      const access = el("section", "panel");
      access.dataset.access = "";
      access.id = "take";
      access.append(el("h2", "", "Take the test"));
      const best = mockPrice(pub);
      root.append(access);
      if (!signedIn()) {
        // D86: a Free test is never sold, so a signed-out visitor sees "Free" and no plans.
        const free = await fetch("/api/prices", { headers: { accept: "application/json" } })
          .then((r) => (r.ok ? r.json() : null)).then((o) => (o?.free || []).some((f) => f.kind === "mock" && f.id === pub.id)).catch(() => false);
        if (!free && best) access.append(el("p", "fw-semibold mock-locked", `Locked · ${money(best.pricePaise)}`));
        access.append(el("p", "", free ? "Free for signed-in students. Log in to take this test." : "Log in to take this test."),
          link("/accounts/login/", "Log in", "btn btn-primary"));
        return free ? undefined : pubOffer(root, pub);
      }
      let d;
      try {
        d = await api.rpc("mock_test_detail", { p_mock: id });
      } catch (err) {
        access.append(el("p", "text-danger mb-0", err.code === "PSU04" ? "This mock test is not available." : loadError(err)));
        return;
      }
      if (!d) return; // leaving for the login page
      const running = (d.attempts || []).find((a) => a.status === "running" || a.status === "expired");
      // 0013: own standalone end date ('course' access reports none — the server refuses a standalone order then).
      const ownEnd = d.accessSource === "standalone" ? d.accessExpiresAt : null;
      if (ownEnd) access.append(el("p", "", `You have access to this test until ${date(ownEnd)}.`));
      if (!d.access) {
        if (best) access.append(el("p", "fw-semibold mock-locked", `Locked · ${money(best.pricePaise)}`));
        access.append(el("p", "", d.accessExpiresAt ? `Your access to this test ended on ${date(d.accessExpiresAt)}.`
          : best ? "Buy this test to start it." : "This test is not in your courses yet."));
        pubOffer(root, pub);
      } else if (running) {
        access.append(el("p", "", running.status === "expired" ? "Your time is up for this attempt. Open it to review your submission." : "You have an attempt in progress."),
          link(`/mock-tests/attempt/?id=${encodeURIComponent(running.attemptId)}`, running.status === "expired" ? "Open attempt" : "Resume attempt", "btn btn-primary"));
      } else if (d.maxAttempts && d.attemptsUsed >= d.maxAttempts) {
        access.append(el("p", "mb-0", `You have used all ${plural(d.maxAttempts, "attempt")} for this test.`));
      } else {
        access.append(el("p", "small text-body-secondary", "The timer starts as soon as you begin and keeps running on the server even if you close the page."));
        const start = el("button", "btn btn-primary", d.attemptsUsed ? "Start another attempt" : "Start test");
        start.type = "button";
        start.addEventListener("click", async () => {
          start.disabled = true;
          try {
            const a = await api.rpc("mock_start", { p_mock: id });
            if (a) window.location.assign(`/mock-tests/attempt/?id=${encodeURIComponent(a.attemptId)}`);
          } catch (err) {
            start.disabled = false;
            show("warning", err.reason === "ATTEMPT_LIMIT" ? "You have used all your attempts for this test."
              : err.code === "42501" ? "This test is not in your courses." : loadError(err));
          }
        });
        access.append(start);
        if (best && d.accessSource === "owner") {
          const note = el("p", "mt-2 mb-0");
          note.append(el("span", "owner-preview-badge", `Owner preview · Students see: ${BUY_MOCK(best)}`));
          access.append(note);
        }
      }
      // D33: a FINITE standalone entitlement may be renewed early; the new period starts at the current end (server-decided).
      if (ownEnd && (pub.plans || []).length) {
        const renew = el("section", "panel");
        renew.append(el("h2", "", "Renew access"), el("p", "mb-1", "Renew now — the new period starts when your current access ends:"),
          plansTable(pub.plans, startCheckout({ targetType: "mock_test", id: pub.id }), "Renew"));
        root.append(renew);
      }
    },

    // ---- REQ-MOCK-01/04, D21: the attempt (running or finished)
    async "mock-attempt"() {
      const id = params.get("id");
      if (!UUID_RE.test(id || "")) return show("warning", "This attempt is not available.");
      if (!signedIn()) return window.location.assign("/accounts/login/");
      let a;
      try {
        a = await api.rpc("mock_attempt", { p_attempt: id });
      } catch (err) {
        return show("warning", err.code === "42501" ? "This attempt is not available." : loadError(err));
      }
      if (!a) return;
      setTitle(a.mock.title);
      if (a.status === "running") return runAttempt(a);
      renderResult(a);
    },

    // ---- REQ-DASH-02
    async "my-courses"() {
      if (!signedIn()) return window.location.assign("/accounts/login/");
      let mine;
      try {
        mine = await api.rpc("my_courses");
      } catch (err) {
        return show("danger", loadError(err));
      }
      if (!mine) return;
      const root = $("#my-courses");
      if (!mine.length) {
        root.append(el("p", "empty-state", "You have no courses yet. "), link("/courses/", "Browse courses"));
        return;
      }
      const ul = el("ul", "list-group");
      for (const c of mine) {
        const li = el("li", "list-group-item d-flex justify-content-between align-items-center gap-2 flex-wrap");
        li.dataset.courseId = c.id;
        const info = el("div");
        info.append(el("div", "fw-semibold", c.title));
        if (c.expiresAt) info.append(el("div", "small text-body-secondary", `Access until ${date(c.expiresAt)}`));
        li.append(info, link(`/library/?course=${encodeURIComponent(c.id)}`, "Continue Learning", "btn btn-primary btn-sm"));
        ul.append(li);
      }
      root.append(ul);
    },

    // ---- REQ-DASH-03
    async "my-mocks"() {
      if (!signedIn()) return window.location.assign("/accounts/login/");
      let mine;
      try {
        mine = await api.rpc("my_mock_tests");
      } catch (err) {
        return show("danger", loadError(err));
      }
      if (!mine) return;
      const root = $("#my-mocks");
      if (!mine.length) {
        root.append(el("p", "empty-state", "You have no mock tests yet. "), link("/mock-tests/", "Browse mock tests"));
        return;
      }
      const ul = el("ul", "list-group");
      for (const m of mine) {
        const li = el("li", "list-group-item d-flex justify-content-between align-items-center gap-2 flex-wrap");
        li.dataset.mockId = m.id;
        const info = el("div");
        info.append(el("div", "fw-semibold", m.title),
          el("div", "small text-body-secondary", `${plural(m.questionCount, "question")} · ${m.durationMinutes} min · ${m.maxAttempts ? `${m.attemptsUsed} of ${m.maxAttempts} attempts used` : plural(m.attemptsUsed, "attempt")}`));
        const go = m.runningAttemptId
          ? link(`/mock-tests/attempt/?id=${encodeURIComponent(m.runningAttemptId)}`, "Resume", "btn btn-primary btn-sm")
          : link(`/mock-tests/detail/?id=${encodeURIComponent(m.id)}`, "Open", "btn btn-outline-primary btn-sm");
        li.append(info, go);
        ul.append(li);
      }
      root.append(ul);
    },

    // ---- REQ-WEB-05: blog
    async blog() {
      const root = $("#posts");
      const draw = (posts, again) => {
        if (again) root.replaceChildren();
        if (!posts.length) return root.append(el("p", "empty-state", "Articles are coming soon."));
        root.append(cardGrid(posts, (p) => blogCard(p)));
        return window.PSUUX?.listFilter(root, { items: ".row > div", label: "Search articles", titleOf: cardTitle });
      };
      try {
        await swr("/api/blog", api.blog, draw);
      } catch (err) {
        return show("danger", loadError(err));
      }
    },

    // ---- D36: homepage dynamic sections (announcements strip, latest updates, latest blog). Each section stays
    // hidden when the server has nothing to show. D42: popular courses, mock tests and practice modules are no
    // longer homepage sections (the four static module cards replace them); their pages are unchanged.
    // D48: one /api/home read carries the announcements AND the owner's hero/card changes (home-content.js); a
    // failure leaves the shipped homepage as it is. D75: the four module cards follow the published catalogue and mock
    // tests (counts, Coming Soon ↔ Available Now) unless the owner set a status, and the package section follows them and
    // the courses on sale; a list that fails to load changes nothing. `?.`: an older cached home-content.js (scripts are
    // cached 5 min, separately) simply gets no counts.
    // D76-3: the bar and "latest updates" use /api/announcements, which is never cached, so a notification the owner
    // publishes shows on the next load; /api/home (edge-cached ~10 s, D89) still supplies the owner's banner and card changes.
    async home() {
      // Started first, awaited last: the uncached read never holds up the banner and module cards.
      const freshRead = api.publicJson("/api/announcements").then((d) => (d && Array.isArray(d.announcements) ? d.announcements : null)).catch(() => null);
      const [home, posts, catalog, mocks, courses] = await Promise.all([
        api.publicJson("/api/home").catch(() => null),
        api.blog().catch(() => []),
        api.publicJson("/api/catalog").catch(() => null),
        api.publicJson("/api/mock-tests").then((d) => (d && Array.isArray(d.mocks) ? d.mocks : null)).catch(() => null),
        api.publicJson("/api/courses").then((d) => (d && Array.isArray(d.courses) ? d.courses : null)).catch(() => null)]);
      const content = window.PSUHomeContent;
      if (content) content.apply(document, home ? home.homepage : null, content.pillarCounts?.(catalog, mocks, courses));
      const fresh = await freshRead;
      const ann = fresh || (home && Array.isArray(home.announcements) ? home.announcements : []);
      window.PSUUX?.announcementBar(ann);
      const fill = (id, items, render, cls) => {
        const box = document.getElementById(id);
        if (!box || !items.length) return;
        box.querySelector("[data-list]").append(cardGrid(items, render, cls));
        box.hidden = false;
      };
      const updates = document.getElementById("home-updates");
      if (updates && ann.length) {
        const ul = updates.querySelector("[data-list]");
        for (const a of ann) {
          const li = el("li", "list-group-item d-flex flex-wrap gap-2 align-items-baseline");
          li.append(el("span", `badge ${KIND[a.kind] ? KIND[a.kind].cls : "text-bg-secondary"}`, KIND[a.kind] ? KIND[a.kind].label : "Update"));
          li.append(a.linkUrl ? safeLink(a.linkUrl, a.title, "fw-semibold") : el("span", "fw-semibold", a.title));
          li.append(el("span", "small text-body-secondary", a.shortMessage));
          ul.append(li);
        }
        updates.hidden = false;
      }
      fill("home-blog", posts.slice(0, 3), (p) => blogCard(p, "h3"));
    },

    async "blog-post"() {
      const slug = params.get("slug") || "";
      const previewId = params.get("preview") || "";
      let post = null;
      if (UUID_RE.test(previewId)) {
        // F3 (2026-10-22): the owner's preview of an unpublished post, read from the owner-only list (the server
        // refuses anyone else). Not counted as a reader view.
        let posts = null;
        try {
          const res = await PSU.apiFetch("/api/admin/blog");
          if (!res) return;   // session ended: leaving for the login page
          if (res.ok) posts = await res.json();
        } catch { /* shown below */ }
        post = Array.isArray(posts) ? posts.find((p) => p.id === previewId) : null;
        if (!post) {
          setTitle("Preview not available");
          return show("warning", "Only the site owner can preview unpublished articles.");
        }
        show("info", post.status === "published" ? "Owner preview of a published article."
          : "Preview: this article is NOT published. Readers cannot see it until you publish it in the Content Manager.");
        return renderPost(post);
      }
      if (SLUG_RE.test(slug)) {
        try {
          post = await api.post(slug);
        } catch (err) {
          return show("danger", loadError(err));
        }
      }
      if (!post) {
        setTitle("Article not found");
        return show("warning", "This article is not available.");
      }
      window.PSUAnalytics?.track("blog_view");
      renderPost(post);
    },

    // ---- REQ-COURSE-05, D23: chapter practice with immediate feedback
    async practice() {
      const ch = params.get("chapter");
      if (!UUID_RE.test(ch || "")) return show("warning", "This chapter is not available.");
      if (!signedIn()) return window.location.assign("/accounts/login/");
      let data;
      try {
        data = await api.rpc("practice_questions", { p_chapter: ch });
      } catch (err) {
        return show("warning", err.code === "42501" ? "Practice questions are for students of a course that includes this chapter."
          : err.code === "PSU04" ? "This chapter is not available." : loadError(err));
      }
      if (!data) return;
      setTitle(`Practice: ${data.chapter.title}`);
      window.PSUAnalytics?.track("practice_start", ch);
      $("#page-lead").textContent = data.chapter.subjectTitle;
      const root = $("#practice");
      if (!data.questions.length) return root.append(el("p", "empty-state", "Practice questions for this chapter are coming soon."));
      const tally = el("p", "fw-semibold", "");
      tally.id = "tally";
      let answered = 0;
      let right = 0;
      const update = () => { tally.textContent = `${right} of ${answered} answered correctly (${data.questions.length} questions)`; };
      update();
      root.append(tally);
      data.questions.forEach((q, idx) => {
        const card = el("section", "panel");
        card.dataset.questionId = q.id;
        card.append(el("h2", "h6", `${idx + 1}. ${q.stem}`));
        const opts = el("div", "d-grid gap-2");
        const feedback = el("div", "mt-2");
        feedback.setAttribute("role", "status");
        q.options.forEach((o, i) => {
          const b = el("button", "btn btn-outline-secondary text-start", `${String.fromCharCode(65 + i)}. ${o}`);
          b.type = "button";
          b.dataset.option = String(i);
          b.addEventListener("click", () => {
            for (const x of opts.querySelectorAll("button")) x.disabled = true;
            const ok = i === q.correctIndex;
            answered += 1;
            if (ok) right += 1;
            update();
            b.classList.replace("btn-outline-secondary", ok ? "btn-success" : "btn-danger");
            if (!ok) opts.querySelectorAll("button")[q.correctIndex].classList.replace("btn-outline-secondary", "btn-outline-success");
            feedback.replaceChildren(el("p", `fw-semibold mb-1 ${ok ? "text-success" : "text-danger"}`,
              ok ? "Correct." : `Not quite. The answer is ${String.fromCharCode(65 + q.correctIndex)}.`), el("p", "small mb-0", q.explanation));
          });
          opts.append(b);
        });
        card.append(opts, feedback);
        root.append(card);
      });
    },
  };

  function pubOffer(root, pub) {
    const box = el("section", "panel");
    box.append(el("h2", "", "How to get it"));
    if ((pub.courses || []).length) {
      const p = el("p", "");
      p.append("Included with: ");
      pub.courses.forEach((c, i) => {
        if (i) p.append(", ");
        p.append(link(`/courses/detail/?id=${encodeURIComponent(c.id)}`, c.title));
      });
      box.append(p);
    }
    if ((pub.plans || []).length) {
      box.append(el("p", "mb-1", (pub.courses || []).length ? "Or buy this test on its own:" : "Buy this test:"),
        plansTable(pub.plans, startCheckout({ targetType: "mock_test", id: pub.id }), (p) => `Buy Mock Test · ${money(p.pricePaise)}`));
    } else if (!(pub.courses || []).length) {
      box.append(el("p", "empty-state mb-0", "This test is not on sale on its own yet."));
    }
    root.append(box);
  }

  // ---- D21 attempt engine: IndexedDB copy on every change, server checkpoint every 120 s, on
  // hide/pagehide (keepalive) and 15 s before the deadline; submit is server-authoritative.
  const STORE = "answers";
  function db() {
    return new Promise((resolve) => {
      let req;
      try { req = indexedDB.open("psu-mock-attempts", 1); } catch { return resolve(null); }
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);  // private mode etc.: the server snapshot still works
    });
  }
  async function idbGet(key) {
    const d = await db();
    if (!d) return null;
    return new Promise((resolve) => {
      const r = d.transaction(STORE).objectStore(STORE).get(key);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => resolve(null);
    });
  }
  async function idbPut(key, value) {
    const d = await db();
    if (!d) return;
    d.transaction(STORE, "readwrite").objectStore(STORE).put(value, key);
  }
  async function idbDelete(key) {
    const d = await db();
    if (!d) return;
    d.transaction(STORE, "readwrite").objectStore(STORE).delete(key);
  }

  const CHECKPOINT_MS = 120_000;
  const FINAL_CHECKPOINT_S = 15;
  // The local clock runs up to ~1 s + a round trip behind the server deadline (ceil + response latency); submitting this
  // early keeps answers given in the last seconds, which the server would otherwise ignore as late.
  const AUTO_SUBMIT_S = 3;

  async function runAttempt(a) {
    const key = `attempt:${a.attemptId}`;
    const local = await idbGet(key);
    // Unsynced local answers (newer sequence) win over the server copy; never the other way round.
    const state = local && local.seq > a.seq ? { answers: local.answers, seq: local.seq } : { answers: { ...a.answers }, seq: a.seq };
    let sentSeq = a.seq;
    let finished = false;
    const deadline = Date.now() + a.remainingSeconds * 1000;
    const root = $("#attempt");
    $("#page-lead").textContent = `Attempt ${a.attemptNo} · ${plural(a.questions.length, "question")}`;

    const bar = el("div", "panel d-flex justify-content-between align-items-center sticky-top gap-2 flex-wrap");
    const clock = el("span", "fs-5 fw-semibold");
    clock.id = "clock";
    clock.setAttribute("role", "timer");
    const saved = el("span", "small text-body-secondary", "");
    saved.id = "saved";
    const submitBtn = el("button", "btn btn-primary", "Submit test");
    submitBtn.type = "button";
    bar.append(clock, saved, submitBtn);
    root.append(bar);

    a.questions.forEach((q, idx) => {
      const card = el("fieldset", "panel");
      card.dataset.questionId = q.id;
      card.append(el("legend", "h6", `${idx + 1}. ${q.stem}`));
      q.options.forEach((o, i) => {
        const wrap = el("div", "form-check");
        const r = el("input", "form-check-input");
        r.type = "radio";
        r.name = `q-${q.id}`;
        r.value = String(i);
        r.id = `q-${q.id}-${i}`;
        r.checked = state.answers[q.id] === i;
        r.addEventListener("change", () => {
          state.answers[q.id] = i;
          state.seq += 1;
          idbPut(key, { answers: state.answers, seq: state.seq });
          saved.textContent = "Saved on this device";
        });
        const lab = el("label", "form-check-label", `${String.fromCharCode(65 + i)}. ${o}`);
        lab.htmlFor = r.id;
        wrap.append(r, lab);
        card.append(wrap);
      });
      const clear = el("button", "btn btn-link btn-sm px-0", "Clear answer");
      clear.type = "button";
      clear.addEventListener("click", () => {
        for (const x of card.querySelectorAll("input")) x.checked = false;
        delete state.answers[q.id];
        state.seq += 1;
        idbPut(key, { answers: state.answers, seq: state.seq });
      });
      card.append(clear);
      root.append(card);
    });

    async function finishWith(result) {
      if (finished) return;
      finished = true;
      clearInterval(ticker);
      clearInterval(saver);
      await idbDelete(key);
      root.replaceChildren();
      renderResult(result);
    }

    async function checkpoint({ keepalive = false } = {}) {
      if (finished || state.seq <= sentSeq) return;
      const seq = state.seq;
      try {
        const r = await api.rpc("mock_checkpoint", { p_attempt: a.attemptId, p_seq: seq, p_answers: state.answers }, { keepalive });
        if (!r) return;
        if (r.status === "saved" || r.status === "stale") {
          sentSeq = Math.max(sentSeq, r.seq);
          saved.textContent = `Saved ${new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
        } else if (r.status === "finalized" || r.status === "deadline_passed") {
          await finishWith(r);
        }
      } catch {
        saved.textContent = "Saved on this device (will retry)";
      }
    }

    let submitting = false;
    async function submit() {
      if (finished || submitting) return;  // one submit in flight (the server is idempotent anyway)
      submitting = true;
      submitBtn.disabled = true;
      try {
        const r = await api.rpc("mock_submit", { p_attempt: a.attemptId, p_seq: state.seq, p_answers: state.answers });
        if (r) await finishWith(r);
      } catch (err) {
        submitting = false;
        submitBtn.disabled = false;
        show("danger", `${loadError(err)} Your answers are kept on this device; press Submit again.`);
      }
    }
    submitBtn.addEventListener("click", () => {
      const left = a.questions.filter((q) => state.answers[q.id] === undefined).length;
      if (!window.confirm(left ? `Submit now? ${plural(left, "question")} unanswered.` : "Submit your answers now?")) return;
      submit();
    });

    let finalSent = false;
    function tick() {
      const s = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      clock.textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")} left`;
      if (s <= FINAL_CHECKPOINT_S && !finalSent) { finalSent = true; checkpoint(); }
      if (s <= AUTO_SUBMIT_S) submit();  // the server decides what counts; it never scores late answers
    }
    const ticker = setInterval(tick, 1000);
    const saver = setInterval(() => checkpoint(), CHECKPOINT_MS);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") checkpoint({ keepalive: true }); });
    window.addEventListener("pagehide", () => checkpoint({ keepalive: true }));
    tick();
  }

  function renderResult(r) {
    const root = $("#attempt");
    const box = el("section", "panel");
    box.dataset.result = r.resultVisible ? "visible" : "hidden";
    box.append(el("h2", "", "Test submitted"),
      el("p", "small text-body-secondary", `Submitted ${date(r.submittedAt)}${r.finalizedBy === "deadline" ? " (time was up)" : ""}`));
    box.append(el("p", "mb-0", "Your answers are saved."));
    root.append(box);
    if (r.solutionsVisible && Array.isArray(r.review)) {
      const rev = el("section", "panel");
      rev.append(el("h2", "", "Solutions"));
      r.review.forEach((q, idx) => {
        const item = el("div", "mb-3");
        item.dataset.questionId = q.id;
        // D76-2: each answer marked right or wrong (no score: score tracking stays cancelled, 9 Nov 2026).
        const answered = q.yourAnswer !== null && q.yourAnswer !== undefined;
        const verdict = !answered ? ["Not answered", "text-bg-secondary"] : q.yourAnswer === q.correctIndex ? ["Correct", "text-bg-success"] : ["Wrong", "text-bg-danger"];
        item.dataset.verdict = verdict[0].toLowerCase().replace(" ", "-");
        const head = el("p", "fw-semibold mb-1", `${idx + 1}. ${q.stem} `);
        head.append(el("span", `badge ${verdict[1]}`, verdict[0]));
        item.append(head);
        const ul = el("ul", "list-unstyled mb-1");
        q.options.forEach((o, i) => {
          const mark = i === q.correctIndex ? " ✓ correct" : i === q.yourAnswer ? " ✗ your answer" : "";
          ul.append(el("li", i === q.correctIndex ? "text-success" : i === q.yourAnswer ? "text-danger" : "", `${String.fromCharCode(65 + i)}. ${o}${mark}`));
        });
        item.append(ul);
        if (q.explanation) item.append(el("p", "small mb-0", q.explanation));
        rev.append(item);
      });
      root.append(rev);
    }
    const again = el("div", "d-flex flex-wrap gap-2 align-items-center my-3");
    root.append(again, link(`/mock-tests/detail/?id=${encodeURIComponent(r.mock.id)}`, "← Back to the test", "small"));
    practiceAgain(again, r.mock.id);
  }

  // D76-2: "Practice again" right after a submission, whenever the server would start another attempt (access held, no
  // attempt running, attempts left; imported practice tests allow unlimited attempts). The server decides on start too.
  async function practiceAgain(box, mockId) {
    let d;
    try { d = await api.rpc("mock_test_detail", { p_mock: mockId }); } catch { return; }
    if (!d || !d.access || (d.attempts || []).some((a) => a.status === "running")) return;
    if (d.maxAttempts && d.attemptsUsed >= d.maxAttempts) {
      box.append(el("p", "small text-body-secondary mb-0", `You have used all ${plural(d.maxAttempts, "attempt")} for this test.`));
      return;
    }
    const b = el("button", "btn btn-primary", "Practice again");
    b.type = "button";
    b.dataset.practiceAgain = "";
    b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        const a = await api.rpc("mock_start", { p_mock: mockId });
        if (a) window.location.assign(`/mock-tests/attempt/?id=${encodeURIComponent(a.attemptId)}`);
      } catch (err) {
        b.disabled = false;
        show("warning", err.reason === "ATTEMPT_LIMIT" ? "You have used all your attempts for this test." : loadError(err));
      }
    });
    box.append(b, el("span", "small text-body-secondary", d.maxAttempts ? `${d.maxAttempts - d.attemptsUsed} left` : "Fresh attempt, unlimited retakes"));
  }

  const page = document.body.dataset.page;
  if (pages[page]) pages[page]();
})();
