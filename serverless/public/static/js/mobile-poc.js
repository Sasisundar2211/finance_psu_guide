// D62 development preview: "Continue with your mobile number" through /api/auth0/* (Auth0 creates and checks the code;
// the site keeps the session). Stores the session nonce under the same key as every other login, so the existing pages
// see a signed-in student. Never stores or logs the number or the code.
(function () {
  "use strict";
  const NONCE_KEY = "psu.session"; // as psu-auth.js
  const RESEND_SECONDS = 60;
  const $ = (s) => document.querySelector(s);
  const msg = $("#message");
  let phone = null;
  let timer = null;

  function show(kind, text) {
    msg.className = `alert alert-${kind}`;
    msg.textContent = text;
    msg.hidden = false;
  }
  const hide = () => { msg.hidden = true; };
  function fieldError(input, errorEl, text) {
    errorEl.textContent = text || "";
    input.classList.toggle("is-invalid", Boolean(text));
    input.setAttribute("aria-invalid", text ? "true" : "false");
    if (text) input.focus();
  }
  function busy(button, on, label) {
    button.disabled = on;
    if (label) button.textContent = label;
    button.setAttribute("aria-busy", on ? "true" : "false");
  }
  function toE164(raw) {
    const d = String(raw || "").replace(/[\s()-]/g, "");
    if (/^0?[6-9]\d{9}$/.test(d)) return `+91${d.slice(-10)}`;
    if (/^\+?91[6-9]\d{9}$/.test(d)) return `+${d.replace(/^\+/, "")}`;
    return null;
  }
  const masked = (p) => `+91 ••••• ${p.slice(-5)}`;

  async function api(path, body) {
    const res = await fetch(`/api/auth0/${path}`, {
      method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}),
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, retryAfter: Number(res.headers.get("retry-after")) || 0 };
  }

  function countdown(seconds) {
    const resend = $("#resend");
    clearInterval(timer);
    let left = Math.max(1, Math.ceil(seconds));
    const tick = () => {
      if (left <= 0) { clearInterval(timer); resend.disabled = false; resend.textContent = "Resend code"; return; }
      resend.disabled = true;
      resend.textContent = `Resend code in ${left} s`;
      left -= 1;
    };
    tick();
    timer = setInterval(tick, 1000);
  }

  function explain(r) {
    if (r.status === 429) {
      const mins = Math.max(1, Math.ceil(r.retryAfter / 60));
      return ["warning", `Too many codes requested. Please try again in about ${mins} minute${mins === 1 ? "" : "s"}.`];
    }
    if (r.status === 404) return ["warning", "Mobile sign-in is not enabled on this site."];
    if (r.status === 409) return ["danger", "This sign-in matches another account. Please log in the way you used before, or contact support."];
    if (r.status >= 500) return ["danger", "We could not reach the sign-in service. Please try again in a moment."];
    return ["danger", "Something went wrong. Please try again."];
  }

  async function sendCode(button) {
    hide();
    busy(button, true, "Sending…");
    const r = await api("phone/start", { phoneNumber: phone }).catch(() => ({ status: 503 }));
    busy(button, false, button.id === "send" ? "Send code" : "Resend code");
    if (r.status === 400) { fieldError($("#mobile"), $("#mobile-error"), "Enter a valid 10-digit Indian mobile number."); return false; }
    if (r.status !== 200) {
      show(...explain(r));
      if (r.status === 429) countdown(r.retryAfter);
      return false;
    }
    $("#mobile-form").hidden = true;
    $("#code-form").hidden = false;
    $("#sent-to").textContent = `We sent a 6-digit code to ${masked(phone)}. It expires in a few minutes.`;
    $("#code").value = "";
    $("#code").focus();
    countdown(RESEND_SECONDS);
    return true;
  }

  function signedIn(nonce) {
    try { localStorage.setItem(NONCE_KEY, nonce); } catch { /* private mode: this tab only */ }
    $("#signed-out").hidden = true;
    $("#signed-in").hidden = false;
    show("success", "You are signed in.");
    $("#signed-in a").focus();
  }

  $("#mobile-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("#mobile");
    phone = toE164(input.value);
    if (!phone) return fieldError(input, $("#mobile-error"), "Enter a valid 10-digit Indian mobile number.");
    fieldError(input, $("#mobile-error"), "");
    await sendCode($("#send"));
  });

  $("#code-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("#code");
    const code = input.value.trim();
    if (!/^\d{6}$/.test(code)) return fieldError(input, $("#code-error"), "Enter the 6-digit code from the SMS.");
    fieldError(input, $("#code-error"), "");
    hide();
    const button = $("#verify");
    busy(button, true, "Verifying…");
    const r = await api("phone/verify", { phoneNumber: phone, code }).catch(() => ({ status: 503 }));
    busy(button, false, "Verify and continue");
    if (r.status === 200 && r.data.nonce) return signedIn(r.data.nonce);
    if (r.status === 400 && r.data.code === "INVALID_OTP") {
      return fieldError(input, $("#code-error"), "That code is wrong or has expired. Check the SMS or request a new code.");
    }
    show(...explain(r));
  });

  $("#google").addEventListener("click", (e) => { busy(e.currentTarget, true, "Opening Google…"); window.location.assign("/api/auth0/google/start"); });
  $("#resend").addEventListener("click", (e) => sendCode(e.currentTarget));
  $("#change").addEventListener("click", () => {
    clearInterval(timer);
    $("#code-form").hidden = true;
    $("#mobile-form").hidden = false;
    hide();
    $("#mobile").focus();
  });
  $("#signout").addEventListener("click", async (e) => {
    busy(e.currentTarget, true, "Signing out…");
    await api("logout").catch(() => null);
    try { localStorage.removeItem(NONCE_KEY); } catch { /* nothing stored */ }
    window.location.assign("/accounts/mobile/");
  });

  // Back from Google: the session cookie is set; fetch this session's nonce.
  const q = new URLSearchParams(window.location.search);
  if (q.get("signed-in")) {
    history.replaceState(null, "", window.location.pathname);
    api("session").then((r) => (r.status === 200 && r.data.nonce ? signedIn(r.data.nonce) : show(...explain(r))));
  } else if (q.get("error")) {
    history.replaceState(null, "", window.location.pathname);
    show(...explain({ status: q.get("error") === "conflict" ? 409 : 500 }));
  }
})();
