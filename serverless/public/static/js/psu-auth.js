// Finance PSU — browser auth client for the static site (REQ-ACC-01..04, D19, D20, D31).
// Vanilla JS, no framework (REQ-WEB-06). All auth calls go to the same-origin
// proxy /api/auth/* (D31.1); the browser never talks to Neon Auth directly and
// never holds a database or SMTP secret. Browser-side checks here are UX only:
// authorization is enforced server-side (RLS + nonce, D31.2).
(function () {
  "use strict";
  const NONCE_KEY = "psu.session"; // localStorage: shared by every tab of this login
  // Data API JWT cache (sessionStorage, per tab), bound to the current nonce. It
  // saves one /api/auth/token Worker request per protected page view. It exposes
  // nothing new: same-origin script can already obtain the JWT from /api/auth/token.
  const JWT_KEY = "psu.jwt";
  const JWT_SKEW_SECONDS = 30;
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
      clearJwt();
      if (data.token) cacheJwt(data.token, data.nonce);
      return { ok: true };
    }
    return { ok: false, error: data.error || `HTTP_${res.status}` };
  }

  function jwtExp(token) {
    try {
      const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      return Number(JSON.parse(atob(b64)).exp) || 0;
    } catch {
      return 0;
    }
  }

  function cacheJwt(token, nonce) {
    const exp = jwtExp(token);
    if (exp) sessionStorage.setItem(JWT_KEY, JSON.stringify({ token, exp, nonce }));
  }

  function clearJwt() {
    sessionStorage.removeItem(JWT_KEY);
  }

  // A cached JWT is used only for the same nonce and while not about to expire.
  async function currentJwt(nonce) {
    try {
      const c = JSON.parse(sessionStorage.getItem(JWT_KEY) || "null");
      if (c && c.nonce === nonce && c.exp - JWT_SKEW_SECONDS > Date.now() / 1000) return c.token;
    } catch { /* corrupt cache: refetch */ }
    const tok = await authApi("token", { method: "GET" });
    if (!tok.ok || !tok.data || !tok.data.token) return null;
    cacheJwt(tok.data.token, nonce);
    return tok.data.token;
  }

  function toSessionConflict() {
    localStorage.removeItem(NONCE_KEY);
    clearJwt();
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
      clearJwt();
      await authApi("sign-out", { body: {} });
    },

    // Protected read through the Neon Data API (ordinary read, never via a Worker: D18.2).
    async rpc(name, args = {}) {
      const nonce = localStorage.getItem(NONCE_KEY);
      if (!nonce) return toSessionConflictOrLogin();
      const call = async (token) => fetch(`${window.PSU_CONFIG.dataApiUrl}/rpc/${name}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "x-psu-session": nonce, "content-type": "application/json" },
        body: JSON.stringify(args),
      });
      let token = await currentJwt(nonce);
      if (!token) return toSessionConflictOrLogin();
      let res = await call(token);
      if (res.status === 401) { // cached JWT rejected (expired early, key rotation): refetch once
        clearJwt();
        token = await currentJwt(nonce);
        if (!token) return toSessionConflictOrLogin();
        res = await call(token);
      }
      const data = await res.json().catch(() => null);
      if (!res.ok && data && data.code === "PSU01") return toSessionConflict();
      if (!res.ok) throw new Error((data && data.message) || `HTTP_${res.status}`);
      return data;
    },
  };

  function toSessionConflictOrLogin() {
    localStorage.removeItem(NONCE_KEY);
    clearJwt();
    window.location.replace("/accounts/login/");
    return null;
  }

  window.PSU = PSU;
})();
