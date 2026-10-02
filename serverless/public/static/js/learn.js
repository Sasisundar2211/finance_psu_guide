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
  const marks = (n) => String(Number(n));
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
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
  };

  // Plans: "₹499 for 6 months"; empty → null.
  function priceLine(plans) {
    if (!Array.isArray(plans) || !plans.length) return null;
    const cheapest = plans.reduce((a, b) => (b.pricePaise < a.pricePaise ? b : a));
    return `${plans.length > 1 ? "From " : ""}${money(cheapest.pricePaise)} for ${validity(cheapest.validityDays)}`;
  }
  // `buy`: (plan, button, statusBox) → starts checkout for that plan; omitted → price list only.
  // `label`: the button text ("Buy", or "Renew" for a student whose access has an end date — D33).
  function plansTable(plans, buy, label = "Buy") {
    const table = el("table", "table table-sm w-auto align-middle");
    const head = el("thead");
    const hr = el("tr");
    hr.append(el("th", "", "Access for"), el("th", "", "Price"));
    if (buy) hr.append(el("th", "", ""));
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
          const b = el("button", "btn btn-primary btn-sm", label);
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
        handler: () => confirmOrder(order, product, box),  // payment ids from the browser are ignored
        modal: { ondismiss: () => { button.disabled = false; say(box, "body-secondary", "Payment was not completed. You can try again."); } },
      });
      rzp.open();
    };
  }

  const CONFIRM_POLLS = 40;
  const CONFIRM_EVERY_MS = 3000;
  async function confirmOrder(order, product, box) {
    say(box, "body-secondary", "Payment submitted. Confirming with the server — this usually takes a few seconds…");
    for (let i = 0; i < CONFIRM_POLLS; i += 1) {
      await new Promise((r) => setTimeout(r, CONFIRM_EVERY_MS));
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
          : link(`/mock-tests/detail/?id=${encodeURIComponent(product.id)}`, "Take the test"));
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

  const pages = {
    // ---- REQ-WEB-03: course catalogue
    async courses() {
      let courses;
      try {
        courses = await api.courses();
      } catch (err) {
        return show("danger", loadError(err));
      }
      const root = $("#courses");
      if (!courses.length) return root.append(el("p", "empty-state", "Courses are being prepared. Please check back soon."));
      const grid = el("div", "row g-3");
      for (const c of courses) {
        const col = el("div", "col-md-6 col-lg-4");
        const card = el("article", "card h-100");
        card.dataset.courseId = c.id;
        if (c.thumbnailId) {
          const img = el("img", "card-img-top");
          img.src = `/api/thumbs/${encodeURIComponent(c.thumbnailId)}`;
          img.alt = "";
          img.loading = "lazy";
          card.append(img);
        }
        const body = el("div", "card-body d-flex flex-column");
        body.append(el("h2", "h5 card-title", c.title));
        if (c.description) body.append(el("p", "card-text small", c.description.length > 220 ? `${c.description.slice(0, 220)}…` : c.description));
        const k = c.counts || {};
        body.append(el("p", "small text-body-secondary mb-2",
          [plural(k.subjects || 0, "subject"), plural(k.chapters || 0, "chapter"), plural(k.resources || 0, "study material", "study materials")].join(" · ")));
        const price = priceLine(c.plans);
        if (price) body.append(el("p", "fw-semibold mb-2", price));
        const go = link(`/courses/detail/?id=${encodeURIComponent(c.id)}`, "View details", "btn btn-primary btn-sm mt-auto align-self-start");
        body.append(go);
        card.append(body);
        col.append(card);
        grid.append(col);
      }
      root.append(grid);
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
      $("#page-lead").textContent = "";
      const root = $("#course");
      const about = el("section", "panel");
      about.append(el("h2", "", "About this course"));
      for (const para of (c.description || "").split(/\n{2,}/).filter(Boolean)) about.append(el("p", "", para));
      root.append(about);

      const outline = el("section", "panel");
      outline.append(el("h2", "", "What it covers"));
      if (!c.subjects || !c.subjects.length) outline.append(el("p", "empty-state", "The outline is being prepared."));
      for (const s of c.subjects || []) {
        outline.append(el("h3", "h6 mt-3", s.title));
        const ul = el("ul", "mb-2");
        for (const ch of s.chapters || []) ul.append(el("li", "", `${ch.title}${ch.resources ? ` (${plural(ch.resources, "material")})` : ""}`));
        outline.append(ul);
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
      buy.append(el("h2", "", "Access and price"));
      const own = (await myCourses()).get(c.id);
      if (own) {
        buy.append(el("p", "", own.expiresAt ? `You have access to this course until ${date(own.expiresAt)}.` : "You have access to this course."),
          link(`/library/?course=${encodeURIComponent(c.id)}`, "Continue Learning", "btn btn-primary"));
        // D33: renewing early adds the new period to the current end date (the server decides).
        if (own.expiresAt && c.plans && c.plans.length) {
          buy.append(el("p", "mt-3 mb-1", "Renew now — the new period starts when your current access ends:"),
            plansTable(c.plans, startCheckout({ targetType: "course", id: c.id }), "Renew"));
        }
      } else if (c.plans && c.plans.length) {
        buy.append(plansTable(c.plans, startCheckout({ targetType: "course", id: c.id })));
      } else {
        buy.append(el("p", "empty-state mb-0", "Pricing will be announced soon."));
      }
      root.append(buy);
    },

    // ---- REQ-MOCK-02: mock-test listing
    async "mock-tests"() {
      let mocks;
      try {
        mocks = await api.mocks();
      } catch (err) {
        return show("danger", loadError(err));
      }
      const root = $("#mocks");
      if (!mocks.length) return root.append(el("p", "empty-state", "Mock tests are being prepared. Please check back soon."));
      const list = el("div", "row g-3");
      for (const m of mocks) {
        const col = el("div", "col-md-6");
        const card = el("article", "card h-100");
        card.dataset.mockId = m.id;
        const body = el("div", "card-body d-flex flex-column");
        body.append(el("h2", "h5 card-title", m.title),
          el("p", "small text-body-secondary mb-2", `${m.classification === "subject-wise" ? "Subject-wise" : "Full exam"} · ${plural(m.questionCount, "question")} · ${m.durationMinutes} minutes`));
        const price = priceLine(m.plans);
        if (price) body.append(el("p", "fw-semibold mb-1", price));
        if ((m.courses || []).length) body.append(el("p", "small mb-2", `Included in: ${m.courses.map((x) => x.title).join(", ")}`));
        body.append(link(`/mock-tests/detail/?id=${encodeURIComponent(m.id)}`, "View details", "btn btn-primary btn-sm mt-auto align-self-start"));
        card.append(body);
        col.append(card);
        list.append(col);
      }
      root.append(list);
    },

    // ---- REQ-MOCK-02/05: mock-test details, the student's access, start/resume, past attempts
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
        el("li", "", `+${marks(pub.marksCorrect)} for a correct answer, −${marks(pub.negativeMarks)} for a wrong one, ${marks(pub.unansweredMarks)} for an unanswered one`),
        el("li", "", pub.maxAttempts ? `You can attempt it ${plural(pub.maxAttempts, "time")}` : "Unlimited attempts"));
      info.append(rules);
      root.append(info);

      const access = el("section", "panel");
      access.dataset.access = "";
      access.append(el("h2", "", "Take the test"));
      root.append(access);
      if (!signedIn()) {
        access.append(el("p", "", "Log in to take this test."), link("/accounts/login/", "Log in", "btn btn-primary"));
        return pubOffer(root, pub);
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
        access.append(el("p", "", d.accessExpiresAt ? `Your access to this test ended on ${date(d.accessExpiresAt)}.` : "This test is not in your courses yet."));
        pubOffer(root, pub);
      } else if (running) {
        access.append(el("p", "", running.status === "expired" ? "Your time is up for this attempt. Open it to see how it was scored." : "You have an attempt in progress."),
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
      }
      // D33: a FINITE standalone entitlement may be renewed early; the new period starts at the current end (server-decided).
      if (ownEnd && (pub.plans || []).length) {
        const renew = el("section", "panel");
        renew.append(el("h2", "", "Renew access"), el("p", "mb-1", "Renew now — the new period starts when your current access ends:"),
          plansTable(pub.plans, startCheckout({ targetType: "mock_test", id: pub.id }), "Renew"));
        root.append(renew);
      }
      if ((d.attempts || []).some((a) => a.status === "submitted")) {
        const past = el("section", "panel");
        past.append(el("h2", "", "Your attempts"));
        const ul = el("ul", "list-group");
        for (const a of d.attempts.filter((x) => x.status === "submitted")) {
          const li = el("li", "list-group-item d-flex justify-content-between align-items-center");
          li.append(el("span", "", `Attempt ${a.attemptNo} · ${date(a.submittedAt)} · ${a.resultVisible ? `${marks(a.score)} / ${marks(a.maxScore)}` : "result not released yet"}`),
            link(`/mock-tests/attempt/?id=${encodeURIComponent(a.attemptId)}`, "View", "btn btn-outline-primary btn-sm"));
          ul.append(li);
        }
        past.append(ul);
        root.append(past);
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
      let posts;
      try {
        posts = await api.blog();
      } catch (err) {
        return show("danger", loadError(err));
      }
      const root = $("#posts");
      if (!posts.length) return root.append(el("p", "empty-state", "Articles are coming soon."));
      for (const p of posts) {
        const art = el("article", "panel");
        art.dataset.slug = p.slug;
        const h = el("h2", "h5");
        h.append(link(`/blog/post/?slug=${encodeURIComponent(p.slug)}`, p.title));
        art.append(h, el("p", "small text-body-secondary mb-1", date(p.publishedAt)));
        if (p.excerpt) art.append(el("p", "mb-0", p.excerpt));
        root.append(art);
      }
    },

    async "blog-post"() {
      const slug = params.get("slug") || "";
      let post = null;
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
      setTitle(post.title);
      $("#page-lead").textContent = date(post.publishedAt);
      const root = $("#post");
      root.className = "panel";
      for (const para of post.body.split(/\n\s*\n/).filter((x) => x.trim())) root.append(el("p", "", para.trim()));
      root.append(link("/blog/", "← All articles", "small"));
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
      box.append(el("p", "mb-1", "Or buy this test on its own:"),
        plansTable(pub.plans, startCheckout({ targetType: "mock_test", id: pub.id })));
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
      if (s === 0) submit();  // the server decides what counts; it never scores late answers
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
      el("p", "small text-body-secondary", `Submitted ${date(r.submittedAt)}${r.finalizedBy === "deadline" ? " (time was up; answers saved before the deadline were scored)" : ""}`));
    if (r.resultVisible) {
      const score = el("p", "fs-4 fw-semibold mb-1", `Score: ${marks(r.score)} / ${marks(r.maxScore)}`);
      score.id = "score";
      box.append(score, el("p", "", `${r.correct} correct · ${r.wrong} wrong · ${r.unanswered} unanswered`));
    } else {
      box.append(el("p", "mb-0", "Your answers are saved. Results will be shown here when they are released."));
    }
    root.append(box);
    if (r.solutionsVisible && Array.isArray(r.review)) {
      const rev = el("section", "panel");
      rev.append(el("h2", "", "Solutions"));
      r.review.forEach((q, idx) => {
        const item = el("div", "mb-3");
        item.dataset.questionId = q.id;
        item.append(el("p", "fw-semibold mb-1", `${idx + 1}. ${q.stem}`));
        const ul = el("ul", "list-unstyled mb-1");
        q.options.forEach((o, i) => {
          const mark = i === q.correctIndex ? " ✓ correct" : i === q.yourAnswer ? " ✗ your answer" : "";
          ul.append(el("li", i === q.correctIndex ? "text-success" : i === q.yourAnswer ? "text-danger" : "", `${String.fromCharCode(65 + i)}. ${o}${mark}`));
        });
        item.append(ul);
        if (q.yourAnswer === null || q.yourAnswer === undefined) item.append(el("p", "small text-body-secondary mb-1", "Not answered."));
        if (q.explanation) item.append(el("p", "small mb-0", q.explanation));
        rev.append(item);
      });
      root.append(rev);
    }
    root.append(link(`/mock-tests/detail/?id=${encodeURIComponent(r.mock.id)}`, "← Back to the test", "small"));
  }

  const page = document.body.dataset.page;
  if (pages[page]) pages[page]();
})();
