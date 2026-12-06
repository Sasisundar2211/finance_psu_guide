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

// PSU09 decisions raised by migrations 0003 and 0008, in words the owner can act on.
const PSU09_TEXT = Object.freeze({
  CONFLICT: "This item changed in the meantime. Reload and try again.",
  NOT_DRAFT: "Only drafts can be changed. Unpublish first.",
  NOT_APPROVED: "Rights and editorial approval are required first.",
  ACCESS_POLICY_PENDING: "Choose an approved access rule before publishing.",
  NOT_PUBLISHED: "This item is not published.",
  PAPER_METADATA_REQUIRED: "Previous papers need paper details.",
  IN_USE: "It is still in use. Archive it instead, or remove what refers to it first.",
  INVALID_ORDER: "The list changed in the meantime. Reload and reorder again.",
  ARCHIVED: "This item is archived. Restore it first.",
  ATTEST_REQUIRED: "Confirm that you hold the rights to publish this file.",
  EVER_PUBLISHED: "Items that were ever published can only be archived, not deleted.",
  NO_CHANGE: "Nothing to change.",
  ALREADY_CURRENT: "That file version is already the current one.",
  INVALID_STATUS: "Invalid status.",
  INVALID_KIND: "Invalid item type.",
  QUERY_TOO_SHORT: "Type at least 2 characters of the e-mail or name.",
  ARCHIVE_INSTEAD: "This was published before, so it cannot be deleted. Unpublish or archive it instead.",
  NO_QUESTIONS: "Add at least one question before publishing.",
  NOT_PURCHASABLE: "This item is not on sale right now.",
  ALREADY_ENTITLED: "You already have access to this. Open it from My Courses or My Mock Tests.",
  TOO_MANY_ORDERS: "Too many checkout attempts in the last hour. Please try again later.",
  MOCK_HAS_ATTEMPTS: "Students have already taken this test, so its questions, options and answers are locked. You can still fix wording.",
  INVALID_INPUT: "Invalid input.",
  FREE_COURSE_NO_PLAN: "This course is free for registered users, so it cannot have a price plan.",
  REASON_REQUIRED: "Give a short reason (3–500 characters).",
  INVALID_EXPIRY: "The end date must be in the future.",
  // D80 safe delete and the Free switch (migration 0032): each refusal says what to do instead.
  HAS_ORDERS: "Students have placed orders for this, so it is kept for the payment records. Unpublish or archive it instead.",
  HAS_STUDENTS: "Students have access to this, so it cannot be deleted. Unpublish or archive it instead.",
  HAS_REVIEWS: "Students have written reviews of this course, so it cannot be deleted. Unpublish or archive it instead.",
  HAS_ATTEMPTS: "Students have already taken this test, so their results are kept. Unpublish or archive it instead.",
  FREE_COURSE: "This course is free for every registered student, so it cannot be deleted. Unpublish or archive it instead.",
  INVALID_FREE: "Choose Free or Paid.",
  // D85 (migration 0034): Previous Papers subjects.
  DEFAULT_PAPER_SUBJECT: "The default subject cannot be deleted. Rename it instead.",
});
const PSU09_INPUT = new Set(["ATTEST_REQUIRED", "INVALID_ORDER", "INVALID_STATUS", "INVALID_KIND",
  "QUERY_TOO_SHORT", "REASON_REQUIRED", "INVALID_EXPIRY", "INVALID_INPUT", "FREE_COURSE_NO_PLAN", "INVALID_FREE"]);

/** Postgres error → CmsError (SQLSTATEs defined by migrations 0003/0008). Unknown → rethrow (500). */
export function mapDbError(err) {
  const code = err && err.code;
  const msg = String((err && err.message) || "");
  if (code === "28000") return new CmsError("UNAUTHORIZED", 401, "Please log in again");
  if (code === "PSU01") return new CmsError("SESSION_CONFLICT", 409, "Signed in on another device");
  if (code === "42501") return new CmsError("FORBIDDEN", 403, "Owner access required");
  if (code === "PSU04" || code === "23503") return new CmsError("NOT_FOUND", 404, "Not found");
  if (code === "PSU09") {
    const c = Object.hasOwn(PSU09_TEXT, msg) ? msg : "CONFLICT";
    return new CmsError(c, PSU09_INPUT.has(c) ? 422 : 409, PSU09_TEXT[c]);
  }
  if (code === "23505") return new CmsError("CONFLICT", 409, "Already exists");
  if (code === "23514" || code === "22P02" || code === "23502" || code === "22007" || code === "22008" || code === "22003") return new CmsError("INVALID_INPUT", 422, "Invalid input");
  // 0017 (D38): INVALID_EVENT / INVALID_RANGE / INVALID_STATUS raised with SQLSTATE 22023.
  if (code === "22023") return new CmsError(/^[A-Z_]{3,40}$/.test(msg) ? msg : "INVALID_INPUT", 422, "Invalid input");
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

  async function nonceSuperseded(nonce) {
    try { return (await sql("SELECT app_private.cms_nonce_superseded($1) AS r", [nonce]))[0]?.r === true; } catch { return false; } // 401 stands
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
      const mapped = mapDbError(err);
      // D54: with a remembered mapping, a session displaced by a newer login reaches the database and fails here instead of at
      // get-session. Give it the same answer as verify() does, so that browser still sees "signed in on another device".
      if (proof && mapped.code === "UNAUTHORIZED" && (await nonceSuperseded(p.nonce))) throw new CmsError("SESSION_CONFLICT", 409, "Signed in on another device");
      throw mapped;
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

    // ---- 0008 (lib/cms/service.mjs documents each; the SQL functions re-check everything)
    getCourse: (id) => call("cms_admin_course", [id]),
    updateCourse: (id, version, fields) => call("cms_update_course", [id, version, JSON.stringify(fields)]),
    setCourseStatus: (id, version, status) => call("cms_set_course_status", [id, version, status]),
    setCourseThumbnail: (id, version, img) => call("cms_set_course_thumbnail", [id, version, JSON.stringify(img)]),
    linkSubject: (courseId, subjectId) => call("cms_link_subject", [courseId, subjectId]),
    unlinkSubject: (courseId, subjectId) => call("cms_unlink_subject", [courseId, subjectId]),
    createPlan: (courseId, plan) => call("cms_create_plan", [courseId, JSON.stringify(plan)]),
    updatePlan: (id, version, plan) => call("cms_update_plan", [id, version, JSON.stringify(plan)]),
    setPlanArchived: (id, version, archived) => call("cms_set_plan_archived", [id, version, archived]),
    deletePlan: (id, version) => call("cms_delete_plan", [id, version]),
    deleteCourse: (id, version) => call("cms_delete_course", [id, version]),
    setCourseFree: (id, version, free) => call("cms_set_course_free", [id, version, free]),
    adminItemPrices: () => call("cms_admin_item_prices"),
    setItemPrice: (kind, id, paise, days, onSale) => call("cms_set_item_price", [kind, id, paise, days, onSale]),
    clearItemPrice: (id) => call("cms_clear_item_price", [id]),
    setItemFree: (kind, id, free) => call("cms_set_item_free", [kind, id, free]),
    setNodePublished: (kind, id, published) => call("cms_set_node_published", [kind, id, published]),
    publicItemPrices: () => call("cms_public_item_prices", [], { proof: false }),
    updateNode: (kind, id, fields) => call("cms_update_node", [kind, id, JSON.stringify(fields)]),
    setNodeArchived: (kind, id, archived) => call("cms_set_node_archived", [kind, id, archived]),
    deleteNode: (kind, id) => call("cms_delete_node", [kind, id]),
    reorder: (kind, parentId, ids) => call("cms_reorder", [kind, parentId, JSON.stringify(ids)]),
    createResource: (row) => call("cms_create_resource", [JSON.stringify(row)]),
    updateResource: (id, version, fields) => call("cms_update_resource", [id, version, JSON.stringify(fields)]),
    replaceFile: (id, version, file) => call("cms_replace_file", [id, version, JSON.stringify(file)]),
    restoreVersion: (id, version, objectId, rights) =>
      call("cms_restore_object", [id, version, objectId, JSON.stringify(rights)]),
    listVersions: (id) => call("cms_asset_objects", [id]),
    setAssetArchived: (id, version, archived) => call("cms_set_asset_archived", [id, version, archived]),
    deleteAsset: (id, version) => call("cms_delete_asset", [id, version]),
    searchStudents: (q) => call("cms_student_search", [q]),
    studentAccess: (studentId) => call("cms_student_access", [studentId]),
    studentList: (filter, q, offset) => call("cms_student_list", [filter, q, offset]),
    studentDetail: (studentId) => call("cms_student_detail", [studentId]),
    grantAccess: (studentId, a) => call("cms_grant_access", [studentId, a.courseId, a.expiresAt, a.reason]),
    adjustAccess: (studentId, a) => call("cms_adjust_access", [studentId, a.courseId, a.expiresAt, a.reason]),
    revokeAccess: (studentId, a) => call("cms_revoke_access", [studentId, a.courseId, a.reason]),
    // Public (no session): the SQL returns published data only.
    publicCatalog: () => call("cms_public_catalog", [], { proof: false }),
    publicImage: (id) => call("cms_public_image", [id], { proof: false }),
    publicAssetKey: (id) => call("cms_public_asset_key", [id], { proof: false }),

    // ---- 0009: practice MCQs, mock tests, blog (the SQL functions re-check everything)
    practiceList: (chapterId) => call("cms_practice_list", [chapterId]),
    createPractice: (q) => call("cms_create_practice", [JSON.stringify(q)]),
    updatePractice: (id, version, q) => call("cms_update_practice", [id, version, JSON.stringify(q)]),
    setPracticeState: (id, version, state) => call("cms_set_practice_state", [id, version, state]),
    deletePractice: (id, version) => call("cms_delete_practice", [id, version]),
    mockList: () => call("cms_mock_list"),
    getMock: (id) => call("cms_admin_mock", [id]),
    createMock: (m) => call("cms_create_mock", [JSON.stringify(m)]),
    importMock: (m, publish) => call("cms_import_mock", [JSON.stringify(m), publish]),
    setMockPlacement: (id, subjectId, chapterId) => call("cms_set_mock_placement", [id, subjectId, chapterId]),
    // D85 (0034): Previous Papers subjects.
    createPaperSubject: (title) => call("cms_create_paper_subject", [title]),
    updatePaperSubject: (id, title, sortOrder) => call("cms_update_paper_subject", [id, title, sortOrder]),
    deletePaperSubject: (id) => call("cms_delete_paper_subject", [id]),
    setPaperSubject: (id, version, subjectId) => call("cms_set_paper_subject", [id, version, subjectId]),
    updateMock: (id, version, m) => call("cms_update_mock", [id, version, JSON.stringify(m)]),
    setMockStatus: (id, version, status) => call("cms_set_mock_status", [id, version, status]),
    setMockCourses: (id, ids) => call("cms_set_mock_courses", [id, JSON.stringify(ids)]),
    releaseMockResults: (id, version) => call("cms_release_mock_results", [id, version]),
    addMockQuestion: (mockId, q) => call("cms_add_mock_question", [mockId, JSON.stringify(q)]),
    updateMockQuestion: (id, q) => call("cms_update_mock_question", [id, JSON.stringify(q)]),
    deleteMockQuestion: (id) => call("cms_delete_mock_question", [id]),
    deleteMock: (id, version) => call("cms_delete_mock", [id, version]),
    reorderMockQuestions: (mockId, ids) => call("cms_reorder_mock_questions", [mockId, JSON.stringify(ids)]),
    createMockPlan: (mockId, plan) => call("cms_create_mock_plan", [mockId, JSON.stringify(plan)]),
    updateMockPlan: (id, version, plan) => call("cms_update_mock_plan", [id, version, JSON.stringify(plan)]),
    setMockPlanArchived: (id, version, archived) => call("cms_set_mock_plan_archived", [id, version, archived]),
    studentMockAccess: (studentId) => call("cms_student_mock_access", [studentId]),
    grantMockAccess: (studentId, a) => call("cms_grant_mock_access", [studentId, a.mockId, a.expiresAt, a.reason]),
    revokeMockAccess: (studentId, a) => call("cms_revoke_mock_access", [studentId, a.mockId, a.reason]),
    blogList: () => call("cms_blog_list"),
    createBlog: (b) => call("cms_create_blog", [JSON.stringify(b)]),
    updateBlog: (id, version, b) => call("cms_update_blog", [id, version, JSON.stringify(b)]),
    setBlogStatus: (id, version, status) => call("cms_set_blog_status", [id, version, status]),
    deleteBlog: (id, version) => call("cms_delete_blog", [id, version]),
    publicMocks: () => call("cms_public_mocks", [], { proof: false }),
    publicBlogList: () => call("cms_public_blog_list", [], { proof: false }),
    announcementList: () => call("cms_announcement_list"),
    createAnnouncement: (a) => call("cms_create_announcement", [JSON.stringify(a)]),
    updateAnnouncement: (id, version, a) => call("cms_update_announcement", [id, version, JSON.stringify(a)]),
    setAnnouncementStatus: (id, version, status) => call("cms_set_announcement_status", [id, version, status]),
    deleteAnnouncement: (id, version) => call("cms_delete_announcement", [id, version]),
    publicAnnouncements: () => call("cms_public_announcements", [], { proof: false }),
    publicBlogPost: (slug) => call("cms_public_blog_post", [slug], { proof: false }),
    // ---- 0021 (D48): homepage hero + module cards (owner proof), public overrides (no proof)
    homepageList: () => call("cms_homepage_list"),
    updateHomepage: (slot, version, fields) => call("cms_update_homepage", [slot, version, JSON.stringify(fields)]),
    setHomepageImage: (slot, version, img) => call("cms_set_homepage_image", [slot, version, JSON.stringify(img)]),
    publicHomepage: () => call("cms_public_homepage", [], { proof: false }),
    // ---- 0017 (D38): owner analytics + moderation (owner proof), ingestion + public reviews (no proof),
    // the once-a-day active mark (student proof)
    ownerAnalytics: (from, to) => call("cms_owner_analytics", [from, to]),
    setReviewStatus: (id, version, status) => call("cms_set_review_status", [id, version, status]),
    setFeedbackStatus: (id, version, status) => call("cms_set_feedback_status", [id, version, status]),
    analyticsIngest: (payload) => call("cms_analytics_ingest", [JSON.stringify(payload)], { proof: false }),
    markActive: () => call("cms_analytics_mark_active"),
    publicReviews: (courseId) => call("cms_public_reviews", [courseId], { proof: false }),
    // ---- 0010: checkout (student proof); the grant itself is the webhook's (lib/checkout.js)
    createOrder: (targetType, planId) => call("cms_create_order", [targetType, planId]),
    attachRazorpayOrder: (orderId, razorpayOrderId) => call("cms_attach_razorpay_order", [orderId, razorpayOrderId]),
    failOrder: (orderId) => call("cms_fail_order", [orderId]),
    // ---- 0025 (D59): the student's own order, only while it awaits payment; the grant stays cms_payment_captured
    ownOrderForReconcile: (orderId) => call("cms_own_order_for_reconcile", [orderId]),
  };

  return { identity, db, r2: createR2Adapter(env) };
}

/**
 * Private R2 through the Pages binding only. Every key is server-generated and must match one of
 * `<CMS_R2_PREFIX>/assets/<uuid>.pdf` (0003), `<prefix>/assets/<asset uuid>/<object uuid>.pdf`
 * (0008 file versions) or `<prefix>/images/<uuid>.(jpg|png|webp)` (thumbnails), exactly.
 */
const U36 = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
export function createR2Adapter(env) {
  const bucket = env.CMS_BUCKET;
  const prefix = env.CMS_R2_PREFIX;
  const ready = bucket && typeof bucket.get === "function" && R2_PREFIXES.includes(prefix);
  const notConfigured = () => { throw new CmsError("NOT_CONFIGURED", 503, "Content storage is not configured"); };
  const pdfKey = new RegExp(`^${prefix}/assets/${U36}(/${U36})?\\.pdf$`);
  const imageKey = new RegExp(`^${prefix}/images/${U36}\\.(jpg|png|webp)$`);
  const guard = (re) => (key) => {
    if (typeof key !== "string" || !re.test(key)) {
      throw new CmsError("NOT_FOUND", 404, "Not found"); // never touch another environment's (or a foreign) object
    }
    return key;
  };
  const own = (key) => (imageKey.test(String(key)) ? key : guard(pdfKey)(key));
  const image = guard(imageKey);
  const id = (v) => {
    if (!UUID.test(String(v))) throw new CmsError("INVALID_INPUT", 422, "Invalid id");
    return String(v).toLowerCase();
  };
  if (!ready) {
    return { keyFor: notConfigured, objectKey: notConfigured, imageKey: notConfigured, put: notConfigured,
             get: notConfigured, getImage: notConfigured, head: notConfigured, delete: notConfigured };
  }
  return {
    keyFor: (assetId) => `${prefix}/assets/${id(assetId)}.pdf`,
    objectKey: (assetId, objectId) => `${prefix}/assets/${id(assetId)}/${id(objectId)}.pdf`,
    imageKey: (imageId, ext) => image(`${prefix}/images/${id(imageId)}.${ext}`),
    put: (key, body, opts) => bucket.put(own(key), body, opts),
    get: (key) => bucket.get(own(key)),
    getImage: (key) => bucket.get(image(key)),
    head: async (key) => Boolean(await bucket.head(own(key))),
    delete: (key) => bucket.delete(own(key)),
  };
}

/** Neon Auth's own validation of the caller's session cookie (as /api/session/claim). */
export async function neonAuthSession(request, env) {
  const res = await forwardToNeonAuth(request, env, "get-session", { method: "GET", body: undefined });
  // Unavailable (5xx / rate limited) is not "signed out": throwing gives the caller its 503, so a brief Neon Auth
  // hiccup never makes the browser drop a live session (2026-10-23 hosted CMS run).
  if (res.status >= 500 || res.status === 429) throw new Error(`Neon Auth unavailable (${res.status})`);
  return res.ok ? res.json() : null;
}
