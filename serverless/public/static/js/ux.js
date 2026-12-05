// D50 shared public UX: colour theme, reading tools, list search and sort, back to top, screen-reader announcements,
// stale-while-revalidate for public JSON. Loaded by the shared header before the page scripts, so the theme applies
// before first paint and window.PSUUX exists when pages.js and learn.js run. All text is set with textContent. Nothing
// here decides access: protected reads never pass through this file, and only the exact public paths in SWR_PATHS may
// be cached (D50-3). Absent storage or an older browser leaves the page working as before.
(function () {
  "use strict";
  const root = document.documentElement;
  // D83: marks "scripts run" before first paint, so CSS may wait for script-filled content (homepage module cards).
  root.classList?.add("psu-js");
  const THEME_KEY = "psu.theme";
  const SIZE_KEY = "psu.textSize";
  const SWR_PATHS = ["/api/catalog", "/api/courses", "/api/mock-tests", "/api/blog"];
  const SWR_MAX_AGE_MS = 10 * 60 * 1000;
  const SIZES = [["small", "A−", "Smaller text"], ["normal", "A", "Normal text"], ["large", "A+", "Larger text"]];
  const DARK_MODE_ENABLED = true;
  const RECENT_KEY = "psu.recent";
  const RECENT_MAX = 5;
  // Public course and article pages only: a preview link, a reader link or a signed-in page can never be stored.
  const RECENT_PATH_RE = /^\/(courses\/detail\/\?id=[0-9a-f-]{36}|blog\/post\/\?slug=[a-z0-9-]+)$/;
  // D50-4: stays false until the client approves "recently viewed" (audit item 15); while false nothing is stored.
  const RECENTLY_VIEWED_ENABLED = false;

  const stored = (area, key) => { try { return window[area].getItem(key); } catch { return null; } };
  const store = (area, key, value) => { try { window[area].setItem(key, value); } catch { /* blocked or full: not essential */ } };
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const prefersReducedMotion = () => Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  // ---- Theme and text size. D53-1: the client approved light and dark. Light is the default; dark only when a visitor chooses it.
  function applyTheme(theme) { root.setAttribute("data-bs-theme", DARK_MODE_ENABLED && theme === "dark" ? "dark" : "light"); }
  function applySize(size) { root.setAttribute("data-text-size", SIZES.some(([s]) => s === size) ? size : "normal"); }
  applyTheme(stored("localStorage", THEME_KEY));
  applySize(stored("localStorage", SIZE_KEY));

  function themeToggle() {
    const button = document.getElementById("theme-toggle");
    if (!button || !DARK_MODE_ENABLED) return;
    const label = () => {
      const dark = root.getAttribute("data-bs-theme") === "dark";
      button.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
      button.title = button.getAttribute("aria-label");
    };
    label();
    button.hidden = false;
    button.addEventListener("click", () => {
      const next = root.getAttribute("data-bs-theme") === "dark" ? "light" : "dark";
      applyTheme(next);
      store("localStorage", THEME_KEY, next);
      label();
      announce(next === "dark" ? "Dark mode on" : "Light mode on");
    });
  }

  // ---- One polite live region per page for status that is not already in a live container.
  function announce(text) {
    let region = document.getElementById("psu-announcer");
    if (!region) {
      region = make("div", "visually-hidden");
      region.id = "psu-announcer";
      region.setAttribute("role", "status");
      region.setAttribute("aria-live", "polite");
      document.body.append(region);
    }
    region.textContent = text;
  }

  // ---- Public lists: paint the last copy from this tab at once, then replace it if the server's answer differs.
  // `load` stays the caller's own fetch, so its error handling and options do not change; `draw(data, again)` clears
  // its container when `again` is true. A failed refresh keeps the copy on screen only if there is one.
  async function swr(path, load, draw) {
    if (!SWR_PATHS.includes(path)) return draw(await load(), false);
    const key = `psu.swr:${path}`;
    let saved = null;
    try {
      const row = JSON.parse(stored("sessionStorage", key) || "null");
      if (row && Date.now() - row.at < SWR_MAX_AGE_MS) saved = JSON.stringify(row.data);
    } catch { /* unreadable copy: treated as none */ }
    if (saved) await draw(JSON.parse(saved), false);
    let fresh;
    try {
      fresh = await load();
    } catch (err) {
      if (saved) return undefined;
      throw err;
    }
    const text = JSON.stringify(fresh);
    store("sessionStorage", key, JSON.stringify({ at: Date.now(), data: fresh }));
    if (text !== saved) await draw(fresh, Boolean(saved));
    return undefined;
  }

  // ---- Search and sort for a rendered list. Safe to call again after a redraw: the controls stay and re-apply.
  // options: items (selector), label, groups (selectors hidden when none of their items match), minItems, titleOf.
  const filters = new WeakMap();
  const normal = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
  function matches(text, query) { return normal(query).split(" ").every((word) => normal(text).includes(word)); }

  function listFilter(container, options) {
    const { items, label, groups = [], minItems = 4, titleOf = (n) => n.textContent } = options;
    const found = [...container.querySelectorAll(items)];
    let state = filters.get(container);
    if (found.length < minItems) {
      if (state) { state.tools.remove(); filters.delete(container); }
      return;
    }
    if (!state) {
      const tools = make("div", "list-tools");
      const id = `${container.id || "list"}-search`;
      const searchLabel = make("label", "form-label small fw-semibold mb-1", label);
      searchLabel.htmlFor = id;
      const search = make("input", "form-control");
      search.type = "search";
      search.id = id;
      search.autocomplete = "off";
      const sortLabel = make("label", "form-label small fw-semibold mb-1", "Sort by");
      sortLabel.htmlFor = `${id}-sort`;
      const sort = make("select", "form-select");
      sort.id = `${id}-sort`;
      sort.add(new Option("Default order", "default"));
      sort.add(new Option("Title A to Z", "title"));
      const status = make("p", "small text-body-secondary mb-0 list-tools-status");
      status.setAttribute("role", "status");
      const searchBox = make("div", "list-tools-search");
      searchBox.append(searchLabel, search);
      const sortBox = make("div", "list-tools-sort");
      sortBox.append(sortLabel, sort);
      tools.append(searchBox, sortBox, status);
      container.before(tools);
      state = { tools, search, sort, status };
      filters.set(container, state);
      search.addEventListener("input", () => applyFilter(container));
      sort.addEventListener("change", () => applyFilter(container));
    }
    Object.assign(state, { container, found, groups, titleOf, order: new Map(found.map((n, i) => [n, i])) });
    applyFilter(container);
  }

  // The subject heading sits beside its lists, not around them: the nearest h3 before the element.
  function headingBefore(element) {
    for (let n = element?.previousElementSibling; n; n = n.previousElementSibling) if (n.tagName === "H3") return n;
    return null;
  }

  function applyFilter(container) {
    const { found, groups, search, sort, status, titleOf, order } = filters.get(container);
    let shown = 0;
    for (const item of found) {
      const context = [...groups.map((g) => item.closest(g)?.querySelector("h2, h3, .fw-semibold")?.textContent || ""),
        headingBefore(groups.length ? item.closest(groups[0]) : null)?.textContent || ""].join(" ");
      const hit = matches(`${context} ${item.textContent}`, search.value);
      item.classList.toggle("list-filtered-out", !hit);
      if (hit) shown += 1;
    }
    for (const selector of groups) {
      for (const group of container.querySelectorAll(selector)) {
        const inside = found.filter((item) => group.contains(item));
        // A section with nothing searchable (its "coming soon" note) steps aside while a search is typed.
        group.classList.toggle("list-filtered-out", inside.length ? inside.every((item) => item.classList.contains("list-filtered-out")) : Boolean(normal(search.value)));
      }
    }
    if (groups.length) {
      const lists = [...container.querySelectorAll(groups[0])];
      for (const heading of container.querySelectorAll("h3")) {
        heading.classList.toggle("list-filtered-out", !lists.some((l) => headingBefore(l) === heading && !l.classList.contains("list-filtered-out")) && Boolean(normal(search.value)));
      }
    }
    const byParent = new Map();
    for (const item of found) {
      if (!byParent.has(item.parentNode)) byParent.set(item.parentNode, []);
      byParent.get(item.parentNode).push(item);
    }
    for (const [parent, siblings] of byParent) {
      const sorted = [...siblings].sort(sort.value === "title"
        ? (a, b) => normal(titleOf(a)).localeCompare(normal(titleOf(b)))
        : (a, b) => order.get(a) - order.get(b));
      for (const item of sorted) parent.append(item);
    }
    status.textContent = shown === found.length ? `Showing all ${found.length}` : `Showing ${shown} of ${found.length}`;
    status.classList.toggle("visually-hidden", shown === found.length);   // D71: only a narrowed list needs a visible count
  }

  // ---- Reading pages (policies, articles): table of contents, progress line, text size, reading time.
  const readingMinutes = (text) => Math.max(1, Math.round(normal(text).split(" ").filter(Boolean).length / 200));

  function slug(text, used) {
    const base = normal(text).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section";
    let id = base;
    for (let n = 2; used.has(id) || document.getElementById(id); n += 1) id = `${base}-${n}`;
    used.add(id);
    return id;
  }

  function tableOfContents(article) {
    const headings = [...article.querySelectorAll("h2")];
    if (headings.length < 3) return null;
    const box = make("details", "reading-toc");
    box.open = !window.matchMedia || window.matchMedia("(min-width: 768px)").matches;
    box.append(make("summary", "fw-semibold", "On this page"));
    const nav = make("nav");
    nav.setAttribute("aria-label", "On this page");
    const list = make("ul", "reading-toc-list");
    const used = new Set();
    for (const h of headings) {
      h.id = h.id || slug(h.textContent, used);
      const a = make("a", "", h.textContent);
      a.href = `#${h.id}`;
      const li = make("li");
      li.append(a);
      list.append(li);
    }
    nav.append(list);
    box.append(nav);
    return box;
  }

  function textSizeControl() {
    const group = make("div", "btn-group btn-group-sm reading-size");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "Text size");
    const buttons = SIZES.map(([size, text, name]) => {
      const b = make("button", "btn btn-outline-secondary", text);
      b.type = "button";
      b.setAttribute("aria-label", name);
      const mark = () => b.setAttribute("aria-pressed", String(root.getAttribute("data-text-size") === size));
      b.mark = mark;
      b.addEventListener("click", () => {
        applySize(size);
        store("localStorage", SIZE_KEY, size);
        for (const other of buttons) other.mark();
      });
      return b;
    });
    for (const b of buttons) { b.mark(); group.append(b); }
    return group;
  }

  function progressLine(article) {
    const line = make("div", "reading-progress");
    line.setAttribute("aria-hidden", "true");
    const fill = make("span");
    line.append(fill);
    document.body.append(line);
    let queued = false;
    const update = () => {
      queued = false;
      const box = article.getBoundingClientRect();
      const travel = box.height - window.innerHeight;
      const done = travel <= 0 ? 1 : Math.min(1, Math.max(0, -box.top / travel));
      fill.style.transform = `scaleX(${done})`;
    };
    const queue = () => { if (!queued) { queued = true; window.requestAnimationFrame(update); } };
    window.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("resize", queue, { passive: true });
    update();
  }

  function enhanceReading(article, { readingTime = false } = {}) {
    if (!article || article.dataset.reading) return;
    article.dataset.reading = "true";
    article.classList.add("reading-content");
    const bar = make("div", "reading-bar");
    if (readingTime) bar.append(make("span", "small text-body-secondary reading-time", `${readingMinutes(article.textContent)} min read`));
    bar.append(textSizeControl());
    article.before(bar);
    const toc = tableOfContents(article);
    if (toc) article.before(toc);
    progressLine(article);
  }

  // ---- Back to top: appears after one screen of scrolling. Moves keyboard focus to the page content as well.
  function backToTop() {
    const page = document.body.dataset.page;
    if (page === "reader" || page === "mock-attempt") return;
    const button = make("button", "btn back-to-top", "↑ Top");
    button.type = "button";
    button.setAttribute("aria-label", "Back to top");
    button.hidden = true;
    button.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
      document.getElementById("main")?.focus({ preventScroll: true });
    });
    document.body.append(button);
    const update = () => { button.hidden = window.scrollY < window.innerHeight; };
    window.addEventListener("scroll", update, { passive: true });
    update();
  }

  // ---- D50-4 recently viewed: public titles on this device only. Callers check PSUUX.recentEnabled first.
  function rememberRecent(path, title) {
    if (!RECENT_PATH_RE.test(path) || !title) return;
    let list = [];
    try { list = JSON.parse(stored("localStorage", RECENT_KEY) || "[]"); } catch { list = []; }
    if (!Array.isArray(list)) list = [];
    const next = [{ path, title: String(title).slice(0, 160) }, ...list.filter((r) => r && r.path !== path)].slice(0, RECENT_MAX);
    store("localStorage", RECENT_KEY, JSON.stringify(next));
  }
  function recentItems() {
    let list = [];
    try { list = JSON.parse(stored("localStorage", RECENT_KEY) || "[]"); } catch { return []; }
    return Array.isArray(list) ? list.filter((r) => r && RECENT_PATH_RE.test(r.path) && typeof r.title === "string") : [];
  }

  // ---- D36-1, D74-3 announcement bar: the owner's published announcements in one strip at the very top of every
  // page (shared header). The homepage passes the copy it already read from /api/home; other pages read
  // /api/announcements. Highest priority first; rotates through up to 5 every 6 s, pauses on hover/focus, never
  // rotates under reduced motion; stays hidden when there is none or the read fails. Not filled on a timed attempt.
  const KIND = Object.freeze({
    exam_update: { label: "Exam update", cls: "text-bg-warning" }, course: { label: "Course", cls: "text-bg-primary" },
    mock_test: { label: "Mock test", cls: "text-bg-info" }, result: { label: "Result", cls: "text-bg-success" },
    important: { label: "Important", cls: "text-bg-danger" }, general: { label: "Update", cls: "text-bg-secondary" },
  });
  // Only a site path ("/x", never "//host") or an https URL becomes a link (the server enforces the same rule).
  function safeLink(href, text, cls = "") {
    const ok = /^\/(?![/\\])/.test(href) || /^https:\/\/[^\s/]/.test(href);
    if (!ok) return make("span", cls, text);
    const a = make("a", cls, text);
    a.href = href;
    if (href.startsWith("https://")) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
    return a;
  }
  // ---- D79-3 latest-notification popup: the highest-priority active announcement once, in a centred dialog, until the
  // visitor closes it. The dismissal is kept on this device per announcement version. The public feed carries no
  // updated_at (migration 0015), so the version is a hash of every field it does return: an owner edit or a new
  // announcement shows the popup again; unpublishing and republishing it unchanged does not.
  const POPUP_KEY = "psu.announcement.dismissed";
  const POPUP_SKIP = new Set(["admin", "mock-attempt", "reader", "practice"]);   // the owner's tool, timed or focused work
  function announcementKey(a) {
    const text = [a.title, a.shortMessage, a.kind, a.linkUrl, a.priority, a.startsAt, a.expiresAt].map((v) => (v == null ? "" : String(v))).join("\u241f");
    let h = 0x811c9dc5;   // FNV-1a, 32-bit
    for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return `${a.id}:${(h >>> 0).toString(16)}`;
  }
  function dismissedKeys() {
    try { const list = JSON.parse(stored("localStorage", POPUP_KEY) || "[]"); return Array.isArray(list) ? list : []; } catch { return []; }
  }
  let popupShown = false;
  function announcementPopup(items) {
    if (popupShown || !Array.isArray(items) || POPUP_SKIP.has(document.body.dataset.page)) return;
    const dismissed = new Set(dismissedKeys());
    const a = items.find((x) => x && x.id && !dismissed.has(announcementKey(x)));
    if (!a || typeof HTMLDialogElement !== "function") return;
    popupShown = true;
    const kind = KIND[a.kind] || KIND.general;
    const dialog = make("dialog", "announce-popup");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "announce-popup-title");
    dialog.setAttribute("aria-describedby", "announce-popup-msg");
    const title = make("h2", "h5 announce-popup-title", a.title);
    title.id = "announce-popup-title";
    const msg = make("p", "announce-popup-msg", a.shortMessage);
    msg.id = "announce-popup-msg";
    const actions = make("div", "announce-popup-actions");
    if (a.linkUrl) actions.append(safeLink(a.linkUrl, "Read more", "btn btn-primary btn-sm"));
    const close = make("button", "btn btn-outline-secondary btn-sm", "Close");
    close.type = "button";
    close.autofocus = true;
    actions.append(close);
    dialog.append(make("span", `badge ${kind.cls} mb-2`, kind.label), title, msg, actions);
    const before = document.activeElement;
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (e) => {   // the backdrop: a click outside the box (its own padding is the dialog too)
      const r = dialog.getBoundingClientRect();
      if (e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) dialog.close();
    });
    dialog.addEventListener("close", () => {
      store("localStorage", POPUP_KEY, JSON.stringify([announcementKey(a), ...dismissedKeys()].slice(0, 20)));
      dialog.remove();
      if (before && before !== document.body && before.isConnected) before.focus({ preventScroll: true });
    });
    document.body.append(dialog);
    dialog.showModal();
  }
  function announcementBar(items) {
    announcementPopup(items);
    const strip = document.getElementById("announce-strip");
    if (!strip || strip.dataset.drawn || !Array.isArray(items) || !items.length) return;
    strip.dataset.drawn = "1";
    const slot = strip.querySelector("[data-slot]");
    const draw = (a) => {
      const kind = KIND[a.kind] || KIND.general;
      slot.replaceChildren(make("span", `badge ${kind.cls} me-2`, kind.label),
        a.linkUrl ? safeLink(a.linkUrl, a.title, "announce-title") : make("span", "announce-title", a.title),
        make("span", "announce-msg ms-2", a.shortMessage));
      slot.dataset.announcementId = a.id;
    };
    let i = 0;
    draw(items[0]);
    strip.hidden = false;
    if (items.length < 2 || prefersReducedMotion()) return;
    let paused = false;
    for (const ev of ["mouseenter", "focusin"]) strip.addEventListener(ev, () => { paused = true; });
    for (const ev of ["mouseleave", "focusout"]) strip.addEventListener(ev, () => { paused = false; });
    setInterval(() => {
      if (paused) return;
      i = (i + 1) % items.length;
      draw(items[i]);
    }, 6000);
  }
  function loadAnnouncements() {
    const page = document.body.dataset.page;
    if (page === "home" || page === "mock-attempt" || !document.getElementById("announce-strip")) return;
    fetch("/api/announcements", { credentials: "same-origin", cache: "no-store" })   // D76-3: always the latest
      .then((r) => (r.ok ? r.json() : null)).then((d) => announcementBar(d && d.announcements))   // { announcements: [...] }
      .catch(() => { /* no bar: the page works as before */ });
  }

  window.PSUUX = { announce, swr, listFilter, enhanceReading, readingMinutes, matches, rememberRecent, recentItems, recentEnabled: RECENTLY_VIEWED_ENABLED,
    announcementKinds: KIND, safeLink, announcementBar, announcementKey };

  function ready() {
    themeToggle();
    backToTop();
    enhanceReading(document.querySelector("article.legal"));
    loadAnnouncements();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready);
  else ready();
})();
