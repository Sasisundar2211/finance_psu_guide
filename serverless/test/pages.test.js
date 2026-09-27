// Regression tests for public/static/js/pages.js form handling (Phase 9B manual-test defects).
// A minimal DOM shim runs the real pages.js; FormData follows the HTML rule that
// DISABLED controls are excluded (this is what hid the E6 defect from API-level tests).
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

const src = readFileSync(new URL("../public/static/js/pages.js", import.meta.url), "utf8");

function input(name, value) {
  return { name, value, disabled: false, tagName: "INPUT" };
}

function load(page, forms, psu, search = "") {
  const els = {
    "#message": { className: "", textContent: "", hidden: true },
    "#resend": { hidden: true, addEventListener() {} },
    "#google": { addEventListener() {} },
    "#who": { textContent: "" },
    "#email": { textContent: "" },
    "#welcome-name": { textContent: "" },
    "#content": { hidden: true },
    "#signout": { addEventListener() {} },
  };
  const handlers = {};
  for (const [sel, fields] of Object.entries(forms)) {
    const button = { disabled: false, tagName: "BUTTON" };
    els[sel] = {
      hidden: false, fields,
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
    document: { body: { dataset: { page } }, querySelector: (s) => els[s] },
  };
  vm.runInContext(src, vm.createContext(ctx));
  const submit = async (sel) => handlers[sel]({ preventDefault() {} });
  return { els, submit };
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
