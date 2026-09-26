// Finance PSU — browser auth client for the static site (REQ-ACC-01..04, D19, D20, D31).
// Vanilla JS, no framework (REQ-WEB-06). All auth calls go to the same-origin
// proxy /api/auth/* (D31.1); the browser never talks to Neon Auth directly and
// never holds a database or SMTP secret. Browser-side checks here are UX only:
// authorization is enforced server-side (RLS + nonce, D31.2).
(function () {
  "use strict";
  const NONCE_KEY = "psu.session"; // localStorage: shared by every tab of this login
  const origin = window.location.origin;

  async function authApi(path, { method = "POST", body } = {}) {
    const res = await fetch(`/api/auth/${path}`, {
      method,
      credentials: "same-origin",
      headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    return { ok: res.ok, status: res.status, data, headers: res.headers };
  }

  function errorCode(r) {
    return (r.data && (r.data.code || r.data.error)) || `HTTP_${r.status}`;
  }

  async function claimSession() {
    const res = await fetch("/api/session/claim", {
      method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "{}",
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.nonce) {
      localStorage.setItem(NONCE_KEY, data.nonce);
      return { ok: true };
    }
    return { ok: false, error: data.error || `HTTP_${res.status}` };
  }

  function toSessionConflict() {
    localStorage.removeItem(NONCE_KEY);
    window.location.replace("/accounts/login/?error=session_conflict"); // D17 route
  }

  const PSU = {
    signUp: ({ username, email, password }) =>
      authApi("sign-up/email", {
        body: { email, password, name: username, callbackURL: `${origin}/accounts/verify-email/` },
      }),

    resendVerification: (email) =>
      authApi("send-verification-email", { body: { email, callbackURL: `${origin}/accounts/verify-email/` } }),

    async signIn({ email, password }) {
      const r = await authApi("sign-in/email", { body: { email, password } });
      if (!r.ok) return { ok: false, error: errorCode(r) };
      return claimSession();
    },

    async signInWithGoogle() {
      const r = await authApi("sign-in/social", {
        body: {
          provider: "google",
          callbackURL: `${origin}/accounts/google/done/`,
          errorCallbackURL: `${origin}/accounts/login/?error=google`,
        },
      });
      if (r.ok && r.data && r.data.url) {
        window.location.assign(r.data.url);
        return { ok: true };
      }
      return { ok: false, error: errorCode(r) };
    },

    // Google returns to our origin with ?neon_auth_session_verifier=…; exchanging it
    // through the proxy sets the first-party session cookie (SDK OAuth flow).
    async completeGoogle() {
      const verifier = new URLSearchParams(window.location.search).get("neon_auth_session_verifier");
      if (!verifier) return { ok: false, error: "missing_verifier" };
      const r = await authApi(`get-session?neon_auth_session_verifier=${encodeURIComponent(verifier)}`, { method: "GET" });
      history.replaceState(null, "", window.location.pathname);
      if (!r.ok || !r.data || !r.data.session) return { ok: false, error: errorCode(r) };
      return claimSession();
    },

    requestPasswordReset: (email) =>
      authApi("request-password-reset", { body: { email, redirectTo: `${origin}/accounts/password/reset/key/` } }),

    resetPassword: (token, newPassword) => authApi("reset-password", { body: { token, newPassword } }),

    async signOut() {
      localStorage.removeItem(NONCE_KEY);
      await authApi("sign-out", { body: {} });
    },

    // Protected read through the Neon Data API (ordinary read, never via a Worker: D18.2).
    async rpc(name, args = {}) {
      const nonce = localStorage.getItem(NONCE_KEY);
      if (!nonce) return toSessionConflictOrLogin();
      const tok = await authApi("token", { method: "GET" });
      if (!tok.ok || !tok.data || !tok.data.token) return toSessionConflictOrLogin();
      const res = await fetch(`${window.PSU_CONFIG.dataApiUrl}/rpc/${name}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${tok.data.token}`,
          "x-psu-session": nonce,
          "content-type": "application/json",
        },
        body: JSON.stringify(args),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok && data && data.code === "PSU01") return toSessionConflict();
      if (!res.ok) throw new Error((data && data.message) || `HTTP_${res.status}`);
      return data;
    },
  };

  function toSessionConflictOrLogin() {
    localStorage.removeItem(NONCE_KEY);
    window.location.replace("/accounts/login/");
    return null;
  }

  window.PSU = PSU;
})();
