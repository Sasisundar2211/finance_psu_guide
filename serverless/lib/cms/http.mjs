// Ported from the supplied finance_psu_cms_starter/src/http.mjs (2026-09-27). Added
// 2026-09-28: GET /api/assets/readable (library access labels, finding F3). Added 2026-09-29:
// declared-length check before multipart parsing (security review).
import { CmsError, PDF_MAX_BYTES } from './validation.mjs';

// formData() buffers the whole body (Worker memory 128 MB; Cloudflare accepts up to 100 MB),
// so an upload whose DECLARED length cannot hold a valid PDF is refused before parsing. The
// allowance covers the metadata part and multipart boundaries. A body without Content-Length
// falls through to the per-file check after parsing (assertPdf, 15 MB).
export const UPLOAD_MAX_BODY_BYTES = PDF_MAX_BYTES + 1024 * 1024;

/** Same-origin JSON/multipart router. Mount ONLY after implementing secure adapters. */
export function createCmsHttp(cms) {
  if (!cms || typeof cms.owner !== 'function') throw new CmsError('NOT_CONFIGURED', 503, 'CMS must be configured');
  return async function handle(request) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method.toUpperCase();
      if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
        // CSRF defence for cookie-bearing requests; existing app's CSRF/session
        // protection must ALSO remain in force in integration.
        if (request.headers.get('origin') !== url.origin) throw new CmsError('INVALID_ORIGIN', 403, 'Same-origin request required');
        if (!request.headers.get('content-type')) throw new CmsError('INVALID_INPUT', 415, 'Content type required');
      }
      const match = regex => path.match(regex);
      if (method === 'GET' && path === '/api/catalog') return json(await cms.publishedCatalog());
      if (method === 'GET' && path === '/api/admin/catalog') return json(await cms.adminCatalog(request));
      if (method === 'POST' && path === '/api/admin/courses') {
        await cms.owner(request);
        return json(await cms.createCourse(request, await safeJson(request)), 201);
      }
      const linking = match(/^\/api\/admin\/courses\/([a-f0-9-]{36})\/assets\/([a-f0-9-]{36})$/i);
      if (method === 'POST' && linking) {
        await cms.owner(request);
        return json(await cms.linkAssetToCourse(request, linking[1], linking[2]));
      }
      if (method === 'POST' && path === '/api/admin/subjects') {
        await cms.owner(request);
        return json(await cms.createSubject(request, await safeJson(request)), 201);
      }
      if (method === 'POST' && path === '/api/admin/chapters') {
        await cms.owner(request);
        return json(await cms.createChapter(request, await safeJson(request)), 201);
      }
      if (method === 'POST' && path === '/api/admin/assets') {
        await cms.owner(request); // authorize before reading multipart PDF bytes
        if (!request.headers.get('content-type')?.startsWith('multipart/form-data')) throw new CmsError('INVALID_INPUT', 415, 'Multipart upload required');
        const declared = request.headers.get('content-length');
        if (declared !== null && !(/^\d{1,12}$/.test(declared) && Number(declared) <= UPLOAD_MAX_BODY_BYTES)) {
          throw new CmsError('INVALID_PDF', 413, 'PDF is empty or exceeds the initial 15 MB limit');
        }
        const form = await request.formData();
        let metadata;
        try { metadata = JSON.parse(form.get('metadata')); } catch { throw new CmsError('INVALID_INPUT', 422, 'Invalid metadata JSON'); }
        return json(await cms.uploadDraft(request, metadata, form.get('file')), 201);
      }
      if (method === 'GET' && path === '/api/assets/readable') return json(await cms.readableAssets(request));
      const resource = match(/^\/api\/assets\/([a-f0-9-]{36})\/pdf$/i);
      if (method === 'GET' && resource) return await cms.studentPdf(request, resource[1]);
      const preview = match(/^\/api\/admin\/assets\/([a-f0-9-]{36})\/preview$/i);
      if (method === 'GET' && preview) return await cms.previewPdf(request, preview[1]);
      const change = match(/^\/api\/admin\/assets\/([a-f0-9-]{36})\/(clearance|publish|unpublish)$/i);
      if (method === 'POST' && change) {
        await cms.owner(request);
        if (change[2] === 'clearance') return json(await cms.clearForPublishing(request, change[1], await safeJson(request)));
        if (change[2] === 'publish') return json(await cms.publish(request, change[1]));
        return json(await cms.unpublish(request, change[1]));
      }
      const edit = match(/^\/api\/admin\/assets\/([a-f0-9-]{36})$/i);
      if (method === 'PATCH' && edit) {
        await cms.owner(request);
        return json(await cms.updateDraft(request, edit[1], await safeJson(request)));
      }
      return json({ error: 'NOT_FOUND' }, 404);
    } catch (error) {
      if (error instanceof CmsError) return json({ error: error.code, message: error.message }, error.status);
      // Do not reflect underlying R2/Neon/auth errors to browser or log credentials.
      return json({ error: 'INTERNAL_ERROR', message: 'Unexpected server error' }, 500);
    }
  };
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
