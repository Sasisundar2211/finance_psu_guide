// D91 audit: EVERY /api/admin/* route (read from the router source, so a new route cannot be missed) answers 401 with no
// session and 403 for a signed-in student (the SQL owner check, 42501), never runs its handler first, and is never cacheable.
// The public catalogue reads keep the 10-second edge window (D89) and nothing else.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { handleCms } from "../lib/cms/handler.js";

const ORIGIN = "https://phase9-dev.finance-psu-guide.pages.dev";
const U = "11111111-1111-4111-8111-111111111111";
const ID = "44444444-4444-4444-8444-444444444444";
const N = "33333333-3333-4333-8333-333333333333";
const SESSION = { user: { id: U }, session: { id: "22222222-2222-4222-8222-222222222222", userId: U } };

const src = readFileSync(new URL("../lib/cms/http.mjs", import.meta.url), "utf8");
const routes = [...src.matchAll(/\['(GET|POST|PATCH|PUT|DELETE)', re\([`'](\/api\/admin\/[^`']+)[`']\)/g)]
  .map(([, method, path]) => [method, path.replace(/\$\{ID\}/g, ID).replace(/\$\{SLOT\}/g, "hero")
    .replace(/\(([a-z-]+)(\|[a-z-]+)+\)/g, "$1")]);                      // a regex alternation → its first value
routes.push(["GET", `/api/admin/assets/${ID}/preview`]);   // routed before the owner table, same gate

function send([method, path], { nonce = N, student = false } = {}) {
  const calls = [];
  const sql = vi.fn(async (text) => {
    const fn = /app_private\.(\w+)\(/.exec(text)[1];
    calls.push(fn);
    if (student) throw Object.assign(new Error("not owner"), { code: "42501" });
    return [{ r: fn === "cms_actor" ? U : {} }];
  });
  const headers = new Headers({ cookie: "__Secure-neon-auth.session_token=tok.sig", origin: ORIGIN });
  if (nonce) headers.set("x-psu-session", nonce);
  const write = method !== "GET";
  if (write && method !== "DELETE") headers.set("content-type", "application/json");
  const req = new Request(ORIGIN + path, { method, headers, body: write && method !== "DELETE" ? "{}" : undefined });
  return handleCms(req, { CMS_BUCKET: {}, CMS_R2_PREFIX: "dev" }, { sql, fetchSession: vi.fn(async () => SESSION) })
    .then((res) => ({ res, calls }));
}

describe("D91 every /api/admin/* route is owner-only and never cached", () => {
  it("the router source yields the full owner route table", () => {
    expect(routes.length).toBeGreaterThan(60);
    expect(routes.some(([m, p]) => m === "POST" && p.endsWith("/plans"))).toBe(true);                // mock / course prices
    expect(routes.some(([, p]) => p.startsWith("/api/admin/item-free/"))).toBe(true);                 // Free toggle
    expect(routes.some(([, p]) => p.startsWith(`/api/admin/students/${ID}/access`))).toBe(true);      // grants
  });
  it.each(routes)("%s %s → 401 with no session, no database call", async (method, path) => {
    const { res, calls } = await send([method, path], { nonce: null });
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
    expect(res.headers.get("cache-control")).toBe("private, no-store, max-age=0");
  });
  it.each(routes)("%s %s → 403 for a student; only the owner check ran", async (method, path) => {
    const { res, calls } = await send([method, path], { student: true });
    expect(res.status).toBe(403);
    expect(calls.length).toBe(1);
    expect(res.headers.get("cache-control")).toBe("private, no-store, max-age=0");
  });
});
