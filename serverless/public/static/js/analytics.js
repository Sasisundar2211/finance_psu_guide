// First-party, OPT-IN usage analytics (REQ-ANALYTICS-01, DECISIONS.md D38).
//  * Does nothing at all unless PSU_CONFIG.analyticsCollection is true (D38-3: off until the client-approved
//    privacy wording is live). Then a small non-blocking banner asks once: "Accept analytics" /
//    "Continue without analytics". Nothing is sent before "Accept"; the choice can be changed via
//    "Analytics preferences" in the footer. Login, study, purchases and content never depend on it (D38-2).
//  * Sent: allow-listed events (page_view, course_view, blog_view, resource_open, practice_start), the page path
//    (no query except a blog slug), device class from the viewport width, a referrer CATEGORY and signed-in yes/no
//    (D38-4). A random session id kept in this browser (rotated every 30 days) lets the server count visits; the
//    server stores only its SHA-256 (D38-5). No fingerprinting, no third parties.
//  * Batched: events are queued and sent in one small beacon (fetch keepalive) per page / on leaving (D38-6).
(function () {
  "use strict";
  const cfg = window.PSU_CONFIG || {};
  const enabled = cfg.analyticsCollection === true;
  const CONSENT = "psu.analytics.consent";      // "granted" | "denied"
  const SID = "psu.analytics.sid";              // {"id": uuid, "created": ms}
  const ACTIVE = "psu.analytics.active";        // last day (YYYY-MM-DD) this account was marked active
  const ROTATE_MS = 30 * 86_400_000;
  const PATH = /^\/[a-z0-9/_.-]{0,100}(\?slug=[a-z0-9-]{1,80})?$/;
  const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const EVENTS = ["page_view", "course_view", "blog_view", "resource_open", "practice_start"];
  const queue = [];
  let timer = null;
  let banner = null;

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage blocked: nothing persists */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* storage blocked */ } },
  };
  const consent = () => store.get(CONSENT);
  const nonce = () => store.get("psu.session");

  function device() {
    const w = window.innerWidth || 1024;
    return w < 768 ? "mobile" : w < 1024 ? "tablet" : "desktop";
  }
  function referrer() {
    if (!document.referrer) return "direct";
    let host;
    try { host = new URL(document.referrer).hostname.toLowerCase(); } catch { return "other"; }
    if (host === location.hostname) return "internal";
    if (/(^|\.)(google|bing|duckduckgo|yahoo|yandex|ecosia|baidu)\./.test(host)) return "search";
    if (/(^|\.)(facebook|instagram|linkedin|whatsapp|youtube|telegram|reddit|pinterest|quora|twitter|x|t)\.(com|co|me|org)$/.test(host)
        || host === "wa.me" || host === "t.me" || host === "youtu.be") return "social";
    return "other";
  }
  function pagePath() {
    let p = location.pathname.toLowerCase();
    if (p === "/blog/post/") {
      const slug = new URLSearchParams(location.search).get("slug") || "";
      if (/^[a-z0-9-]{1,80}$/.test(slug)) p = `${p}?slug=${slug}`;
    }
    return PATH.test(p) ? p : "/";
  }
  function sessionId() {
    let s = null;
    try { s = JSON.parse(store.get(SID) || "null"); } catch { s = null; }
    if (!s || typeof s.id !== "string" || !Number.isFinite(s.created) || Date.now() - s.created > ROTATE_MS) {
      s = { id: crypto.randomUUID(), created: Date.now() };
      store.set(SID, JSON.stringify(s));
    }
    return s.id;
  }

  function flush() {
    clearTimeout(timer);
    timer = null;
    if (!enabled || consent() !== "granted" || !queue.length) return;
    const events = queue.splice(0, 20);
    const today = new Date().toISOString().slice(0, 10);
    const session = nonce();
    const markActive = Boolean(session) && store.get(ACTIVE) !== today;
    const body = { sid: sessionId(), events, dev: device(), ref: referrer(), auth: Boolean(session) };
    if (markActive) body.active = true;
    const headers = { "content-type": "application/json" };
    if (session) headers["x-psu-session"] = session;
    fetch("/api/analytics/collect", { method: "POST", keepalive: true, credentials: "same-origin", headers,
      body: JSON.stringify(body) })
      .then((res) => { if (markActive && res.status === 202) store.set(ACTIVE, today); })
      .catch(() => { /* analytics never disturbs the page */ });
    if (queue.length) flush();
  }

  function track(type, id) {
    if (!enabled || consent() !== "granted" || !EVENTS.includes(type)) return;
    if (id !== undefined && id !== null && !ID.test(String(id))) return;
    queue.push(id ? { t: type, p: pagePath(), id: String(id) } : { t: type, p: pagePath() });
    if (!timer) timer = setTimeout(flush, 1500);
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function hideBanner() { if (banner) banner.hidden = true; }
  function showBanner() {
    if (!banner) {
      banner = el("aside", "analytics-banner position-fixed bottom-0 start-0 end-0 bg-white border-top shadow-sm p-3");
      banner.setAttribute("aria-label", "Analytics preference");
      banner.dataset.analyticsBanner = "";
      const wrap = el("div", "container d-flex flex-column flex-md-row gap-2 align-items-md-center");
      const text = el("p", "mb-0 small flex-grow-1",
        "May we use first-party usage analytics (no advertising, no fingerprinting) to understand how the site is used? It is optional and does not affect your access. ");
      const more = el("a", "", "Privacy Policy");
      more.href = "/privacy-policy/";
      text.append(more);
      const accept = el("button", "btn btn-primary btn-sm", "Accept analytics");
      accept.type = "button";
      accept.dataset.analyticsAccept = "";
      const decline = el("button", "btn btn-outline-secondary btn-sm", "Continue without analytics");
      decline.type = "button";
      decline.dataset.analyticsDecline = "";
      accept.addEventListener("click", () => setConsent("granted"));
      decline.addEventListener("click", () => setConsent("denied"));
      const bar = el("div", "d-flex gap-2 flex-wrap");
      bar.append(accept, decline);
      wrap.append(text, bar);
      banner.append(wrap);
      document.body.append(banner);
    }
    banner.hidden = false;
  }

  function setConsent(value) {
    const was = consent();
    store.set(CONSENT, value === "granted" ? "granted" : "denied");
    hideBanner();
    if (value !== "granted") {             // withdrawn: forget the identifier and anything queued
      queue.length = 0;
      store.del(SID);
      store.del(ACTIVE);
    } else if (was !== "granted") {
      track("page_view");
    }
  }

  function start() {
    if (!enabled) return;
    for (const li of document.querySelectorAll("[data-analytics-prefs]")) {
      li.hidden = false;
      li.querySelector("a")?.addEventListener("click", (e) => { e.preventDefault(); showBanner(); });
    }
    const c = consent();
    if (c !== "granted" && c !== "denied") showBanner();
    else if (c === "granted") track("page_view");
    addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
  }

  window.PSUAnalytics = Object.freeze({ track, setConsent, consent, enabled });
  start();
})();
