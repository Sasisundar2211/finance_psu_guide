// D62 PoC browser test against the harness (server.mjs: real handler + real local SQL + MOCK Auth0/SMS).
// Desktop 1280 and phone 390 widths, light and dark themes: phone-only sign-up, wrong code, sign-in, sign-out,
// returning sign-in (same account), axe WCAG 2.x A/AA, no horizontal overflow. Screenshots to OUT.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const [BASE, DBNAME, OUT, PSQL = "psql"] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const AXE = readFileSync(process.env.AXE_JS || new URL("../../../../tools/axe/package/axe.min.js", import.meta.url), "utf8"); // axe-core 4.10.2 bundle
const db = (q) => execFileSync(PSQL, ["-X", "-tA", `postgresql://postgres:postgres@127.0.0.1:55432/${DBNAME}`, "-c", q], { encoding: "utf8" }).trim();
let pass = 0, fail = 0; const lines = [];
const check = (ok, what) => { ok ? pass++ : fail++; lines.push(`${ok ? "PASS" : "FAIL"} ${what}`); };

const browser = await chromium.launch({ channel: "chrome", headless: true });
const runs = [["desktop", { width: 1280, height: 900 }, "light", "+919812340001"], ["phone", { width: 390, height: 844 }, "light", "+919812340002"],
              ["desktop", { width: 1280, height: 900 }, "dark", "+919812340003"], ["phone", { width: 390, height: 844 }, "dark", "+919812340004"]];
for (const [label, viewport, theme, phone] of runs) {
  const tag = `${label}-${theme}`;
  const ctx = await browser.newContext({ viewport, colorScheme: theme, isMobile: label === "phone", hasTouch: label === "phone" });
  await ctx.addInitScript((t) => { try { localStorage.setItem("psu.theme", t); } catch {} }, theme);
  await ctx.route("https://cdn.jsdelivr.net/**", (r) => r.abort());
  const page = await ctx.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  const outbox = async () => (await (await fetch(`${BASE}/__mock/outbox`)).json()).filter((m) => m.to === phone).pop();
  const a11y = async (step) => {
    await page.addScriptTag({ content: AXE });
    const r = await page.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] })).violations.map((v) => `${v.id}(${v.nodes.length})`));
    check(r.length === 0, `${tag} ${step}: axe WCAG A/AA violations: ${r.join(", ") || "none"}`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(overflow <= 0, `${tag} ${step}: no horizontal overflow (${overflow}px)`);
  };

  await page.goto(`${BASE}/accounts/mobile/`);
  check(await page.getAttribute("html", "data-bs-theme") === theme, `${tag}: theme applied (${await page.getAttribute("html", "data-bs-theme")})`);
  check(await page.isVisible("#mobile-form") && !(await page.isVisible("#google")), `${tag}: mobile form shown; no Google here (D62-2)`);
  await page.screenshot({ path: `${OUT}/${tag}-1-start.png`, fullPage: true });
  await a11y("start");

  await page.fill("#mobile", "12345"); await page.click("#send");
  check((await page.textContent("#mobile-error")).includes("valid 10-digit"), `${tag}: invalid number explained next to the field`);
  check(await page.getAttribute("#mobile", "aria-invalid") === "true", `${tag}: field marked aria-invalid`);

  await page.fill("#mobile", phone.slice(3)); await page.click("#send");
  await page.waitForSelector("#code-form:not([hidden])");
  check(await page.evaluate(() => document.activeElement.id) === "code", `${tag}: focus moves to the code field`);
  check(/Resend code in \d+ s/.test(await page.textContent("#resend")) && await page.isDisabled("#resend"), `${tag}: resend countdown running`);
  check(!(await page.textContent("#sent-to")).includes(phone.slice(3, 8)), `${tag}: the page shows the number masked`);
  await page.screenshot({ path: `${OUT}/${tag}-2-code.png`, fullPage: true });
  await a11y("code");

  const sms = await outbox();
  const wrong = sms.code === "000000" ? "111111" : "000000";
  await page.fill("#code", wrong); await page.click("#verify");
  await page.waitForFunction(() => document.querySelector("#code-error").textContent.length > 0);
  check((await page.textContent("#code-error")).includes("wrong or has expired"), `${tag}: wrong code refused with a clear message`);
  check(!(await page.evaluate(() => localStorage.getItem("psu.session"))), `${tag}: no session after a wrong code`);

  await page.fill("#code", sms.code); await page.click("#verify");
  await page.waitForSelector("#signed-in:not([hidden])");
  const nonce = await page.evaluate(() => localStorage.getItem("psu.session"));
  check(/^[0-9a-f-]{36}$/.test(nonce || ""), `${tag}: signed in; session nonce stored`);
  const cookies = await ctx.cookies();
  const c = cookies.find((k) => k.name === "__Host-psu-a0");
  check(c && c.httpOnly && c.secure && c.sameSite === "Lax", `${tag}: session cookie HttpOnly, Secure, SameSite=Lax`);
  const pid = db(`SELECT principal_id FROM app_private.identity_link WHERE phone_e164 = '${phone}'`);
  check(/^[0-9a-f-]{36}$/.test(pid), `${tag}: account created from the phone number alone`);
  check(db(`SELECT count(*) FROM neon_auth."user" WHERE id = '${pid}'`) === "0", `${tag}: no e-mail identity exists for it`);
  check(db(`SELECT source FROM cms.entitlements e JOIN cms.courses k ON k.id = e.course_id WHERE e.user_id = '${pid}' AND k.title = 'AAI Finance Course Bundle'`) === "free-registered",
        `${tag}: free AAI entitlement granted`);
  check(db(`SELECT active_session_nonce FROM public.profiles WHERE user_id = '${pid}'`) === nonce, `${tag}: browser nonce is the active session`);
  await page.screenshot({ path: `${OUT}/${tag}-3-signed-in.png`, fullPage: true });
  await a11y("signed-in");

  await page.click("#signout");
  await page.waitForURL(`${BASE}/accounts/mobile/`); await page.waitForSelector("#mobile-form");
  check(!(await page.evaluate(() => localStorage.getItem("psu.session"))), `${tag}: sign-out clears the nonce`);
  check(!(await ctx.cookies()).some((k) => k.name === "__Host-psu-a0" && k.value), `${tag}: sign-out clears the cookie`);
  check(db(`SELECT count(*) FROM app_private.ext_session WHERE principal_id = '${pid}' AND revoked_at IS NULL`) === "0", `${tag}: session revoked in the database`);

  await page.fill("#mobile", phone.slice(3)); await page.click("#send");
  await page.waitForSelector("#code-form:not([hidden])");
  await page.fill("#code", (await outbox()).code); await page.click("#verify");
  await page.waitForSelector("#signed-in:not([hidden])");
  check(db(`SELECT count(*) FROM app_private.identity_link WHERE phone_e164 = '${phone}'`) === "1"
        && db(`SELECT principal_id FROM app_private.identity_link WHERE phone_e164 = '${phone}'`) === pid, `${tag}: returning sign-in is the same account`);
  check(db(`SELECT count(*) FROM cms.entitlements WHERE user_id = '${pid}'`) === "1", `${tag}: no duplicate entitlement`);
  check(errors.length === 0, `${tag}: no page errors (${errors.join("; ") || "none"})`);
  await ctx.close();
}
check(db(`SELECT count(*) FROM neon_auth."user"`) === "2" && db(`SELECT count(*) FROM public.principal p JOIN neon_auth."user" u ON u.id = p.id`) === "2",
      "existing e-mail and Google students untouched (2 users, same ids)");
await browser.close();
lines.push(`summary: ${pass} PASS, ${fail} FAIL (mock Auth0/SMS; real handler, real local SQL)`);
writeFileSync(`${OUT}/e2e.txt`, lines.join("\n") + "\n");
console.log(lines.join("\n"));
process.exit(fail ? 1 : 0);
