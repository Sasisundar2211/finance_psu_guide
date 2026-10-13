// Finance PSU Help chat launcher (DECISIONS.md D40). First-party code only: the third-party chat widget never runs on
// this origin. It runs on the separate help site (PSU_CONFIG.helpOrigin), which this page frames ONLY after the visitor
// presses "Help" — until then nothing is sent to the help site or the chat provider. The frame is cross-origin, so it
// cannot read this site's cookies, storage, session or page content; no referrer is sent (the page URL stays here).
//  * Inert unless helpOrigin is configured (production until D40 is approved and the privacy wording is live).
//  * Not shown on the owner CMS or during a timed mock attempt.
(() => {
  const origin = (window.PSU_CONFIG || {}).helpOrigin;
  if (typeof origin !== "string" || !/^https:\/\/[a-z0-9.-]+$/.test(origin)) return;
  if (/^\/(admin|mock-tests\/attempt)\//.test(window.location.pathname)) return;

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };

  const launcher = el("button", "help-launcher", "Help");
  launcher.type = "button";
  launcher.setAttribute("aria-haspopup", "dialog");
  launcher.setAttribute("aria-expanded", "false");
  launcher.setAttribute("aria-controls", "help-panel");
  launcher.setAttribute("aria-label", "Open Finance PSU Help chat");

  let panel = null;
  const close = () => {
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    launcher.hidden = false;
    launcher.setAttribute("aria-expanded", "false");
    launcher.focus();
  };

  const open = () => {
    if (!panel) {
      panel = el("section", "help-panel");
      panel.id = "help-panel";
      panel.setAttribute("role", "dialog");
      panel.setAttribute("aria-label", "Finance PSU Help chat");
      const head = el("div", "help-panel__head");
      head.append(el("h2", "help-panel__title", "Finance PSU Help"));
      const x = el("button", "help-panel__close", "Close");
      x.type = "button";
      x.setAttribute("aria-label", "Close help chat");
      x.addEventListener("click", close);
      head.append(x);
      const frame = el("iframe", "help-panel__frame");
      frame.title = "Finance PSU Help chat";
      frame.src = `${origin}/`;
      frame.referrerPolicy = "no-referrer";
      frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-popups");
      frame.allow = "clipboard-write";
      frame.loading = "eager";
      panel.append(head, frame);
      panel.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
      document.body.append(panel);
    }
    panel.hidden = false;
    launcher.hidden = true;
    launcher.setAttribute("aria-expanded", "true");
    panel.querySelector(".help-panel__close").focus();
  };

  launcher.addEventListener("click", open);
  document.body.append(launcher);

  // Never cover (or hide under) the opt-in analytics controls: the launcher and the panel sit above the banner while it
  // is shown (its height varies with the screen width) via --help-banner, and return to the corner once it is hidden.
  const banner = document.querySelector("[data-analytics-banner]");
  if (banner && "ResizeObserver" in window) {
    new ResizeObserver(() => {
      const h = banner.hidden ? 0 : Math.ceil(banner.getBoundingClientRect().height);
      document.documentElement.style.setProperty("--help-banner", `${h}px`);
    }).observe(banner);
  }
})();
