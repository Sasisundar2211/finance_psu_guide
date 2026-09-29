// Supplied CMS core tests (finance_psu_cms_starter/tests/cms.test.mjs), run against the
// ported lib/cms/* with in-memory FAKE identity/DB/R2. They do not prove the website
// integration; see test/cms-worker.test.js, db/tests/test_owner_cms.py and the live E2E.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { createCmsService } from '../../lib/cms/service.mjs';
import { createCmsHttp, UPLOAD_MAX_BODY_BYTES } from '../../lib/cms/http.mjs';
import { assetInput, assertPdf, clearanceInput, CmsError, PDF_MAX_BYTES } from '../../lib/cms/validation.mjs';

const pdf = (name = 'resource.pdf', type = 'application/pdf') => new File(['%PDF-1.7\n1 0 obj\nendobj\n%%EOF'], name, { type });
const paper = { title: 'Approved sample paper', kind: 'PAPER_PDF', paper: { paperNumber: 1, company: 'Sample PSU', roleOrExam: 'Finance trainee', year: 2025 } };
const request = (role = 'owner', method = 'GET', path = '/api/catalog', origin = 'https://phase9-dev.finance-psu-guide.pages.dev') =>
  new Request(`https://phase9-dev.finance-psu-guide.pages.dev${path}`, { method, headers: { 'x-test-role': role, origin } });
const mockEnv = () => {
  const courses = new Map(), subjects = new Map(), chapters = new Map(), assets = new Map(), objects = new Map(), entitlements = new Map(), courseLinks = new Set();
  const identity = {
    async requireOwner(req) {
      if (req.headers.get('x-test-role') !== 'owner') throw new CmsError('FORBIDDEN', 403, 'Owner access required');
      return { id: 'owner-1' };
    },
    async requireStudent(req) {
      const role = req.headers.get('x-test-role');
      if (role === 'expired' || role === null) throw new CmsError('UNAUTHORIZED', 401, 'Invalid active session');
      return { id: role === 'owner' ? 'owner-1' : role };
    },
  };
  const db = {
    async createCourse(row) { const obj = { id: randomUUID(), ...row }; courses.set(obj.id, obj); return obj; },
    async courseExists(id) { return courses.has(id); },
    async linkAssetToCourse(cid, aid) { courseLinks.add(`${cid}:${aid}`); return { courseId: cid, assetId: aid }; },
    async createSubject(row) { const obj = { id: randomUUID(), ...row }; subjects.set(obj.id, obj); return obj; },
    async subjectExists(id) { return subjects.has(id); },
    async createChapter(row) { const obj = { id: randomUUID(), ...row }; chapters.set(obj.id, obj); return obj; },
    async chapterExists(id) { return chapters.has(id); },
    async createDraft(row) { const obj = { ...row, version: 1 }; assets.set(row.id, obj); return { ...obj }; },
    async getAsset(id) { const a = assets.get(id); return a && { ...a }; },
    async updateDraftMetadata(id, update, _actor, version) {
      const old = assets.get(id); if (old.version !== version) throw new CmsError('CONFLICT', 409, 'Concurrent edit');
      const obj = { ...old, ...update, rightsStatus: 'pending', editorialApproved: false, rightsEvidence: null, accessPolicy: 'private-preview', version: old.version + 1 };
      assets.set(id, obj); return { ...obj };
    },
    async approveDraft(id, approved, _actor, version) {
      const old = assets.get(id); if (old.version !== version) throw new CmsError('CONFLICT', 409, 'Concurrent edit');
      const obj = { ...old, ...approved, rightsEvidence: approved.evidence, version: old.version + 1 };
      assets.set(id, obj); return { ...obj };
    },
    async publishDraft(id, _actor, version) {
      const old = assets.get(id); if (old.version !== version) throw new CmsError('CONFLICT', 409, 'Concurrent edit');
      if (old.state !== 'draft' || old.rightsStatus !== 'cleared' || !old.editorialApproved || !old.rightsEvidence || old.accessPolicy === 'private-preview') throw new CmsError('NOT_APPROVED', 409, 'Not ready');
      const obj = { ...old, state: 'published', version: old.version + 1 }; assets.set(id, obj); return obj;
    },
    async unpublish(id, _actor, version) {
      const old = assets.get(id); if (old.version !== version) throw new CmsError('CONFLICT', 409, 'Concurrent edit');
      const obj = { ...old, state: 'draft', version: old.version + 1 }; assets.set(id, obj); return obj;
    },
    async listAdminCatalog() { return { courses: [...courses.values()], subjects: [...subjects.values()], chapters: [...chapters.values()], assets: [...assets.values()] }; },
    async listPublished() { return [...assets.values()]; }, // deliberate bad adapter: service must exclude drafts
    async findStudentReadableAsset(studentId, id) {
      const old = assets.get(id);
      if (!old) return null;
      const canRead = old.accessPolicy === 'authenticated-free' || (old.accessPolicy === 'entitled' && entitlements.get(studentId)?.has(id));
      return { ...old, canRead };
    },
  };
  const r2 = {
    keyFor: id => `draft/${id}.pdf`,
    put: async (key, bytes) => { objects.set(key, bytes); },
    get: async key => objects.has(key) ? { body: new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('%PDF-1.7')); controller.close(); } }) } : null,
    head: async key => objects.has(key),
    delete: async key => objects.delete(key),
  };
  const cms = createCmsService({ identity, db, r2 });
  return { cms, db, r2, courses, subjects, chapters, assets, objects, entitlements, courseLinks, router: createCmsHttp(cms) };
};
const approved = (policy = 'authenticated-free') => ({ attest: true, editorialApproved: true, licenseKind: 'owned', evidence: 'Original approved sample authored by the content owner.', accessPolicy: policy });
const uploadedPaper = async env => env.cms.uploadDraft(request(), paper, pdf());
const approvedPaper = async (env, policy) => {
  const obj = await uploadedPaper(env);
  await env.cms.clearForPublishing(request(), obj.id, approved(policy));
  return obj.id;
};
const publishedPaper = async (env, policy) => {
  const id = await approvedPaper(env, policy);
  await env.cms.publish(request(), id);
  return id;
};

// Fail-closed domain validation: no unknown kind, missing hierarchy or implied rights.
test('exactly five documented PDF resource types', () => {
  assert.throws(() => assetInput({ title: 'x', kind: 'GENERIC' }), { code: 'INVALID_KIND' });
  for (const kind of ['MCQ_PDF', 'SUMMARY_PDF', 'MIND_MAP_PDF']) assert.throws(() => assetInput({ title: 'x', kind }), { code: 'INVALID_INPUT' });
});
test('chapter resource has subject/chapter requirements', () => {
  const chapterId = randomUUID();
  assert.equal(assetInput({ title: 'Notes', kind: 'SUMMARY_PDF', chapterId }).chapterId, chapterId);
});
test('model-question set needs subject or exam', () => {
  assert.throws(() => assetInput({ title: 'Set', kind: 'MODEL_PDF' }), { code: 'INVALID_INPUT' });
  assert.equal(assetInput({ title: 'Set', kind: 'MODEL_PDF', examTag: 'Generic PSU' }).kind, 'MODEL_PDF');
});
test('paper number and reference metadata required', () => {
  assert.throws(() => assetInput({ ...paper, paper: { paperNumber: 0, company: 'X' } }), { code: 'INVALID_INPUT' });
  assert.throws(() => assetInput({ ...paper, paper: { paperNumber: 1 } }), { code: 'INVALID_INPUT' });
  assert.equal(assetInput(paper).paper.paperNumber, 1);
});
test('draft access cannot be assigned by upload metadata', () => {
  const a = assetInput({ ...paper, accessPolicy: 'authenticated-free', rightsStatus: 'cleared', editorialApproved: true, storageKey: 'public/test.pdf' });
  assert.equal(a.accessPolicy, 'private-preview');
  assert.equal('storageKey' in a, false);
});
test('PDF signature+MIME+extension accepted', async () => assert.doesNotReject(assertPdf(pdf())));
test('reject disguised non-PDF bytes', async () => assert.rejects(assertPdf(new File(['not a PDF'], 'bad.pdf', { type: 'application/pdf' })), { code: 'INVALID_PDF' }));
test('reject invalid file extension', async () => assert.rejects(assertPdf(pdf('bad.txt')), { code: 'INVALID_PDF' }));
test('reject invalid MIME', async () => assert.rejects(assertPdf(pdf('bad.pdf', 'text/html')), { code: 'INVALID_PDF' }));
test('reject oversized PDF', async () => assert.rejects(assertPdf({ name: 'large.pdf', type: 'application/pdf', size: PDF_MAX_BYTES + 1, slice() {}, stream() {} }), { code: 'INVALID_PDF' }));
test('reject empty PDF', async () => assert.rejects(assertPdf(new File([], 'empty.pdf', { type: 'application/pdf' })), { code: 'INVALID_PDF' }));
test('clearance must include attestation, evidence and editorial review', () => {
  assert.throws(() => clearanceInput({ ...approved(), attest: false }), { code: 'NOT_APPROVED' });
  assert.throws(() => clearanceInput({ ...approved(), evidence: 'yes' }), { code: 'NOT_APPROVED' });
  assert.equal(clearanceInput(approved()).rightsStatus, 'cleared');
});
test('owner-only subject and chapter creation works', async () => {
  const e = mockEnv(); const subject = await e.cms.createSubject(request(), { title: 'Accounts' });
  const chapter = await e.cms.createChapter(request(), { title: 'Ledgers', subjectId: subject.id });
  assert.equal(chapter.subjectId, subject.id);
});
test('non-owner cannot create subject, chapter or upload', async () => {
  const e = mockEnv();
  await assert.rejects(e.cms.createSubject(request('student-A'), { title: 'X' }), { code: 'FORBIDDEN' });
  await assert.rejects(e.cms.createChapter(request('student-A'), { title: 'X', subjectId: randomUUID() }), { code: 'FORBIDDEN' });
  await assert.rejects(e.cms.uploadDraft(request('student-A'), paper, pdf()), { code: 'FORBIDDEN' });
  assert.equal(e.objects.size, 0);
});
test('unknown subject/chapter cannot get uploaded content', async () => {
  const e = mockEnv();
  await assert.rejects(e.cms.createChapter(request(), { title: 'X', subjectId: randomUUID() }), { code: 'NOT_FOUND' });
  await assert.rejects(e.cms.uploadDraft(request(), { title: 'X', kind: 'SUMMARY_PDF', chapterId: randomUUID() }, pdf()), { code: 'NOT_FOUND' });
});
test('uploaded PDF stays private, pending and draft', async () => {
  const e = mockEnv(); const a = await uploadedPaper(e);
  assert.equal(a.state, 'draft'); assert.equal(a.rightsStatus, 'pending');
  assert.equal(a.accessPolicy, 'private-preview'); assert.equal((await e.cms.publishedCatalog()).length, 0);
  assert.equal(e.objects.size, 1); assert.ok(a.storageKey.startsWith('draft/'));
});
test('R2 object is deleted when database insert fails', async () => {
  const e = mockEnv(); e.db.createDraft = async () => { throw new Error('neon write failed'); };
  await assert.rejects(uploadedPaper(e));
  assert.equal(e.objects.size, 0);
});
test('draft cannot publish without copyright and editorial clearance', async () => {
  const e = mockEnv(); const a = await uploadedPaper(e);
  await assert.rejects(e.cms.publish(request(), a.id), { code: 'NOT_APPROVED' });
});
test('private-preview clearance still cannot be published as public', async () => {
  const e = mockEnv(); const id = await approvedPaper(e, 'private-preview');
  await assert.rejects(e.cms.publish(request(), id), { code: 'ACCESS_POLICY_PENDING' });
});
test('private R2 object must exist before publishing', async () => {
  const e = mockEnv(); const id = await approvedPaper(e);
  await e.r2.delete((await e.db.getAsset(id)).storageKey);
  await assert.rejects(e.cms.publish(request(), id), { code: 'MISSING_FILE' });
});
test('valid owner workflow: upload -> approve -> publish -> public metadata', async () => {
  const e = mockEnv(); const id = await publishedPaper(e);
  const published = await e.cms.publishedCatalog();
  assert.equal(published.length, 1); assert.equal(published[0].id, id);
  assert.equal('storageKey' in published[0], false);
  assert.equal('rightsEvidence' in published[0], false);
});
test('non-owner cannot approve, publish, unpublish or draft-preview', async () => {
  const e = mockEnv(); const asset = await uploadedPaper(e);
  const bad = request('student-A');
  await assert.rejects(e.cms.clearForPublishing(bad, asset.id, approved()), { code: 'FORBIDDEN' });
  await assert.rejects(e.cms.publish(bad, asset.id), { code: 'FORBIDDEN' });
  await assert.rejects(e.cms.unpublish(bad, asset.id), { code: 'FORBIDDEN' });
  await assert.rejects(e.cms.previewPdf(bad, asset.id), { code: 'FORBIDDEN' });
});
test('owner may preview private draft without publishing it', async () => {
  const e = mockEnv(); const a = await uploadedPaper(e);
  const response = await e.cms.previewPdf(request(), a.id);
  assert.equal(response.status, 200); assert.equal(response.headers.get('Cache-Control'), 'private, no-store, max-age=0');
});
test('student may not read unpublished content even if mock adapter grants free access', async () => {
  const e = mockEnv(); const a = await uploadedPaper(e);
  await assert.rejects(e.cms.studentPdf(request('student-A'), a.id), { code: 'NOT_FOUND' });
});
test('student with active session reads approved authenticated-free published PDF', async () => {
  const e = mockEnv(); const id = await publishedPaper(e);
  const r = await e.cms.studentPdf(request('student-A'), id);
  assert.equal(r.headers.get('Content-Type'), 'application/pdf');
  assert.equal(r.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(r.headers.get('Cache-Control'), 'private, no-store, max-age=0');
});
test('expired/replaced session cannot download a published PDF', async () => {
  const e = mockEnv(); const id = await publishedPaper(e);
  await assert.rejects(e.cms.studentPdf(request('expired'), id), { code: 'UNAUTHORIZED' });
});
test('entitled content denies different student and allows granted student', async () => {
  const e = mockEnv(); const id = await publishedPaper(e, 'entitled');
  e.entitlements.set('student-A', new Set([id]));
  await assert.rejects(e.cms.studentPdf(request('student-B'), id), { code: 'NOT_FOUND' });
  assert.equal((await e.cms.studentPdf(request('student-A'), id)).status, 200);
});
test('unpublish immediately removes public listing and student read access', async () => {
  const e = mockEnv(); const id = await publishedPaper(e);
  await e.cms.unpublish(request(), id);
  assert.equal((await e.cms.publishedCatalog()).length, 0);
  await assert.rejects(e.cms.studentPdf(request('student-A'), id), { code: 'NOT_FOUND' });
});
test('changing metadata resets copyright approvals until explicitly reviewed', async () => {
  const e = mockEnv(); const id = await approvedPaper(e);
  await e.cms.updateDraft(request(), id, { title: 'Edited title' });
  await assert.rejects(e.cms.publish(request(), id), { code: 'NOT_APPROVED' });
});
test('malicious metadata cannot change resource kind via draft edit', async () => {
  const e = mockEnv(); const a = await uploadedPaper(e);
  const updated = await e.cms.updateDraft(request(), a.id, { kind: 'MCQ_PDF', storageKey: 'public/other.pdf', title: 'Safe' });
  assert.equal(updated.kind, 'PAPER_PDF'); assert.equal(updated.storageKey, a.storageKey);
});
test('router rejects cross-origin requests before database mutation', async () => {
  const e = mockEnv(); const req = new Request('https://phase9-dev.finance-psu-guide.pages.dev/api/admin/subjects', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json', 'x-test-role': 'owner' }, body: JSON.stringify({ title: 'X' }) });
  const r = await e.router(req);
  assert.equal(r.status, 403); assert.equal(e.subjects.size, 0);
});
test('router rejects unauthenticated owner calls before reading multipart data', async () => {
  const e = mockEnv(); const req = new Request('https://phase9-dev.finance-psu-guide.pages.dev/api/admin/assets', { method: 'POST', headers: { origin: 'https://phase9-dev.finance-psu-guide.pages.dev', 'content-type': 'multipart/form-data; boundary=broken', 'x-test-role': 'student-A' }, body: 'body is intentionally malformed' });
  const r = await e.router(req);
  assert.equal(r.status, 403); assert.equal(e.objects.size, 0);
});
test('router refuses an oversized declared upload before parsing the body', async () => {
  for (const length of [String(UPLOAD_MAX_BODY_BYTES + 1), '99999999', 'abc', '-1']) {
    const e = mockEnv(); let parsed = false;
    const req = new Request('https://phase9-dev.finance-psu-guide.pages.dev/api/admin/assets', { method: 'POST', headers: { origin: 'https://phase9-dev.finance-psu-guide.pages.dev', 'content-type': 'multipart/form-data; boundary=x', 'content-length': length, 'x-test-role': 'owner' }, body: 'not parsed' });
    req.formData = async () => { parsed = true; throw new Error('must not parse'); };
    const r = await e.router(req);
    assert.equal(r.status, 413, length); assert.equal(parsed, false); assert.equal(e.objects.size, 0);
  }
});
test('router accepts an upload whose declared length is within the limit', async () => {
  const e = mockEnv(); const form = new FormData(); form.set('metadata', JSON.stringify(paper)); form.set('file', pdf());
  const encoded = new Response(form);
  const body = await encoded.arrayBuffer();
  const req = new Request('https://phase9-dev.finance-psu-guide.pages.dev/api/admin/assets', { method: 'POST', headers: { origin: 'https://phase9-dev.finance-psu-guide.pages.dev', 'content-type': encoded.headers.get('content-type'), 'content-length': String(body.byteLength), 'x-test-role': 'owner' }, body });
  const r = await e.router(req);
  assert.equal(r.status, 201);
});
test('router creates subject through authenticated owner JSON request', async () => {
  const e = mockEnv(); const req = new Request('https://phase9-dev.finance-psu-guide.pages.dev/api/admin/subjects', { method: 'POST', headers: { origin: 'https://phase9-dev.finance-psu-guide.pages.dev', 'content-type': 'application/json', 'x-test-role': 'owner' }, body: JSON.stringify({ title: 'English' }) });
  const r = await e.router(req);
  assert.equal(r.status, 201); assert.equal((await r.json()).title, 'English');
});
test('router multipart endpoint can upload real PDF bytes as private draft', async () => {
  const e = mockEnv(); const form = new FormData(); form.set('metadata', JSON.stringify(paper)); form.set('file', pdf());
  const req = new Request('https://phase9-dev.finance-psu-guide.pages.dev/api/admin/assets', { method: 'POST', headers: { origin: 'https://phase9-dev.finance-psu-guide.pages.dev', 'x-test-role': 'owner' }, body: form });
  const r = await e.router(req);
  assert.equal(r.status, 201); assert.equal((await r.json()).state, 'draft');
});
test('router rejects unauthenticated PDF reads', async () => {
  const e = mockEnv(); const id = await publishedPaper(e);
  const r = await e.router(request('expired', 'GET', `/api/assets/${id}/pdf`));
  assert.equal(r.status, 401);
});
test('router emits generic error not secret-bearing internal database exception', async () => {
  const e = mockEnv(); e.db.listPublished = async () => { throw new Error('postgres password=s3cr3t'); };
  const r = await e.router(request());
  const body = await r.text(); assert.equal(r.status, 500); assert.equal(body.includes('s3cr3t'), false);
});
test('service construction fails without real auth adapters', () => {
  assert.throws(() => createCmsService({ identity: {}, db: {}, r2: {} }), { code: 'NOT_CONFIGURED' });
});

test('course creation starts draft, supports future exam-specific variants', async () => {
  const e = mockEnv();
  const base = await e.cms.createCourse(request(), { title: 'Generic PSU Finance' });
  const exam = await e.cms.createCourse(request(), { title: 'NMDC Finance', offeringKind: 'exam-specific', examTag: 'NMDC' });
  assert.equal(base.status, 'draft'); assert.equal(exam.examTag, 'NMDC');
  assert.equal(e.courses.size, 2);
});
test('exam-specific offering without actual exam tag is rejected', async () => {
  const e = mockEnv();
  await assert.rejects(e.cms.createCourse(request(), { title: 'Unnamed', offeringKind: 'exam-specific' }), { code: 'INVALID_INPUT' });
});
test('multiple offerings reuse the same R2 asset and no duplicate upload', async () => {
  const e = mockEnv();
  const a = await e.cms.createCourse(request(), { title: 'Generic PSU Finance' });
  const b = await e.cms.createCourse(request(), { title: 'Specific exam', offeringKind: 'exam-specific', examTag: 'NMDC' });
  const asset = await uploadedPaper(e);
  await e.cms.linkAssetToCourse(request(), a.id, asset.id);
  await e.cms.linkAssetToCourse(request(), b.id, asset.id);
  assert.equal(e.courseLinks.size, 2); assert.equal(e.objects.size, 1);
});
test('non-owner cannot create an offering or link content to it', async () => {
  const e = mockEnv();
  const c = await e.cms.createCourse(request(), { title: 'Generic PSU Finance' });
  const asset = await uploadedPaper(e);
  await assert.rejects(e.cms.createCourse(request('student-A'), { title: 'Fake' }), { code: 'FORBIDDEN' });
  await assert.rejects(e.cms.linkAssetToCourse(request('student-A'), c.id, asset.id), { code: 'FORBIDDEN' });
});

test('service hides tampered private-preview asset from public listing even if adapter returns it', async () => {
  const e = mockEnv(); const a = await uploadedPaper(e);
  const tampered = e.assets.get(a.id);
  Object.assign(tampered, { state: 'published', rightsStatus: 'cleared', editorialApproved: true, accessPolicy: 'private-preview' });
  assert.equal((await e.cms.publishedCatalog()).length, 0);
  await assert.rejects(e.cms.studentPdf(request('student-A'), a.id), { code: 'NOT_FOUND' });
});
test('router gives 422 on malformed owner JSON without raw error disclosure', async () => {
  const e = mockEnv();
  const r = await e.router(new Request('https://phase9-dev.finance-psu-guide.pages.dev/api/admin/subjects', {
    method: 'POST', headers: { origin:'https://phase9-dev.finance-psu-guide.pages.dev', 'content-type':'application/json', 'x-test-role':'owner' }, body:'{"title":',
  }));
  assert.equal(r.status, 422);
  assert.equal((await r.json()).error, 'INVALID_INPUT');
});
