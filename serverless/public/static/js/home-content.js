// D48, D51 (migrations 0021-0022): the owner's homepage changes, applied over the static homepage (public/index.html).
// GET /api/home → `homepage` carries ONLY what the owner changed, keyed by slot; anything absent keeps the shipped
// markup, so a failed or empty answer leaves the page exactly as built. Card links are fixed here (D42/D43 targets),
// never taken from the server, and every text is set with textContent. Images come from /api/thumbs/<uuid> (served
// only while a slot uses them) and keep the shipped artwork's shape (site.css [data-cms-image]).
(function () {
  "use strict";

  const LINKS = Object.freeze({
    "previous-papers": "/library/#previous-papers",
    "study-material": "/library/",
    "model-question-sets": "/model-question-sets/",
    "mock-tests": "/mock-tests/",
  });
  // D75: what each card counts, from the public catalogue (published, cleared items only) and the published mock tests.
  const STUDY_KINDS = new Set(["STUDY_PDF", "SUMMARY_PDF", "MIND_MAP_PDF"]);
  // The Model Question Sets folders (pages.js MQS_SUBJECT / MQS_EXAM_RE): "Model Question Sets" or "Model Question Sets — <Exam>".
  const MQS_RE = /^Model Question Sets(?:\s+[—–-]\s+.+)?$/;
  const NOUNS = Object.freeze({
    "previous-papers": ["previous paper", "previous papers", ""],
    "study-material": ["study resource", "study resources", ""],
    "model-question-sets": ["topic", "topics", " so far"],
    "mock-tests": ["mock test", "mock tests", ""],
  });
  // The short text a card gets when its state changes on its own and the owner wrote none (the shipped text would be untrue).
  const AUTO_SUB = Object.freeze({
    available: Object.freeze({
      "previous-papers": "Previous PSU Finance papers, open in the library.",
      "study-material": "Study material PDFs, open in the library.",
      "model-question-sets": "Published question-set PDFs. Free for registered students.",
      "mock-tests": "Timed mock tests, open now.",
    }),
    "coming-soon": "Not available yet.",
  });
  const HERO_PLACES = Object.freeze(["line1", "line2", "tag1", "tag2", "tag3", "feature1", "feature2", "feature3", "feature4"]);
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const text = (v, max) => (typeof v === "string" && v.trim() && v.trim().length <= max ? v.trim() : null);

  // The owner's image replaces the responsive defaults. The hero swaps only once the new image has loaded, so the
  // banner never goes blank; a failed load keeps the shipped banner.
  function useImage(picture, o, preload) {
    const img = picture && picture.querySelector("img");
    if (!img || !UUID_RE.test(String(o.imageId))) return;
    picture.removeAttribute("hidden");
    const src = `/api/thumbs/${o.imageId.toLowerCase()}`;
    const swap = () => {
      for (const s of picture.querySelectorAll("source")) s.remove();
      img.removeAttribute("srcset");
      img.removeAttribute("sizes");
      img.setAttribute("src", src);
      const alt = text(o.imageAlt, 250);
      if (alt) img.setAttribute("alt", alt);
      img.setAttribute("data-cms-image", "");
    };
    if (preload && typeof Image === "function") {
      const probe = new Image();
      probe.onload = swap;
      probe.src = src;
    } else {
      swap();
    }
  }

  function useCard(doc, slot, o) {
    let card = doc.querySelector(`.promo-card [data-module="${slot}"]`);
    if (!card) return;
    const available = o.availability === "available" ? true : o.availability === "coming-soon" ? false : null;
    if (available !== null) {
      const tag = available ? "A" : "DIV";
      if (card.tagName !== tag) {
        const next = doc.createElement(tag.toLowerCase());
        next.setAttribute("data-module", slot);
        next.append(...card.childNodes);
        card.replaceWith(next);
        card = next;
      }
      card.className = available ? "promo-link" : "promo-link promo-soon";
      if (available) card.setAttribute("href", LINKS[slot]);
      else card.removeAttribute("href");
      const badge = card.querySelector(".promo-badge");
      if (badge) {
        badge.className = `badge promo-badge ${available ? "promo-badge-live" : "promo-badge-soon"}`;
        badge.textContent = available ? "Available Now" : "Coming Soon";
      }
      useCount(doc, card, available ? o.count : null);
      const cta = card.querySelector(".promo-cta");
      if (!available && cta) cta.remove();
      if (available && !cta) {
        const span = doc.createElement("span");
        span.className = "promo-cta";
        card.querySelector(".promo-body").append(span);
      }
    }
    const title = text(o.title, 60);
    const titleEl = card.querySelector(".promo-title");
    if (title && titleEl) titleEl.textContent = title;
    const sub = text(o.subtitle, 200);
    const subEl = card.querySelector(".promo-sub");
    if (sub && subEl) subEl.textContent = sub;
    const cta = card.querySelector(".promo-cta");
    if (cta && (title || available)) {
      const arrow = doc.createElement("span");
      arrow.setAttribute("aria-hidden", "true");
      arrow.textContent = "→";
      cta.replaceChildren(`Explore ${titleEl ? titleEl.textContent : ""} `, arrow);
    }
    if (o.imageId) useImage(card.querySelector("picture"), o, false);
  }

  // D75: the live count line under a card's text; undefined leaves the shipped line alone, null hides it.
  function useCount(doc, card, line) {
    if (line === undefined) return;
    let el = card.querySelector(".promo-count");
    if (!el && line) {
      el = doc.createElement("span");
      el.className = "promo-count";
      el.setAttribute("data-topic-count", "");
      card.querySelector(".promo-body").append(el);
    }
    if (!el) return;
    el.textContent = line || "";
    if (line) el.removeAttribute("hidden");
    else el.setAttribute("hidden", "");
  }

  // D75: published totals per card. A list that could not be read gives null for its cards, which then stay as shipped.
  function pillarCounts(catalog, mocks, courses) {
    const assets = Array.isArray(catalog) ? catalog.filter((a) => a && typeof a === "object") : null;
    return {
      "previous-papers": assets && assets.filter((a) => a.kind === "PAPER_PDF").length,
      // D77: an MCQ PDF counts for Study Material unless it sits in a Model Question Sets folder subject.
      "study-material": assets && assets.filter((a) => STUDY_KINDS.has(a.kind) || (a.kind === "MCQ_PDF" && !MQS_RE.test(a.subjectTitle || ""))).length,
      "model-question-sets": assets && new Set(assets.filter((a) => a.kind === "MCQ_PDF" && a.chapterId && MQS_RE.test(a.subjectTitle || "")).map((a) => a.chapterId)).size,
      "mock-tests": Array.isArray(mocks) ? mocks.length : null,
      paid: paidCourses(courses),
    };
  }

  // D75: published courses with an on-sale plan above ₹0 (/api/courses lists on-sale plans only): how many and the
  // lowest price. null when the list could not be read.
  function paidCourses(courses) {
    if (!Array.isArray(courses)) return null;
    const prices = (c) => (c && Array.isArray(c.plans) ? c.plans : []).map((p) => p && p.pricePaise).filter((n) => Number.isInteger(n) && n > 0);
    const paid = courses.filter((c) => prices(c).length);
    return { n: paid.length, fromPaise: paid.length ? Math.min(...paid.flatMap(prices)) : null };
  }

  // D75: the package section follows the cards. A module whose card is open moves from "Coming next" to "Available now"
  // (the heading hides once nothing is left), and the paid-course line states what is actually on sale.
  function usePackage(doc, paid) {
    const now = doc.querySelector(".package-list-now");
    const soon = doc.querySelector(".package-list-soon");
    if (now && soon) {
      for (const li of soon.querySelectorAll("li[data-module]")) {
        const card = doc.querySelector(`.promo-card [data-module="${li.getAttribute("data-module")}"]`);
        if (card && card.tagName === "A") now.append(li);
      }
      if (!soon.querySelector("li")) {
        soon.setAttribute("hidden", "");
        const heading = doc.querySelector(".package-next-heading");
        if (heading) heading.setAttribute("hidden", "");
      }
    }
    const note = doc.querySelector("[data-paid-note]");
    if (note && paid && paid.n > 0) {
      const from = `₹${(paid.fromPaise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
      note.textContent = `${paid.n} paid ${paid.n === 1 ? "course is" : "courses are"} on sale now, from ${from}.`;
    }
  }

  // D75: an owner-chosen status (Admin → Homepage) wins; otherwise the card is Available Now while anything is published.
  function withCount(doc, slot, o, n) {
    if (!Number.isInteger(n) || n < 0) return o;
    const [one, many, tail] = NOUNS[slot];
    const count = n > 0 ? `${n} ${n === 1 ? one : many} published${tail}.` : null;
    if (o.availability === "available" || o.availability === "coming-soon") return { ...o, count };
    const card = doc.querySelector(`.promo-card [data-module="${slot}"]`);
    const state = n > 0 ? "available" : "coming-soon";
    const out = { ...o, availability: state, count };
    const shipped = card && card.tagName === "A" ? "available" : "coming-soon";
    if (state !== shipped && !text(o.subtitle, 200)) out.subtitle = state === "available" ? AUTO_SUB.available[slot] : AUTO_SUB["coming-soon"];
    return out;
  }

  // D51: the hero's words. Only the page's fixed places; anything else from the server is ignored, and a place with no
  // owner text goes back to the shipped wording (a saved copy may have changed it).
  const shipped = new Map();
  function useHeroText(doc, heroText) {
    const given = heroText && typeof heroText === "object" && !Array.isArray(heroText) ? heroText : {};
    for (const place of HERO_PLACES) {
      const el = doc.querySelector(`.home-hero [data-hero-text="${place}"]`);
      if (!el) continue;
      if (!shipped.has(place)) shipped.set(place, el.textContent);
      el.textContent = text(given[place], 40) || shipped.get(place);
    }
  }

  // Owner hero text arrives after first paint. A returning visitor's browser keeps the last public text and paints it
  // first, so only a first visit can show the shipped wording briefly. Public text only; the server's answer always wins.
  // The revised text-place meanings must not replay earlier homepage copy.
  const SAVED_HERO = "psu.heroText.sixSections";
  function savedHero(doc) {
    try {
      const saved = JSON.parse(window.localStorage.getItem(SAVED_HERO) || "null");
      if (saved) useHeroText(doc, saved);
    } catch { /* blocked or unreadable: the shipped wording stands */ }
  }
  function rememberHero(heroText) {
    try {
      if (heroText && typeof heroText === "object" && !Array.isArray(heroText)) window.localStorage.setItem(SAVED_HERO, JSON.stringify(heroText));
      else window.localStorage.removeItem(SAVED_HERO);
    } catch { /* not essential */ }
  }

  // overrides: /api/home `homepage` (null when it could not be read: the hero is then left alone);
  // counts: pillarCounts(...) (D75), absent when the page has none.
  function apply(doc, overrides, counts) {
    const given = overrides && typeof overrides === "object" && !Array.isArray(overrides) ? overrides : null;
    if (given) {
      const hero = given.hero;
      useHeroText(doc, hero && hero.heroText);
      rememberHero(hero && hero.heroText);
      if (hero && typeof hero === "object") {
        if (hero.imageId) useImage(doc.querySelector(".home-hero picture"), hero, true);
      }
    }
    for (const slot of Object.keys(LINKS)) {
      const raw = given && given[slot];
      const o = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
      const n = counts && typeof counts === "object" ? counts[slot] : null;
      if (o || Number.isInteger(n)) useCard(doc, slot, withCount(doc, slot, o || {}, n));
    }
    // D71: the row is headed "Coming next" only while all of it is still coming; an owner-opened module makes it untrue.
    const next = doc.querySelector(".home-next-heading");
    if (next && doc.querySelector(".home-next a.promo-link")) next.textContent = "More modules";
    usePackage(doc, counts && typeof counts === "object" ? counts.paid : null);
    reveal(doc);
  }

  // D83: the module grid ships with data-cards-pending, which (with scripts on) hides each card's status lines until
  // apply() has set them, so a first visit never flashes the shipped "Coming Soon" over a module that is open. A slow
  // or failed load lifts it after REVEAL_MS and the shipped wording shows, as before.
  const REVEAL_MS = 4000;
  function reveal(doc) {
    const pending = doc.querySelector("[data-cards-pending]");
    if (pending) pending.removeAttribute("data-cards-pending");
  }

  if (typeof document !== "undefined") {
    savedHero(document);
    if (typeof setTimeout === "function") setTimeout(() => reveal(document), REVEAL_MS);
  }
  window.PSUHomeContent = Object.freeze({ apply, pillarCounts, LINKS, savedHero, reveal });
})();
