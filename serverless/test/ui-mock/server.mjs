// LOCAL UI TEST TOOL ONLY (never deployed): serves public/ and an in-memory fake of the owner CMS
// API so the owner page can be driven in a real browser without Neon, R2 or Neon Auth.
//   node test/ui-mock/server.mjs [port]      (default 8799, binds 127.0.0.1 only)
//   GET /__mock/mode?role=owner|student|none&fail=0|1   switch behaviour (403 / 401 / 500)
//   GET /__mock/state                        inspect the fake data
//   GET /__mock/free-signup?course=<id>      give the student a Free course's signup grant (source free-registered)
//   GET /__mock/attempted                    mark every mock test as already taken (question lock)
//   GET /__mock/impact?students=N&paid=N&attempts=N   give every course and mock D82 deleteImpact counts
//   GET /__mock/short-attempts?seconds=N     new attempts last N seconds (deadline tests)
//   GET /__mock/pay?order=<razorpay id>      stands in for the verified webhook (grants the order)
//   GET /__mock/mode?razorpay=down|up        the fake create-order answers 503 (Razorpay down)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const root = fileURLToPath(new URL('../../public/', import.meta.url));
const port = Number(process.argv[2] || 8799);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const mode = { role: 'owner', fail: false, razorpay: 'up', analytics: 'off' };  // analytics: D38-3 switch
const fresh = () => ({ courses: [], subjects: [], chapters: [], assets: [], objects: [],
  paperSubjects: [{ id: randomUUID(), title: 'General', sortOrder: 0, isDefault: true }],   // D85 (0034)
  students: [
  { id: randomUUID(), email: 'student.one@example.com', name: 'Student One', emailVerified: true, createdAt: new Date().toISOString(), access: [],
    phone: '+919000000001',
    profile: { fullName: 'Student One', mobile: '+919812345678', qualification: 'CA', referralSource: 'YOUTUBE', completedAt: new Date().toISOString() } },
  { id: randomUUID(), email: 'unverified.two@example.com', name: '', emailVerified: false,
    createdAt: new Date(Date.now() - 3 * 86_400_000).toISOString(), access: [], phone: null },
] });
let db = fresh();
const now = () => new Date().toISOString();

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}
const fail = (res, status, error, message) => send(res, status, { error, message: message || error });
async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks);
  const type = req.headers['content-type'] || '';
  if (type.startsWith('application/json')) return JSON.parse(raw.toString() || '{}');
  if (type.startsWith('multipart/form-data')) {
    const m = /name="metadata"\r\n\r\n([\s\S]*?)\r\n--/.exec(raw.toString('latin1'));
    const f = /name="file"; filename="([^"]*)"/.exec(raw.toString('latin1'));
    return { metadata: m ? JSON.parse(m[1]) : {}, fileName: f ? f[1] : null, size: raw.length };
  }
  return {};
}
const find = (list, id, res) => list.find((x) => x.id === id) || (fail(res, 404, 'NOT_FOUND', 'Not found'), null);
function bump(item, version, res) {
  if (version !== item.version) { fail(res, 409, 'CONFLICT', 'This item changed in the meantime. Reload and try again.'); return false; }
  item.version += 1;
  return true;
}
const catalog = () => ({
  courses: db.courses, subjects: db.subjects, chapters: db.chapters,
  assets: db.assets.map((a) => ({ ...a, storageKey: undefined, paper: paperView(a) })),
  paperSubjects: db.paperSubjects.map((s) => ({ ...s, paperCount: db.assets.filter((a) => paperView(a)?.subjectId === s.id).length })),
});
// D85 (0034): a paper's subject, defaulting to General like the migration's backfill.
function paperView(a) {
  if (a.kind !== 'PAPER_PDF') return a.paper;
  const s = db.paperSubjects.find((x) => x.id === a.paper?.subjectId) || db.paperSubjects.find((x) => x.isDefault);
  return { ...(a.paper || {}), subjectId: s.id, subjectTitle: s.title, subjectOrder: s.sortOrder };
}

async function api(req, res, url) {
  if (mode.role === 'none') return fail(res, 401, 'UNAUTHORIZED', 'Please log in again');
  if (mode.fail) return fail(res, 500, 'INTERNAL_ERROR', 'Unexpected server error');
  if (url.pathname.startsWith('/api/admin/') && mode.role !== 'owner') return fail(res, 403, 'FORBIDDEN', 'Owner access required');
  const p = url.pathname.replace(/^\/api\/admin/, '');
  const m = (re) => p.match(re);
  const M = req.method;
  const b = ['POST', 'PATCH', 'PUT'].includes(M) ? await body(req) : {};
  let r;
  if (M === 'GET' && p === '/catalog') return send(res, 200, catalog());
  if (M === 'POST' && p === '/courses') {
    const c = { id: randomUUID(), title: b.title, description: b.description || '', offeringKind: b.offeringKind, examTag: b.examTag || '',
      status: 'draft', version: 1, sortOrder: db.courses.length, thumbnailId: null, subjectIds: [], plans: [], createdAt: now() };
    db.courses.push(c);
    return send(res, 201, c);
  }
  // D80 (0032) / D82 (0033 shapes): owner delete (courses and mocks always go; plans with orders still refuse) and Free / Paid.
  const qv = () => Number(url.searchParams.get('version'));
  if ((r = m(/^\/courses\/([^/]+)$/)) && M === 'DELETE') {
    const c = find(db.courses, r[1], res); if (!c) return;
    if (!bump(c, qv(), res)) return;
    db.courses = db.courses.filter((x) => x !== c); return send(res, 200, { id: c.id, deleted: true, filesLeft: 0 });
  }
  // D86 (0035 shapes): per-item prices and Free flags.
  db.itemPrices ||= []; db.itemFree ||= [];
  if (M === 'GET' && p === '/item-prices') return send(res, 200, { prices: db.itemPrices, free: db.itemFree });
  // D48/D51 (0021-0022): five fixed slots; PATCH is version-checked, '' / null restores the shipped wording.
  db.homepage ||= ['hero', 'previous-papers', 'study-material', 'model-question-sets', 'mock-tests']
    .map((slot) => ({ slot, title: null, subtitle: null, availability: null, imageId: null, imageAlt: null, heroText: null, version: 1 }));
  if (M === 'GET' && p === '/homepage') return send(res, 200, db.homepage);
  if ((r = m(/^\/homepage\/([a-z-]+)$/)) && M === 'PATCH') {
    const h = db.homepage.find((x) => x.slot === r[1]); if (!h) return fail(res, 404, 'NOT_FOUND', 'Not found');
    if (b.version !== h.version) return fail(res, 409, 'VERSION_CONFLICT', 'Changed elsewhere');
    const t = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    if ('title' in b) h.title = t(b.title);
    if ('subtitle' in b) h.subtitle = t(b.subtitle);
    if ('availability' in b) h.availability = b.availability || null;
    if ('heroText' in b) h.heroText = b.heroText || null;
    if ('image' in b) { h.imageId = null; h.imageAlt = null; }
    h.version += 1; return send(res, 200, h);
  }
  if ((r = m(/^\/item-prices\/(subject|chapter|asset)\/([^/]+)$/)) && M === 'PUT') {
    if (!Number.isInteger(b.pricePaise) || b.pricePaise < 100 || b.pricePaise > 10000000 || !Number.isInteger(b.validityDays)) return fail(res, 422, 'INVALID_INPUT', 'Invalid price');
    let x = db.itemPrices.find((y) => y.targetId === r[2]);
    if (!x) { x = { id: randomUUID(), kind: r[1], targetId: r[2] }; db.itemPrices.push(x); }
    Object.assign(x, { pricePaise: b.pricePaise, validityDays: b.validityDays, onSale: b.onSale !== false });
    db.itemFree = db.itemFree.filter((y) => y.id !== r[2]);   // D92: a price makes the node Paid at once
    return send(res, 200, x);
  }
  if ((r = m(/^\/item-prices\/([^/]+)$/)) && M === 'DELETE') {
    const before = db.itemPrices.length;
    db.itemPrices = db.itemPrices.filter((y) => y.targetId !== r[1]);
    return send(res, 200, { targetId: r[1], cleared: db.itemPrices.length < before });
  }
  if ((r = m(/^\/node-published\/(subject|chapter)\/([^/]+)$/)) && M === 'POST') {   // D88 (0036)
    if (typeof b.published !== 'boolean') return fail(res, 422, 'INVALID_INPUT', 'Invalid published');
    const n = find(r[1] === 'subject' ? db.subjects : db.chapters, r[2], res); if (!n) return;
    n.publishedAt = b.published ? (n.publishedAt || now()) : null; return send(res, 200, n);
  }
  if ((r = m(/^\/item-free\/(subject|chapter|mock)\/([^/]+)$/)) && M === 'POST') {
    if (typeof b.free !== 'boolean') return fail(res, 422, 'INVALID_INPUT', 'Invalid free');
    db.itemFree = db.itemFree.filter((y) => y.id !== r[2]);
    if (b.free) db.itemFree.push({ kind: r[1], id: r[2] });
    if (b.free && r[1] !== 'mock') db.itemPrices = db.itemPrices.filter((y) => y.targetId !== r[2]);   // D92: Free removes the node's price
    if (b.free && r[1] === 'mock') for (const pl of (db.mocks || []).find((x) => x.id === r[2])?.plans || []) pl.archivedAt ||= now();   // D91
    return send(res, 200, { kind: r[1], id: r[2], free: b.free });
  }
  if ((r = m(/^\/courses\/([^/]+)\/free$/))) {
    const c = find(db.courses, r[1], res); if (!c || !bump(c, b.version, res)) return;
    if (typeof b.free !== 'boolean') return fail(res, 422, 'INVALID_INPUT', 'Choose Free or Paid.');
    let plansArchived = 0;
    if (b.free && !c.freeForRegistered) for (const pl of c.plans) if (!pl.archivedAt) { pl.archivedAt = now(); plansArchived += 1; }
    c.freeForRegistered = b.free; return send(res, 200, { id: c.id, free: b.free, plansArchived, granted: 0, version: c.version });
  }
  if ((r = m(/^\/plans\/([^/]+)$/)) && M === 'DELETE') {
    const c = db.courses.find((x) => x.plans.some((y) => y.id === r[1])); if (!c) return fail(res, 404, 'NOT_FOUND');
    const pl = c.plans.find((y) => y.id === r[1]);
    if ((db.orders || []).some((o) => o.planId === pl.id || o.coursePlanId === pl.id)) return fail(res, 409, 'HAS_ORDERS', 'Students have placed orders for this, so it is kept for the payment records. Unpublish or archive it instead.');
    if (!bump(pl, qv(), res)) return;
    c.plans = c.plans.filter((y) => y !== pl); return send(res, 200, { id: pl.id, deleted: true });
  }
  if ((r = m(/^\/mocks\/([^/]+)$/)) && M === 'DELETE') {
    const mk = find(db.mocks || [], r[1], res); if (!mk) return;
    if (!bump(mk, qv(), res)) return;
    db.mocks = db.mocks.filter((x) => x !== mk); return send(res, 200, { id: mk.id, deleted: true });
  }
  if ((r = m(/^\/courses\/([^/]+)$/)) && M === 'PATCH') {
    const c = find(db.courses, r[1], res); if (!c || !bump(c, b.version, res)) return;
    Object.assign(c, { title: b.title ?? c.title, description: b.description ?? c.description, offeringKind: b.offeringKind ?? c.offeringKind, examTag: b.examTag ?? c.examTag });
    return send(res, 200, c);
  }
  if ((r = m(/^\/courses\/([^/]+)\/status$/))) {
    const c = find(db.courses, r[1], res); if (!c || !bump(c, b.version, res)) return;
    c.status = b.status; return send(res, 200, c);
  }
  if ((r = m(/^\/courses\/([^/]+)\/thumbnail$/))) {
    const c = find(db.courses, r[1], res); if (!c) return;
    if (!/\.(png|jpe?g|webp)$/i.test(b.fileName || '')) return fail(res, 422, 'INVALID_IMAGE', 'Image must be a JPEG, PNG or WebP');
    if (!bump(c, b.metadata.version, res)) return;
    c.thumbnailId = randomUUID(); return send(res, 200, c);
  }
  if ((r = m(/^\/courses\/([^/]+)\/subjects\/([^/]+)$/))) {
    const c = find(db.courses, r[1], res); if (!c) return;
    if (M === 'POST' && !c.subjectIds.includes(r[2])) c.subjectIds.push(r[2]);
    if (M === 'DELETE') c.subjectIds = c.subjectIds.filter((x) => x !== r[2]);
    return send(res, 200, { courseId: c.id, subjectId: r[2] });
  }
  if ((r = m(/^\/courses\/([^/]+)\/assets\/([^/]+)$/))) {
    const a = find(db.assets, r[2], res); if (!a) return;
    a.courseIds = [...new Set([...(a.courseIds || []), r[1]])]; return send(res, 200, { courseId: r[1], assetId: a.id });
  }
  if ((r = m(/^\/courses\/([^/]+)\/plans$/))) {
    const c = find(db.courses, r[1], res); if (!c) return;
    if (c.plans.some((x) => !x.archivedAt && x.validityDays === b.validityDays)) return fail(res, 409, 'CONFLICT', 'Already exists');
    const pl = { id: randomUUID(), courseId: c.id, validityDays: b.validityDays, pricePaise: b.pricePaise, originalPricePaise: b.originalPricePaise ?? null, onSale: b.onSale, version: 1, archivedAt: null };
    c.plans.push(pl); return send(res, 201, pl);
  }
  const plan = (id) => db.courses.flatMap((c) => c.plans).find((x) => x.id === id);
  if ((r = m(/^\/plans\/([^/]+)$/))) {
    const pl = plan(r[1]); if (!pl) return fail(res, 404, 'NOT_FOUND'); if (!bump(pl, b.version, res)) return;
    for (const k of ['validityDays', 'pricePaise', 'onSale']) if (k in b) pl[k] = b[k];
    return send(res, 200, pl);
  }
  if ((r = m(/^\/plans\/([^/]+)\/archive$/))) {
    const pl = plan(r[1]); if (!pl) return fail(res, 404, 'NOT_FOUND'); if (!bump(pl, b.version, res)) return;
    pl.archivedAt = b.archived ? now() : null; return send(res, 200, pl);
  }
  if (M === 'POST' && p === '/subjects') { const s = { id: randomUUID(), title: b.title, description: '', archivedAt: null, publishedAt: null /* D88: new subjects start unpublished */ }; db.subjects.push(s); return send(res, 201, s); }
  if (M === 'POST' && p === '/chapters') { const c = { id: randomUUID(), subjectId: b.subjectId, title: b.title, archivedAt: null, publishedAt: now() }; db.chapters.push(c); return send(res, 201, c); }
  if ((r = m(/^\/(subjects|chapters)\/([^/]+)(\/archive)?$/))) {
    const list = db[r[1]]; const n = find(list, r[2], res); if (!n) return;
    if (r[3]) { n.archivedAt = b.archived ? now() : null; return send(res, 200, n); }
    if (M === 'PATCH') { Object.assign(n, b); return send(res, 200, n); }
    if (M === 'DELETE') {
      const used = r[1] === 'chapters' ? db.assets.some((a) => a.chapterId === n.id)
        : db.chapters.some((c) => c.subjectId === n.id) || db.courses.some((c) => c.subjectIds.includes(n.id));
      if (used) return fail(res, 409, 'IN_USE', 'It is still in use. Archive it instead, or remove what refers to it first.');
      db[r[1]] = list.filter((x) => x !== n); return send(res, 200, { deleted: true });
    }
  }
  if (M === 'POST' && p === '/reorder') {
    if (b.kind === 'course-subjects') { const c = find(db.courses, b.parentId, res); if (!c) return; c.subjectIds = b.ids; }
    if (b.kind === 'chapters') { const rest = db.chapters.filter((c) => c.subjectId !== b.parentId); db.chapters = [...rest, ...b.ids.map((id) => db.chapters.find((c) => c.id === id))]; }
    if (b.kind === 'resources') b.ids.forEach((id, i) => { const a = db.assets.find((x) => x.id === id); if (a) a.sortOrder = i; });
    return send(res, 200, { ok: true });
  }
  (await import('./analytics.mjs')).ownerHandle({ res, M, p, b, db, send, fail, find, bump, url, mode });
  if (res.headersSent) return;  // a 0017 analytics / moderation route answered
  (await import('./learn.mjs')).handle({ res, M, p, b, db, send, fail, find, bump, now, randomUUID, url });
  if (res.headersSent) return;  // a practice / mock / blog route answered
  return (await import('./resources.mjs')).handle({ req, res, M, p, b, db, send, fail, find, bump, now, randomUUID });
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === '/__mock/mode') {
      if (url.searchParams.has('role')) mode.role = url.searchParams.get('role');
      if (url.searchParams.has('fail')) mode.fail = url.searchParams.get('fail') === '1';
      if (url.searchParams.has('razorpay')) mode.razorpay = url.searchParams.get('razorpay');
      if (url.searchParams.has('analytics')) mode.analytics = url.searchParams.get('analytics');
      return send(res, 200, mode);
    }
    if (url.pathname === '/__mock/state') return send(res, 200, db);
    if (url.pathname === '/__mock/free-signup') {   // the signup grant a Free course gives (source free-registered, as 0023)
      const me = db.students[0]; const courseId = url.searchParams.get('course');
      me.access = (me.access || []).filter((e) => e.courseId !== courseId);
      me.access.push({ courseId, source: 'free-registered', grantedAt: now(), expiresAt: null, revokedAt: null });
      return send(res, 200, { courseId, source: 'free-registered' });
    }
    // D86: a published course -> subject -> chapter with a Paid and a Free document, and a Paid and a Free previous paper.
    if (url.pathname === '/__mock/seed-d86') {
      const s = { id: randomUUID(), title: 'Financial Accounting', description: '', archivedAt: null, version: 1 };
      const ch = { id: randomUUID(), subjectId: s.id, title: 'Partnership', description: '', archivedAt: null, version: 1, sortOrder: 0 };
      const c = { id: randomUUID(), title: 'SPMCIL Bundle', description: '', offeringKind: 'generic', examTag: '', status: 'published', version: 1,
        sortOrder: 0, thumbnailId: null, subjectIds: [s.id], plans: [], createdAt: now() };
      const asset = (title, kind, accessPolicy, chapter) => ({ id: randomUUID(), title, kind, description: '', chapterId: chapter?.id || null,
        chapterTitle: chapter?.title || null, subjectId: chapter ? s.id : null, subjectTitle: chapter ? s.title : null, accessPolicy,
        state: 'published', rightsStatus: 'cleared', editorialApproved: true, version: 2, everPublished: true, sortOrder: 0, courseIds: [],
        paper: kind === 'PAPER_PDF' ? { paperNumber: null, company: 'AAI', roleOrExam: 'Junior Executive', year: 2019, examDate: null } : null,
        byteSize: 2048, createdAt: now() });
      db.subjects.push(s); db.chapters.push(ch); db.courses.push(c);
      const made = [asset('Partnership notes', 'STUDY_PDF', 'entitled', ch), asset('Partnership summary', 'SUMMARY_PDF', 'authenticated-free', ch),
        asset('AAI 2019 Finance Paper', 'PAPER_PDF', 'entitled'), asset('AAI 2018 Finance Paper', 'PAPER_PDF', 'authenticated-free')];
      db.assets.push(...made);
      const mock = { id: randomUUID(), title: 'AAI Mock 1', description: '', classification: 'full', durationMinutes: 60, marksCorrect: 1,
        negativeMarks: 0, unansweredMarks: 0, maxAttempts: null, status: 'published', version: 1, attemptCount: 0, resultsReleasedAt: null,
        questions: [], courseIds: [], plans: [{ id: randomUUID(), validityDays: 30, pricePaise: 19900, onSale: true, archivedAt: null }] };
      (db.mocks ||= []).push(mock);
      return send(res, 200, { course: c.id, subject: s.id, chapter: ch.id, mock: mock.id, assets: made.map((a) => ({ id: a.id, title: a.title })) });
    }
    // D88: a published Model Question Sets folder with one set (it must never appear on /library/).
    if (url.pathname === '/__mock/seed-d88') {
      const s = { id: randomUUID(), title: 'Model Question Sets', description: '', archivedAt: null, publishedAt: now(), version: 1 };
      const ch = { id: randomUUID(), subjectId: s.id, title: 'Topic 1 — Auditing', description: '', archivedAt: null, publishedAt: now(), version: 1, sortOrder: 0 };
      const a = { id: randomUUID(), title: 'Auditing set', kind: 'MCQ_PDF', description: '', chapterId: ch.id, chapterTitle: ch.title, subjectId: s.id,
        subjectTitle: s.title, accessPolicy: 'entitled', state: 'published', rightsStatus: 'cleared', editorialApproved: true, version: 2,
        everPublished: true, sortOrder: 0, courseIds: [], paper: null, byteSize: 2048, createdAt: now() };
      db.subjects.push(s); db.chapters.push(ch); db.assets.push(a);
      return send(res, 200, { subject: s.id, chapter: ch.id, asset: a.id });
    }
    if (url.pathname === '/__mock/impact') {
      const n = (k) => Number(url.searchParams.get(k) || 0);
      for (const c of db.courses) c.deleteImpact = { students: n('students'), paidStudents: n('paid'), reviews: 0 };
      for (const mk of db.mocks || []) mk.deleteImpact = { attempts: n('attempts'), attemptStudents: n('attempts'), inProgress: 0, students: n('students'), paidStudents: n('paid') };
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/__mock/attempted') { for (const m of db.mocks || []) m.attemptCount = 1; return send(res, 200, { ok: true }); }
    if (url.pathname === '/__mock/reset') {
      db = fresh();
      Object.assign(mode, { role: 'owner', fail: false, razorpay: 'up', analytics: 'off' });
      return send(res, 200, { reset: true });
    }
    // Student side (P2b): test config pointing the Data API here, a token, the RPCs, public reads.
    const student = await import('./student.mjs');
    const analytics = await import('./analytics.mjs');
    if (url.pathname === '/static/js/config.js') {
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' });
      return res.end(`window.PSU_CONFIG = Object.freeze({ dataApiUrl: "http://${req.headers.host}/data", analyticsCollection: ${mode.analytics === 'on'} });
`);
    }
    if (url.pathname === '/api/auth/token') {
      if (mode.role === 'none') return send(res, 401, { error: 'UNAUTHORIZED' });
      const claims = Buffer.from(JSON.stringify({ sub: db.students[0].id, exp: Math.floor(Date.now() / 1000) + 900 })).toString('base64url');
      return send(res, 200, { token: `e30.${claims}.sig` });
    }
    if (url.pathname.startsWith('/data/rpc/') && req.method === 'POST') {
      if (mode.role === 'none') return send(res, 401, { code: '28000', message: 'not_authenticated' });
      const rpcName = url.pathname.slice('/data/rpc/'.length);
      const rpcArgs = await body(req);
      const out = analytics.studentRpc(rpcName, rpcArgs, db, randomUUID) || student.rpc(rpcName, rpcArgs, db);
      return send(res, out.status || 200, out.body);
    }
    if (req.method === 'GET' && url.pathname === '/api/reviews') {
      const r = analytics.publicReviews(db, url.searchParams.get('course'));
      return r ? send(res, 200, r) : send(res, 404, { error: 'NOT_FOUND' });
    }
    if (req.method === 'POST' && url.pathname === '/api/analytics/collect') {
      const out = analytics.collect(db, await body(req), mode, req.headers);
      return send(res, out.status, out.body);
    }
    if (req.method === 'GET' && !url.pathname.startsWith('/api/admin/') && url.pathname.startsWith('/api/')) {
      const pub = student.publicRead(url.pathname, db);
      if (pub === null) return send(res, 404, { error: 'NOT_FOUND' });
      if (pub !== undefined) return send(res, 200, pub);
    }
    if (req.method === 'GET' && url.pathname === '/api/assets/readable') {   // D86: the 0035 rule, simplified for the mock
      if (mode.role === 'none') return send(res, 401, { error: 'UNAUTHORIZED' });
      // D92: the owner opens every published file (cms_can_read), so owner pages show the preview line, not a lock.
      return send(res, 200, mode.role === 'owner' ? db.assets.filter((a) => a.state === 'published').map((a) => a.id) : student.readable(db));
    }
    if (url.pathname === '/api/checkout/create-order' && req.method === 'POST') {
      const out = student.createOrder(await body(req), db, mode);
      return send(res, out.status, out.body);
    }
    // D37-3 fake of POST /api/checkout/verify-payment: "valid-ui-mock" is the only good signature; grants nothing.
    if (url.pathname === '/api/checkout/verify-payment' && req.method === 'POST') {
      const v = await body(req);  // like the Worker: malformed ids → 422 (the page then waits for the server)
      if (!/^order_\w+$/.test(v.razorpayOrderId || '') || !/^pay_\w+$/.test(v.razorpayPaymentId || '')) return send(res, 422, { error: 'INVALID_INPUT' });
      return send(res, 200, { signatureValid: v.razorpaySignature === 'valid-ui-mock' });
    }
    // D59 fake of POST /api/checkout/reconcile: the real Worker asks Razorpay; this fake never grants, the page keeps polling.
    if (url.pathname === '/api/checkout/reconcile' && req.method === 'POST') {
      const v = await body(req);
      if (!/^[0-9a-f-]{36}$/i.test(v.orderId || '')) return send(res, 422, { error: 'INVALID_INPUT' });
      return send(res, 200, { status: 'pending' });
    }
    if (url.pathname === '/__mock/pay') return send(res, 200, { paid: student.pay(url.searchParams.get('order'), db, () => new Date().toISOString()) });
    if (url.pathname === '/__mock/short-attempts') { db.durationOverrideSeconds = Number(url.searchParams.get('seconds') || 20); return send(res, 200, { ok: true }); }
    if (url.pathname.startsWith('/api/auth/')) return send(res, 200, mode.role === 'none' ? null : { user: { id: 'u', email: 'owner@example.com', name: 'Owner' } });
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let file = normalize(join(root, decodeURIComponent(url.pathname)));
    if (!file.startsWith(root)) return send(res, 403, {});
    if (url.pathname.endsWith('/')) file = join(file, 'index.html');
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  } catch (err) {
    if (err.code === 'ENOENT') return send(res, 404, { error: 'NOT_FOUND' });
    send(res, 500, { error: 'MOCK_ERROR', message: String(err.message).slice(0, 200) });
  }
}).listen(port, '127.0.0.1', () => console.log(`UI mock on http://127.0.0.1:${port}/admin/`));
