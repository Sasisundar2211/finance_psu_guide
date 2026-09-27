import { CmsError, assertPdf, assetInput, assertPublishable, chapterInput, checkName, clearanceInput, courseInput, safePublicAsset, uuid } from './validation.mjs';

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
      return rows.filter(a => a.state === 'published' && a.rightsStatus === 'cleared' && a.editorialApproved === true && ['authenticated-free','entitled'].includes(a.accessPolicy))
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
    // Ids of published documents the CURRENT session may open (library labels only;
    // every open is still authorized by studentPdf).
    async readableAssets(request) {
      await student(request);
      const ids = await db.listReadable();
      return Array.isArray(ids) ? ids : [];
    },
    async studentPdf(request, assetId) {
      const actor = await student(request);
      const row = await db.findStudentReadableAsset(actor.id, uuid(assetId, 'assetId'));
      if (!row || row.canRead !== true || row.state !== 'published' || row.rightsStatus !== 'cleared' || row.editorialApproved !== true || !['authenticated-free','entitled'].includes(row.accessPolicy)) {
        throw new CmsError('NOT_FOUND', 404, 'Document unavailable');
      }
      const object = await r2.get(row.storageKey);
      if (!object) throw new CmsError('NOT_FOUND', 404, 'PDF is missing');
      return privatePdfResponse(object);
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
