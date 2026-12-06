import {
  CmsError, LAUNCH_POLICIES, accessInput, assertImage, assertPdf, assetInput, assertPublishable, chapterInput, checkName,
  clearanceInput, courseEdit, courseInput, courseStatus, flag, homepageEdit, homepageImageInput, nodeEdit, planInput,
  reorderInput, resourceEdit, resourceInput,
  rightsInput, safePublicAsset, sha256Hex, studentListInput, studentQuery, uuid, version,
} from './validation.mjs';
import { learnMethods } from './learn-service.mjs';

// Ported from the supplied finance_psu_cms_starter/src/service.mjs (2026-09-27);
// adapters: lib/cms/neon-adapters.js. Changes: r2.keyFor() prefix, File to r2.put.
/**
 * Adapter-based owner CMS core. Its adapters MUST be implemented against the existing
 * Neon Auth + current active session enforcement and the phase9-development database.
 * This module deliberately fails closed when an adapter is missing.
 *
 * identity.requireOwner(request) -> verified {id} whose server-authorized role is owner
 * identity.requireStudent(request) -> verified {id} with CURRENT active session
 * db: createCourse, courseExists, linkAssetToCourse, createSubject, createChapter,
 *     createDraft, getAsset, updateDraftMetadata,
 *     approveDraft, publishDraft (compare-and-swap), unpublish, listPublished,
 *     listAdmin, findStudentReadableAsset (server entitlement lookup), listReadable
 * r2: put, get, head, delete operating on the PRIVATE preview bucket only.
 */
export function createCmsService({ identity, db, r2, randomUUID = () => crypto.randomUUID() }) {
  if (!identity || !db || !r2 || typeof identity.requireOwner !== 'function' || typeof identity.requireStudent !== 'function' || typeof r2.keyFor !== 'function') {
    throw new CmsError('NOT_CONFIGURED', 503, 'Secure CMS adapters not configured');
  }
  const owner = async request => {
    const account = await identity.requireOwner(request);
    if (!account || !account.id) throw new CmsError('FORBIDDEN', 403, 'Owner access required');
    return account;
  };
  const student = async request => {
    const account = await identity.requireStudent(request);
    if (!account || !account.id) throw new CmsError('UNAUTHORIZED', 401, 'Valid active session required');
    return account;
  };
  return {
    // Exposed to HTTP router so authorization runs BEFORE expensive multipart parsing.
    owner,
    // Practice MCQs, mock tests and the blog (migration 0009): lib/cms/learn-service.mjs.
    ...learnMethods(owner, db),
    async createCourse(request, raw) {
      const actor = await owner(request);
      return db.createCourse(courseInput(raw), actor.id);
    },
    async linkAssetToCourse(request, courseId, assetId) {
      const actor = await owner(request);
      const cid = uuid(courseId, 'courseId');
      const aid = uuid(assetId, 'assetId');
      if (!(await db.courseExists(cid)) || !(await db.getAsset(aid))) throw new CmsError('NOT_FOUND', 404, 'Course or asset not found');
      return db.linkAssetToCourse(cid, aid, actor.id);
    },
    async createSubject(request, raw) {
      const actor = await owner(request);
      return db.createSubject(checkName(raw, 'subject'), actor.id);
    },
    async createChapter(request, raw) {
      const actor = await owner(request);
      const input = chapterInput(raw);
      if (!(await db.subjectExists(input.subjectId))) throw new CmsError('NOT_FOUND', 404, 'Subject does not exist');
      return db.createChapter(input, actor.id);
    },
    async uploadDraft(request, raw, file) {
      const actor = await owner(request);
      const metadata = assetInput(raw);
      await assertPdf(file);
      if (metadata.chapterId && !(await db.chapterExists(metadata.chapterId))) throw new CmsError('NOT_FOUND', 404, 'Chapter does not exist');
      if (metadata.subjectId && !(await db.subjectExists(metadata.subjectId))) throw new CmsError('NOT_FOUND', 404, 'Subject does not exist');
      const assetId = randomUUID();
      // Generated, non-user-controlled path. Never use original filename as storage key.
      // Environment-prefixed key from the R2 adapter (dev/… vs prod/…); the DB also
      // enforces key = <prefix>/assets/<id>.pdf. The File itself is passed: R2 rejects
      // streams of unknown length.
      const storageKey = r2.keyFor(assetId);
      await r2.put(storageKey, file, { httpMetadata: { contentType: 'application/pdf' } });
      try {
        return await db.createDraft({
          id: assetId, ...metadata, storageKey, byteSize: file.size,
          state: 'draft', rightsStatus: 'pending', editorialApproved: false,
          rightsEvidence: null, createdBy: actor.id,
        });
      } catch (err) {
        // Fail closed: failed metadata must not leave silently orphaned private content.
        try { await r2.delete(storageKey); } catch { /* log and reconcile externally */ }
        throw err;
      }
    },
    async updateDraft(request, assetId, raw) {
      const actor = await owner(request);
      const old = await db.getAsset(uuid(assetId, 'assetId'));
      if (!old) throw new CmsError('NOT_FOUND', 404, 'Asset not found');
      if (old.state !== 'draft') throw new CmsError('NOT_DRAFT', 409, 'Unpublish before editing metadata');
      const next = assetInput({ ...old, ...raw, kind: old.kind });
      if (next.kind !== old.kind) throw new CmsError('INVALID_KIND', 422, 'Resource kind is immutable');
      return db.updateDraftMetadata(assetId, next, actor.id, old.version);
    },
    async clearForPublishing(request, assetId, raw) {
      const actor = await owner(request);
      const old = await db.getAsset(uuid(assetId, 'assetId'));
      if (!old) throw new CmsError('NOT_FOUND', 404, 'Asset not found');
      if (old.state !== 'draft') throw new CmsError('NOT_DRAFT', 409, 'Unpublish before changing approvals');
      return db.approveDraft(assetId, clearanceInput(raw), actor.id, old.version);
    },
    async publish(request, assetId) {
      const actor = await owner(request);
      const old = await db.getAsset(uuid(assetId, 'assetId'));
      if (!old) throw new CmsError('NOT_FOUND', 404, 'Asset not found');
      assertPublishable(old);
      if (!(await r2.head(old.storageKey))) throw new CmsError('MISSING_FILE', 409, 'PDF does not exist in private R2');
      return db.publishDraft(old.id, actor.id, old.version); // MUST repeat predicate atomically in SQL
    },
    async unpublish(request, assetId) {
      const actor = await owner(request);
      const old = await db.getAsset(uuid(assetId, 'assetId'));
      if (!old) throw new CmsError('NOT_FOUND', 404, 'Asset not found');
      return db.unpublish(old.id, actor.id, old.version);
    },
    async adminCatalog(request) {
      await owner(request);
      return db.listAdminCatalog();
    },
    async publishedCatalog() {
      const rows = await db.listPublished();
      // Second line of defence if adapter accidentally returns a draft or uncleared item.
      // LAUNCH_POLICIES (Public, Signed-in, Entitled): a Public item was dropped here before 2026-10-23.
      return rows.filter(a => a.state === 'published' && a.rightsStatus === 'cleared' && a.editorialApproved === true && LAUNCH_POLICIES.includes(a.accessPolicy))
        .map(safePublicAsset);
    },
    async previewPdf(request, assetId) {
      await owner(request);
      const row = await db.getAsset(uuid(assetId, 'assetId'));
      if (!row || !row.storageKey) throw new CmsError('NOT_FOUND', 404, 'Asset not found');
      const object = await r2.get(row.storageKey);
      if (!object) throw new CmsError('NOT_FOUND', 404, 'PDF is missing');
      return privatePdfResponse(object);
    },
    // D38-5: "this account was active today" — only (day, user), verified against the CURRENT session.
    async markActive(request) {
      await student(request);
      if (typeof db.markActive !== 'function') throw new CmsError('NOT_CONFIGURED', 503, 'CMS must be configured');
      return db.markActive();
    },
    // Ids of published documents the CURRENT session may open (library labels only;
    // every open is still authorized by studentPdf).
    async readableAssets(request) {
      await student(request);
      const ids = await db.listReadable();
      return Array.isArray(ids) ? ids : [];
    },
    async studentPdf(request, assetId) {
      let actor;
      try {
        actor = await student(request);
      } catch (err) {
        // Not signed in (401 only; a displaced session's 409 never falls through): a
        // Public-policy resource still opens (D25.2 item 3); a published item that needs sign-in
        // or access keeps the 401; anything not published (draft, archived, unknown) is a 404.
        if (!(err instanceof CmsError) || err.status !== 401 || typeof db.publicAssetKey !== 'function') throw err;
        const found = await db.publicAssetKey(uuid(assetId, 'assetId'));
        if (!found?.storageKey) {
          if (found?.visible === true) throw err;
          throw new CmsError('NOT_FOUND', 404, 'Document unavailable');
        }
        const object = await r2.get(found.storageKey);
        if (!object) throw new CmsError('NOT_FOUND', 404, 'PDF is missing');
        return privatePdfResponse(object);
      }
      const row = await db.findStudentReadableAsset(actor.id, uuid(assetId, 'assetId'));
      if (!row || row.canRead !== true || row.state !== 'published' || row.rightsStatus !== 'cleared' || row.editorialApproved !== true || !['authenticated-free','entitled'].includes(row.accessPolicy)) {
        throw new CmsError('NOT_FOUND', 404, 'Document unavailable');
      }
      const object = await r2.get(row.storageKey);
      if (!object) throw new CmsError('NOT_FOUND', 404, 'PDF is missing');
      return privatePdfResponse(object);
    },

    // -----------------------------------------------------------------------
    // 0008 owner operations (REQ-CMS-01..04, 07, 08). Each asks the owner gate first; the SQL
    // function re-checks owner + current session and every business rule in its transaction.
    // -----------------------------------------------------------------------
    async getCourse(request, courseId) {
      await owner(request);
      return db.getCourse(uuid(courseId, 'courseId'));
    },
    async updateCourse(request, courseId, raw) {
      await owner(request);
      const { version: v, fields } = courseEdit(raw);
      return db.updateCourse(uuid(courseId, 'courseId'), v, fields);
    },
    async setCourseStatus(request, courseId, raw) {
      await owner(request);
      const s = courseStatus(raw);
      return db.setCourseStatus(uuid(courseId, 'courseId'), s.version, s.status);
    },
    /** Thumbnail: image checked by its bytes, stored under a new server key, then recorded. */
    async setCourseThumbnail(request, courseId, raw, file) {
      await owner(request);
      const cid = uuid(courseId, 'courseId');
      const v = version(raw?.version);
      const { contentType, ext } = await assertImage(file);
      const imageId = randomUUID();
      const storageKey = r2.imageKey(imageId, ext);
      await r2.put(storageKey, file, { httpMetadata: { contentType } });
      try {
        return await db.setCourseThumbnail(cid, v, { imageId, storageKey, contentType, byteSize: file.size });
      } catch (err) {
        try { await r2.delete(storageKey); } catch { /* reconciled by the storage report */ }
        throw err;
      }
    },
    async linkSubject(request, courseId, subjectId) {
      await owner(request);
      return db.linkSubject(uuid(courseId, 'courseId'), uuid(subjectId, 'subjectId'));
    },
    async unlinkSubject(request, courseId, subjectId) {
      await owner(request);
      return db.unlinkSubject(uuid(courseId, 'courseId'), uuid(subjectId, 'subjectId'));
    },
    async createPlan(request, courseId, raw) {
      await owner(request);
      return db.createPlan(uuid(courseId, 'courseId'), planInput(raw));
    },
    async updatePlan(request, planId, raw) {
      await owner(request);
      return db.updatePlan(uuid(planId, 'planId'), version(raw?.version), planInput(raw, true));
    },
    async setPlanArchived(request, planId, raw) {
      await owner(request);
      return db.setPlanArchived(uuid(planId, 'planId'), version(raw?.version), flag(raw, 'archived'));
    },
    /** D80: a plan no order ever used (the database refuses otherwise: archive instead). */
    async deletePlan(request, planId, versionText) {
      await owner(request);
      return db.deletePlan(uuid(planId, 'planId'), version(/^\d{1,15}$/.test(String(versionText)) ? Number(versionText) : NaN));
    },
    /** D80/D82: any course (0033: entitlements and reviews go, orders are kept); its thumbnail file goes after the commit. */
    async deleteCourse(request, courseId, versionText) {
      await owner(request);
      const out = await db.deleteCourse(uuid(courseId, 'courseId'), version(/^\d{1,15}$/.test(String(versionText)) ? Number(versionText) : NaN));
      let left = 0;
      for (const key of out?.storageKeys || []) {
        try { await r2.delete(key); } catch { left += 1; }
      }
      return { deleted: true, filesLeft: left };
    },
    /** D80: the owner Free / Paid switch (Free archives live plans and grants every registered student). */
    async setCourseFree(request, courseId, raw) {
      await owner(request);
      return db.setCourseFree(uuid(courseId, 'courseId'), version(raw?.version), flag(raw, 'free'));
    },
    /** D86: per-item prices (one live price per subject, chapter or document) and Free flags. */
    async adminItemPrices(request) {
      await owner(request);
      return db.adminItemPrices();
    },
    async setItemPrice(request, kind, id, raw) {
      await owner(request);
      const p = planInput(raw);
      return db.setItemPrice(kind, uuid(id, 'id'), p.pricePaise, p.validityDays, p.onSale);
    },
    async clearItemPrice(request, id) {
      await owner(request);
      return db.clearItemPrice(uuid(id, 'id'));
    },
    async setItemFree(request, kind, id, raw) {
      await owner(request);
      return db.setItemFree(kind, uuid(id, 'id'), flag(raw, 'free'));
    },
    async setNodePublished(request, kind, id, raw) {
      await owner(request);
      return db.setNodePublished(kind, uuid(id, 'id'), flag(raw, 'published'));
    },
    async publicPrices() {
      const out = await db.publicItemPrices();
      const list = (v) => (Array.isArray(v) ? v : []);
      return { prices: list(out?.prices), free: list(out?.free) };
    },
    async updateNode(request, kind, id, raw) {
      await owner(request);
      return db.updateNode(kind, uuid(id), nodeEdit(raw));
    },
    async setNodeArchived(request, kind, id, raw) {
      await owner(request);
      return db.setNodeArchived(kind, uuid(id), flag(raw, 'archived'));
    },
    async deleteNode(request, kind, id) {
      await owner(request);
      return db.deleteNode(kind, uuid(id));
    },
    async reorder(request, raw) {
      await owner(request);
      const r = reorderInput(raw);
      return db.reorder(r.kind, r.parentId, r.ids);
    },
    /** New resource: validated PDF stored at <env>/assets/<id>/<objectId>.pdf, then recorded as a draft. */
    async createResource(request, raw, file) {
      await owner(request);
      const meta = resourceInput(raw);
      await assertPdf(file);
      const id = randomUUID();
      const objectId = randomUUID();
      const storageKey = r2.objectKey(id, objectId);
      const sha256 = await sha256Hex(file);
      await r2.put(storageKey, file, { httpMetadata: { contentType: 'application/pdf' } });
      try {
        return await db.createResource({ id, objectId, ...meta, storageKey, byteSize: file.size, sha256 });
      } catch (err) {
        try { await r2.delete(storageKey); } catch { /* reconciled by the storage report */ }
        throw err;
      }
    },
    async updateResource(request, assetId, raw) {
      await owner(request);
      const e = resourceEdit(raw);
      return db.updateResource(uuid(assetId, 'assetId'), e.version, e.fields);
    },
    /**
     * Replacement (D25.2 item 1): rights re-confirmed and the file fully validated BEFORE anything
     * is stored; the new object gets a new key; the database switches atomically (lock + version).
     * The current object is never written or deleted here. If the switch fails, only the new
     * object is removed, so the published resource is exactly as it was.
     */
    async replaceFile(request, assetId, raw, file) {
      await owner(request);
      const id = uuid(assetId, 'assetId');
      const v = version(raw?.version);
      const rights = rightsInput(raw);
      const current = await db.getAsset(id);
      if (!current) throw new CmsError('NOT_FOUND', 404, 'Resource not found');
      await assertPdf(file);
      const objectId = randomUUID();
      const storageKey = r2.objectKey(id, objectId);
      if (storageKey === current.storageKey) throw new CmsError('CONFLICT', 409, 'Try again');
      const sha256 = await sha256Hex(file);
      await r2.put(storageKey, file, { httpMetadata: { contentType: 'application/pdf' } });
      try {
        return await db.replaceFile(id, v, { objectId, storageKey, byteSize: file.size, sha256, ...rights });
      } catch (err) {
        try { await r2.delete(storageKey); } catch { /* reconciled by the storage report */ }
        throw err;
      }
    },
    async listVersions(request, assetId) {
      await owner(request);
      return db.listVersions(uuid(assetId, 'assetId'));
    },
    async restoreVersion(request, assetId, raw) {
      await owner(request);
      const rights = rightsInput(raw);
      return db.restoreVersion(uuid(assetId, 'assetId'), version(raw?.version), uuid(raw?.objectId, 'objectId'), rights);
    },
    async setAssetArchived(request, assetId, raw) {
      await owner(request);
      return db.setAssetArchived(uuid(assetId, 'assetId'), version(raw?.version), flag(raw, 'archived'));
    },
    /** Publish in one owner step: record rights + editorial approval + access, then publish. */
    async publishResource(request, assetId, raw) {
      const actor = await owner(request);
      const id = uuid(assetId, 'assetId');
      const v = version(raw?.version);
      const rights = rightsInput(raw);
      if (raw.editorialApproved !== true) throw new CmsError('NOT_APPROVED', 422, 'Confirm you checked the file and its details');
      if (!LAUNCH_POLICIES.includes(raw.accessPolicy)) throw new CmsError('INVALID_INPUT', 422, 'Choose who may open it');
      const current = await db.getAsset(id);
      if (!current) throw new CmsError('NOT_FOUND', 404, 'Resource not found');
      if (!(await r2.head(current.storageKey))) throw new CmsError('MISSING_FILE', 409, 'The file is missing from storage');
      const cleared = await db.approveDraft(id, { ...rights, accessPolicy: raw.accessPolicy }, actor.id, v);
      return db.publishDraft(id, actor.id, cleared.version);
    },
    /** Permanent deletion of a never-published, unlinked draft; its private files go after the commit. */
    async deleteResource(request, assetId, versionText) {
      await owner(request);
      const v = version(/^\d{1,15}$/.test(String(versionText)) ? Number(versionText) : NaN);
      const out = await db.deleteAsset(uuid(assetId, 'assetId'), v);
      let removed = 0;
      let left = 0;
      for (const key of out?.storageKeys || []) {
        try { await r2.delete(key); removed += 1; } catch { left += 1; }
      }
      return { deleted: true, filesRemoved: removed, filesLeft: left };
    },
    async searchStudents(request, q) {
      await owner(request);
      return db.searchStudents(studentQuery(q));
    },
    async studentAccess(request, studentId) {
      await owner(request);
      return db.studentAccess(uuid(studentId, 'studentId'));
    },
    // D44: server-side filtered directory and the read-only student record (audited in the database).
    async studentDirectory(request, params) {
      await owner(request);
      const { filter, q, offset } = studentListInput(params);
      return db.studentList(filter, q, offset);
    },
    async studentDetail(request, studentId) {
      await owner(request);
      return db.studentDetail(uuid(studentId, 'studentId'));
    },
    async changeAccess(request, studentId, raw) {
      await owner(request);
      const sid = uuid(studentId, 'studentId');
      const a = accessInput(raw);
      if (a.action === 'grant') return db.grantAccess(sid, a);
      if (a.action === 'adjust') return db.adjustAccess(sid, a);
      return db.revokeAccess(sid, a);
    },

    // ---- 0021 homepage hero + module cards (D48): Read / Update / restore default; the five slots are fixed.
    async homepageList(request) {
      await owner(request);
      return db.homepageList();
    },
    async updateHomepage(request, slot, raw) {
      await owner(request);
      const e = homepageEdit(slot, raw);
      const saved = await db.updateHomepage(slot, e.version, e.fields);
      // Before 0022 (or after its rollback) the database ignores heroText and still answers 200: never report that as saved.
      if ('heroText' in e.fields && !(saved && typeof saved === 'object' && 'heroText' in saved)) {
        throw new CmsError('BANNER_TEXT_UNAVAILABLE', 503, 'Banner text cannot be saved yet. Nothing changed on the homepage.');
      }
      return saved;
    },
    /** Same path as a course thumbnail: bytes checked, stored under a new server key, recorded; removed if refused. */
    async setHomepageImage(request, slot, raw, file) {
      await owner(request);
      const meta = homepageImageInput(slot, raw);
      const { contentType, ext } = await assertImage(file);
      const imageId = randomUUID();
      const storageKey = r2.imageKey(imageId, ext);
      await r2.put(storageKey, file, { httpMetadata: { contentType } });
      try {
        return await db.setHomepageImage(slot, meta.version, { imageId, storageKey, contentType, byteSize: file.size, imageAlt: meta.imageAlt });
      } catch (err) {
        try { await r2.delete(storageKey); } catch { /* reconciled by the storage report */ }
        throw err;
      }
    },

    // ---- public (no session; D22.1)
    /** The homepage's dynamic parts in one read: announcements (D36) and the owner's homepage changes (D48). */
    async publicHome() {
      const [announcements, homepage] = await Promise.all([db.publicAnnouncements(), db.publicHomepage()]);
      const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
      return { announcements: Array.isArray(announcements) ? announcements : [], homepage: isObj(homepage) ? homepage : {} };
    },
    async publicCourses() {
      const out = await db.publicCatalog();
      return { courses: Array.isArray(out?.courses) ? out.courses : [] };
    },
    /** A published course's current thumbnail, else 404 (never another kind of object). */
    async thumbnail(imageId) {
      const img = await db.publicImage(uuid(imageId, 'imageId'));
      if (!img || !['image/jpeg', 'image/png', 'image/webp'].includes(img.contentType)) throw new CmsError('NOT_FOUND', 404, 'Not found');
      const object = await r2.getImage(img.storageKey);
      if (!object) throw new CmsError('NOT_FOUND', 404, 'Not found');
      return new Response(object.body, {
        headers: {
          'Content-Type': img.contentType,
          'Cache-Control': 'public, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'",
        },
      });
    },
  };
}
function privatePdfResponse(object) {
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="study-resource.pdf"',
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
