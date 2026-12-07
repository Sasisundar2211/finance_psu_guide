// LOCAL UI TEST TOOL ONLY: the student side of the fake — public catalogue reads and the Data API
// RPCs of migration 0009 (practice, my mock tests, attempt start/checkpoint/submit). The student is
// db.students[0]; access comes from the owner-side fake grants. The real rules (locks, deadline,
// visibility, keys) are proven in SQL (db/tests/test_0009_practice_mocks_blog.py); this keeps the
// shapes and the obvious refusals so the student pages can be driven in a real browser.
const active = (g) => g && !g.revokedAt && (!g.expiresAt || Date.parse(g.expiresAt) > Date.now());
// D91 (0037): any non-archived plan prices a test; Free only without one; a Free course never opens a priced test.
const paidMock = (m) => (m.plans || []).some((x) => !x.archivedAt);
const freeMock = (m, db) => (db.itemFree || []).some((y) => y.kind === 'mock' && y.id === m.id) && !paidMock(m);
const freeCourse = (id, db) => Boolean((db.courses || []).find((c) => c.id === id)?.freeForRegistered);

export function publicRead(p, db) {
  const courses = db.courses.filter((c) => c.status === 'published');
  // migration 0015: published practice questions per chapter; announcements in their window, top 5.
  const pq = (chId) => (db.practice || []).filter((q) => q.chapterId === chId && q.state === 'published').length;
  // migration 0016: published assets only, counted per content category (drafts never counted).
  const pub = (chId, kinds) => (db.assets || []).filter((a) => a.chapterId === chId && a.state === 'published'
    && (!kinds || kinds.includes(a.kind))).length;
  const NOTES = ['STUDY_PDF', 'SUMMARY_PDF', 'MIND_MAP_PDF'];
  const chaptersOf = (c) => db.chapters.filter((ch) => c.subjectIds.includes(ch.subjectId) && !ch.archivedAt);
  const sum = (c, kinds) => chaptersOf(c).reduce((n, ch) => n + pub(ch.id, kinds), 0);
  if (p === '/api/home') {   // D48/D51 (0021-0022): announcements + only the slots the owner changed (cms_public_homepage)
    const homepage = {};
    for (const h of db.homepage || []) {
      const o = Object.fromEntries(['title', 'subtitle', 'availability', 'imageId', 'imageAlt', 'heroText'].filter((k) => h[k] != null).map((k) => [k, h[k]]));
      if (Object.keys(o).length) homepage[h.slot] = o;
    }
    return { announcements: publicRead('/api/announcements', db).announcements, homepage };
  }
  if (p === '/api/announcements') {
    const t = Date.now();
    return { announcements: (db.announcements || [])
      .filter((a) => a.status === 'published' && Date.parse(a.startsAt) <= t && (!a.expiresAt || Date.parse(a.expiresAt) > t))
      .sort((a, b) => b.priority - a.priority || Date.parse(b.startsAt) - Date.parse(a.startsAt)).slice(0, 5)
      .map(({ id, title, kind, shortMessage, linkUrl, priority, startsAt, expiresAt }) => ({ id, title, kind, shortMessage, linkUrl, priority, startsAt, expiresAt })) };
  }
  if (p === '/api/courses') {
    return { courses: courses.map((c) => ({
      id: c.id, title: c.title, description: c.description, thumbnailId: c.thumbnailId,
      plans: c.plans.filter((x) => x.onSale && !x.archivedAt).map(({ id, validityDays, pricePaise, originalPricePaise }) => ({ id, validityDays, pricePaise, originalPricePaise: originalPricePaise ?? null })),
      subjects: c.subjectIds.map((sid) => db.subjects.find((s) => s.id === sid)).filter(Boolean).map((s) => ({
        id: s.id, title: s.title, chapters: db.chapters.filter((ch) => ch.subjectId === s.id && !ch.archivedAt).map((ch) => ({ id: ch.id, title: ch.title, resources: pub(ch.id), practiceQuestions: pq(ch.id), mcqPdfs: pub(ch.id, ['MCQ_PDF']) })) })),
      counts: { subjects: c.subjectIds.length, chapters: db.chapters.filter((ch) => c.subjectIds.includes(ch.subjectId)).length, resources: sum(c),
        studyPdfs: sum(c, ['STUDY_PDF']), mcqPdfs: sum(c, ['MCQ_PDF']), notesPdfs: sum(c, NOTES),
        previousPapers: (db.assets || []).filter((a) => a.kind === 'PAPER_PDF' && a.state === 'published' && (a.courseIds || []).includes(c.id)).length, practiceQuestions: db.chapters.filter((ch) => c.subjectIds.includes(ch.subjectId)).reduce((n, ch) => n + pq(ch.id), 0),
        mocks: (db.mocks || []).filter((m) => m.status === 'published' && (m.courseIds || []).includes(c.id)).length },
    })) };
  }
  if (p === '/api/mock-tests') {
    return { mocks: (db.mocks || []).filter((m) => m.status === 'published').map((m) => ({
      id: m.id, title: m.title, description: m.description || '', classification: m.classification, durationMinutes: m.durationMinutes,
      marksCorrect: m.marksCorrect, negativeMarks: m.negativeMarks, unansweredMarks: m.unansweredMarks, maxAttempts: m.maxAttempts,
      questionCount: m.questions.length, examPattern: m.examPattern || null, highlights: m.highlights || null,
      plans: m.plans.filter((x) => x.onSale && !x.archivedAt).map(({ id, validityDays, pricePaise, originalPricePaise }) => ({ id, validityDays, pricePaise, originalPricePaise: originalPricePaise ?? null })),
      free: freeMock(m, db),
      courses: (m.courseIds || []).filter((id) => !(paidMock(m) && freeCourse(id, db)))
        .map((id) => courses.find((c) => c.id === id)).filter(Boolean).map(({ id, title }) => ({ id, title })),
      // D76-5 (0031): never an archived subject or chapter
      subject: ((x) => (x && !x.archivedAt ? { id: x.id, title: x.title, sortOrder: x.sortOrder ?? 0 } : null))((db.subjects || []).find((x) => x.id === m.subjectId)),
      chapter: ((x) => (x && !x.archivedAt ? { id: x.id, title: x.title, sortOrder: x.sortOrder ?? 0 } : null))((db.chapters || []).find((x) => x.id === m.chapterId)),
    })) };
  }
  if (p === '/api/blog') return (db.blog || []).filter((b) => b.status === 'published').map(({ slug, title, excerpt, publishedAt, category }) => ({ slug, title, excerpt, publishedAt, category: category || null }));
  const post = p.match(/^\/api\/blog\/([^/]+)$/);
  if (post) {
    const b = (db.blog || []).find((x) => x.slug === post[1] && x.status === 'published');
    return b ? { slug: b.slug, title: b.title, excerpt: b.excerpt, body: b.body, publishedAt: b.publishedAt, category: b.category || null } : null;
  }
  if (p === '/api/prices') {   // D86: on-sale prices of published items, with titles; Free subjects, chapters and tests
    const title = (x) => db.assets.find((a) => a.id === x.targetId)?.title
      || db.subjects?.find((s) => s.id === x.targetId)?.title || db.chapters?.find((c) => c.id === x.targetId)?.title || 'Item';
    return { prices: (db.itemPrices || []).filter((x) => x.onSale).map(({ onSale: _o, ...x }) => ({ ...x, title: title(x) })), free: (db.itemFree || []).filter((y) => y.kind !== 'mock' || freeMock((db.mocks || []).find((m) => m.id === y.id) || {}, db)) };
  }
  if (p === '/api/catalog') {
    // D85 (0034): a paper carries its Subject folder, defaulting to General like the migration's backfill.
    const def = (db.paperSubjects || []).find((x) => x.isDefault);
    const subjectOf = (a) => (db.paperSubjects || []).find((x) => x.id === a.paper?.subjectId) || def;
    // D88 (0036): an unpublished subject or chapter hides its documents; a priced document is never reported Free.
    const chapterOf = (a) => (db.chapters || []).find((c) => c.id === a.chapterId);
    const subjectIdOf = (a) => a.subjectId || chapterOf(a)?.subjectId;
    const shown = (a) => chapterOf(a)?.publishedAt !== null && (db.subjects || []).find((x) => x.id === subjectIdOf(a))?.publishedAt !== null;
    const priced = (a) => (db.itemPrices || []).some((x) => [a.id, a.chapterId, subjectIdOf(a)].includes(x.targetId));
    return db.assets.filter((a) => a.state === 'published' && shown(a)).map((a) => {
      const s = a.kind === 'PAPER_PDF' && subjectOf(a);
      // D89: like cms_published_catalog, every document carries its chapter and subject titles (uploads made in the mock lack them).
      const ch = chapterOf(a);
      const su = (db.subjects || []).find((x) => x.id === subjectIdOf(a));
      return { ...a, chapterTitle: a.chapterTitle ?? ch?.title ?? null, subjectId: subjectIdOf(a) ?? null, subjectTitle: a.subjectTitle ?? su?.title ?? null,
        storageKey: undefined, accessPolicy: priced(a) ? 'entitled' : a.accessPolicy,
        paper: s ? { ...(a.paper || {}), subjectId: s.id, subjectTitle: s.title, subjectOrder: s.sortOrder } : a.paper };
    });
  }
  return undefined;
}

const err = (code, message = code) => ({ status: code === '42501' ? 403 : 400, body: { code, message } });

// P3 fake of POST /api/checkout/create-order: the price comes from the fake's plan, never the body.
export function createOrder(b, db, mode) {
  const me = db.students[0];
  db.orders ||= [];
  if (mode.razorpay === 'down') return { status: 503, body: { error: 'PAYMENT_UNAVAILABLE', message: 'Online payment is not available right now. Please try again later.' } };
  if (b.targetType === 'item') {   // D86: the price id only; amount and validity from the fake's price
    const price = (db.itemPrices || []).find((x) => x.id === b.planId);
    if (!price) return { status: 404, body: { error: 'NOT_FOUND' } };
    if (!price.onSale) return { status: 409, body: { error: 'NOT_PURCHASABLE' } };
    if (readable(db).includes(price.targetId)) return { status: 409, body: { error: 'ALREADY_ENTITLED' } };
    const o = { orderId: crypto.randomUUID(), razorpayOrderId: `order_MOCK${db.orders.length + 1}`, status: 'created', amountPaise: price.pricePaise,
      currency: 'INR', keyId: 'rzp_test_UIMOCK', title: 'Item', validityDays: price.validityDays, targetType: 'item', targetId: price.targetId, requestBody: b };
    db.orders.push(o);
    const { requestBody: _b, status: _s, ...reply } = o;
    return { status: 200, body: reply };
  }
  const course = b.targetType === 'course' && db.courses.find((c) => c.plans.some((p) => p.id === b.planId));
  const mock = b.targetType === 'mock_test' && (db.mocks || []).find((m) => m.plans.some((p) => p.id === b.planId));
  const product = course || mock;
  if (!product) return { status: 404, body: { error: 'NOT_FOUND' } };
  const plan = product.plans.find((p) => p.id === b.planId);
  if (product.status !== 'published' || !plan.onSale || plan.archivedAt) return { status: 409, body: { error: 'NOT_PURCHASABLE' } };
  // D33 (0011): an active FINITE entitlement may be renewed; permanent or course-included access is not sold again.
  const permanent = (g) => active(g) && !g.expiresAt;
  const has = course ? me.access.some((e) => e.courseId === course.id && permanent(e))
    : (db.mockGrants || []).some((g) => g.studentId === me.id && g.mockId === mock.id && permanent(g))
      || (mock.courseIds || []).some((id) => me.access.some((e) => e.courseId === id && active(e)) && !(paidMock(mock) && freeCourse(id, db)));
  if (has) return { status: 409, body: { error: 'ALREADY_ENTITLED' } };
  const o = { orderId: crypto.randomUUID(), razorpayOrderId: `order_MOCK${db.orders.length + 1}`, status: 'created',
    amountPaise: plan.pricePaise, currency: 'INR', keyId: 'rzp_test_UIMOCK', title: product.title, validityDays: plan.validityDays,
    targetType: b.targetType, targetId: product.id, requestBody: b };
  db.orders.push(o);
  const { requestBody: _b, status: _s, ...reply } = o;
  return { status: 200, body: reply };
}

// Stands in for the signature-verified webhook (the real one: lib/razorpay-webhook.js + SQL 0010).
export function pay(razorpayOrderId, db, now) {
  const o = (db.orders || []).find((x) => x.razorpayOrderId === razorpayOrderId);
  if (!o || o.status === 'verified') return false;
  o.status = 'verified';
  if (o.targetType === 'item') { (db.itemGrants ||= []).push(o.targetId); return true; }   // D86
  const me = db.students[0];
  const list = o.targetType === 'course' ? me.access : (db.mockGrants ||= []);
  const g = list.find((x) => (o.targetType === 'course' ? x.courseId === o.targetId : x.studentId === me.id && x.mockId === o.targetId));
  // D33 (0011): permanent stays permanent; otherwise max(current end, now) + validity.
  const base = g && !g.revokedAt && g.expiresAt && Date.parse(g.expiresAt) > Date.now() ? Date.parse(g.expiresAt) : Date.now();
  const expiresAt = g && !g.revokedAt && !g.expiresAt ? null : new Date(base + o.validityDays * 86400000).toISOString();
  const entry = { source: 'payment', grantedAt: now(), expiresAt, revokedAt: null };
  if (g) Object.assign(g, entry);
  else list.push(o.targetType === 'course' ? { courseId: o.targetId, ...entry } : { studentId: me.id, mockId: o.targetId, ...entry });
  return true;
}

export function rpc(name, args, db, now = () => new Date().toISOString()) {
  const me = db.students[0];
  db.attempts ||= [];
  const courseGrants = me.access.filter(active).map((e) => e.courseId);
  const canMock = (m) => m && m.status === 'published' && (
    freeMock(m, db)
    || active((db.mockGrants || []).find((g) => g.studentId === me.id && g.mockId === m.id))
    || (m.courseIds || []).some((id) => courseGrants.includes(id) && !(paidMock(m) && freeCourse(id, db))));
  const running = (a, m) => ({
    attemptId: a.id, attemptNo: a.attemptNo, status: 'running', mock: { id: m.id, title: m.title }, startedAt: a.startedAt,
    deadlineAt: a.deadlineAt, remainingSeconds: Math.max(0, Math.ceil((Date.parse(a.deadlineAt) - Date.now()) / 1000)),
    durationMinutes: m.durationMinutes, seq: a.seq, answers: a.answers,
    questions: a.questionIds.map((id) => m.questions.find((q) => q.id === id)).map(({ id, stem, options }) => ({ id, stem, options })),
  });
  const finalize = (a, m, by, at) => {
    const qs = a.questionIds.map((id) => m.questions.find((q) => q.id === id));
    const correct = qs.filter((q) => a.answers[q.id] === q.correctIndex).length;
    const unanswered = qs.filter((q) => a.answers[q.id] === undefined).length;
    const wrong = qs.length - correct - unanswered;
    Object.assign(a, { submittedAt: at, finalizedBy: by, correct, wrong, unanswered, total: qs.length,
      score: correct * m.marksCorrect - wrong * m.negativeMarks + unanswered * m.unansweredMarks, maxScore: qs.length * m.marksCorrect });
  };
  const result = (a, m) => {
    const rv = m.resultVisibility === 'on_submit' || (m.resultVisibility === 'owner_release' && m.resultsReleasedAt);
    const sv = rv && (m.solutionVisibility === 'on_submit' || (m.solutionVisibility === 'owner_release' && m.resultsReleasedAt));
    const out = { attemptId: a.id, attemptNo: a.attemptNo, status: 'submitted', mock: { id: m.id, title: m.title }, startedAt: a.startedAt,
      submittedAt: a.submittedAt, finalizedBy: a.finalizedBy, total: a.total, resultVisible: Boolean(rv), solutionsVisible: Boolean(sv) };
    if (rv) Object.assign(out, { score: a.score, maxScore: a.maxScore, correct: a.correct, wrong: a.wrong, unanswered: a.unanswered });
    if (sv) out.review = a.questionIds.map((id) => m.questions.find((q) => q.id === id)).map((q) => ({
      id: q.id, stem: q.stem, options: q.options, yourAnswer: a.answers[q.id] ?? null, correctIndex: q.correctIndex, explanation: q.explanation }));
    return out;
  };
  const mine = (id) => db.attempts.find((a) => a.id === id && a.userId === me.id);
  const mockOf = (a) => db.mocks.find((m) => m.id === a.mockId);

  switch (name) {
    case 'my_order': {
      const o = (db.orders || []).find((x) => x.orderId === args.p_order);
      if (!o) return err('42501', 'access_denied');
      return { body: { orderId: o.orderId, status: o.status, targetType: o.targetType, targetId: o.targetId, title: o.title } };
    }
    case 'my_profile': return { body: [{ username: 'student_one', email: me.email }] };
    // D63/D67 (0028/0029): own profile form. "required" ignores the PIN (D66 contract); "pinCodeRequired" is separate.
    case 'my_student_profile': {
      const pr = me.profile || {};
      return { body: { fullName: pr.fullName ?? me.name ?? null, email: me.email, mobile: pr.mobile ?? null,
        qualification: pr.qualification ?? null, referralSource: pr.referralSource ?? null, pinCode: pr.pinCode ?? null,
        completedAt: pr.completedAt ?? null, required: !pr.completedAt, pinCodeRequired: !pr.pinCode } };
    }
    case 'complete_my_profile': {
      if (!/^[1-9][0-9]{5}$/.test(args.p_pin_code ?? '')) return { body: 'invalid_pin_code' };
      me.profile = { ...me.profile, fullName: args.p_full_name, mobile: args.p_mobile, qualification: args.p_qualification,
        referralSource: args.p_referral, pinCode: args.p_pin_code, completedAt: me.profile?.completedAt || now() };
      return { body: 'ok' };
    }
    case 'my_courses': return { body: me.access.filter(active).map((e) => {
      const c = db.courses.find((x) => x.id === e.courseId);
      return { id: c.id, title: c.title, examTag: '', grantedAt: e.grantedAt, expiresAt: e.expiresAt ?? null, assetIds: [] };
    }) };
    case 'practice_questions': {
      const ch = db.chapters.find((x) => x.id === args.p_chapter && !x.archivedAt);
      if (!ch) return err('PSU04', 'NOT_FOUND');
      const ok = db.courses.some((c) => courseGrants.includes(c.id) && c.subjectIds.includes(ch.subjectId));
      if (!ok) return err('42501', 'not_entitled');
      return { body: { chapter: { id: ch.id, title: ch.title, subjectTitle: db.subjects.find((s) => s.id === ch.subjectId)?.title },
        questions: (db.practice || []).filter((q) => q.chapterId === ch.id && q.state === 'published')
          .map(({ id, stem, options, correctIndex, explanation }) => ({ id, stem, options, correctIndex, explanation })) } };
    }
    case 'my_mock_tests': return { body: (db.mocks || []).filter(canMock).map((m) => ({
      id: m.id, title: m.title, classification: m.classification, durationMinutes: m.durationMinutes, maxAttempts: m.maxAttempts,
      questionCount: m.questions.length, attemptsUsed: db.attempts.filter((a) => a.mockId === m.id && a.userId === me.id).length,
      runningAttemptId: db.attempts.find((a) => a.mockId === m.id && a.userId === me.id && !a.submittedAt)?.id ?? null })) };
    case 'mock_test_detail': {
      const m = (db.mocks || []).find((x) => x.id === args.p_mock && x.status === 'published');
      if (!m) return err('PSU04', 'NOT_FOUND');
      const mineAll = db.attempts.filter((a) => a.mockId === m.id && a.userId === me.id);
      // 0013: accessSource 'course' wins; accessExpiresAt = the student's own unrevoked mock grant's end (null for course).
      const own = (db.mockGrants || []).find((g) => g.studentId === me.id && g.mockId === m.id && !g.revokedAt);
      const accessSource = (m.courseIds || []).some((id) => courseGrants.includes(id)) ? 'course' : active(own) ? 'standalone' : 'none';
      return { body: { id: m.id, title: m.title, maxAttempts: m.maxAttempts, questionCount: m.questions.length, access: Boolean(canMock(m)),
        accessSource, accessExpiresAt: accessSource !== 'course' && own ? own.expiresAt || null : null,
        attemptsUsed: mineAll.length,
        attempts: mineAll.map((a) => (a.submittedAt ? result(a, m) : { attemptId: a.id, attemptNo: a.attemptNo,
          status: Date.now() >= Date.parse(a.deadlineAt) ? 'expired' : 'running', startedAt: a.startedAt, deadlineAt: a.deadlineAt })) } };
    }
    case 'mock_start': {
      const m = (db.mocks || []).find((x) => x.id === args.p_mock);
      if (!canMock(m)) return err('42501', 'not_entitled');
      const open = db.attempts.find((a) => a.mockId === m.id && a.userId === me.id && !a.submittedAt);
      if (open && Date.now() < Date.parse(open.deadlineAt)) return { body: running(open, m) };
      if (open) finalize(open, m, 'deadline', open.deadlineAt);
      const used = db.attempts.filter((a) => a.mockId === m.id && a.userId === me.id).length;
      if (m.maxAttempts && used >= m.maxAttempts) return err('PSU09', 'ATTEMPT_LIMIT');
      const start = Date.now();
      const a = { id: crypto.randomUUID(), mockId: m.id, userId: me.id, attemptNo: used + 1, startedAt: new Date(start).toISOString(),
        deadlineAt: new Date(start + (db.durationOverrideSeconds ?? m.durationMinutes * 60) * 1000).toISOString(),
        questionIds: m.questions.map((q) => q.id), answers: {}, seq: 0, checkpoints: 0 };
      db.attempts.push(a);
      return { body: running(a, m) };
    }
    case 'mock_attempt': {
      const a = mine(args.p_attempt);
      if (!a) return err('42501', 'access_denied');
      return { body: a.submittedAt ? result(a, mockOf(a)) : running(a, mockOf(a)) };
    }
    case 'mock_checkpoint':
    case 'mock_submit': {
      const a = mine(args.p_attempt);
      if (!a) return err('42501', 'access_denied');
      const m = mockOf(a);
      if (a.submittedAt) return { body: name === 'mock_submit' ? result(a, m) : { ...result(a, m), status: 'finalized' } };
      if (Date.now() >= Date.parse(a.deadlineAt)) {
        finalize(a, m, 'deadline', a.deadlineAt);
        return { body: name === 'mock_submit' ? result(a, m) : { ...result(a, m), status: 'deadline_passed' } };
      }
      const clean = {};
      for (const [k, v] of Object.entries(args.p_answers || {})) {
        if (!a.questionIds.includes(k)) return err('PSU09', 'INVALID_ANSWERS');
        if (v !== null) clean[k] = v;
      }
      if (name === 'mock_checkpoint') {
        if (args.p_seq <= a.seq) return { body: { status: 'stale', seq: a.seq } };
        Object.assign(a, { answers: clean, seq: args.p_seq, checkpoints: a.checkpoints + 1 });
        return { body: { status: 'saved', seq: a.seq, savedAt: now() } };
      }
      if (args.p_seq >= a.seq) Object.assign(a, { answers: clean, seq: args.p_seq });
      finalize(a, m, 'student', now());
      return { body: result(a, m) };
    }
    default: return { status: 404, body: { code: 'PGRST202', message: 'unknown function' } };
  }
}

// D86: what the signed-in student may open (the 0035/0038 rules, simplified): Free documents, Free or bought chapters/subjects,
// bought documents, and everything for a course the student holds.
export function readable(db) {
  const me = db.students[0];
  const bought = new Set(db.itemGrants || []);
  const free = new Set((db.itemFree || []).map((f) => f.id));
  const grants = (me.access || []).filter(active);
  // D88: a price on the document, its chapter or its subject beats a 'public' / 'authenticated-free' access policy.
  const has = (...ids) => (db.itemPrices || []).some((x) => ids.includes(x.targetId));
  const priced = (a) => has(a.id, a.chapterId, a.subjectId);
  // D92 (0038): a free-registered (signup) grant opens only items with no price anywhere in their chain; a paid or owner grant
  // opens everything the course links.
  const inCourse = (a) => db.courses.some((c) => grants.some((e) => e.courseId === c.id && (e.source !== 'free-registered' || !priced(a)))
    && ((c.subjectIds || []).includes(a.subjectId) || (a.courseIds || []).includes(c.id)));
  return db.assets.filter((a) => a.state === 'published' && ((a.accessPolicy !== 'entitled' && !priced(a)) || bought.has(a.id)
    || bought.has(a.chapterId) || bought.has(a.subjectId) || (free.has(a.chapterId) && !has(a.id))
    || (free.has(a.subjectId) && !has(a.id, a.chapterId)) || inCourse(a))).map((a) => a.id);
}
