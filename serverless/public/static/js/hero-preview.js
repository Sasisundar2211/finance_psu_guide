// Interactive hero: lightweight, homepage-only progressive enhancement. No network, storage or protected data.
(function () {
  "use strict";
  if (typeof document === "undefined") return;
  const preview = document.getElementById("hero-feature-preview");
  if (!preview) return;
  const hero = preview.closest(".home-hero");

  const triggers = [...document.querySelectorAll(".home-hero-feature[data-preview]")];
  const panels = [...preview.querySelectorAll("[data-hero-panel]")];
  const close = preview.querySelector(".hero-preview-close");
  if (triggers.length !== 4 || panels.length !== 4 || !close) return;

  let currentTrigger = null;
  const prefersLessMotion = () => {
    try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; }
    catch { return false; }
  };

  function hide(restoreFocus) {
    preview.hidden = true;
    if (hero) hero.classList.remove("is-preview-open");
    for (const trigger of triggers) {
      trigger.setAttribute("aria-expanded", "false");
      trigger.classList.remove("is-active");
    }
    if (restoreFocus && currentTrigger) currentTrigger.focus({ preventScroll: true });
    currentTrigger = null;
  }

  function show(key, trigger) {
    if (!preview.hidden && currentTrigger === trigger) {
      hide(true);
      return;
    }
    const panel = panels.find((item) => item.dataset.heroPanel === key);
    if (!panel) return;
    for (const item of panels) item.hidden = item !== panel;
    for (const item of triggers) {
      const active = item === trigger;
      item.setAttribute("aria-expanded", String(active));
      item.classList.toggle("is-active", active);
    }
    currentTrigger = trigger;
    preview.hidden = false;
    if (hero) hero.classList.add("is-preview-open");
    // Focus lands on the open panel: a region named by its own heading, so it is the only landmark with that name.
    panel.focus({ preventScroll: true });
    // On narrow screens the preview follows the features in document order.
    if (window.matchMedia && window.matchMedia("(max-width: 1199px)").matches) {
      preview.scrollIntoView({ block: "nearest", behavior: prefersLessMotion() ? "auto" : "smooth" });
    }
  }

  for (const trigger of triggers) {
    trigger.addEventListener("click", () => show(trigger.dataset.preview, trigger));
  }
  close.addEventListener("click", () => hide(true));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !preview.hidden) {
      event.preventDefault();
      hide(true);
    }
  });

})();
