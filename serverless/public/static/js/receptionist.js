// D74-1 Web Receptionist: a small first-party help panel on every public page (loaded by the shared footer).
// No third-party script, frame, cookie or storage, and nothing is sent anywhere: answers come from the fixed FAQs
// below (each repeats what the site already says) and the topic titles in the public /api/catalog, matched in the
// browser. Anything else hands over to WhatsApp with the visitor's own words pre-filled; WhatsApp sends nothing
// until they press Send there. Not on the reader, a timed mock attempt or the owner pages. All text is textContent.
(function () {
  "use strict";
  const WHATSAPP = "https://wa.me/919010397696";
  const page = document.body && document.body.dataset.page;
  if (!page || ["reader", "mock-attempt", "admin"].includes(page)) return;

  const MQS = "/courses/aai-junior-executive/model-question-sets/";
  const FAQS = Object.freeze([
    { q: "Are the model question sets free?", keys: ["free", "price", "cost", "pay", "fee", "charge", "money"],
      a: "Yes. The AAI Junior Executive (Finance) model question sets are free for registered students. No payment is required.",
      href: MQS, label: "Open the free question sets" },
    { q: "How do I create an account?", keys: ["sign", "register", "account", "join", "google", "email", "login", "log"],
      a: "Sign up with your email or your Google account, then log in to open the free question sets.",
      href: "/accounts/signup/", label: "Create your free account" },
    { q: "How do I read the question sets?", keys: ["read", "open", "pdf", "download", "print", "view", "reader"],
      a: "Question sets are PDFs you read in the website reader after you log in. Printing is not available for study material.",
      href: MQS, label: "Model Question Sets" },
    { q: "Which subjects are covered?", keys: ["subject", "topic", "syllabus", "cover", "accounting", "taxation", "audit", "aptitude"],
      a: "Professional Knowledge topics: Financial Accounting, Cost Accounting, Financial Management, Taxation, Auditing, Business Laws and other core PSU finance topics. Corporate Accounting and General Aptitude are planned.",
      href: "/courses/#coverage", label: "What each subject covers" },
    { q: "Are mock tests, study material and previous papers available?", keys: ["mock", "test", "study", "material", "notes", "summary", "mind", "map", "previous", "paper"],
      a: "They appear on the site as they are published. Study Materials and Mock Tests always show what is available now.",
      href: "/library/", label: "Study Materials" },
    { q: "Are there paid courses?", keys: ["course", "package", "buy", "paid", "plan", "enrol", "enroll"],
      a: "No paid courses or prices are available yet.",
      href: "/courses/", label: "View courses" },
  ]);

  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const link = (href, text, cls) => {
    const a = make("a", cls, text);
    a.href = href;
    if (href.startsWith("https://")) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
    return a;
  };
  const words = (s) => String(s || "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  const whatsapp = (question) => (question ? `${WHATSAPP}?text=${encodeURIComponent(question.slice(0, 500))}` : WHATSAPP);

  // Best FAQ for the visitor's words (a word and a key match when one starts with the other); null when none.
  function bestFaq(question) {
    const ws = words(question);
    let best = null;
    let top = 0;
    for (const f of FAQS) {
      const score = ws.filter((w) => f.keys.some((k) => w.startsWith(k) || k.startsWith(w))).length;
      if (score > top) { top = score; best = f; }
    }
    return best;
  }

  // Published topics from the public catalogue, read once on the first typed question; a failure → [].
  let topics = null;
  async function catalogTopics() {
    if (topics) return topics;
    try {
      const res = await fetch("/api/catalog", { credentials: "same-origin" });
      const assets = res.ok ? await res.json() : [];
      const seen = new Map();
      for (const a of Array.isArray(assets) ? assets : []) {
        const title = String(a.chapterTitle || a.title || "").replace(/^Topic \d+\s+[—–-]\s+/, "").trim();
        if (!title || seen.has(title.toLowerCase())) continue;
        const where = a.kind === "PAPER_PDF" ? ["/library/#previous-papers", "Previous papers"]
          : /^Model Question Sets/.test(a.subjectTitle || "") ? [MQS, "Model Question Sets"] : ["/library/", "Study Materials"];
        seen.set(title.toLowerCase(), { title, href: where[0], section: where[1] });
      }
      topics = [...seen.values()];
    } catch { topics = []; }
    return topics;
  }
  function matchTopics(question, list) {
    const ws = words(question).filter((w) => w.length >= 4);
    return ws.length ? list.filter((t) => ws.some((w) => t.title.toLowerCase().includes(w))).slice(0, 3) : [];
  }

  // ---- UI: a launcher button and a non-modal panel (Escape or × closes it and focus returns to the launcher).
  const launcher = make("button", "rcp-launcher", "Ask us");
  launcher.type = "button";
  launcher.setAttribute("aria-expanded", "false");
  launcher.setAttribute("aria-controls", "rcp-panel");

  const panel = make("section", "rcp-panel");
  panel.id = "rcp-panel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-labelledby", "rcp-title");
  const head = make("div", "rcp-head");
  const title = make("h2", "rcp-title", "How can we help?");
  title.id = "rcp-title";
  const close = make("button", "rcp-close", "×");
  close.type = "button";
  close.setAttribute("aria-label", "Close help");
  head.append(title, close);

  const body = make("div", "rcp-body");
  body.append(make("p", "rcp-intro", "Pick a common question, type your own, or message our team on WhatsApp."));
  const chips = make("ul", "rcp-chips list-unstyled");
  chips.setAttribute("aria-label", "Common questions");
  const log = make("div", "rcp-log");
  log.setAttribute("aria-live", "polite");

  const form = make("form", "rcp-form");
  form.noValidate = true;
  const label = make("label", "rcp-label", "Your question");
  label.htmlFor = "rcp-input";
  const row = make("div", "rcp-row");
  const input = make("input", "form-control");
  input.id = "rcp-input";
  input.type = "text";
  input.maxLength = 300;
  input.autocomplete = "off";
  const send = make("button", "btn btn-primary", "Ask");
  send.type = "submit";
  row.append(input, send);
  form.append(label, row);

  const foot = make("div", "rcp-foot");
  const direct = link(WHATSAPP, "Chat on WhatsApp", "btn btn-outline-success w-100");
  foot.append(direct);
  body.append(chips, log, form);
  panel.append(head, body, foot);

  function reply(question, faq, found) {
    const you = make("p", "rcp-msg rcp-you", question);
    const bot = make("div", "rcp-msg rcp-bot");
    if (faq) {
      bot.append(make("p", "mb-1", faq.a), link(faq.href, faq.label, "rcp-link"));
    }
    if (found.length) {
      bot.append(make("p", faq ? "mt-2 mb-1" : "mb-1", found.length === 1 ? "Published topic:" : "Published topics:"));
      const ul = make("ul", "rcp-topics");
      for (const t of found) {
        const li = make("li");
        li.append(link(t.href, t.title, "rcp-link"), make("span", "rcp-where", ` — ${t.section}`));
        ul.append(li);
      }
      bot.append(ul);
    }
    if (!faq && !found.length) bot.append(make("p", "mb-1", "I could not find that on the site. Our team answers on WhatsApp."));
    bot.append(link(whatsapp(question), faq || found.length ? "Ask our team on WhatsApp" : "Send this question on WhatsApp", "rcp-link rcp-wa"));
    log.append(you, bot);
    bot.scrollIntoView({ block: "nearest" });
  }

  for (const f of FAQS) {
    const li = make("li");
    const b = make("button", "rcp-chip", f.q);
    b.type = "button";
    b.addEventListener("click", () => reply(f.q, f, []));
    li.append(b);
    chips.append(li);
  }
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q) { input.focus(); return; }
    input.value = "";
    reply(q, bestFaq(q), matchTopics(q, await catalogTopics()));
  });

  function setOpen(open) {
    panel.hidden = !open;
    launcher.setAttribute("aria-expanded", String(open));
    if (open) input.focus();
    else launcher.focus();
  }
  launcher.addEventListener("click", () => setOpen(panel.hidden));
  close.addEventListener("click", () => setOpen(false));
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } });

  document.body.append(panel, launcher);
  window.PSUReceptionist = { bestFaq, matchTopics, whatsapp };
})();
