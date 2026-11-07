// D61 hosted checks on a Preview (dev database), anonymous visitor only: public pages, login (phone hidden), owner area refused,
// served owner-directory code is the reviewed one; phone + desktop, light + dark; axe WCAG A/AA; no horizontal overflow.
import { chromium } from "playwright-core";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
const [BASE, OUT, WT] = process.argv.slice(2); mkdirSync(OUT, { recursive: true });
const AXE = readFileSync(new URL("../axe/package/axe.min.js", import.meta.url), "utf8");
let pass = 0, fail = 0; const lines = []; const check = (ok, w) => { ok ? pass++ : fail++; lines.push(`${ok ? "PASS" : "FAIL"} ${w}`); };
const b = await chromium.launch({ channel: "chrome", headless: true });
for (const [label, vp] of [["phone", { width: 390, height: 844 }], ["desktop", { width: 1280, height: 900 }]]) for (const theme of ["light", "dark"]) {
  const tag = `${label}-${theme}`;
  const ctx = await b.newContext({ viewport: vp, colorScheme: theme, isMobile: label === "phone", bypassCSP: true }); // test browser only: lets axe be injected
  await ctx.addInitScript((t) => { try { localStorage.setItem("psu.theme", t); } catch {} }, theme);
  const page = await ctx.newPage(); const errs = []; page.on("pageerror", (e) => errs.push(e.message));
  for (const path of ["/", "/accounts/login/", "/admin/"]) {
    const r = await page.goto(BASE + path, { waitUntil: "networkidle" });
    check(r.status() === 200, `${tag} ${path}: HTTP ${r.status()}`);
    check(await page.getAttribute("html", "data-bs-theme") === theme, `${tag} ${path}: theme ${theme}`);
    const ov = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(ov <= 0, `${tag} ${path}: no horizontal overflow (${ov}px)`);
    await page.addScriptTag({ content: AXE });
    const v = await page.evaluate(async () => (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] })).violations.map((x) => `${x.id}(${x.nodes.length})`));
    check(v.length === 0, `${tag} ${path}: axe WCAG A/AA ${v.join(", ") || "none"}`);
    await page.screenshot({ path: `${OUT}/${tag}${path.replace(/\//g, "_") || "_"}.png`, fullPage: false });
    if (path === "/accounts/login/") check(!(await page.isVisible("details.phone-login")), `${tag}: phone login hidden`);
    if (path === "/admin/") {
      const txt = await page.textContent("body");
      check(!/Verified phones|Reveal number|Student details/.test(txt), `${tag}: anonymous owner page shows no directory or numbers`);
    }
  }
  check(errs.length === 0, `${tag}: no page errors ${errs.join("; ")}`);
  await ctx.close();
}
await b.close();
const served = await (await fetch(`${BASE}/admin/ui/students.js`)).text();
check(served === readFileSync(`${WT}/serverless/public/admin/ui/students.js`, "utf8"), "served admin/ui/students.js equals git");
for (const [u, want] of [["/api/admin/students?filter=phone-verified&offset=0", 401], ["/api/admin/students/00000000-0000-4000-8000-000000000000/details", 401]]) {
  const r = await fetch(BASE + u); check(r.status === want, `anonymous ${u}: ${r.status}`);
  check(/no-store/.test(r.headers.get("cache-control") || ""), `anonymous ${u}: no-store`);
}
const r = await fetch(`${BASE}/api/admin/students?filter=phone-verified&offset=0`, { headers: { "x-psu-session": "11111111-1111-4111-8111-111111111111", cookie: "__Secure-neon-auth.session_token=forged" } });
check(r.status === 401, `forged session cookie + random nonce on the directory: ${r.status}`);
lines.push(`summary: ${pass} PASS, ${fail} FAIL (anonymous only; owner and student sign-in not tested)`);
writeFileSync(`${OUT}/hosted.txt`, lines.join("\n") + "\n"); console.log(lines.filter((l) => !l.startsWith("PASS")).join("\n")); process.exit(fail ? 1 : 0);
