// Real adapters for the owner CMS core (lib/cms/service.mjs) on the Phase 9 stack:
// Neon Auth identity, Neon Postgres as psu_worker, private R2. Replaces the supplied
// package's TEST-ONLY `x-test-role` fakes. Everything fails closed.
//
// Identity: exactly what /api/session/claim trusts — Neon Auth itself validates the
// session cookie (get-session through the same proxy), giving user + session ids.
// The single-active-session nonce comes from the `x-psu-session` header. Neither is
// trusted here: every database function re-checks (user, session, nonce) against the
// CURRENT claimed session, and owner membership, inside its own transaction
// (db/migrations/0003_owner_cms.sql, app_private.cms_actor).
import { forwardToNeonAuth } from "../auth-proxy.js";
import { CmsError } from "./validation.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const R2_PREFIXES = Object.freeze(["dev", "prod"]);

/** Postgres error → CmsError (SQLSTATEs defined by migration 0003). Unknown → rethrow (500). */
export function mapDbError(err) {
  const code = err && err.code;
  const msg = String((err && err.message) || "");
  if (code === "28000") return new CmsError("UNAUTHORIZED", 401, "Please log in again");
  if (code === "PSU01") return new CmsError("SESSION_CONFLICT", 409, "Signed in on another device");
  if (code === "42501") return new CmsError("FORBIDDEN", 403, "Owner access required");
  if (code === "PSU04" || code === "23503") return new CmsError("NOT_FOUND", 404, "Not found");
  if (code === "PSU09") {
    const known = ["CONFLICT", "NOT_DRAFT", "NOT_APPROVED", "ACCESS_POLICY_PENDING", "NOT_PUBLISHED", "PAPER_METADATA_REQUIRED"];
    const c = known.find((k) => msg === k) || "CONFLICT";
    const text = {
      CONFLICT: "This item changed in the meantime. Reload and try again.",
      NOT_DRAFT: "Only drafts can be changed. Unpublish first.",
      NOT_APPROVED: "Rights and editorial approval are required first.",
      ACCESS_POLICY_PENDING: "Choose an approved access rule before publishing.",
      NOT_PUBLISHED: "This item is not published.",
      PAPER_METADATA_REQUIRED: "Previous papers need paper details.",
    }[c];
    return new CmsError(c, 409, text);
  }
  if (code === "23505") return new CmsError("CONFLICT", 409, "Already exists");
  if (code === "23514" || code === "22P02" || code === "23502") return new CmsError("INVALID_INPUT", 422, "Invalid input");
  return err;
}

/**
 * Per-request adapters. `ctx.proof` is filled by identity.require*() and read by the
 * db adapter, so the CMS core keeps its adapter interface unchanged.
 */
export function createCmsAdapters(request, env, { sql, fetchSession }) {
  const ctx = { proof: null, pending: null };

  async function verify() {
    if (ctx.pending) return ctx.pending; // once per request (the router and service both ask)
    ctx.pending = (async () => {
      const nonce = request.headers.get("x-psu-session");
      if (!UUID.test(String(nonce))) throw new CmsError("UNAUTHORIZED", 401, "Please log in again");
      let session;
      try {
        session = await fetchSession(request, env);
      } catch {
        throw new CmsError("AUTH_UNAVAILABLE", 503, "Sign-in service unavailable");
      }
      const userId = session?.user?.id;
      const sessionId = session?.session?.id;
      if (!UUID.test(String(userId)) || !UUID.test(String(sessionId)) || session.session.userId !== userId) {
        // No live login. If this browser's nonce was superseded by a newer login, say so
        // (D20: session_conflict); the claim Worker revoked this cookie, so only the
        // nonce tells a displaced browser from an expired one (migration 0004). Both
        // answers deny access; a failed lookup falls back to 401.
        // R1: only a browser that still sends a Neon Auth session cookie (a displaced one keeps
        // its revoked cookie) can be "displaced"; a cookie-less caller gets 401 with no DB call,
        // so random-nonce requests cannot wake the database.
        let superseded = false;
        if (/(?:^|;\s*)__Secure-neon-auth\.session_token=/.test(request.headers.get("cookie") || "")) {
          try { superseded = (await call("cms_nonce_superseded", [nonce], { proof: false })) === true; } catch { /* 401 */ }
        }
        if (superseded) throw new CmsError("SESSION_CONFLICT", 409, "Signed in on another device");
        throw new CmsError("UNAUTHORIZED", 401, "Please log in again");
      }
      return { userId, sessionId, nonce };
    })();
    return ctx.pending;
  }

  async function call(fn, args = [], { proof = true } = {}) {
    const p = proof ? ctx.proof : null;
    if (proof && !p) throw new CmsError("UNAUTHORIZED", 401, "Please log in again"); // fail closed
    const all = proof ? [p.userId, p.sessionId, p.nonce, ...args] : args;
    const ph = all.map((_, i) => `$${i + 1}`).join(", ");
    let rows;
    try {
      rows = await sql(`SELECT app_private.${fn}(${ph}) AS r`, all);
    } catch (err) {
      throw mapDbError(err);
    }
    return rows[0] ? rows[0].r : null;
  }

  // The router checks before parsing a body and the service checks again: one DB gate
  // per request is enough (every write function re-checks inside its own transaction).
  const gates = {};
  const gate = (owner) => {
    gates[owner] ||= (async () => {
      const p = await verify();
      ctx.proof = p;
      await call("cms_actor", [owner]);
      return { id: p.userId };
    })();
    return gates[owner];
  };
  const identity = {
    requireOwner: () => gate(true),
    requireStudent: () => gate(false),
  };

  const exists = (kind) => async (id) => Boolean(await call("cms_exists", [kind, id]));
  const db = {
    createCourse: (row) => call("cms_create_course", [row.title, row.description, row.offeringKind, row.examTag]),
    courseExists: exists("course"),
    linkAssetToCourse: (courseId, assetId) => call("cms_link", [courseId, assetId]),
    createSubject: (row) => call("cms_create_subject", [row.title, row.description]),
    subjectExists: exists("subject"),
    createChapter: (row) => call("cms_create_chapter", [row.subjectId, row.title, row.description]),
    chapterExists: exists("chapter"),
    createDraft: (row) =>
      call("cms_create_draft", [JSON.stringify({
        id: row.id, title: row.title, kind: row.kind, chapterId: row.chapterId, subjectId: row.subjectId,
        examTag: row.examTag, versionLabel: row.versionLabel, storageKey: row.storageKey,
        byteSize: row.byteSize, paper: row.paper,
      })]),
    getAsset: (id) => call("cms_get_asset", [id]),
    updateDraftMetadata: (id, next, _actorId, version) =>
      call("cms_update_draft", [id, version, JSON.stringify({
        title: next.title, chapterId: next.chapterId, subjectId: next.subjectId,
        examTag: next.examTag, versionLabel: next.versionLabel, paper: next.paper,
      })]),
    approveDraft: (id, c, _actorId, version) =>
      call("cms_clear_draft", [id, version, c.licenseKind, c.evidence, c.accessPolicy]),
    publishDraft: (id, _actorId, version) => call("cms_publish", [id, version]),
    unpublish: (id, _actorId, version) => call("cms_unpublish", [id, version]),
    listAdminCatalog: () => call("cms_admin_catalog"),
    // Public projection: the SQL already filters; the service filters again.
    listPublished: async () =>
      ((await call("cms_published_catalog", [], { proof: false })) || []).map((a) => ({
        ...a, state: "published", rightsStatus: "cleared", editorialApproved: true,
      })),
    listReadable: async () => (await call("cms_student_readable")) || [],
    async findStudentReadableAsset(_studentId, id) {
      const key = await call("cms_student_asset_key", [id]);
      if (!key) return null;
      return { storageKey: key, canRead: true, state: "published", rightsStatus: "cleared",
               editorialApproved: true, accessPolicy: "authenticated-free" };
    },
  };

  return { identity, db, r2: createR2Adapter(env) };
}

/** Private R2 through the Pages binding only; keys are `<CMS_R2_PREFIX>/assets/<uuid>.pdf`. */
export function createR2Adapter(env) {
  const bucket = env.CMS_BUCKET;
  const prefix = env.CMS_R2_PREFIX;
  const ready = bucket && typeof bucket.get === "function" && R2_PREFIXES.includes(prefix);
  const notConfigured = () => { throw new CmsError("NOT_CONFIGURED", 503, "Content storage is not configured"); };
  const own = (key) => {
    if (typeof key !== "string" || !key.startsWith(`${prefix}/assets/`)) {
      throw new CmsError("NOT_FOUND", 404, "Not found"); // never touch another environment's objects
    }
    return key;
  };
  if (!ready) return { keyFor: notConfigured, put: notConfigured, get: notConfigured, head: notConfigured, delete: notConfigured };
  return {
    keyFor: (id) => {
      if (!UUID.test(String(id))) throw new CmsError("INVALID_INPUT", 422, "Invalid id");
      return `${prefix}/assets/${id}.pdf`;
    },
    put: (key, body, opts) => bucket.put(own(key), body, opts),
    get: (key) => bucket.get(own(key)),
    head: async (key) => Boolean(await bucket.head(own(key))),
    delete: (key) => bucket.delete(own(key)),
  };
}

/** Neon Auth's own validation of the caller's session cookie (as /api/session/claim). */
export async function neonAuthSession(request, env) {
  const res = await forwardToNeonAuth(request, env, "get-session", { method: "GET", body: undefined });
  return res.ok ? res.json() : null;
}
