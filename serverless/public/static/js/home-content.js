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

  function apply(doc, overrides) {
    if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) return;
    const hero = overrides.hero;
    useHeroText(doc, hero && hero.heroText);
    rememberHero(hero && hero.heroText);
    if (hero && typeof hero === "object") {
      if (hero.imageId) useImage(doc.querySelector(".home-hero picture"), hero, true);
    }
    for (const slot of Object.keys(LINKS)) {
      const o = overrides[slot];
      if (o && typeof o === "object" && !Array.isArray(o)) useCard(doc, slot, o);
    }
    // D71: the row is headed "Coming next" only while all of it is still coming; an owner-opened module makes it untrue.
    const next = doc.querySelector(".home-next-heading");
    if (next && doc.querySelector(".home-next a.promo-link")) next.textContent = "More modules";
  }

  if (typeof document !== "undefined") savedHero(document);
  window.PSUHomeContent = Object.freeze({ apply, LINKS, savedHero });
})();
