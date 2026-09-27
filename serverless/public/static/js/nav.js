// Shared header/footer: show the signed-in or signed-out links. UX only — this reads
// the local session marker set by psu-auth.js; every protected read is still
// authorized by the database (RLS + x-psu-session nonce, D31.2).
(function () {
  "use strict";
  let signedIn = false;
  try { signedIn = Boolean(localStorage.getItem("psu.session")); } catch { /* storage blocked: signed out */ }
  for (const el of document.querySelectorAll("[data-auth]")) {
    el.hidden = (el.dataset.auth === "in") !== signedIn;
  }
  const out = document.getElementById("nav-signout");
  if (out) {
    out.addEventListener("click", async () => {
      out.disabled = true;
      try { await window.PSU.signOut(); } catch { /* local state is already cleared */ }
      window.location.assign("/accounts/login/");
    });
  }
})();
