// D86: per-item Free / Paid pricing — Worker routes (owner and public) and the owner form helpers.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { handleCms } from "../lib/cms/handler.js";
import { priceLabel, readPrice, rupeesToPaise } from "../public/admin/ui/item-price.js";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const ORIGIN = "https://phase9-dev.finance-psu-guide.pages.dev";
const U = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const N = "33333333-3333-4333-8333-333333333333";
const C = "66666666-6666-4666-8666-666666666666";
const P = "44444444-4444-4444-8444-444444444444";
const M = "55555555-5555-4555-8555-555555555555";
const dbErr = (code, message = "x") => Object.assign(new Error(message), { code });

function setup(results = {}) {
  const calls = [];
  const sql = vi.fn(async (text, params) => {
    const fn = /app_private\.(\w+)\(/.exec(text)[1];
    calls.push({ fn, params });
    const r = fn in results ? results[fn] : fn === "cms_actor" ? U : {};
    if (r instanceof Error) throw r;
    return [{ r: typeof r === "function" ? r(params) : r }];
  });
  const bucket = { put: vi.fn(), get: vi.fn(), head: vi.fn(), delete: vi.fn(async () => {}) };
  const env = { CMS_BUCKET: bucket, CMS_R2_PREFIX: "dev" };
  const deps = { sql, fetchSession: async () => ({ user: { id: U }, session: { id: S, userId: U } }), waitUntil: () => {} };
  const send = (path, method = "GET", body) => {
    const headers = new Headers({ cookie: "__Secure-neon-auth.session_token=tok.sig", "x-psu-session": N, origin: ORIGIN });
    if (body) headers.set("content-type", "application/json");
    return handleCms(new Request(ORIGIN + path, { method, headers, body: body ? JSON.stringify(body) : undefined }), env, deps);
  };
  return { calls, send, bucket, params: (fn) => calls.find((c) => c.fn === fn)?.params, fns: () => calls.map((c) => c.fn) };
}

describe("D86 owner routes", () => {
  it("PUT /api/admin/item-prices/:kind/:id → cms_set_item_price(kind, id, paise, days, onSale)", async () => {
    const t = setup({ cms_set_item_price: { id: P, kind: "asset", targetId: C, pricePaise: 4900, validityDays: 365, onSale: true } });
    const res = await t.send(`/api/admin/item-prices/asset/${C}`, "PUT", { pricePaise: 4900, validityDays: 365, onSale: true });
    expect(res.status).toBe(200);
    expect(t.params("cms_set_item_price")).toEqual([U, S, N, "asset", C, 4900, 365, true]);
  });
  it("a price outside ₹1 – ₹1,00,000 or a fractional paise never reaches the database", async () => {
    for (const bad of [{ pricePaise: 50, validityDays: 30 }, { pricePaise: 199.5, validityDays: 30 }, { pricePaise: 19900, validityDays: 0 }]) {
      const t = setup();
      expect((await t.send(`/api/admin/item-prices/subject/${C}`, "PUT", bad)).status).toBe(422);
      expect(t.fns()).not.toContain("cms_set_item_price");
    }
  });
  it("only subjects, chapters and documents take a price; only subjects, chapters and mock tests take Free", async () => {
    const t = setup();
    expect((await t.send(`/api/admin/item-prices/course/${C}`, "PUT", { pricePaise: 100, validityDays: 1 })).status).toBe(404);
    expect((await t.send(`/api/admin/item-free/asset/${C}`, "POST", { free: true })).status).toBe(404);
    expect(t.fns()).not.toContain("cms_set_item_price");
    expect(t.fns()).not.toContain("cms_set_item_free");
  });
  it("POST item-free and DELETE item-prices", async () => {
    const t = setup({ cms_set_item_free: { kind: "mock", id: M, free: true }, cms_clear_item_price: { targetId: C, cleared: true } });
    expect((await t.send(`/api/admin/item-free/mock/${M}`, "POST", { free: true })).status).toBe(200);
    expect(t.params("cms_set_item_free")).toEqual([U, S, N, "mock", M, true]);
    expect((await t.send(`/api/admin/item-free/mock/${M}`, "POST", { free: "yes" })).status).toBe(422);
    expect((await t.send(`/api/admin/item-prices/${C}`, "DELETE")).status).toBe(200);
    expect(t.params("cms_clear_item_price")).toEqual([U, S, N, C]);
  });
});

describe("D86 public price list", () => {
  it("GET /api/prices calls the proof-free function and returns only prices and free lists", async () => {
    const t = setup({ cms_public_item_prices: { prices: [{ id: P, kind: "asset", targetId: C, pricePaise: 4900, validityDays: 365, title: "Notes" }],
                                                free: [{ kind: "subject", id: M }], extra: "dropped" } });
    const res = await t.send("/api/prices");
    expect(res.status).toBe(200);
    expect(t.params("cms_public_item_prices")).toEqual([]);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["free", "prices"]);
    expect(body.prices[0].pricePaise).toBe(4900);
  });
});

describe("D86 owner form helpers", () => {
  it("rupees become whole paise within ₹1 – ₹1,00,000", () => {
    expect([rupeesToPaise("199"), rupeesToPaise("199.50"), rupeesToPaise("1,000"), rupeesToPaise("1")]).toEqual([19900, 19950, 100000, 100]);
    for (const bad of ["", "0.5", "abc", "100001", "1.234", "-5"]) expect(rupeesToPaise(bad)).toBeNull();
  });
  it("a blank price means 'sold only through a course or bundle'; a bad one is a message, never a request", () => {
    expect(readPrice({ priceRupees: "", validityDays: "365" })).toBeNull();
    expect(readPrice({ priceRupees: "49", validityDays: "30" })).toEqual({ pricePaise: 4900, validityDays: 30, onSale: true });
    expect(() => readPrice({ priceRupees: "0", validityDays: "30" })).toThrow(/₹1 to ₹1,00,000/);
    expect(() => readPrice({ priceRupees: "49", validityDays: "0" })).toThrow(/1 to 3650/);
  });
  it("each item reads Free, its price, or Paid without a price", () => {
    expect(priceLabel({ free: true, price: null })).toBe("Free");
    expect(priceLabel({ free: false, price: null })).toBe("Paid, no price set");
    expect(priceLabel({ free: false, price: { pricePaise: 19900, validityDays: 365, onSale: false } })).toBe("₹199 / 365 days (off sale)");
  });
  it("upload forms offer the price next to Paid, and a failed price never re-uploads the file", () => {
    for (const f of ["public/admin/ui/resources.js", "public/admin/ui/papers.js"]) {
      const src = read(f);
      expect(src).toContain("...priceFields(");
      expect(src).toMatch(/try \{ await ctx\.api\.setItemPrice\('asset', made\.id, price\); \} catch \{ unpriced\.push/);
    }
    expect(read("public/admin/ui/mocks.js")).toContain("ctx.api.setItemFree('mock', m.id, true)");
  });
});

// D88 (0036): the owner's Publish / Unpublish of a subject or chapter.
describe("D88 node-published route", () => {
  it("POST /api/admin/node-published/:kind/:id → cms_set_node_published(kind, id, published)", async () => {
    const t = setup({ cms_set_node_published: { id: C, publishedAt: "2026-12-06T00:00:00Z" } });
    expect((await t.send(`/api/admin/node-published/subject/${C}`, "POST", { published: true })).status).toBe(200);
    expect(t.params("cms_set_node_published")).toEqual([U, S, N, "subject", C, true]);
    expect((await t.send(`/api/admin/node-published/chapter/${C}`, "POST", { published: false })).status).toBe(200);
  });
  it("only subjects and chapters, and only a real boolean, reach the database", async () => {
    const t = setup();
    expect((await t.send(`/api/admin/node-published/course/${C}`, "POST", { published: true })).status).toBe(404);
    expect((await t.send(`/api/admin/node-published/subject/${C}`, "POST", { published: "yes" })).status).toBe(422);
    expect(t.fns()).not.toContain("cms_set_node_published");
  });
  it("the admin offers Publish / Unpublish on subjects, folders and chapters", () => {
    const src = read("public/admin/ui/resources.js");
    expect(src).toContain("ctx.api.setNodePublished(kind, n.id, !on)");
    expect(src.match(/publishControls\(ctx, '(subject|chapter)'/g)).toHaveLength(3);
  });
});
