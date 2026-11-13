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
  // Owner marker (RC5, UX only): the nonce of the session for which the owner API answered 200. It only routes
  // after sign-in and shows the Admin link; every /api/admin/* request is still authorised by the server.
  const OWNER_KEY = "psu.owner";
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
    const r = { ok: res.ok, status: res.status, data, headers: res.headers };
    if (res.status === 429) r.retryAfter = retryAfterSeconds(res.headers);
    return r;
  }

  // Seconds to wait after a 429. The proxy relays Neon's hints only as whole seconds 0..3600;
  // D32's own 429 carries the exact wait, up to a day for the e-mail caps (A3). A
  // Cloudflare-generated 429 may carry no header, hence the 10 s default (the Free
  // rule's mitigation timeout).
  const DEFAULT_RETRY_SECONDS = 10;
  const MAX_RETRY_SECONDS = 86400;
  function retryAfterSeconds(headers) {
    for (const h of ["retry-after", "x-retry-after"]) {
      const v = String((headers && headers.get(h)) || "").trim();
      if (/^\d{1,5}$/.test(v) && Number(v) <= MAX_RETRY_SECONDS) return Math.max(1, Number(v));
    }
    return DEFAULT_RETRY_SECONDS;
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

  // Errors the page shows as messages. kind: "network" (request never answered) or
  // "server" (answered with a failure). Neither is ever treated as displacement.
  function serviceError(kind, detail) {
    return Object.assign(new Error(detail || kind), { kind });
  }

  // A cached JWT is used only for the same nonce and while not about to expire.
  // Returns null only when Neon Auth says this browser has no live login session (401/403).
  async function currentJwt(nonce) {
    try {
      const c = JSON.parse(sessionStorage.getItem(JWT_KEY) || "null");
      if (c && c.nonce === nonce && c.exp - JWT_SKEW_SECONDS > Date.now() / 1000) return c.token;
    } catch { /* corrupt cache: refetch */ }
    let tok;
    try {
      tok = await authApi("token", { method: "GET" });
    } catch {
      throw serviceError("network");
    }
    if (tok.status === 401 || tok.status === 403) return null;
    if (!tok.ok || !tok.data || !tok.data.token) throw serviceError("server", `HTTP_${tok.status}`);
    cacheJwt(tok.data.token, nonce);
    return tok.data.token;
  }

  // D50-6: an owner's unsaved form drafts (sessionStorage, this tab only) never outlive the login.
  function clearDrafts() {
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
        const key = sessionStorage.key(i);
        if (key && key.startsWith("psu.draft.")) sessionStorage.removeItem(key);
      }
    } catch { /* storage blocked: nothing was stored */ }
  }

  function toSessionConflict() {
    localStorage.removeItem(NONCE_KEY);
    localStorage.removeItem(OWNER_KEY);
    clearJwt();
    clearDrafts();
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
      if (!r.ok) return { ok: false, error: errorCode(r), status: r.status, retryAfter: r.retryAfter };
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

    // D35 phone OTP (Neon Auth Phone Number plugin; Neon creates and checks every code). Send: counted
    // per number by the proxy (429 + Retry-After). Sign-in ends in the same session claim as a password.
    sendPhoneOtp: (phoneNumber) => authApi("phone-number/send-otp", { body: { phoneNumber } }),

    async signInWithPhone({ phoneNumber, code }) {
      const r = await authApi("phone-number/verify", { body: { phoneNumber, code } });
      if (!r.ok) return { ok: false, error: errorCode(r), status: r.status, retryAfter: r.retryAfter };
      return claimSession();
    },

    // Signed-in student: link (and verify) this number to the current account.
    linkPhone: ({ phoneNumber, code }) => authApi("phone-number/verify", { body: { phoneNumber, code, updatePhoneNumber: true } }),

    requestPasswordReset: (email) =>
      authApi("request-password-reset", { body: { email, redirectTo: `${origin}/accounts/password/reset/key/` } }),

    resetPassword: (token, newPassword) => authApi("reset-password", { body: { token, newPassword } }),

    async signOut() {
      localStorage.removeItem(NONCE_KEY);
      localStorage.removeItem(OWNER_KEY);
      clearJwt();
      clearDrafts();
      await authApi("sign-out", { body: {} });
    },

    // Is the CURRENT login an owner? Asked of the server: the owner API answers 200 only for an owner (403 for
    // anyone else, 401 without a login). Any other outcome means "not an owner"; it never leaves the page.
    async isOwner() {
      const nonce = localStorage.getItem(NONCE_KEY);
      let owner = false;
      if (nonce) {
        try {
          const res = await fetch("/api/admin/catalog", {
            headers: { "x-psu-session": nonce }, credentials: "same-origin", cache: "no-store",
          });
          owner = res.status === 200;
        } catch { /* network failure: treat as not an owner */ }
      }
      if (owner) localStorage.setItem(OWNER_KEY, nonce);
      else localStorage.removeItem(OWNER_KEY);
      return owner;
    },

    // Where a successful sign-in goes: the owner CMS for an owner; the profile form for a student who has not completed
    // it yet (D63: Google sign-up, and existing students with missing answers); the student dashboard otherwise.
    async homeAfterSignIn() {
      if (await PSU.isOwner()) return "/admin/";
      return (await PSU.profileRequired()) ? "/accounts/complete-profile/" : "/dashboard/";
    },

    // D63/D67: does the server say this student still has to complete the profile form (any answer, or only the PIN
    // added by 0029 — "pinCodeRequired" is separate so the D66 pages never loop on it)? Any failure answers "no", so a
    // missing or unreachable RPC never blocks sign-in or study access; the dashboard asks again.
    async profileRequired() {
      try {
        const p = await PSU.rpc("my_student_profile");
        return Boolean(p && (p.required || p.pinCodeRequired));
      } catch {
        return false;
      }
    },

    // Protected read through the Neon Data API (ordinary read, never via a Worker: D18.2).
    // Only the database's PSU01 confirms displacement (D20). A missing login session is
    // "session ended"; network and server failures throw a typed error and keep local state.
    // `keepalive` (D21): a mock-test checkpoint sent while the page is being hidden/unloaded.
    async rpc(name, args = {}, { keepalive = false } = {}) {
      const nonce = localStorage.getItem(NONCE_KEY);
      if (!nonce) return toLogin(null);
      const call = (token) => fetch(`${window.PSU_CONFIG.dataApiUrl}/rpc/${name}`, {
        method: "POST",
        keepalive,
        headers: { authorization: `Bearer ${token}`, "x-psu-session": nonce, "content-type": "application/json" },
        body: JSON.stringify(args),
      }).catch(() => { throw serviceError("network"); });
      let token = await currentJwt(nonce);
      if (!token) return toLogin("session_ended");
      let res = await call(token);
      if (res.status === 401) { // cached JWT rejected (expired early, key rotation): refetch once
        clearJwt();
        token = await currentJwt(nonce);
        if (!token) return toLogin("session_ended");
        res = await call(token);
      }
      const data = await res.json().catch(() => null);
      if (res.ok) return data;
      if (data && data.code === "PSU01") return toSessionConflict();
      if (data && data.code === "28000") return toLogin("session_ended");
      // The database's own code (e.g. 42501 not entitled, PSU04 not found, PSU09 ATTEMPT_LIMIT)
      // lets the page say what happened; it never changes the session handling above.
      throw Object.assign(serviceError("server", `HTTP_${res.status}`),
        { code: data && data.code, reason: data && data.message, status: res.status });
    },

    // Same-origin call to a secret-bearing Worker route (/api/admin/*, /api/assets/*).
    // The first-party Neon Auth cookie proves the login (the Worker asks Neon Auth);
    // the nonce proves it is the CURRENT session. Returns the Response for the caller
    // to read, except when the login is gone: then the page leaves, as rpc() does.
    async apiFetch(url, init = {}) {
      const nonce = localStorage.getItem(NONCE_KEY);
      if (!nonce) return toLogin(null);
      const headers = new Headers(init.headers || {});
      headers.set("x-psu-session", nonce);
      let res;
      try {
        res = await fetch(url, { ...init, headers, credentials: "same-origin", cache: "no-store" });
      } catch {
        throw serviceError("network");
      }
      if (res.status === 401) return toLogin("session_ended");
      if (res.status === 409) {
        const data = await res.clone().json().catch(() => null);
        if (data && data.error === "SESSION_CONFLICT") {
          toSessionConflict();
          return null;
        }
      }
      return res;
    },
  };

  // Leave a page whose login is gone. `reason` is shown by the login page; null = plain login.
  function toLogin(reason) {
    localStorage.removeItem(NONCE_KEY);
    localStorage.removeItem(OWNER_KEY);
    clearJwt();
    clearDrafts();
    window.location.replace(reason ? `/accounts/login/?error=${reason}` : "/accounts/login/");
    return null;
  }

  window.PSU = PSU;
})();
