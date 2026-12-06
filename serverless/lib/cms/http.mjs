// Ported from the supplied finance_psu_cms_starter/src/http.mjs (2026-09-27). Added
// 2026-09-28: GET /api/assets/readable (library access labels, finding F3). Added 2026-09-29:
// declared-length check before multipart parsing (security review). Added 2026-09-30 (0008,
// REQ-CMS-01..04/07/08): the owner content routes below, the public course catalogue and
// thumbnails, and the short public edge cache for catalogue reads (DECISIONS.md D22.1).
import { CmsError, PDF_MAX_BYTES } from './validation.mjs';
import { MAX_BODY_BYTES, analyticsBatch } from '../analytics.mjs';

// formData() buffers the whole body (Worker memory 128 MB; Cloudflare accepts up to 100 MB),
// so an upload whose DECLARED length cannot hold a valid PDF is refused before parsing. The
// allowance covers the metadata part and multipart boundaries. A body without Content-Length
// falls through to the per-file check after parsing (assertPdf, 15 MB; assertImage, 2 MB).
export const UPLOAD_MAX_BODY_BYTES = PDF_MAX_BYTES + 1024 * 1024;

// D22.1 / D89: public, non-personalised catalogue reads. No browser copy and an edge copy ≤ 10 s, so a
// publish/unpublish in /admin/ is visible to everyone on the next refresh within ~10 s with no purge or rebuild.
export const PUBLIC_CATALOG_CACHE = 'public, max-age=0, s-maxage=10';

const ID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
const UUID_RE = new RegExp(`^${ID}$`, 'i');
const SLOT = '(hero|previous-papers|study-material|model-question-sets|mock-tests)';

// A create handler's answer (201). Lists are plain arrays, so a status is never smuggled in one.
class Created { constructor(body) { this.body = body; } }
const created = (body) => new Created(body);

/** Same-origin JSON/multipart router. Mount ONLY after implementing secure adapters. */
export function createCmsHttp(cms, deps = {}) {
  if (!cms || typeof cms.owner !== 'function') throw new CmsError('NOT_CONFIGURED', 503, 'CMS must be configured');

  // Owner routes: [method, pattern, handler(request, match, url)]. The router runs the owner gate
  // (cms.owner) BEFORE reading any body; the service asks again (memoised) and the SQL re-checks.
  const body = (request) => safeJson(request);
  const upload = async (request) => {
    if (!request.headers.get('content-type')?.startsWith('multipart/form-data')) throw new CmsError('INVALID_INPUT', 415, 'Multipart upload required');
    const declared = request.headers.get('content-length');
    if (declared !== null && !(/^\d{1,12}$/.test(declared) && Number(declared) <= UPLOAD_MAX_BODY_BYTES)) {
      throw new CmsError('INVALID_PDF', 413, 'PDF is empty or exceeds the initial 15 MB limit');
    }
    let form;
    try { form = await request.formData(); } catch { throw new CmsError('INVALID_INPUT', 422, 'Malformed multipart upload'); }
    let metadata;
    try { metadata = JSON.parse(form.get('metadata')); } catch { throw new CmsError('INVALID_INPUT', 422, 'Invalid metadata JSON'); }
    return { metadata, file: form.get('file') };
  };
  const node = { subjects: 'subject', chapters: 'chapter' };
  const ownerRoutes = [
    ['GET', re('/api/admin/catalog'), (r) => cms.adminCatalog(r)],
    ['POST', re('/api/admin/courses'), async (r) => created(await cms.createCourse(r, await body(r)))],
    ['GET', re(`/api/admin/courses/${ID}`), (r, m) => cms.getCourse(r, m[1])],
    ['PATCH', re(`/api/admin/courses/${ID}`), async (r, m) => cms.updateCourse(r, m[1], await body(r))],
    ['POST', re(`/api/admin/courses/${ID}/status`), async (r, m) => cms.setCourseStatus(r, m[1], await body(r))],
    ['POST', re(`/api/admin/courses/${ID}/free`), async (r, m) => cms.setCourseFree(r, m[1], await body(r))],   // D80
    // D86: per-item Free / Paid (subjects, chapters, documents, papers; mock tests' Free flag)
    ['GET', re('/api/admin/item-prices'), (r) => cms.adminItemPrices(r)],
    ['PUT', re(`/api/admin/item-prices/(subject|chapter|asset)/${ID}`), async (r, m) => cms.setItemPrice(r, m[1].toLowerCase(), m[2], await body(r))],
    ['DELETE', re(`/api/admin/item-prices/${ID}`), (r, m) => cms.clearItemPrice(r, m[1])],
    ['POST', re(`/api/admin/item-free/(subject|chapter|mock)/${ID}`), async (r, m) => cms.setItemFree(r, m[1].toLowerCase(), m[2], await body(r))],
    // D88 (0036): Publish / Unpublish a subject or chapter
    ['POST', re(`/api/admin/node-published/(subject|chapter)/${ID}`), async (r, m) => cms.setNodePublished(r, m[1].toLowerCase(), m[2], await body(r))],
    ['DELETE', re(`/api/admin/courses/${ID}`), (r, m, url) => cms.deleteCourse(r, m[1], url.searchParams.get('version'))],
    ['POST', re(`/api/admin/courses/${ID}/thumbnail`), async (r, m) => {
      const u = await upload(r);
      return cms.setCourseThumbnail(r, m[1], u.metadata, u.file);
    }],
    ['POST', re(`/api/admin/courses/${ID}/subjects/${ID}`), (r, m) => cms.linkSubject(r, m[1], m[2])],
    ['DELETE', re(`/api/admin/courses/${ID}/subjects/${ID}`), (r, m) => cms.unlinkSubject(r, m[1], m[2])],
    ['POST', re(`/api/admin/courses/${ID}/assets/${ID}`), (r, m) => cms.linkAssetToCourse(r, m[1], m[2])],
    ['POST', re(`/api/admin/courses/${ID}/plans`), async (r, m) => created(await cms.createPlan(r, m[1], await body(r)))],
    ['PATCH', re(`/api/admin/plans/${ID}`), async (r, m) => cms.updatePlan(r, m[1], await body(r))],
    ['POST', re(`/api/admin/plans/${ID}/archive`), async (r, m) => cms.setPlanArchived(r, m[1], await body(r))],
    ['DELETE', re(`/api/admin/plans/${ID}`), (r, m, url) => cms.deletePlan(r, m[1], url.searchParams.get('version'))],
    ['POST', re('/api/admin/subjects'), async (r) => created(await cms.createSubject(r, await body(r)))],
    ['POST', re('/api/admin/chapters'), async (r) => created(await cms.createChapter(r, await body(r)))],
    ['PATCH', re(`/api/admin/(subjects|chapters)/${ID}`), async (r, m) => cms.updateNode(r, node[m[1].toLowerCase()], m[2], await body(r))],
    ['POST', re(`/api/admin/(subjects|chapters)/${ID}/archive`),
      async (r, m) => cms.setNodeArchived(r, node[m[1].toLowerCase()], m[2], await body(r))],
    ['DELETE', re(`/api/admin/(subjects|chapters)/${ID}`), (r, m) => cms.deleteNode(r, node[m[1].toLowerCase()], m[2])],
    ['POST', re('/api/admin/reorder'), async (r) => cms.reorder(r, await body(r))],
    ['POST', re('/api/admin/resources'), async (r) => {
      const u = await upload(r);
      return created(await cms.createResource(r, u.metadata, u.file));
    }],
    ['PATCH', re(`/api/admin/resources/${ID}`), async (r, m) => cms.updateResource(r, m[1], await body(r))],
    ['DELETE', re(`/api/admin/resources/${ID}`), (r, m, url) => cms.deleteResource(r, m[1], url.searchParams.get('version'))],
    ['POST', re(`/api/admin/resources/${ID}/replace`), async (r, m) => {
      const u = await upload(r);
      return cms.replaceFile(r, m[1], u.metadata, u.file);
    }],
    ['GET', re(`/api/admin/resources/${ID}/versions`), (r, m) => cms.listVersions(r, m[1])],
    ['POST', re(`/api/admin/resources/${ID}/restore`), async (r, m) => cms.restoreVersion(r, m[1], await body(r))],
    ['POST', re(`/api/admin/resources/${ID}/archive`), async (r, m) => cms.setAssetArchived(r, m[1], await body(r))],
    ['POST', re(`/api/admin/resources/${ID}/publish`), async (r, m) => cms.publishResource(r, m[1], await body(r))],
    // D85 (0034): Previous Papers subjects
    ['POST', re('/api/admin/paper-subjects'), async (r) => created(await cms.createPaperSubject(r, await body(r)))],
    ['PATCH', re(`/api/admin/paper-subjects/${ID}`), async (r, m) => cms.updatePaperSubject(r, m[1], await body(r))],
    ['DELETE', re(`/api/admin/paper-subjects/${ID}`), (r, m) => cms.deletePaperSubject(r, m[1])],
    ['POST', re(`/api/admin/resources/${ID}/paper-subject`), async (r, m) => cms.setPaperSubject(r, m[1], await body(r))],
    // 0009: practice MCQs, mock tests, blog (lib/cms/learn-service.mjs)
    ['GET', re('/api/admin/practice'), (r, m, url) => cms.practiceList(r, url.searchParams.get('chapterId'))],
    ['POST', re('/api/admin/practice'), async (r) => created(await cms.createPractice(r, await body(r)))],
    ['PATCH', re(`/api/admin/practice/${ID}`), async (r, m) => cms.updatePractice(r, m[1], await body(r))],
    ['POST', re(`/api/admin/practice/${ID}/state`), async (r, m) => cms.setPracticeState(r, m[1], await body(r))],
    ['DELETE', re(`/api/admin/practice/${ID}`), (r, m, url) => cms.deletePractice(r, m[1], url.searchParams.get('version'))],
    ['GET', re('/api/admin/mocks'), (r) => cms.mockList(r)],
    ['POST', re('/api/admin/mocks'), async (r) => created(await cms.createMock(r, await body(r)))],
    ['POST', re('/api/admin/mocks/import'), async (r) => created(await cms.importMock(r, await body(r)))],   // D76-1
    ['GET', re(`/api/admin/mocks/${ID}`), (r, m) => cms.getMock(r, m[1])],
    ['PATCH', re(`/api/admin/mocks/${ID}`), async (r, m) => cms.updateMock(r, m[1], await body(r))],
    ['POST', re(`/api/admin/mocks/${ID}/status`), async (r, m) => cms.setMockStatus(r, m[1], await body(r))],
    ['POST', re(`/api/admin/mocks/${ID}/courses`), async (r, m) => cms.setMockCourses(r, m[1], await body(r))],
    ['POST', re(`/api/admin/mocks/${ID}/placement`), async (r, m) => cms.setMockPlacement(r, m[1], await body(r))],   // D76-5
    ['POST', re(`/api/admin/mocks/${ID}/release`), async (r, m) => cms.releaseMockResults(r, m[1], await body(r))],
    ['POST', re(`/api/admin/mocks/${ID}/questions`), async (r, m) => created(await cms.addMockQuestion(r, m[1], await body(r)))],
    ['POST', re(`/api/admin/mocks/${ID}/questions/order`), async (r, m) => cms.reorderMockQuestions(r, m[1], await body(r))],
    ['PATCH', re(`/api/admin/mock-questions/${ID}`), async (r, m) => cms.updateMockQuestion(r, m[1], await body(r))],
    ['DELETE', re(`/api/admin/mock-questions/${ID}`), (r, m) => cms.deleteMockQuestion(r, m[1])],
    ['DELETE', re(`/api/admin/mocks/${ID}`), (r, m, url) => cms.deleteMock(r, m[1], url.searchParams.get('version'))],
    ['POST', re(`/api/admin/mocks/${ID}/plans`), async (r, m) => created(await cms.createMockPlan(r, m[1], await body(r)))],
    ['PATCH', re(`/api/admin/mock-plans/${ID}`), async (r, m) => cms.updateMockPlan(r, m[1], await body(r))],
    ['POST', re(`/api/admin/mock-plans/${ID}/archive`), async (r, m) => cms.setMockPlanArchived(r, m[1], await body(r))],
    ['GET', re(`/api/admin/students/${ID}/mocks`), (r, m) => cms.studentMockAccess(r, m[1])],
    ['POST', re(`/api/admin/students/${ID}/mock-access`), async (r, m) => cms.changeMockAccess(r, m[1], await body(r))],
    ['GET', re('/api/admin/blog'), (r) => cms.blogList(r)],
    ['POST', re('/api/admin/blog'), async (r) => created(await cms.createBlog(r, await body(r)))],
    ['PATCH', re(`/api/admin/blog/${ID}`), async (r, m) => cms.updateBlog(r, m[1], await body(r))],
    ['POST', re(`/api/admin/blog/${ID}/status`), async (r, m) => cms.setBlogStatus(r, m[1], await body(r))],
    ['DELETE', re(`/api/admin/blog/${ID}`), (r, m, url) => cms.deleteBlog(r, m[1], url.searchParams.get('version'))],
    ['GET', re('/api/admin/announcements'), (r) => cms.announcementList(r)],
    ['POST', re('/api/admin/announcements'), async (r) => created(await cms.createAnnouncement(r, await body(r)))],
    ['PATCH', re(`/api/admin/announcements/${ID}`), async (r, m) => cms.updateAnnouncement(r, m[1], await body(r))],
    ['POST', re(`/api/admin/announcements/${ID}/status`), async (r, m) => cms.setAnnouncementStatus(r, m[1], await body(r))],
    ['DELETE', re(`/api/admin/announcements/${ID}`), (r, m, url) => cms.deleteAnnouncement(r, m[1], url.searchParams.get('version'))],
    // owner analytics + moderation (REQ-ANALYTICS-01, D38; migration 0017)
    ['GET', re('/api/admin/analytics'), async (r, m, url) => ({
      ...(await cms.ownerAnalytics(r, url.searchParams.get('from'), url.searchParams.get('to'))),
      collectionEnabled: deps.analytics === true,
    })],
    ['POST', re(`/api/admin/reviews/${ID}/status`), async (r, m) => cms.setReviewStatus(r, m[1], await body(r))],
    // 0021 (D48): homepage hero image + the four module cards; fixed slots, no create/delete
    ['GET', re('/api/admin/homepage'), (r) => cms.homepageList(r)],
    ['PATCH', re(`/api/admin/homepage/${SLOT}`), async (r, m) => cms.updateHomepage(r, m[1].toLowerCase(), await body(r))],
    ['POST', re(`/api/admin/homepage/${SLOT}/image`), async (r, m) => {
      const u = await upload(r);
      return cms.setHomepageImage(r, m[1].toLowerCase(), u.metadata, u.file);
    }],
    ['POST', re(`/api/admin/feedback/${ID}/status`), async (r, m) => cms.setFeedbackStatus(r, m[1], await body(r))],
    // 0003 draft routes (kept for compatibility; the owner page uses /resources)
    ['POST', re('/api/admin/assets'), async (r) => {
      const u = await upload(r);
      return created(await cms.uploadDraft(r, u.metadata, u.file));
    }],
    ['PATCH', re(`/api/admin/assets/${ID}`), async (r, m) => cms.updateDraft(r, m[1], await body(r))],
    ['POST', re(`/api/admin/assets/${ID}/clearance`), async (r, m) => cms.clearForPublishing(r, m[1], await body(r))],
    ['POST', re(`/api/admin/assets/${ID}/publish`), (r, m) => cms.publish(r, m[1])],
    ['POST', re(`/api/admin/assets/${ID}/unpublish`), (r, m) => cms.unpublish(r, m[1])],
    ['GET', re('/api/admin/students'), (r, m, url) => cms.searchStudents(r, url.searchParams.get('q'))],
    ['GET', re('/api/admin/student-directory'), (r, m, url) => cms.studentDirectory(r, url.searchParams)],
    ['GET', re(`/api/admin/students/${ID}/details`), (r, m) => cms.studentDetail(r, m[1])],
    ['GET', re(`/api/admin/students/${ID}`), (r, m) => cms.studentAccess(r, m[1])],
    ['POST', re(`/api/admin/students/${ID}/access`), async (r, m) => cms.changeAccess(r, m[1], await body(r))],
  ];

  return async function handle(request) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method.toUpperCase();
      if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
        // CSRF defence for cookie-bearing requests; existing app's CSRF/session
        // protection must ALSO remain in force in integration.
        if (request.headers.get('origin') !== url.origin) throw new CmsError('INVALID_ORIGIN', 403, 'Same-origin request required');
        // A body-carrying write must declare its type (a DELETE carries none).
        if (method !== 'DELETE' && !request.headers.get('content-type')) throw new CmsError('INVALID_INPUT', 415, 'Content type required');
      }

      // ---- public (no session)
      if (method === 'GET' && path === '/api/catalog') return await cachedPublic(request, deps, () => cms.publishedCatalog());
      if (method === 'GET' && path === '/api/courses') return await cachedPublic(request, deps, () => cms.publicCourses());
      if (method === 'GET' && path === '/api/mock-tests') return await cachedPublic(request, deps, () => cms.publicMocks());
      if (method === 'GET' && path === '/api/prices') return await cachedPublic(request, deps, () => cms.publicPrices());   // D86
      if (method === 'GET' && path === '/api/blog') return await cachedPublic(request, deps, () => cms.publicBlogList());
      // D76-3: never cached (no edge copy, no browser copy), so a published notification shows on the next page load.
      if (method === 'GET' && path === '/api/announcements') return json(await cms.publicAnnouncements());
      if (method === 'GET' && path === '/api/home') return await cachedPublic(request, deps, () => cms.publicHome());
      if (method === 'GET' && path === '/api/reviews') {
        const course = url.searchParams.get('course') || '';
        return await cachedPublic(request, deps, () => cms.publicReviews(course), UUID_RE.test(course) ? `?course=${course.toLowerCase()}` : '');
      }
      // D38-2/3: opted-in visitor beacon. Refused unless collection is switched on; no IP, no user agent read.
      if (method === 'POST' && path === '/api/analytics/collect') {
        if (deps.analytics !== true) return json({ error: 'COLLECTION_OFF' }, 404);
        if (Number(request.headers.get('content-length') || 0) > MAX_BODY_BYTES) throw new CmsError('INVALID_EVENT', 413, 'Too large');
        const text = await request.text();
        if (text.length > MAX_BODY_BYTES) throw new CmsError('INVALID_EVENT', 413, 'Too large');
        let raw;
        try { raw = JSON.parse(text); } catch { throw new CmsError('INVALID_EVENT', 400, 'Invalid analytics event'); }
        const { payload, active } = analyticsBatch(raw);
        const out = await cms.analyticsIngest(payload);
        if (active && request.headers.get('x-psu-session')) {
          try { await cms.markActive(request); } catch { /* not signed in (any more): counted as anonymous only */ }
        }
        return json({ accepted: Number(out?.accepted) || 0 }, 202);
      }
      const post = path.match(/^\/api\/blog\/([^/]+)$/);
      if (method === 'GET' && post) return await cachedPublic(request, deps, () => cms.publicBlogPost(post[1]));
      const thumb = path.match(re(`/api/thumbs/${ID}`));
      if (method === 'GET' && thumb) return await cms.thumbnail(thumb[1]);

      // ---- student (current session; a Public PDF also opens without one)
      if (method === 'GET' && path === '/api/assets/readable') return json(await cms.readableAssets(request));
      const resource = path.match(re(`/api/assets/${ID}/pdf`));
      if (method === 'GET' && resource) return await cms.studentPdf(request, resource[1]);
      const preview = path.match(re(`/api/admin/assets/${ID}/preview`));
      if (method === 'GET' && preview) return await cms.previewPdf(request, preview[1]);

      // ---- owner
      for (const [m, pattern, handler] of ownerRoutes) {
        const match = method === m && path.match(pattern);
        if (!match) continue;
        await cms.owner(request); // authorize before reading any body (multipart files included)
        const out = await handler(request, match, url);
        return out instanceof Created ? json(out.body, 201) : json(out); // arrays are list bodies
      }
      return json({ error: 'NOT_FOUND' }, 404);
    } catch (error) {
      if (error instanceof CmsError) return json({ error: error.code, message: error.message }, error.status);
      // Do not reflect underlying R2/Neon/auth errors to browser or log credentials.
      return json({ error: 'INTERNAL_ERROR', message: 'Unexpected server error' }, 500);
    }
  };
}

function re(path) {
  return new RegExp(`^${path}$`, 'i');
}

/**
 * D22.1 edge cache for public catalogue JSON. Keyed by origin + path only (query strings,
 * cookies and headers never split or personalise it). A failure is never cached. `deps.cache`
 * is injectable for tests; in Workers it is `caches.default` (effective on a custom domain).
 */
async function cachedPublic(request, deps, produce, keyQuery = '') {
  const url = new URL(request.url);
  // keyQuery: the one validated parameter that selects different content (reviews per course); nothing else splits the key.
  const key = new Request(`${url.origin}${url.pathname}${keyQuery}`, { method: 'GET' });
  const cache = deps.cache ?? globalThis.caches?.default;
  if (cache) {
    const hit = await cache.match(key);
    if (hit) {
      const res = new Response(hit.body, hit);
      res.headers.set('x-psu-cache', 'hit');
      return res;
    }
  }
  const res = new Response(JSON.stringify(await produce()), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': PUBLIC_CATALOG_CACHE,
      'X-Content-Type-Options': 'nosniff',
      'x-psu-cache': 'miss',
    },
  });
  if (cache) {
    const stored = cache.put(key, res.clone()).catch(() => { /* a miss next time is harmless */ });
    if (typeof deps.waitUntil === 'function') deps.waitUntil(stored);
    else await stored;
  }
  return res;
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

async function safeJson(request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new CmsError('INVALID_INPUT', 415, 'JSON content type required');
  try { return await request.json(); }
  catch { throw new CmsError('INVALID_INPUT', 422, 'Malformed JSON'); }
}
