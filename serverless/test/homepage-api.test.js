// D48 (migration 0021): owner-managed homepage hero image and module cards through the Worker.
// Real adapters + router + service; only the network edges are stubbed (Neon Auth get-session, SQL, R2, edge cache).
// The database rules are proven in db/tests/test_0021_homepage_content.py; here: the owner gate runs before any byte
// is read, input is checked before the database, images are typed by their bytes and stored under server keys (and
// removed again if the database refuses), and the public /api/home read is session-free and edge-cached.
import { describe, expect, it, vi } from "vitest";
import { handleCms } from "../lib/cms/handler.js";

const ORIGIN = "https://phase9-dev.finance-psu-guide.pages.dev";
const U = "11111111-1111-4111-8111-111111111111";
const S = "22222222-2222-4222-8222-222222222222";
const N = "33333333-3333-4333-8333-333333333333";
const SESSION = { user: { id: U }, session: { id: S, userId: U } };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70]);

function bucket() {
  const objects = new Map();
  return {
    objects,
    put: vi.fn(async (k, v) => { objects.set(k, v); }),
    get: vi.fn(async (k) => (objects.has(k) ? { body: objects.get(k) } : null)),
    head: vi.fn(async (k) => (objects.has(k) ? {} : null)),
    delete: vi.fn(async (k) => { objects.delete(k); }),
  };
}

function memoryCache() {
  const store = new Map();
  return {
    store,
    match: vi.fn(async (req) => store.get(req.url)?.clone()),
    put: vi.fn(async (req, res) => { store.set(req.url, res.clone()); }),
  };
}

function setup({ session = SESSION, results = {}, cache } = {}) {
  const calls = [];
  const sql = vi.fn(async (text, params) => {
    const fn = /app_private\.(\w+)\(/.exec(text)[1];
    calls.push({ fn, params });
    const r = fn in results ? results[fn] : fn === "cms_actor" ? U : {};
    if (r instanceof Error) throw r;
    return [{ r: typeof r === "function" ? r(params) : r }];
  });
  const fetchSession = vi.fn(async () => session);
  const env = { CMS_BUCKET: bucket(), CMS_R2_PREFIX: "dev" };
  const waits = [];
  const send = (path, { method = "GET", nonce = N, origin = ORIGIN, body, type,
                        cookie = "__Secure-neon-auth.session_token=tok.sig" } = {}) => {
    const headers = new Headers();
    if (cookie) headers.set("cookie", cookie);
    if (nonce) headers.set("x-psu-session", nonce);
    if (origin) headers.set("origin", origin);
    if (type) headers.set("content-type", type);
    return handleCms(new Request(ORIGIN + path, { method, headers, body }), env, { sql, fetchSession, cache, waitUntil: (p) => waits.push(p) });
  };
  const fns = () => calls.map((c) => c.fn);
  const params = (fn) => calls.find((c) => c.fn === fn)?.params;
  return { send, fns, params, env, fetchSession, waits };
}

const dbErr = (code, message = "x") => Object.assign(new Error(message), { code });
const patch = (body) => ({ method: "PATCH", type: "application/json", body: JSON.stringify(body) });
const form = (meta, bytes = PNG, name = "art.png", type = "image/png") => {
  const fd = new FormData();
  fd.set("metadata", JSON.stringify(meta));
  if (bytes !== null) fd.set("file", new File([bytes], name, { type }));
  return { method: "POST", body: fd };
};

describe("owner gate (REQ-CMS-09 applied to D48)", () => {
  it.each([
    ["GET", "/api/admin/homepage"],
    ["PATCH", "/api/admin/homepage/previous-papers", { version: 1, availability: "available" }],
  ])("%s %s → a student gets 403 and only the owner check runs", async (method, path, body) => {
    const t = setup({ results: { cms_actor: dbErr("42501") } });
    const res = await t.send(path, body ? patch(body) : { method });
    expect(res.status).toBe(403);
    expect(t.fns()).toEqual(["cms_actor"]);
    expect(t.params("cms_actor")).toEqual([U, S, N, true]);
  });

  it("an image upload is refused before the body is parsed; nothing is stored", async () => {
    const t = setup({ results: { cms_actor: dbErr("42501") } });
    expect((await t.send("/api/admin/homepage/hero/image", form({ version: 1, imageAlt: "Banner" }))).status).toBe(403);
    expect(t.env.CMS_BUCKET.put).not.toHaveBeenCalled();
  });

  it("signed out → 401 with no database call; cross-origin write → 403 before anything", async () => {
    const out = setup({ session: null });
    expect((await out.send("/api/admin/homepage", { cookie: null })).status).toBe(401);
    expect(out.fns()).toEqual([]);
    const cross = setup();
    expect((await cross.send("/api/admin/homepage/hero", { ...patch({ version: 1, image: null }), origin: "https://evil.example" })).status).toBe(403);
    expect(cross.fns()).toEqual([]);
  });

  it("an unknown slot is not a route", async () => {
    const t = setup();
    expect((await t.send("/api/admin/homepage/footer", patch({ version: 1, title: "x" }))).status).toBe(404);
    expect(t.fns()).not.toContain("cms_update_homepage");
  });
});

describe("text, availability and restore-default edits", () => {
  it("passes slot, version and only the given fields; trims text; null = default", async () => {
    const t = setup({ results: { cms_update_homepage: (p) => ({ slot: p[3], version: p[4] + 1 }) } });
    const res = await t.send("/api/admin/homepage/study-material",
      patch({ version: 3, title: "  Study Material ", subtitle: null, availability: "available" }));
    expect(res.status).toBe(200);
    const p = t.params("cms_update_homepage");
    expect(p.slice(3, 5)).toEqual(["study-material", 3]);
    expect(JSON.parse(p[5])).toEqual({ title: "Study Material", subtitle: null, availability: "available" });
  });

  it("restore default artwork is {image: null}; any other image value is refused", async () => {
    const t = setup();
    await t.send("/api/admin/homepage/mock-tests", patch({ version: 1, image: null }));
    expect(JSON.parse(t.params("cms_update_homepage")[5])).toEqual({ image: null });
    const bad = setup();
    expect((await bad.send("/api/admin/homepage/mock-tests", patch({ version: 1, image: "x" }))).status).toBe(422);
    expect(bad.fns()).not.toContain("cms_update_homepage");
  });

  it.each([
    ["hero", { version: 1, title: "Welcome" }],
    ["hero", { version: 1, availability: "available" }],
    ["hero", { version: 1, heroText: { url: "https://evil.example" } }],
    ["hero", { version: 1, heroText: { line1: "x".repeat(41) } }],
    ["hero", { version: 1, heroText: { line1: 7 } }],
    ["hero", { version: 1, heroText: "x" }],
    ["hero", { version: 1, heroText: { line1: "a\u0000b" } }],
    ["mock-tests", { version: 1, heroText: { line1: "x" } }],
    ["previous-papers", { version: 1, title: "x".repeat(61) }],
    ["previous-papers", { version: 1, subtitle: "x".repeat(201) }],
    ["previous-papers", { version: 1, availability: "live" }],
    ["previous-papers", { version: 1, imageAlt: "" }],
    ["previous-papers", { version: 1, unknown: "x" }],
    ["previous-papers", { version: 1 }],
    ["previous-papers", { title: "No version" }],
  ])("%s %j → 422 before the database", async (slot, body) => {
    const t = setup();
    expect((await t.send(`/api/admin/homepage/${slot}`, patch(body))).status).toBe(422);
    expect(t.fns()).not.toContain("cms_update_homepage");
  });

  it("D51: banner text reaches the database trimmed, empties dropped; no text left restores the shipped wording", async () => {
    const t = setup({ results: { cms_update_homepage: (p) => ({ slot: p[3], version: p[4] + 1, heroText: JSON.parse(p[5]).heroText }) } });
    const res = await t.send("/api/admin/homepage/hero", patch({ version: 1, heroText: { line1: " Your Path to ", tag1: "  " } }));
    expect(res.status).toBe(200);
    expect(JSON.parse(t.params("cms_update_homepage")[5])).toEqual({ heroText: { line1: "Your Path to" } });
    const none = setup({ results: { cms_update_homepage: (p) => ({ slot: p[3], version: p[4] + 1, heroText: null }) } });
    await none.send("/api/admin/homepage/hero", patch({ version: 1, heroText: { line1: "" } }));
    expect(JSON.parse(none.params("cms_update_homepage")[5])).toEqual({ heroText: null });
  });

  it("D51: a database without 0022 ignores banner text, so the owner is told it was not saved", async () => {
    const t = setup({ results: { cms_update_homepage: (p) => ({ slot: p[3], version: p[4] + 1 }) } });
    const res = await t.send("/api/admin/homepage/hero", patch({ version: 1, heroText: { line1: "Lost" } }));
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).toContain("cannot be saved yet");
    const card = await t.send("/api/admin/homepage/mock-tests", patch({ version: 1, title: "Fine" }));
    expect(card.status).toBe(200);
  });

  it("a stale version comes back as a 409 the owner can act on", async () => {
    const t = setup({ results: { cms_update_homepage: dbErr("PSU09", "CONFLICT") } });
    const res = await t.send("/api/admin/homepage/previous-papers", patch({ version: 1, availability: "available" }));
    expect(res.status).toBe(409);
    expect((await res.json()).message).toMatch(/Reload/);
  });
});

describe("image replacement", () => {
  it.each([[PNG, "png", "image/png"], [JPG, "jpg", "image/jpeg"]])(
    "types the image by its bytes and stores <env>/images/<id>.%s with its description", async (bytes, ext, contentType) => {
      const t = setup({ results: { cms_set_homepage_image: (p) => ({ slot: p[3], imageId: JSON.parse(p[5]).imageId }) } });
      const res = await t.send("/api/admin/homepage/hero/image", form({ version: 2, imageAlt: " New banner " }, bytes, "x.webp", "image/webp"));
      expect(res.status).toBe(200);
      const [, , , slot, version, raw] = t.params("cms_set_homepage_image");
      const sent = JSON.parse(raw);
      expect([slot, version]).toEqual(["hero", 2]);
      expect(sent).toEqual({ imageId: sent.imageId, storageKey: `dev/images/${sent.imageId}.${ext}`, contentType,
                             byteSize: bytes.length, imageAlt: "New banner" });
      expect(t.env.CMS_BUCKET.put.mock.calls[0][0]).toBe(sent.storageKey);
    });

  it("a description is required; a PDF named .png and an image over 2 MB are refused; nothing stored", async () => {
    const cases = [
      form({ version: 1 }),
      form({ version: 1, imageAlt: "x".repeat(251) }),
      form({ version: 1, imageAlt: "Art" }, "%PDF-1.7", "art.png"),
    ];
    for (const req of cases) {
      const t = setup();
      expect((await t.send("/api/admin/homepage/study-material/image", req)).status).toBe(422);
      expect(t.env.CMS_BUCKET.put).not.toHaveBeenCalled();
    }
    const big = new Uint8Array(2 * 1024 * 1024 + 1);
    big.set(PNG);
    const t = setup();
    expect((await t.send("/api/admin/homepage/study-material/image", form({ version: 1, imageAlt: "Art" }, big))).status).toBe(413);
    expect(t.env.CMS_BUCKET.put).not.toHaveBeenCalled();
  });

  it("a database refusal (stale version) deletes the image it just stored", async () => {
    const t = setup({ results: { cms_set_homepage_image: dbErr("PSU09", "CONFLICT") } });
    expect((await t.send("/api/admin/homepage/mock-tests/image", form({ version: 1, imageAlt: "Art" }))).status).toBe(409);
    expect(t.env.CMS_BUCKET.objects.size).toBe(0);
  });
});

describe("public homepage read (GET /api/home)", () => {
  it("no session; announcements + owner changes in one edge-cached answer", async () => {
    const cache = memoryCache();
    const t = setup({ cache, results: {
      cms_public_announcements: [{ id: "a", title: "Notified" }],
      cms_public_homepage: { "previous-papers": { availability: "available" } },
    } });
    const first = await t.send("/api/home?x=1", { nonce: null, cookie: null });
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("public, max-age=30, s-maxage=60");
    expect(await first.json()).toEqual({ announcements: [{ id: "a", title: "Notified" }],
                                         homepage: { "previous-papers": { availability: "available" } } });
    await Promise.all(t.waits);
    const second = await t.send("/api/home", { nonce: null, cookie: null });
    expect(second.headers.get("x-psu-cache")).toBe("hit");
    expect(t.fns().sort()).toEqual(["cms_public_announcements", "cms_public_homepage"]);
    expect(t.fetchSession).not.toHaveBeenCalled();
  });

  it("a non-object database answer becomes {} (the shipped homepage), never an error", async () => {
    const t = setup({ results: { cms_public_announcements: null, cms_public_homepage: null } });
    expect(await (await t.send("/api/home", { nonce: null })).json()).toEqual({ announcements: [], homepage: {} });
  });

  it("a homepage image is served through /api/thumbs only while the database says it is in use", async () => {
    const IMG = "77777777-7777-4777-8777-777777777777";
    const t = setup({ results: { cms_public_image: { storageKey: `dev/images/${IMG}.webp`, contentType: "image/webp" } } });
    t.env.CMS_BUCKET.objects.set(`dev/images/${IMG}.webp`, "webp-bytes");
    const res = await t.send(`/api/thumbs/${IMG}`, { nonce: null, cookie: null });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    const gone = setup({ results: { cms_public_image: null } });
    expect((await gone.send(`/api/thumbs/${IMG}`, { nonce: null })).status).toBe(404);
  });
});
