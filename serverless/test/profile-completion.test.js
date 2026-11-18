// D63: required profile completion after Google sign-up (and for existing students with missing answers).
// Runs the real psu-auth.js / pages.js in a small DOM shim (same approach as pages.test.js / session-handling.test.js).
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { QUALIFICATION, REFERRAL } from "../public/admin/ui/students.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const authSrc = read("../public/static/js/psu-auth.js");
const pagesSrc = read("../public/static/js/pages.js");
const html = read("../public/accounts/complete-profile/index.html");
const sql = read("../db/migrations/0028_student_profile_completion.sql");
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("option lists stay in step: database, form and owner page", () => {
  const formCodes = (id) => {
    const block = html.slice(html.indexOf(`id="${id}"`), html.indexOf("</select>", html.indexOf(`id="${id}"`)));
    return [...block.matchAll(/<option value="([A-Z_]+)">/g)].map((m) => m[1]);
  };
  // Every IN (...) list in the migration that starts with the given code: table CHECK and function check.
  const sqlLists = (first) => [...sql.matchAll(new RegExp(`IN\\s*\\(\\s*('${first}'[^)]*)\\)`, "g"))]
    .map((m) => [...m[1].matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]));

  it("qualification", () => {
    const lists = sqlLists("CA");
    expect(lists).toHaveLength(2);
    for (const l of lists) expect(l).toEqual(formCodes("qualification"));
    expect(Object.keys(QUALIFICATION)).toEqual(formCodes("qualification"));
  });

  it("how did you hear about us", () => {
    const lists = sqlLists("GOOGLE");
    expect(lists).toHaveLength(2);
    for (const l of lists) expect(l).toEqual(formCodes("referral"));
    expect(Object.keys(REFERRAL)).toEqual(formCodes("referral"));
  });

  it("the form labels the five fields, keeps the e-mail read-only and makes no OTP claim", () => {
    for (const label of ["Full Name", "Email", "Mobile No.", "Qualification", "How did you hear about us?"]) {
      expect(html).toContain(`>${label}</label>`);
    }
    expect(html).toMatch(/id="profile-email"[^>]*readonly/);
    expect(html).toContain("It is not verified by SMS.");
    expect(html).not.toMatch(/\bOTP\b|verified mobile/i);
  });
});

describe("where a sign-in lands (PSU.homeAfterSignIn)", () => {
  const b64url = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jwt = `${b64url({ alg: "EdDSA" })}.${b64url({ exp: Math.floor(Date.now() / 1000) + 900 })}.s`;
  function auth({ owner = false, profile }) {
    const m = new Map([["psu.session", "nonce-1"]]);
    const store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
    const calls = [];
    const window = {
      location: { origin: "https://site.test", pathname: "/", search: "", replace() {}, assign() {} },
      localStorage: store, sessionStorage: store, PSU_CONFIG: { dataApiUrl: "https://data.test/rest/v1" },
      atob: (s) => Buffer.from(s, "base64").toString("binary"),
      fetch: async (url) => {
        const u = String(url);
        calls.push(u);
        if (u === "/api/admin/catalog") return new Response("{}", { status: owner ? 200 : 403 });
        if (u === "/api/auth/token") return new Response(JSON.stringify({ token: jwt }), { status: 200 });
        if (u.endsWith("/rpc/my_student_profile")) return profile();
        return new Response("{}", { status: 404 });
      },
    };
    vm.runInContext(authSrc, vm.createContext({ window, ...window, URLSearchParams, JSON, Headers, Promise, Date, encodeURIComponent }));
    return { PSU: window.PSU, calls };
  }
  const answer = (body, status = 200) => () => new Response(JSON.stringify(body), { status });

  it("a new Google student (form not completed) goes to the profile form", async () => {
    expect(await auth({ profile: answer({ required: true }) }).PSU.homeAfterSignIn()).toBe("/accounts/complete-profile/");
  });

  it("a student who completed it goes to the dashboard", async () => {
    expect(await auth({ profile: answer({ required: false, completedAt: "2026-11-12T00:00:00Z" }) }).PSU.homeAfterSignIn()).toBe("/dashboard/");
  });

  it("a student who completed 0028 but has no PIN goes to the profile form (D67)", async () => {
    expect(await auth({ profile: answer({ required: false, pinCodeRequired: true, completedAt: "2026-11-12T00:00:00Z" }) }).PSU.homeAfterSignIn())
      .toBe("/accounts/complete-profile/");
  });

  it("an owner goes to /admin/ and is never asked", async () => {
    const a = auth({ owner: true, profile: answer({ required: true }) });
    expect(await a.PSU.homeAfterSignIn()).toBe("/admin/");
    expect(a.calls.some((u) => u.includes("my_student_profile"))).toBe(false);
  });

  it("if the profile RPC is missing or failing, sign-in still reaches the dashboard", async () => {
    expect(await auth({ profile: answer({ code: "PGRST202" }, 404) }).PSU.homeAfterSignIn()).toBe("/dashboard/");
    expect(await auth({ profile: () => { throw new TypeError("Failed to fetch"); } }).PSU.homeAfterSignIn()).toBe("/dashboard/");
  });
});

// Minimal form for pages.js: form.elements by name, FormData over the elements (disabled ones excluded, like HTML).
function page(name, psu) {
  const field = (n, value = "") => ({ name: n, value, disabled: false, tagName: "INPUT", focus: vi.fn() });
  const elements = { fullName: field("fullName"), email: field("email"), mobile: field("mobile"),
    qualification: field("qualification"), referral: field("referral"), pinCode: field("pinCode") };
  const button = { disabled: false, tagName: "BUTTON" };
  let submit;
  const form = { hidden: true, elements, addEventListener: (t, fn) => { submit = fn; },
    querySelectorAll: () => [...Object.values(elements), button] };
  const els = { "#profile-form": form, "#message": { className: "", textContent: "", hidden: true } };
  class FormData {
    constructor(f) { this.d = new Map(Object.values(f.elements).filter((e) => !e.disabled).map((e) => [e.name, e.value])); }
    get(k) { return this.d.has(k) ? this.d.get(k) : null; }
  }
  const location = { search: "", pathname: "/accounts/complete-profile/", replace(u) { this.replaced = u; }, assign(u) { this.assigned = u; } };
  const window = { location, PSU: psu };
  vm.runInContext(pagesSrc, vm.createContext({
    window, PSU: psu, FormData, URLSearchParams, history: { replaceState() {} },
    document: { body: { dataset: { page: name } }, querySelector: (s) => els[s], querySelectorAll: () => [],
      getElementById: () => null, createElement: () => ({}) },
    setInterval, clearInterval,
  }));
  return { form, elements, els, location, submit: async () => { await submit({ preventDefault() {} }); await settle(); } };
}

describe("the profile form (/accounts/complete-profile/)", () => {
  const google = { required: true, fullName: "Asha Verma", email: "asha@gmail.com", mobile: null, qualification: null, referralSource: null, completedAt: null };
  const psuWith = (profile, save = async () => "ok") => ({
    rpc: vi.fn(async (fn, args) => (fn === "my_student_profile" ? profile : save(args))),
  });

  it("prefills the Google name, shows the e-mail and leaves the rest for the student", async () => {
    const p = page("complete-profile", psuWith(google));
    await settle();
    expect(p.form.hidden).toBe(false);
    expect([p.elements.fullName.value, p.elements.email.value, p.elements.mobile.value]).toEqual(["Asha Verma", "asha@gmail.com", ""]);
  });

  it("an existing student's saved answers are shown for editing (mobile without +91)", async () => {
    const p = page("complete-profile", psuWith({ ...google, required: false, mobile: "+919876543210", qualification: "CA", referralSource: "FRIEND", completedAt: "2026-11-12" }));
    await settle();
    expect([p.elements.mobile.value, p.elements.qualification.value, p.elements.referral.value]).toEqual(["9876543210", "CA", "FRIEND"]);
  });

  it("saves the normalised answers (never the e-mail) and continues to the dashboard", async () => {
    const psu = psuWith(google);
    const p = page("complete-profile", psu);
    await settle();
    Object.assign(p.elements.fullName, { value: "  Asha   Verma " });
    Object.assign(p.elements.mobile, { value: "98765 43210" });
    Object.assign(p.elements.qualification, { value: "MBA_FINANCE" });
    Object.assign(p.elements.referral, { value: "YOUTUBE" });
    Object.assign(p.elements.pinCode, { value: " 110 001 " });
    await p.submit();
    expect(psu.rpc).toHaveBeenLastCalledWith("complete_my_profile",
      { p_full_name: "Asha Verma", p_mobile: "+919876543210", p_qualification: "MBA_FINANCE", p_referral: "YOUTUBE", p_pin_code: "110001" });
    expect(JSON.stringify(psu.rpc.mock.calls.at(-1))).not.toContain("asha@gmail.com");
    expect(p.location.replaced).toBe("/dashboard/");
  });

  it.each([
    [{ fullName: "A" }, "fullName"], [{ fullName: "12345" }, "fullName"],
    [{ mobile: "12345" }, "mobile"], [{ mobile: "5876543210" }, "mobile"], [{ mobile: "" }, "mobile"],
    [{ qualification: "" }, "qualification"], [{ referral: "" }, "referral"],
    [{ pinCode: "" }, "pinCode"], [{ pinCode: "012345" }, "pinCode"], [{ pinCode: "60001" }, "pinCode"],
    [{ pinCode: "6000011" }, "pinCode"], [{ pinCode: "60000a" }, "pinCode"],
  ])("refuses %o in the browser without calling the server and focuses %s", async (bad, focus) => {
    const psu = psuWith(google);
    const p = page("complete-profile", psu);
    await settle();
    const good = { fullName: "Asha Verma", mobile: "9876543210", qualification: "CA", referral: "GOOGLE", pinCode: "600001", ...bad };
    for (const [k, v] of Object.entries(good)) p.elements[k].value = v;
    await p.submit();
    expect(psu.rpc).toHaveBeenCalledTimes(1);                 // only the initial my_student_profile read
    expect(p.els["#message"].hidden).toBe(false);
    expect(p.elements[focus].focus).toHaveBeenCalled();
    expect(p.location.replaced).toBeUndefined();
  });

  it("a server refusal names the field and stays on the form", async () => {
    const p = page("complete-profile", psuWith(google, async () => "invalid_mobile"));
    await settle();
    for (const [k, v] of Object.entries({ fullName: "Asha Verma", mobile: "9876543210", qualification: "CA", referral: "GOOGLE", pinCode: "600001" })) p.elements[k].value = v;
    await p.submit();
    expect(p.els["#message"].className).toContain("alert-warning");
    expect(p.elements.mobile.focus).toHaveBeenCalled();
    expect(p.location.replaced).toBeUndefined();
  });

  it("an owner (never required) is sent on to the dashboard routing", async () => {
    const p = page("complete-profile", psuWith({ ...google, required: false, completedAt: null }));
    await settle();
    expect(p.location.replaced).toBe("/dashboard/");
    expect(p.form.hidden).toBe(true);
  });
});

describe("dashboard asks students with missing answers first", () => {
  it("required → the profile form, and the dashboard data is not loaded", async () => {
    const psu = { profileRequired: vi.fn(async () => true), rpc: vi.fn() };
    const p = page("dashboard", psu);
    await settle();
    expect(p.location.replaced).toBe("/accounts/complete-profile/");
    expect(psu.rpc).not.toHaveBeenCalled();
  });
});

// D67 (issue #47, migration 0029): PIN Code.
describe("PIN Code", () => {
  const sql29 = read("../db/migrations/0029_student_pin_code.sql");
  const google = { required: true, pinCodeRequired: true, fullName: "Asha Verma", email: "asha@gmail.com", mobile: null,
    qualification: null, referralSource: null, pinCode: null, completedAt: null };

  it("the field is labelled, required and opens the numeric keyboard (text, so a PIN is never a number)", () => {
    expect(html).toContain('<label for="pin-code">PIN Code</label>');
    const input = html.match(/<input[^>]*id="pin-code"[^>]*>/)[0];
    for (const attr of ['type="text"', 'inputmode="numeric"', "required", 'autocomplete="postal-code"']) {
      expect(input).toContain(attr);
    }
    expect(input).not.toContain('type="number"');
    expect(input).not.toContain("maxlength");   // a pasted 7-digit typo must be refused, never truncated into another PIN
  });

  it("browser and database apply the same rule", () => {
    expect(pagesSrc).toContain("/^[1-9][0-9]{5}$/");
    expect(sql29.match(/'\^\[1-9\]\[0-9\]\{5\}\$'/g)).toHaveLength(2);   // table CHECK + function check
    expect(html).toContain('pattern="[1-9][0-9]{5}"');
  });

  it("an existing student with every 0028 answer but no PIN is sent to the form on sign-in and from the dashboard", async () => {
    const psu = { profileRequired: vi.fn(async () => true), rpc: vi.fn() };
    const p = page("dashboard", psu);
    await settle();
    expect(p.location.replaced).toBe("/accounts/complete-profile/");
  });

  it("the PIN-only visit keeps the other answers prefilled, and the saved PIN is shown as text", async () => {
    const saved = { ...google, required: false, mobile: "+919876543210", qualification: "CA", referralSource: "FRIEND", completedAt: "2026-11-12" };
    let p = page("complete-profile", { rpc: vi.fn(async () => saved) });
    await settle();
    expect(p.form.hidden).toBe(false);
    expect([p.elements.mobile.value, p.elements.qualification.value, p.elements.pinCode.value]).toEqual(["9876543210", "CA", ""]);
    p = page("complete-profile", { rpc: vi.fn(async () => ({ ...saved, pinCode: "110001", pinCodeRequired: false })) });
    await settle();
    expect(p.elements.pinCode.value).toBe("110001");
  });

  it("a server PIN refusal names the field and stays on the form", async () => {
    const psu = { rpc: vi.fn(async (fn) => (fn === "my_student_profile" ? google : "invalid_pin_code")) };
    const p = page("complete-profile", psu);
    await settle();
    for (const [k, v] of Object.entries({ fullName: "Asha Verma", mobile: "9876543210", qualification: "CA", referral: "GOOGLE", pinCode: "999999" })) p.elements[k].value = v;
    await p.submit();
    expect(p.els["#message"].textContent).toMatch(/PIN code/);
    expect(p.elements.pinCode.focus).toHaveBeenCalled();
    expect(p.location.replaced).toBeUndefined();
  });
});
