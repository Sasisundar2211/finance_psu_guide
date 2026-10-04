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

function load(page, forms, psu, search = "") {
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
  const window = { location: { search, pathname: "/x", assign() {}, replace() {} }, PSU: psu };
  const ctx = {
    window, PSU: psu, FormData, URLSearchParams, history: { replaceState() {} },
    document: { body: { dataset: { page } }, querySelector: (s) => els[s], createElement: make },
    // Looked up at call time so vi.useFakeTimers() controls the page's countdown.
    setInterval: (...a) => setInterval(...a), clearInterval: (t) => clearInterval(t),
  };
  vm.runInContext(src, vm.createContext(ctx));
  const submit = async (sel) => handlers[sel]({ preventDefault() {} });
  const click = async (sel) => handlers[sel]();
  return { els, submit, click, made };
}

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
