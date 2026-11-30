// LOCAL UI TEST TOOL ONLY: practice / mock-test / blog routes of the fake owner API (migration 0009
// shapes). The real rules live in SQL (db/tests/test_0009_practice_mocks_blog.py); this fake keeps
// only what the owner page needs to be driven: versions, publish states, the attempt lock.
const S = { draft: true, published: true, archived: true };

export function handle({ res, M, p, b, db, send, fail, find, bump, now, randomUUID, url }) {
  db.practice ||= [];
  db.mocks ||= [];
  db.blog ||= [];
  db.mockGrants ||= [];
  db.announcements ||= [];
  let r;
  const mockView = (m) => ({ ...m, questionCount: m.questions.length });

  // ---- practice
  if (M === 'GET' && p === '/practice') return send(res, 200, db.practice.filter((q) => q.chapterId === url.searchParams.get('chapterId')));
  if (M === 'POST' && p === '/practice') {
    const q = { id: randomUUID(), ...b, state: 'draft', version: 1, firstPublishedAt: null, archivedAt: null };
    db.practice.push(q);
    return send(res, 201, q);
  }
  if ((r = p.match(/^\/practice\/([^/]+)$/))) {
    const q = find(db.practice, r[1], res); if (!q) return;
    if (M === 'PATCH') { if (!bump(q, b.version, res)) return; const { version: _v, ...rest } = b; Object.assign(q, rest); return send(res, 200, q); }
    if (M === 'DELETE') {
      if (Number(url.searchParams.get('version')) !== q.version) return fail(res, 409, 'CONFLICT', 'This item changed in the meantime. Reload and try again.');
      if (q.firstPublishedAt) return fail(res, 409, 'ARCHIVE_INSTEAD', 'This was published before, so it cannot be deleted. Unpublish or archive it instead.');
      db.practice = db.practice.filter((x) => x !== q);
      return send(res, 200, { id: q.id, deleted: true });
    }
  }
  if ((r = p.match(/^\/practice\/([^/]+)\/state$/))) {
    const q = find(db.practice, r[1], res); if (!q) return;
    if (!S[b.state]) return fail(res, 422, 'INVALID_INPUT', 'Invalid state');
    if (!bump(q, b.version, res)) return;
    q.state = b.state;
    if (b.state === 'published') q.firstPublishedAt ||= now();
    q.archivedAt = b.state === 'archived' ? now() : null;
    return send(res, 200, q);
  }

  // ---- mock tests
  if (M === 'GET' && p === '/mocks') return send(res, 200, db.mocks.map(mockView));
  if (M === 'POST' && p === '/mocks') {
    const m = { id: randomUUID(), ...b, status: 'draft', version: 1, questions: [], plans: [], attemptCount: 0, resultsReleasedAt: null };
    db.mocks.push(m);
    return send(res, 201, mockView(m));
  }
  if (M === 'POST' && p === '/mocks/import') {   // D76-1: all or nothing, like migration 0030
    const { questions = [], publish, ...rules } = b;
    if (!questions.length || questions.length > 200) return fail(res, 422, 'INVALID_QUESTIONS', 'Between 1 and 200 questions');
    const m = { id: randomUUID(), ...rules, status: publish ? 'published' : 'draft', version: 1, plans: [], attemptCount: 0, resultsReleasedAt: null,
      questions: questions.map((q) => ({ id: randomUUID(), ...q })) };
    db.mocks.push(m);
    return send(res, 201, mockView(m));
  }
  if ((r = p.match(/^\/mocks\/([^/]+)$/))) {
    const m = find(db.mocks, r[1], res); if (!m) return;
    if (M === 'GET') return send(res, 200, mockView(m));
    if (M === 'PATCH') { if (!bump(m, b.version, res)) return; const { version: _v, ...rest } = b; Object.assign(m, rest); return send(res, 200, mockView(m)); }
  }
  if ((r = p.match(/^\/mocks\/([^/]+)\/(status|release|courses|placement|questions|questions\/order|plans)$/))) {
    const m = find(db.mocks, r[1], res); if (!m) return;
    const locked = () => m.attemptCount > 0 && (fail(res, 409, 'MOCK_HAS_ATTEMPTS', 'Students have already taken this test, so its questions, options and answers are locked. You can still fix wording.'), true);
    if (r[2] === 'status') {
      if (b.status === 'published' && !m.questions.length) return fail(res, 409, 'NO_QUESTIONS', 'Add at least one question before publishing.');
      if (!bump(m, b.version, res)) return;
      m.status = b.status;
      return send(res, 200, mockView(m));
    }
    if (r[2] === 'release') { if (!bump(m, b.version, res)) return; m.resultsReleasedAt = now(); return send(res, 200, mockView(m)); }
    if (r[2] === 'courses') { m.courseIds = b.courseIds; return send(res, 200, mockView(m)); }
    if (r[2] === 'placement') { m.subjectId = b.subjectId || null; m.chapterId = b.chapterId || null; return send(res, 200, mockView(m)); }   // D76-5
    if (r[2] === 'questions') {
      if (locked()) return;
      const q = { id: randomUUID(), mockId: m.id, ...b };
      m.questions.push(q); m.version += 1;
      return send(res, 201, q);
    }
    if (r[2] === 'questions/order') {
      if (locked()) return;
      m.questions = b.ids.map((id) => m.questions.find((q) => q.id === id)); m.version += 1;
      return send(res, 200, mockView(m));
    }
    if (r[2] === 'plans') {
      if (m.plans.some((x) => !x.archivedAt && x.validityDays === b.validityDays)) return fail(res, 409, 'CONFLICT', 'Already exists');
      const pl = { id: randomUUID(), mockId: m.id, validityDays: b.validityDays, pricePaise: b.pricePaise, originalPricePaise: b.originalPricePaise ?? null, onSale: b.onSale, version: 1, archivedAt: null };
      m.plans.push(pl);
      return send(res, 201, pl);
    }
  }
  if ((r = p.match(/^\/mock-questions\/([^/]+)$/))) {
    const m = db.mocks.find((x) => x.questions.some((q) => q.id === r[1]));
    if (!m) return fail(res, 404, 'NOT_FOUND', 'Not found');
    const q = m.questions.find((x) => x.id === r[1]);
    const lockedChange = M === 'DELETE' || 'options' in b || 'correctIndex' in b;
    if (m.attemptCount > 0 && lockedChange) return fail(res, 409, 'MOCK_HAS_ATTEMPTS', 'Students have already taken this test, so its questions, options and answers are locked. You can still fix wording.');
    if (M === 'DELETE') { m.questions = m.questions.filter((x) => x !== q); return send(res, 200, { id: q.id, deleted: true }); }
    Object.assign(q, b); return send(res, 200, q);
  }
  const mplan = (id) => db.mocks.flatMap((m) => m.plans).find((x) => x.id === id);
  if ((r = p.match(/^\/mock-plans\/([^/]+)(\/archive)?$/))) {
    const pl = mplan(r[1]); if (!pl) return fail(res, 404, 'NOT_FOUND'); if (!bump(pl, b.version, res)) return;
    if (r[2]) pl.archivedAt = b.archived ? now() : null;
    else for (const k of ['validityDays', 'pricePaise', 'onSale']) if (k in b) pl[k] = b[k];
    return send(res, 200, pl);
  }

  // ---- standalone mock access
  if ((r = p.match(/^\/students\/([^/]+)\/mocks$/))) {
    return send(res, 200, db.mockGrants.filter((g) => g.studentId === r[1]).map((g) => ({
      ...g, mockTitle: db.mocks.find((m) => m.id === g.mockId)?.title, active: !g.revokedAt })));
  }
  if ((r = p.match(/^\/students\/([^/]+)\/mock-access$/))) {
    if ((b.reason || '').trim().length < 3) return fail(res, 422, 'REASON_REQUIRED', 'Give a short reason (3–500 characters)');
    const g = db.mockGrants.find((x) => x.studentId === r[1] && x.mockId === b.mockId);
    if (b.action === 'grant') {
      const row = { studentId: r[1], mockId: b.mockId, source: 'owner-grant', grantedAt: now(), expiresAt: b.expiresAt, reason: b.reason, revokedAt: null, revokeReason: null };
      if (g) Object.assign(g, row); else db.mockGrants.push(row);
      return send(res, 200, row);
    }
    if (!g || g.revokedAt) return fail(res, 404, 'NOT_FOUND', 'Not found');
    Object.assign(g, { revokedAt: now(), revokeReason: b.reason });
    return send(res, 200, g);
  }

  // ---- blog
  if (M === 'GET' && p === '/blog') return send(res, 200, db.blog);
  if (M === 'POST' && p === '/blog') {
    if (db.blog.some((x) => x.slug === b.slug)) return fail(res, 409, 'CONFLICT', 'Already exists');
    const post = { id: randomUUID(), ...b, status: 'draft', version: 1, publishedAt: null, firstPublishedAt: null };
    db.blog.push(post);
    return send(res, 201, post);
  }
  if ((r = p.match(/^\/blog\/([^/]+)(\/status)?$/))) {
    const post = find(db.blog, r[1], res); if (!post) return;
    if (r[2]) {
      if (!bump(post, b.version, res)) return;
      post.status = b.status;
      if (b.status === 'published') { post.publishedAt ||= now(); post.firstPublishedAt ||= now(); }
      return send(res, 200, post);
    }
    if (M === 'PATCH') { if (!bump(post, b.version, res)) return; const { version: _v, ...rest } = b; Object.assign(post, rest); return send(res, 200, post); }
    if (M === 'DELETE') {
      if (post.firstPublishedAt) return fail(res, 409, 'ARCHIVE_INSTEAD', 'This was published before, so it cannot be deleted. Unpublish or archive it instead.');
      db.blog = db.blog.filter((x) => x !== post);
      return send(res, 200, { id: post.id, deleted: true });
    }
  }
  // ---- announcements (migration 0015 shapes; window/priority rules proven in test_0015)
  const annView = (a) => ({ ...a, active: a.status === 'published' && Date.parse(a.startsAt) <= Date.now()
    && (!a.expiresAt || Date.parse(a.expiresAt) > Date.now()) });
  if (M === 'GET' && p === '/announcements') return send(res, 200, db.announcements.map(annView));
  if (M === 'POST' && p === '/announcements') {
    const a = { id: randomUUID(), ...b, linkUrl: b.linkUrl || null, priority: b.priority ?? 0, startsAt: b.startsAt || now(),
      expiresAt: b.expiresAt || null, status: 'draft', version: 1, publishedAt: null, firstPublishedAt: null };
    db.announcements.push(a);
    return send(res, 201, annView(a));
  }
  if ((r = p.match(/^\/announcements\/([^/]+)(\/status)?$/))) {
    const a = find(db.announcements, r[1], res); if (!a) return;
    if (r[2]) {
      if (!bump(a, b.version, res)) return;
      a.status = b.status;
      if (b.status === 'published') { a.publishedAt = now(); a.firstPublishedAt ||= now(); }
      return send(res, 200, annView(a));
    }
    if (M === 'PATCH') {
      if (!bump(a, b.version, res)) return;
      const { version: _v, ...rest } = b; Object.assign(a, rest);
      if (rest.linkUrl === '') a.linkUrl = null;
      if (rest.startsAt === null) a.startsAt = now();
      return send(res, 200, annView(a));
    }
    if (M === 'DELETE') {
      if (Number(url.searchParams.get('version')) !== a.version) return fail(res, 409, 'CONFLICT', 'This item changed in the meantime. Reload and try again.');
      if (a.firstPublishedAt) return fail(res, 409, 'ARCHIVE_INSTEAD', 'This was published before, so it cannot be deleted. Unpublish it instead.');
      db.announcements = db.announcements.filter((x) => x !== a);
      return send(res, 200, { id: a.id, deleted: true });
    }
  }
  return undefined;
}
