// Regression tests for public/static/js/pages.js form handling (Phase 9B manual-test defects).
// A minimal DOM shim runs the real pages.js; FormData follows the HTML rule that
// DISABLED controls are excluded (this is what hid the E6 defect from API-level tests).
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";

const src = readFileSync(new URL("../public/static/js/pages.js", import.meta.url), "utf8");

function input(name, value) {
  return { name, value, disabled: false, tagName: "INPUT" };
}

function load(page, forms, psu, search = "", extra = {}) {
  // The real PSU always has profileRequired (D63); unless a test says otherwise the student's profile is complete.
  if (psu && !psu.profileRequired) psu.profileRequired = async () => false;
  const made = [];
  const make = (tag) => {
    const n = { tag, children: [], dataset: {}, attrs: {}, className: "", textContent: "", href: "",
      append(...c) { n.children.push(...c); }, setAttribute(k, v) { n.attrs[k] = v; } };
    made.push(n);
    return n;
  };
  const els = {
    "#my-courses": make("div"),
    "#my-mocks": make("div"),
    "#model-sets": make("div"),
    "#exam-folders": make("div"),
    "#paper-folders": make("div"),
    "#page-title": { textContent: "Model Question Sets" },
    "#message": { className: "", textContent: "", hidden: true },
    // Like a real <button>: it has querySelectorAll (every Element does), with no descendants.
    "#resend": { hidden: true, disabled: false, tagName: "BUTTON", querySelectorAll: () => [] },
    "#google": { addEventListener() {} },
    "#who": { textContent: "" },
    "#email": { textContent: "" },
    "#welcome-name": { textContent: "" },
    "#content": { hidden: true },
    "#signout": { addEventListener() {} },
  };
  const handlers = {};
  els["#resend"].addEventListener = (type, fn) => { handlers["#resend"] = fn; };
  els["#google"].addEventListener = (type, fn) => { handlers["#google"] = fn; };
  for (const [sel, fields] of Object.entries(forms)) {
    const button = { disabled: false, tagName: "BUTTON" };
    els[sel] = {
      hidden: false, fields, button,
      addEventListener: (type, fn) => { handlers[sel] = fn; },
      querySelectorAll: () => [...fields, button],
    };
  }
  class FormData {
    constructor(form) { this.data = new Map(form.fields.filter((f) => !f.disabled).map((f) => [f.name, f.value])); }
    get(k) { return this.data.has(k) ? this.data.get(k) : null; }
  }
  const window = { location: { search, pathname: "/x", assign(u) { this.assigned = u; }, replace(u) { this.replaced = u; } }, PSU: psu };
  const ctx = {
    window, PSU: psu, FormData, URLSearchParams, history: { replaceState() {} },
    document: {
      body: { dataset: { page } }, querySelector: (s) => els[s], createElement: make,
      querySelectorAll: (s) => (s === "[data-toggle-password]" ? (extra.toggles || []) : []),
      getElementById: (id) => (extra.inputs || {})[id] || els[`#${id}`],
    },
    // Looked up at call time so vi.useFakeTimers() controls the page's countdown.
    setInterval: (...a) => setInterval(...a), clearInterval: (t) => clearInterval(t),
    ...extra,
  };
  vm.runInContext(src, vm.createContext(ctx));
  const submit = async (sel) => handlers[sel]({ preventDefault() {} });
  const click = async (sel) => handlers[sel]();
  return { els, submit, click, made, location: window.location };
}

// Client meeting request (C51): a Show/Hide control on every password field.
describe("password show/hide toggle", () => {
  // Like real elements: a <button> has .form (null outside a form) and attributes; an <input> has .type.
  function toggle(id, label, form) {
    const b = { dataset: { togglePassword: id }, textContent: "Show", attrs: { "aria-label": label }, form, listeners: {},
      getAttribute(k) { return this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = String(v); },
      addEventListener(t, fn) { this.listeners[t] = fn; } };
    return b;
  }
  const fakeForm = () => ({ listeners: [], addEventListener(t, fn) { if (t === "submit") this.listeners.push(fn); } });
  const setup = (page, buttons, inputs) => load(page, {}, {}, "", { toggles: buttons, inputs });

  it("shows, then hides, the password and keeps the accessible name in step", () => {
    const input = { type: "password" };
    const btn = toggle("password", "Show password", fakeForm());
    setup("x", [btn], { password: input });
    btn.listeners.click();
    expect([input.type, btn.textContent, btn.attrs["aria-label"]]).toEqual(["text", "Hide", "Hide password"]);
    btn.listeners.click();
    expect([input.type, btn.textContent, btn.attrs["aria-label"]]).toEqual(["password", "Show", "Show password"]);
  });

  it("submitting the form hides a shown password again", () => {
    const input = { type: "password" };
    const form = fakeForm();
    const btn = toggle("password1", "Show password (again)", form);
    setup("x", [btn], { password1: input });
    btn.listeners.click();
    form.listeners.forEach((fn) => fn());
    expect([input.type, btn.attrs["aria-label"]]).toEqual(["password", "Show password (again)"]);
  });

  it("each toggle controls only its own field", () => {
    const a = { type: "password" };
    const b = { type: "password" };
    const ta = toggle("password1", "Show password", fakeForm());
    const tb = toggle("password2", "Show password (again)", fakeForm());
    setup("x", [ta, tb], { password1: a, password2: b });
    tb.listeners.click();
    expect([a.type, b.type]).toEqual(["password", "text"]);
  });

  it("a toggle outside any form still works", () => {
    const input = { type: "password" };
    const btn = toggle("password", "Show password", null);
    setup("x", [btn], { password: input });
    btn.listeners.click();
    expect(input.type).toBe("text");
  });

  it("every password field on the account pages has a type=button toggle that names it", () => {
    for (const page of ["accounts/login", "accounts/signup", "accounts/password/reset/key"]) {
      const html = readFileSync(new URL(`../public/${page}/index.html`, import.meta.url), "utf8");
      const fields = [...html.matchAll(/<input[^>]*id="([^"]+)"[^>]*type="password"/g)].map((m) => m[1]);
      expect(fields.length, page).toBeGreaterThan(0);
      for (const id of fields) {
        const btn = html.match(new RegExp(`<button[^>]*data-toggle-password="${id}"[^>]*>`));
        expect(btn, `${page} #${id}`).not.toBeNull();
        expect(btn[0]).toContain('type="button"');
        expect(btn[0]).toContain(`aria-controls="${id}"`);
        expect(btn[0]).toMatch(/aria-label="Show [^"]+"/);
      }
    }
  });
});

// RC5 (client acceptance 2026-10-07): after sign-in an owner lands on /admin/, everyone else on /dashboard/.
// The page only follows PSU.homeAfterSignIn(); the owner decision is the server's (owner API 200/403).
describe("post-sign-in destination (owner -> /admin/, student -> /dashboard/)", () => {
  const signedIn = (home) => ({
    signIn: vi.fn(async () => ({ ok: true })),
    completeGoogle: vi.fn(async () => ({ ok: true })),
    homeAfterSignIn: vi.fn(async () => home),
  });
  const creds = () => ({ "#login-form": [input("email", "a@example.com"), input("password", "pw")] });
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("owner email/password login goes to /admin/", async () => {
    const psu = signedIn("/admin/");
    const { submit, location } = load("login", creds(), psu);
    await submit("#login-form");
    expect(psu.homeAfterSignIn).toHaveBeenCalledOnce();
    expect(location.assigned).toBe("/admin/");
  });

  it("ordinary student email/password login goes to /dashboard/", async () => {
    const { submit, location } = load("login", creds(), signedIn("/dashboard/"));
    await submit("#login-form");
    expect(location.assigned).toBe("/dashboard/");
  });

  it("a failed login asks nothing and goes nowhere", async () => {
    const psu = { signIn: vi.fn(async () => ({ ok: false, error: "INVALID_EMAIL_OR_PASSWORD", status: 401 })), homeAfterSignIn: vi.fn() };
    const { submit, location } = load("login", creds(), psu);
    await submit("#login-form");
    expect(psu.homeAfterSignIn).not.toHaveBeenCalled();
    expect(location.assigned).toBeUndefined();
  });

  it("owner Google completion goes to /admin/", async () => {
    const { location } = load("google-done", {}, signedIn("/admin/"));
    await settle();
    expect(location.replaced).toBe("/admin/");
  });

  it("ordinary Google user goes to the student destination /dashboard/", async () => {
    const { location } = load("google-done", {}, signedIn("/dashboard/"));
    await settle();
    expect(location.replaced).toBe("/dashboard/");
  });

  // RC6 A: the signup page offers "Sign up with Google" through the SAME production provider and flow as login.
  it("signup page Google button starts the same Google flow as login", async () => {
    for (const page of ["signup", "login"]) {
      const psu = { signInWithGoogle: vi.fn(async () => ({ ok: true })) };
      const forms = page === "signup" ? { "#signup-form": [] } : { "#login-form": [] };
      const { click } = load(page, forms, psu);
      await click("#google");
      expect(psu.signInWithGoogle, page).toHaveBeenCalledOnce();
      expect(psu.signInWithGoogle, page).toHaveBeenCalledWith();
    }
  });

  it("a Google start failure on the signup page shows the Google message, not a broken page", async () => {
    const psu = { signInWithGoogle: vi.fn(async () => ({ ok: false })) };
    const { els, click } = load("signup", { "#signup-form": [] }, psu);
    await click("#google");
    expect(els["#message"].hidden).toBe(false);
    expect(els["#message"].className).toContain("alert-danger");
  });

  it("a failed Google completion still lands on the login page with its error", async () => {
    const psu = { completeGoogle: vi.fn(async () => ({ ok: false, error: "session_conflict" })), homeAfterSignIn: vi.fn() };
    const { location } = load("google-done", {}, psu);
    await settle();
    expect(psu.homeAfterSignIn).not.toHaveBeenCalled();
    expect(location.replaced).toBe("/accounts/login/?error=session_conflict");
  });
});

describe("password reset request (E6 defect)", () => {
  it("sends the email the user typed", async () => {
    const psu = { requestPasswordReset: vi.fn(async () => ({ ok: true, status: 200 })) };
    const { submit } = load("password-reset", { "#reset-form": [input("email", "student@example.com")] }, psu);
    await submit("#reset-form");
    expect(psu.requestPasswordReset).toHaveBeenCalledWith("student@example.com");
  });

  it("does not report success when the request itself failed", async () => {
    const psu = { requestPasswordReset: vi.fn(async () => ({ ok: false, status: 400, data: {} })) };
    const { els, submit } = load("password-reset", { "#reset-form": [input("email", "student@example.com")] }, psu);
    await submit("#reset-form");
    expect(els["#message"].className).not.toContain("alert-success");
    expect(els["#message"].textContent).not.toMatch(/has been sent/);
  });

  it("keeps the neutral message on success (no account enumeration)", async () => {
    const psu = { requestPasswordReset: vi.fn(async () => ({ ok: true, status: 200 })) };
    const { els, submit } = load("password-reset", { "#reset-form": [input("email", "nobody@example.com")] }, psu);
    await submit("#reset-form");
    expect(els["#message"].textContent).toMatch(/^If an account exists/);
  });
});

describe("signup message (duplicate-registration report)", () => {
  it("does not claim an account was created (Neon returns a decoy for existing emails)", async () => {
    const psu = { signUp: vi.fn(async () => ({ ok: true, status: 200, data: { user: {} } })) };
    const { els, submit } = load("signup", {
      "#signup-form": [input("username", "Asha_1"), input("email", "a@example.com"),
                       input("password1", "pw-12345678"), input("password2", "pw-12345678")],
    }, psu);
    await submit("#signup-form");
    expect(els["#message"].textContent).not.toMatch(/Account created/);
    expect(els["#message"].textContent).toMatch(/already have an account/i);
  });
});

describe("dashboard shows errors instead of a blank page (fix 3)", () => {
  it("network failure → connection message, content stays hidden", async () => {
    const e = Object.assign(new Error("offline"), { kind: "network" });
    const psu = { rpc: vi.fn(async () => { throw e; }) };
    const { els } = load("dashboard", {}, psu);
    await new Promise((r) => setTimeout(r, 0));
    expect(els["#message"].hidden).toBe(false);
    expect(els["#message"].textContent).toMatch(/couldn't reach the server/i);
    expect(els["#message"].textContent).not.toMatch(/another device/i);
  });

  it("server failure → retry message, never the session-conflict text", async () => {
    const e = Object.assign(new Error("HTTP_500"), { kind: "server" });
    const psu = { rpc: vi.fn(async () => { throw e; }) };
    const { els } = load("dashboard", {}, psu);
    await new Promise((r) => setTimeout(r, 0));
    expect(els["#message"].textContent).toMatch(/try again/i);
    expect(els["#message"].textContent).not.toMatch(/another device/i);
  });

  it("success → shows the profile and greets the student by username", async () => {
    const psu = { rpc: vi.fn(async () => [{ username: "Asha_1", email: "a@example.com" }]) };
    const { els } = load("dashboard", { "#username-form": [input("username", "")] }, psu);
    await new Promise((r) => setTimeout(r, 0));
    expect(els["#content"].hidden).toBe(false);
    expect(els["#who"].textContent).toBe("Asha_1");
    expect(els["#welcome-name"].textContent).toBe(", Asha_1");
    expect(els["#username-form"].hidden).toBe(true);
    expect(els["#message"].hidden).toBe(true);
  });

  // REQ-DASH-02 "My Courses" (0007 public.my_courses).
  // One answer per RPC: my_profile, my_courses (the list under test) and my_mock_tests (none).
  const byName = (courses) => async (name) => (name === "my_profile" ? [{ username: "Asha_1" }] : name === "my_courses" ? courses : []);
  const texts = (made) => made.map((n) => n.textContent);

  it("My Courses lists the student's courses with Continue Learning links to the course library", async () => {
    const psu = { rpc: vi.fn(byName([
      { id: "c-1", title: "Finance PSU Complete", examTag: "", assetIds: ["a1", "a2"] },
      { id: "c-2", title: "AAI Junior Executive", examTag: "AAI", assetIds: ["a3"] }])) };
    const { made } = load("dashboard", { "#username-form": [input("username", "")] }, psu);
    await new Promise((r) => setTimeout(r, 0));
    expect(psu.rpc).toHaveBeenCalledWith("my_courses");
    const links = made.filter((n) => n.tag === "a");
    expect(links.map((a) => [a.textContent, a.href])).toEqual([
      ["Continue Learning", "/library/?course=c-1"], ["Continue Learning", "/library/?course=c-2"]]);
    expect(texts(made)).toContain("2 materials");
    expect(texts(made)).toContain("AAI · 1 material");
  });

  it("no courses → an honest empty state, no links", async () => {
    const psu = { rpc: vi.fn(byName([])) };
    const { made } = load("dashboard", { "#username-form": [input("username", "")] }, psu);
    await new Promise((r) => setTimeout(r, 0));
    expect(texts(made).join(" ")).toMatch(/no courses yet/i);
    expect(made.some((n) => n.tag === "a")).toBe(false);
  });

  it("a My Courses failure shows in that panel only; the profile stays visible", async () => {
    const psu = { rpc: vi.fn(async (name) => {
      if (name === "my_profile") return [{ username: "Asha_1" }];
      throw Object.assign(new Error("HTTP_500"), { kind: "server" });
    }) };
    const { els, made } = load("dashboard", { "#username-form": [input("username", "")] }, psu);
    await new Promise((r) => setTimeout(r, 0));
    expect(els["#content"].hidden).toBe(false);
    expect(els["#who"].textContent).toBe("Asha_1");
    expect(els["#my-courses"].children.map((c) => c.textContent).join(" ")).toMatch(/try again/i);
    expect(texts(made).join(" ")).not.toMatch(/another device/i);
  });

  it("login page explains a session that simply ended", () => {
    const { els } = load("login", { "#login-form": [input("email", ""), input("password", "")] }, {}, "?error=session_ended");
    expect(els["#message"].textContent).toMatch(/session has ended/i);
    expect(els["#message"].textContent).not.toMatch(/another device/i);
  });
});

describe("other forms read their fields before disabling them (guard)", () => {
  it("login sends the typed email and password", async () => {
    const psu = { signIn: vi.fn(async () => ({ ok: false, error: "INVALID_EMAIL_OR_PASSWORD" })) };
    const { submit } = load("login", { "#login-form": [input("email", "a@example.com"), input("password", "pw")] }, psu);
    await submit("#login-form");
    expect(psu.signIn).toHaveBeenCalledWith({ email: "a@example.com", password: "pw" });
  });

  it("set-new-password sends the typed password", async () => {
    const psu = { resetPassword: vi.fn(async () => ({ ok: true })) };
    const { submit } = load("password-reset-key",
      { "#set-password-form": [input("password1", "new-pw-123456"), input("password2", "new-pw-123456")] },
      psu, "?token=t");
    await submit("#set-password-form");
    expect(psu.resetPassword).toHaveBeenCalledWith("t", "new-pw-123456");
  });
});

// P3 (tasks/reviews/rate-limiting-proposal.md): a 429 shows a countdown from the server's
// Retry-After, keeps the form disabled for that long, and NEVER resends by itself.
describe("rate-limited (429) auth and e-mail requests", () => {
  afterEach(() => vi.useRealTimers());
  const limited = (retryAfter) => async () => ({ ok: false, status: 429, retryAfter, error: "HTTP_429", data: null });
  const disabled = (form) => [...form.fields, form.button].every((el) => el.disabled);
  const enabled = (form) => [...form.fields, form.button].every((el) => !el.disabled);

  it("login: countdown, form locked for the wait, re-enabled after, no automatic retry", async () => {
    vi.useFakeTimers();
    const psu = { signIn: vi.fn(limited(3)) };
    const { els, submit } = load("login", { "#login-form": [input("email", "a@example.com"), input("password", "pw")] }, psu);
    await submit("#login-form");
    const form = els["#login-form"];
    expect(els["#message"].className).toContain("alert-warning");
    expect(els["#message"].textContent).toMatch(/wait 3 seconds/);
    expect(els["#message"].textContent).toMatch(/Google/);
    expect(disabled(form)).toBe(true);

    await submit("#login-form"); // Enter pressed during the wait
    expect(psu.signIn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1000);
    expect(els["#message"].textContent).toMatch(/wait 2 seconds/);
    vi.advanceTimersByTime(1000);
    expect(els["#message"].textContent).toMatch(/wait 1 second,/);
    vi.advanceTimersByTime(1000);
    expect(enabled(form)).toBe(true);
    expect(els["#message"].textContent).toBe("You can try again now.");

    vi.advanceTimersByTime(120_000);
    expect(psu.signIn).toHaveBeenCalledTimes(1); // nothing was resent automatically
  });

  it("login: a second submit while the first is still in flight is ignored", async () => {
    let release;
    const psu = { signIn: vi.fn(() => new Promise((r) => { release = r; })) };
    const { submit } = load("login", { "#login-form": [input("email", "a@example.com"), input("password", "pw")] }, psu);
    const first = submit("#login-form");
    await submit("#login-form");
    expect(psu.signIn).toHaveBeenCalledTimes(1);
    release({ ok: false, error: "INVALID_EMAIL_OR_PASSWORD" });
    await first;
  });

  it("long waits read in minutes", async () => {
    vi.useFakeTimers();
    const psu = { signIn: vi.fn(limited(600)) };
    const { els, submit } = load("login", { "#login-form": [input("email", "a@example.com"), input("password", "pw")] }, psu);
    await submit("#login-form");
    expect(els["#message"].textContent).toMatch(/about 10 minutes/);
  });

  it("D32 A3: waits over 90 minutes read in hours", async () => {
    vi.useFakeTimers();
    for (const [secs, text] of [[79200, /about 22 hours/], [7200, /about 2 hours/], [5400, /about 90 minutes/]]) {
      const psu = { requestPasswordReset: vi.fn(limited(secs)) };
      const { els, submit } = load("password-reset", { "#reset-form": [input("email", "a@example.com")] }, psu);
      await submit("#reset-form");
      expect(els["#message"].textContent).toMatch(text);
    }
  });

  it("D32-2: a limiter outage (503 limiter_unavailable) reads as a brief unavailability", async () => {
    const psu = { signIn: vi.fn(async () => ({ ok: false, status: 503, error: "limiter_unavailable", data: null })) };
    const { els, submit } = load("login", { "#login-form": [input("email", "a@example.com"), input("password", "pw")] }, psu);
    await submit("#login-form");
    expect(els["#message"].textContent).toBe("Sign-in is briefly unavailable. Please try again in a moment.");
  });

  it("signup: 429 never shows the check-your-inbox message", async () => {
    vi.useFakeTimers();
    const psu = { signUp: vi.fn(limited(10)) };
    const { els, submit } = load("signup", {
      "#signup-form": [input("username", "Asha_1"), input("email", "a@example.com"),
                       input("password1", "pw-12345678"), input("password2", "pw-12345678")],
    }, psu);
    await submit("#signup-form");
    expect(els["#message"].textContent).toMatch(/wait 10 seconds/);
    expect(els["#message"].textContent).not.toMatch(/inbox/);
    expect(els["#signup-form"].hidden).toBe(false);
    await submit("#signup-form");
    expect(psu.signUp).toHaveBeenCalledTimes(1);
  });

  it("password reset: 429 is not reported as 'sent' (neutral text only for a 2xx)", async () => {
    vi.useFakeTimers();
    const psu = { requestPasswordReset: vi.fn(limited(9)) };
    const { els, submit } = load("password-reset", { "#reset-form": [input("email", "a@example.com")] }, psu);
    await submit("#reset-form");
    expect(els["#message"].textContent).toMatch(/wait 9 seconds/);
    expect(els["#message"].textContent).not.toMatch(/has been sent/);
    await submit("#reset-form");
    expect(psu.requestPasswordReset).toHaveBeenCalledTimes(1);
  });

  it("set new password: 429 → countdown, not an error code", async () => {
    vi.useFakeTimers();
    const psu = { resetPassword: vi.fn(limited(5)) };
    const { els, submit } = load("password-reset-key",
      { "#set-password-form": [input("password1", "new-pw-123456"), input("password2", "new-pw-123456")] },
      psu, "?token=t");
    await submit("#set-password-form");
    expect(els["#message"].textContent).toMatch(/wait 5 seconds/);
    expect(els["#set-password-form"].hidden).toBe(false);
  });

  it("resend verification: 429 locks the button for the wait and is not reported as sent", async () => {
    vi.useFakeTimers();
    const psu = { resendVerification: vi.fn(limited(4)) };
    const { els, click } = load("login", { "#login-form": [input("email", "a@example.com"), input("password", "pw")] }, psu);
    await click("#resend");
    expect(els["#resend"].disabled).toBe(true);
    expect(els["#message"].textContent).toMatch(/wait 4 seconds/);
    await click("#resend");
    expect(psu.resendVerification).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(4000);
    expect(els["#resend"].disabled).toBe(false);
  });
});

// Task 5 (2026-09-29): resend verification claimed "a new verification link has been sent"
// even when the request failed. The neutral anti-enumeration text is for a 2xx only.
describe("resend verification reports failures (false-success defect)", () => {
  const login = (psu) => load("login", { "#login-form": [input("email", "a@example.com"), input("password", "pw")] }, psu);

  it("a non-2xx answer is an error, not 'sent'", async () => {
    const psu = { resendVerification: vi.fn(async () => ({ ok: false, status: 500, data: null })) };
    const { els, click } = login(psu);
    await click("#resend");
    expect(els["#message"].className).toContain("alert-danger");
    expect(els["#message"].textContent).not.toMatch(/has been sent/);
    expect(els["#resend"].disabled).toBe(false);
  });

  it("a network failure is an error and does not leave the button locked", async () => {
    const psu = { resendVerification: vi.fn(async () => { throw new TypeError("Failed to fetch"); }) };
    const { els, click } = login(psu);
    await click("#resend");
    expect(els["#message"].className).toContain("alert-danger");
    expect(els["#message"].textContent).not.toMatch(/has been sent/);
    expect(els["#resend"].disabled).toBe(false);
  });

  it("a 2xx keeps the neutral message (no account enumeration)", async () => {
    const psu = { resendVerification: vi.fn(async () => ({ ok: true, status: 200, data: { status: true } })) };
    const { els, click } = login(psu);
    await click("#resend");
    expect(psu.resendVerification).toHaveBeenCalledWith("a@example.com");
    expect(els["#message"].textContent).toMatch(/^If that account exists and is unverified/);
  });
});

// D35: phone log-in and phone linking. Neon Auth sends and checks the code; the page only asks for it.
describe("phone OTP forms (D35)", () => {
  const phoneForm = (phone, code = "") => [input("phone", phone), input("code", code)];
  const extra = (els) => { els["#phone-login-code"] = { hidden: true }; els["#phone-link-code"] = { hidden: true }; };

  it("login: a 10-digit mobile becomes +91…, the code is requested, and the reply is neutral", async () => {
    const psu = { sendPhoneOtp: vi.fn(async () => ({ ok: true, status: 200 })) };
    const { els, submit } = load("login", { "#login-form": [], "#phone-login-form": phoneForm("98123 45678") }, psu);
    extra(els);
    await submit("#phone-login-form");
    expect(psu.sendPhoneOtp).toHaveBeenCalledWith("+919812345678");
    expect(els["#message"].textContent).toMatch(/If this number is linked to an account/);
  });

  it("login: an invalid number is refused in the page, nothing is sent", async () => {
    const psu = { sendPhoneOtp: vi.fn() };
    const { els, submit } = load("login", { "#login-form": [], "#phone-login-form": phoneForm("12345") }, psu);
    await submit("#phone-login-form");
    expect(psu.sendPhoneOtp).not.toHaveBeenCalled();
    expect(els["#message"].textContent).toBe("Enter your 10-digit Indian mobile number.");
  });

  it("login: with the code it signs in through the session claim, then opens the dashboard", async () => {
    const psu = { signInWithPhone: vi.fn(async () => ({ ok: true })) };
    const { submit } = load("login", { "#login-form": [], "#phone-login-form": phoneForm("+919812345678", "123456") }, psu);
    await submit("#phone-login-form");
    expect(psu.signInWithPhone).toHaveBeenCalledWith({ phoneNumber: "+919812345678", code: "123456" });
  });

  it("login: a wrong code and a non-6-digit code get clear messages", async () => {
    const psu = { signInWithPhone: vi.fn(async () => ({ ok: false, error: "INVALID_OTP", status: 400 })) };
    const { els, submit } = load("login", { "#login-form": [], "#phone-login-form": phoneForm("9812345678", "111111") }, psu);
    await submit("#phone-login-form");
    expect(els["#message"].textContent).toBe("That code is not correct. Check the SMS and try again.");
    const bad = load("login", { "#login-form": [], "#phone-login-form": phoneForm("9812345678", "12ab") }, psu);
    await bad.submit("#phone-login-form");
    expect(bad.els["#message"].textContent).toBe("Enter the 6-digit code from the SMS.");
  });

  it("send limited (429) → countdown, nothing resent; SMS outage (5xx) → a clear message", async () => {
    vi.useFakeTimers();
    const psu = { sendPhoneOtp: vi.fn(async () => ({ ok: false, status: 429, retryAfter: 60, error: "TOO_MANY_ATTEMPTS" })) };
    const { els, submit } = load("login", { "#login-form": [], "#phone-login-form": phoneForm("9812345678") }, psu);
    await submit("#phone-login-form");
    expect(els["#message"].textContent).toMatch(/wait 60 seconds/);
    await submit("#phone-login-form");
    expect(psu.sendPhoneOtp).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
    const down = load("login", { "#login-form": [], "#phone-login-form": phoneForm("9812345678") },
      { sendPhoneOtp: vi.fn(async () => ({ ok: false, status: 503, error: "HTTP_503" })) });
    await down.submit("#phone-login-form");
    expect(down.els["#message"].textContent).toBe("We couldn't send the code right now. Please try again in a moment.");
  });

  it("dashboard: link a number with the code (updatePhoneNumber through PSU.linkPhone)", async () => {
    const psu = {
      rpc: vi.fn(async () => [{ username: "asha", email: "a@example.com" }]),
      myCourses: vi.fn(async () => []), myMocks: vi.fn(async () => []),
      linkPhone: vi.fn(async () => ({ ok: true, status: 200 })),
    };
    const { els, submit } = load("dashboard", { "#username-form": [input("username", "")], "#phone-link-form": phoneForm("9812345678", "654321") }, psu);
    await new Promise((r) => setTimeout(r, 0));
    await submit("#phone-link-form");
    expect(psu.linkPhone).toHaveBeenCalledWith({ phoneNumber: "+919812345678", code: "654321" });
    expect(els["#message"].textContent).toBe("Phone number verified and linked. You can now also log in with it.");
    expect(els["#phone-link-form"].hidden).toBe(true);
  });
});

// AAI Model Question Sets (2026-10-14; D45 2026-10-16): /courses/aai-junior-executive/model-question-sets/ shows one
// card per topic from Topic 1 to the subject's highest live topic, in numeric order: published "Model Question Sets"
// MCQ_PDFs (from /api/catalog) open in the reader; a topic without a published set is a disabled "Not yet
// available" card in its place. The topic range comes from the subject's live chapters in /api/courses.
describe("Model Set Questions page", () => {
  // The 28 supplied sets as the restructure leaves them (Topics 1, 2, 10 absent; Topic 4 split in two).
  const TOPICS = [[3, "Income Tax"], [4, "Auditing"], [4, "Overheads"], ...[5, 6, 7, 8, 9, ...Array.from({ length: 20 }, (_, i) => i + 11)]
    .map((n) => [n, `Subject ${n}`])];
  const SUBJECT = "subj-mqs";
  const sets = TOPICS.map(([n, t], i) => ({ id: `mqs-${i}`, title: `Topic ${n} — ${t}`, kind: "MCQ_PDF", accessPolicy: "entitled",
    chapterId: `ch-${i}`, chapterTitle: `Topic ${n} — ${t}`, subjectId: SUBJECT, subjectTitle: "Model Question Sets", paper: null }));
  // Live chapters (archived Topics 1, 2, 10 are not in the public outline).
  const outline = { courses: [{ subjects: [{ id: SUBJECT, chapters: TOPICS.map(([n, t]) => ({ title: `Topic ${n} — ${t}` })) }] }] };
  const others = [
    { id: "paper-1", title: "AAI 2023", kind: "PAPER_PDF", subjectTitle: "Previous Papers", chapterTitle: null, paper: { company: "AAI" } },
    { id: "study-1", title: "Ledger", kind: "STUDY_PDF", subjectTitle: "Financial Accounting", chapterTitle: "Topic 1 — Ledger" },
  ];
  const SEQUENCE = ["Topic 1", "Topic 2", "Topic 3", "Topic 4", "Topic 4", ...Array.from({ length: 26 }, (_, i) => `Topic ${i + 5}`)];
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const open = async (catalog, { psu = {}, session = null, courses = outline } = {}) => {
    const fetch = vi.fn(async (url) => {
      const body = url === "/api/courses" ? courses : catalog;
      return body instanceof Error ? Promise.reject(body) : { ok: true, json: async () => body };
    });
    const localStorage = { getItem: () => session };
    const view = load("model-question-sets", {}, psu, "", { fetch, localStorage });
    await settle(); await settle(); await settle();
    return { ...view, fetch };
  };
  const byClass = (made, cls) => made.filter((n) => n.className.split(" ").includes(cls));
  const cards = (made) => byClass(made, "card");
  const kickers = (made) => byClass(made, "card-kicker").map((n) => n.textContent);
  const unavailable = (made) => cards(made).filter((c) => c.attrs["aria-disabled"] === "true");
  const kickerOf = (card) => card.children[0].children[0].textContent;

  it("31 cards, Topic 1 to Topic 30 in numeric order: 28 sets with reader links + 3 disabled placeholders (1, 2, 10)", async () => {
    const { made, fetch } = await open([...others, ...sets]);
    expect(fetch).toHaveBeenCalledWith("/api/catalog", expect.objectContaining({ credentials: "same-origin" }));
    expect(fetch).toHaveBeenCalledWith("/api/courses", expect.objectContaining({ credentials: "same-origin" }));
    expect(cards(made)).toHaveLength(31);
    expect(kickers(made)).toEqual(SEQUENCE);
    // D79-4: every card, placeholders included, carries its position 1…31 in its corner (hidden from screen readers).
    expect(byClass(made, "card-num").map((n) => n.textContent)).toEqual(Array.from({ length: 31 }, (_, i) => String(i + 1)));
    expect(byClass(made, "card-num").every((n) => n.attrs["aria-hidden"] === "true")).toBe(true);
    const seq = kickers(made);
    expect(seq.indexOf("Topic 10")).toBe(seq.lastIndexOf("Topic 9") + 1);
    expect(seq.indexOf("Topic 11")).toBe(seq.indexOf("Topic 10") + 1);
    const titles = byClass(made, "card-title").map((n) => n.textContent);
    expect(titles.filter((t, i) => seq[i] === "Topic 4")).toEqual(["Auditing", "Overheads"]);
    expect(unavailable(made).map(kickerOf)).toEqual(["Topic 1", "Topic 2", "Topic 10"]);
    expect(made.filter((n) => n.textContent === "Not yet available" && n.tag === "span")).toHaveLength(3);
    // D84: an untitled placeholder is named once as unavailable (the status), never twice; its title is "Topic N".
    expect(unavailable(made).map((c) => c.children[0].children[1].textContent)).toEqual(["Topic 1", "Topic 2", "Topic 10"]);
    expect(made.filter((n) => n.textContent === "Not yet available")).toHaveLength(3);
    const links = made.filter((n) => n.tag === "a");
    expect(links.map((a) => a.textContent)).toEqual(Array(28).fill("Read on Website"));
    expect(links.map((a) => a.href)).toEqual(sets.map((s) => `/library/read/?id=${s.id}`));
    for (const card of unavailable(made)) expect(JSON.stringify(card)).not.toMatch(/library\/read|Read on Website/);
  });

  it("orders numerically whatever the catalogue order (10 after 9, not after 1); Topic 4 keeps Auditing then Overheads", async () => {
    const scrambled = [...sets].sort((a, b) => a.chapterTitle.localeCompare(b.chapterTitle));   // "Topic 11" < "Topic 3"
    const { made } = await open(scrambled);
    expect(kickers(made)).toEqual(SEQUENCE);
    const titles = byClass(made, "card-title").map((n) => n.textContent);
    expect(titles.slice(3, 5)).toEqual(["Auditing", "Overheads"]);
  });

  it("drafts keep their place: Topics 29 and 30 unpublished → 26 sets + 5 placeholders (1, 2, 10, 29, 30) with the live titles", async () => {
    const { made } = await open(sets.slice(0, 26));
    expect(cards(made)).toHaveLength(31);
    expect(kickers(made)).toEqual(SEQUENCE);
    expect(unavailable(made).map(kickerOf)).toEqual(["Topic 1", "Topic 2", "Topic 10", "Topic 29", "Topic 30"]);
    const titles = byClass(made, "card-title").map((n) => n.textContent);
    expect(titles.slice(-2)).toEqual(["Subject 29", "Subject 30"]);
    expect(made.filter((n) => n.tag === "a")).toHaveLength(26);
  });

  it("publishing a missing topic replaces its placeholder (no duplicate card)", async () => {
    const t10 = { ...sets[0], id: "mqs-t10", chapterId: "ch-t10", title: "Topic 10 — New", chapterTitle: "Topic 10 — New" };
    const { made } = await open([...sets, t10]);
    expect(cards(made)).toHaveLength(31);
    expect(kickers(made).filter((k) => k === "Topic 10")).toHaveLength(1);
    expect(unavailable(made).map(kickerOf)).toEqual(["Topic 1", "Topic 2"]);
    expect(made.filter((n) => n.tag === "a").map((a) => a.href)).toContain("/library/read/?id=mqs-t10");
  });

  it("course outline unavailable → range from the published sets; placeholders still in place, no links on them", async () => {
    const { made } = await open(sets, { courses: new TypeError("Failed to fetch") });
    expect(kickers(made)).toEqual(SEQUENCE);
    expect(unavailable(made).map(kickerOf)).toEqual(["Topic 1", "Topic 2", "Topic 10"]);
  });

  it("other subjects and kinds are never shown or linked", async () => {
    const { made } = await open([...others, ...sets]);
    const all = made.map((n) => n.textContent).join(" | ");
    expect(all).not.toMatch(/Ledger|AAI 2023|Previous|Not specified/);
    expect(made.filter((n) => n.tag === "a").some((a) => /paper-1|study-1/.test(a.href))).toBe(false);
  });

  it("signed in: sets the server does not allow are marked 'Course access required', not linked", async () => {
    const readable = sets.slice(0, 2).map((s) => s.id);
    const psu = { apiFetch: vi.fn(async () => ({ ok: true, json: async () => readable })) };
    const { made } = await open(sets, { psu, session: "s" });
    expect(psu.apiFetch).toHaveBeenCalledWith("/api/assets/readable");
    expect(made.filter((n) => n.tag === "a").map((a) => a.href)).toEqual(readable.map((id) => `/library/read/?id=${id}`));
    expect(made.filter((n) => n.textContent === "Course access required")).toHaveLength(26);
    expect(unavailable(made)).toHaveLength(3);
  });

  it("nothing published yet → the honest empty state, no cards or links", async () => {
    const { made } = await open(others);
    expect(made.map((n) => n.textContent)).toContain("Model question sets are coming soon.");
    expect(byClass(made, "card")).toHaveLength(0);
    expect(made.some((n) => n.tag === "a")).toBe(false);
  });

  it("a catalogue failure shows the load error and renders nothing", async () => {
    const { els, made } = await open(new TypeError("Failed to fetch"));
    expect(els["#message"].hidden).toBe(false);
    expect(els["#message"].className).toMatch(/danger/);
    expect(byClass(made, "card")).toHaveLength(0);
  });
});

// D42: /model-question-sets/ — one folder per examination (AAI first, later exams from the owner's CMS subjects).
describe("Model Question Sets examination folders", () => {
  const BHEL = "11111111-2222-4333-8444-555555555555";
  const aai = Array.from({ length: 28 }, (_, i) => ({ id: `aai-${i}`, kind: "MCQ_PDF", subjectId: "s-aai",
    subjectTitle: "Model Question Sets", chapterTitle: `Topic ${i + 3} — T${i}`, title: `Topic ${i + 3} — T${i}` }));
  const bhel = [1, 2].map((n) => ({ id: `bhel-${n}`, kind: "MCQ_PDF", subjectId: BHEL,
    subjectTitle: "Model Question Sets — BHEL Senior Accounts Officer", chapterTitle: `Topic ${n} — B${n}`, title: `B${n}` }));
  const decoys = [
    { id: "paper", kind: "PAPER_PDF", subjectId: "s-p", subjectTitle: "Previous Papers" },
    { id: "study", kind: "STUDY_PDF", subjectId: BHEL, subjectTitle: "Model Question Sets — BHEL Senior Accounts Officer", chapterTitle: "Topic 9 — Notes" },
    { id: "other", kind: "MCQ_PDF", subjectId: "s-x", subjectTitle: "Financial Accounting", chapterTitle: "Topic 1 — Ledger" },
  ];
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const open = async (catalog, search = "") => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => catalog }));
    const view = load("model-question-set-exams", {}, {}, search, { fetch, localStorage: { getItem: () => null } });
    await settle(); await settle();
    return view;
  };
  const byClass = (made, cls) => made.filter((n) => n.className.split(" ").includes(cls));

  it("one folder per examination, AAI first, linking to the existing AAI page; other subjects and kinds ignored", async () => {
    const { made } = await open([...decoys, ...aai, ...bhel]);
    expect(byClass(made, "card-title").map((n) => n.textContent)).toEqual([
      "Model Question Sets for AAI Junior Executive", "Model Question Sets for BHEL Senior Accounts Officer"]);
    expect(made.filter((n) => n.tag === "a").map((a) => a.href)).toEqual([
      "/courses/aai-junior-executive/model-question-sets/", `/model-question-sets/?subject=${BHEL}`]);
    expect(made.map((n) => n.textContent)).toEqual(expect.arrayContaining(["28 question sets", "2 question sets"]));
  });

  it("only AAI published → exactly one folder (no invented exams)", async () => {
    const { made } = await open([...decoys, ...aai]);
    expect(byClass(made, "card-title").map((n) => n.textContent)).toEqual(["Model Question Sets for AAI Junior Executive"]);
  });

  it("nothing published → the honest empty state, no folders", async () => {
    const { made } = await open(decoys);
    expect(made.map((n) => n.textContent)).toContain("Model question sets are coming soon.");
    expect(byClass(made, "card")).toHaveLength(0);
  });

  it("?subject=<later exam> lists that exam's sets through the reader, titled by the exam", async () => {
    const { made, els } = await open([...aai, ...bhel, ...decoys], `?subject=${BHEL}`);
    expect(els["#page-title"].textContent).toBe("Model Question Sets for BHEL Senior Accounts Officer");
    expect(made.filter((n) => n.tag === "a").map((a) => a.href)).toEqual([
      "/model-question-sets/", "/library/read/?id=bhel-1", "/library/read/?id=bhel-2"]);
  });

  // F2 (2026-10-22): an owner who types a hyphen or en dash instead of the em dash still gets the folder and topics.
  it("a folder titled with '-' or '–' (and topics 'Topic N - …') is recognised and named by the exam", async () => {
    const NMDC = "22222222-2222-4333-8444-555555555555";
    const nmdc = [2, 1].map((n) => ({ id: `nmdc-${n}`, kind: "MCQ_PDF", subjectId: NMDC,
      subjectTitle: "Model Question Sets - NMDC Executive", chapterTitle: `Topic ${n} – N${n}`, title: `N${n}` }));
    const list = await open([...aai, ...nmdc]);
    expect(byClass(list.made, "card-title").map((n) => n.textContent)).toEqual([
      "Model Question Sets for AAI Junior Executive", "Model Question Sets for NMDC Executive"]);
    const exam = await open([...aai, ...nmdc], `?subject=${NMDC}`);
    expect(exam.els["#page-title"].textContent).toBe("Model Question Sets for NMDC Executive");
    expect(exam.made.filter((n) => n.tag === "a").map((a) => a.href)).toEqual([
      "/model-question-sets/", "/library/read/?id=nmdc-1", "/library/read/?id=nmdc-2"]);
  });

  it("a subject that merely starts with the words (no separator) is not a folder", async () => {
    const odd = [{ id: "odd", kind: "MCQ_PDF", subjectId: "s-odd", subjectTitle: "Model Question Sets 2024", chapterTitle: "Topic 1 — X" }];
    const { made } = await open([...aai, ...odd]);
    expect(byClass(made, "card-title").map((n) => n.textContent)).toEqual(["Model Question Sets for AAI Junior Executive"]);
  });

  it("?subject=<unknown or not a question-set subject> → a notice and the folder list", async () => {
    const { made, els } = await open([...aai, ...decoys], "?subject=99999999-2222-4333-8444-555555555555");
    expect(els["#message"].hidden).toBe(false);
    expect(byClass(made, "card-title").map((n) => n.textContent)).toEqual(["Model Question Sets for AAI Junior Executive"]);
  });
});

// D85 (0034): /previous-papers/ — subjects first (owner's order), ?subject=<id> lists that subject's papers.
describe("Previous Papers by subject", () => {
  const AAI = "11111111-2222-4333-8444-555555555555";
  const GEN = "22222222-2222-4333-8444-555555555555";
  const paper = (id, subjectId, subjectTitle, subjectOrder, extra = {}) => ({ id, kind: "PAPER_PDF", title: `Paper ${id}`,
    paper: { company: "AAI", roleOrExam: "Junior Executive", year: 2019, subjectId, subjectTitle, subjectOrder }, ...extra });
  const catalog = [paper("p1", AAI, "AAI", 1), paper("p2", GEN, "General", 0), paper("p3", AAI, "AAI", 1),
    { id: "s1", kind: "STUDY_PDF", title: "Ledger" }];
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const open = async (assets, search = "", { psu = {}, session = null } = {}) => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => assets }));
    const view = load("previous-papers", {}, psu, search, { fetch, localStorage: { getItem: () => session } });
    await settle(); await settle(); await settle();
    return view;
  };
  const byClass = (made, cls) => made.filter((n) => n.className.split(" ").includes(cls));
  const links = (made) => made.filter((n) => n.tag === "a").map((a) => [a.textContent, a.href]);

  it("lists subjects in the owner's order with paper counts and an Open papers link each; other kinds ignored", async () => {
    const { made } = await open(catalog);
    expect(byClass(made, "card-title").map((n) => n.textContent)).toEqual(["General", "AAI"]);
    expect(byClass(made, "card-kicker").map((n) => n.textContent)).toEqual(["1 paper", "2 papers"]);
    expect(links(made)).toEqual([["Open papers", `/previous-papers/?subject=${GEN}`], ["Open papers", `/previous-papers/?subject=${AAI}`]]);
  });

  it("?subject=<id> lists that subject's papers with reader links, a back link and the subject in the title", async () => {
    const { made, els } = await open(catalog, `?subject=${AAI}`);
    expect(els["#page-title"].textContent).toBe("Previous Papers: AAI");
    expect(byClass(made, "card-title").map((n) => n.textContent)).toEqual(["Paper p1", "Paper p3"]);
    expect(byClass(made, "card-kicker").map((n) => n.textContent)).toEqual(["AAI · Junior Executive · 2019", "AAI · Junior Executive · 2019"]);
    expect(links(made)).toEqual([["All subjects", "/previous-papers/"], ["Read on Website", "/library/read/?id=p1"],
      ["Read on Website", "/library/read/?id=p3"]]);
  });

  it("signed in: papers the server does not allow read 'Course access required', not linked", async () => {
    const psu = { apiFetch: vi.fn(async () => ({ ok: true, json: async () => ["p1"] })) };
    const { made } = await open(catalog, `?subject=${AAI}`, { psu, session: "s" });
    expect(links(made).map(([, h]) => h)).toEqual(["/previous-papers/", "/library/read/?id=p1"]);
    expect(made.filter((n) => n.textContent === "Course access required")).toHaveLength(1);
  });

  it("an unknown or malformed subject shows a note and the subject list", async () => {
    for (const search of ["?subject=33333333-2222-4333-8444-555555555555", "?subject=../x"]) {
      const { made, els } = await open(catalog, search);
      expect(byClass(made, "card-title").map((n) => n.textContent)).toEqual(["General", "AAI"]);
      expect(els["#page-title"].textContent).toBe("Model Question Sets");   // the load() stub's untouched title
    }
    const { els } = await open(catalog, "?subject=33333333-2222-4333-8444-555555555555");
    expect([els["#message"].hidden, els["#message"].textContent]).toEqual([false, "That subject has no published papers yet, so all subjects are shown."]);
  });

  it("before migration 0034 (no subject on any paper) the papers list directly, with no folder links", async () => {
    const { made } = await open([paper("p1", null, null, null), paper("p2", undefined, undefined, undefined)]);
    expect(byClass(made, "card-title").map((n) => n.textContent)).toEqual(["Paper p1", "Paper p2"]);
    expect(links(made).map(([t]) => t)).toEqual(["Read on Website", "Read on Website"]);
  });

  it("nothing published → the honest empty state", async () => {
    const { made } = await open([{ id: "s1", kind: "STUDY_PDF", title: "Ledger" }]);
    expect(made.map((n) => n.textContent)).toContain("Previous papers are coming soon.");
    expect(byClass(made, "card")).toHaveLength(0);
  });
});
