// LOCAL UI TEST TOOL ONLY: fake of migration 0017 (owner analytics, reviews, feedback, optional demographics)
// so the Analytics tab, the course-review panel, the dashboard forms and the opt-in banner can be driven in a real
// browser. The real rules (validation, caps, suppression, eligibility, owner checks) are proven in
// db/tests/test_0017_owner_analytics.py; this keeps the shapes and the rules the UI depends on.
const day = (iso) => String(iso).slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);
const AGE = ['UNDER_18', 'AGE_18_24', 'AGE_25_34', 'AGE_35_44', 'AGE_45_PLUS', 'PREFER_NOT_TO_SAY'];
const EMPLOYMENT = ['STUDENT', 'GOVT_EMPLOYEE', 'PRIVATE_EMPLOYEE', 'SELF_EMPLOYED', 'NOT_WORKING', 'OTHER', 'PREFER_NOT_TO_SAY'];
const CATEGORIES = ['COURSE', 'CONTENT', 'MOCK_TEST', 'PAYMENT', 'WEBSITE', 'SUPPORT', 'OTHER'];

function init(db) {
  db.reviews ||= [];
  db.feedback ||= [];
  db.beacons ||= [];
  db.activeMarks ||= [];
}

function buckets(values) {
  const counts = {};
  for (const v of values) if (v) counts[v] = (counts[v] || 0) + 1;
  const all = Object.entries(counts).map(([k, n]) => ({ k, n }));
  const answered = all.reduce((s, x) => s + x.n, 0);
  return { buckets: all.filter((x) => x.n >= 5).sort((a, b) => b.n - a.n), suppressedBuckets: all.filter((x) => x.n < 5).length,
    answered: answered >= 5 ? answered : null };
}

/** Owner routes (p is the path after /api/admin). Answers or returns undefined. */
export function ownerHandle({ res, M, p, b, db, send, fail, find, bump, url, mode }) {
  init(db);
  if (M === 'GET' && p === '/analytics') {
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    if (!from || !to || from > to) return fail(res, 400, 'INVALID_RANGE', 'Choose a valid date range');
    const inRange = (iso) => day(iso) >= from && day(iso) <= to;
    const events = db.beacons.flatMap((x) => x.events.map((e) => ({ ...e, sid: x.sid, day: day(x.at), dev: x.dev, ref: x.ref })));
    const ev = events.filter((e) => e.day >= from && e.day <= to);
    const sessions = new Set(ev.map((e) => e.sid));
    const days = [];
    for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) days.push(d.toISOString().slice(0, 10));
    const count = (list, key) => Object.entries(list.reduce((m, x) => ({ ...m, [x[key]]: (m[x[key]] || 0) + 1 }), {})).map(([k, n]) => ({ k, n }));
    const courseTitle = (id) => (db.courses.find((c) => c.id === id) || {}).title;
    const pv = ev.filter((e) => e.t === 'page_view');
    const courseViews = ev.filter((e) => e.t === 'course_view');
    const reviews = db.reviews;
    const published = reviews.filter((r) => r.status === 'published');
    const students = db.students;
    return send(res, 200, {
      range: { from, to, today: today() },
      collection: { hasEvents: events.length > 0, firstDay: events.length ? events.map((e) => e.day).sort()[0] : null, sessionRetentionDays: 90 },
      kpis: { visitorsToday: new Set(events.filter((e) => e.day === today()).map((e) => e.sid)).size,
        visitors7: new Set(events.map((e) => e.sid)).size, visitors30: new Set(events.map((e) => e.sid)).size,
        activeToday: db.activeMarks.filter((x) => x.day === today()).length,
        registrationsToday: students.filter((s) => day(s.createdAt) === today()).length,
        verifiedStudents: students.filter((s) => s.emailVerified).length },
      series: days.map((d) => ({ day: d, pageViews: pv.filter((e) => e.day === d).length,
        sessions: new Set(ev.filter((e) => e.day === d).map((e) => e.sid)).size,
        activeUsers: db.activeMarks.filter((x) => x.day === d).length,
        registrations: students.filter((s) => day(s.createdAt) === d).length, mockStarts: 0, mockCompletions: 0,
        feedback: db.feedback.filter((f) => day(f.createdAt) === d).length, reviews: reviews.filter((r) => day(r.createdAt) === d).length })),
      traffic: { pageViews: pv.length, uniqueSessions: sessions.size, returningPct: sessions.size ? 0 : null,
        topPages: count(pv, 'p').map(({ k, n }) => ({ path: k, views: n })).sort((a, b) => b.views - a.views).slice(0, 10),
        devices: count(pv, 'dev'), referrers: count(pv, 'ref') },
      users: { registrations: students.filter((s) => inRange(s.createdAt)).length, verified: students.filter((s) => s.emailVerified).length,
        unverified: students.filter((s) => !s.emailVerified).length, dau: db.activeMarks.filter((x) => x.day === today()).length,
        wau: new Set(db.activeMarks.map((x) => x.userId)).size, mau: new Set(db.activeMarks.map((x) => x.userId)).size,
        withCourseAccess: students.filter((s) => (s.access || []).length).length, withMockActivity: 0 },
      content: { courseViews: courseViews.length, blogViews: ev.filter((e) => e.t === 'blog_view').length,
        resourceOpens: ev.filter((e) => e.t === 'resource_open').length,
        topCourses: count(courseViews, 'id').map(({ k, n }) => ({ title: courseTitle(k), views: n })).filter((x) => x.title),
        topResources: [], topChapters: [],
        catalogue: { publishedCourses: db.courses.filter((c) => c.status === 'published').length, chapters: db.chapters.length,
          publishedResources: db.assets.filter((a) => a.state === 'published').length, draftResources: db.assets.filter((a) => a.state === 'draft').length,
          publishedMocks: (db.mocks || []).filter((m) => m.status === 'published').length, publishedPractice: 0, publishedPosts: 0 } },
      learning: { practiceStarts: ev.filter((e) => e.t === 'practice_start').length, mockStarts: 0, mockCompletions: 0 },
      payments: { checkoutStarts: (db.orders || []).length, verifiedOrders: 0, revenuePaise: null },
      reviews: { received: reviews.filter((r) => inRange(r.createdAt)).length, total: reviews.length,
        averagePublished: published.length ? Math.round((published.reduce((s, r) => s + r.rating, 0) / published.length) * 100) / 100 : null,
        distribution: [1, 2, 3, 4, 5].map((g) => ({ rating: g, n: reviews.filter((r) => r.rating === g && r.status !== 'rejected').length })),
        pending: reviews.filter((r) => r.status === 'pending').length,
        queue: reviews.filter((r) => r.status === 'pending').map((r) => ({ ...r, course: courseTitle(r.courseId) })),
        recent: reviews.filter((r) => r.status !== 'pending').map((r) => ({ ...r, course: courseTitle(r.courseId) })),
        byCourse: [] },
      feedback: { received: db.feedback.filter((f) => inRange(f.createdAt)).length, total: db.feedback.length,
        unresolved: db.feedback.filter((f) => f.status !== 'RESOLVED').length,
        categories: count(db.feedback.filter((f) => inRange(f.createdAt)), 'category'), recent: [...db.feedback].reverse() },
      demographics: { age: buckets(students.map((s) => s.ageBracket)), employment: buckets(students.map((s) => s.employmentStatus)),
        examInterest: buckets(students.map((s) => (s.examInterest || '').toLowerCase())) },
      // D92 (0038): live totals, recomputed on every request like the database function.
      summary: { students: students.length, verified: students.filter((s) => s.emailVerified).length,
        newInRange: students.filter((s) => inRange(s.createdAt)).length,
        payingStudents: students.filter((s) => (s.access || []).some((e) => e.source === 'payment')).length + (db.itemGrants || []).length,
        activePaid: { courses: students.reduce((n, s) => n + (s.access || []).filter((e) => e.source === 'payment').length, 0),
          items: (db.itemGrants || []).length, mocks: 0 },
        ordersAllTime: (db.orders || []).filter((o) => o.status === 'verified').length,
        revenueAllTimePaise: (db.orders || []).filter((o) => o.status === 'verified').reduce((n, o) => n + (o.amountPaise || 0), 0),
        pillars: { studyResources: db.assets.filter((a) => a.state === 'published' && /^(STUDY|SUMMARY|MIND_MAP)_PDF$/.test(a.kind || a.resourceType || '')).length,
          previousPapers: db.assets.filter((a) => a.state === 'published' && (a.kind || a.resourceType) === 'PAPER_PDF').length,
          modelQuestionSets: 0, mockTests: (db.mocks || []).filter((m) => m.status === 'published').length } },
      collectionEnabled: mode.analytics === 'on',
    });
  }
  let r;
  if (M === 'POST' && (r = p.match(/^\/(reviews|feedback)\/([^/]+)\/status$/))) {
    const list = r[1] === 'reviews' ? db.reviews : db.feedback;
    const allowed = r[1] === 'reviews' ? ['pending', 'published', 'rejected'] : ['NEW', 'REVIEWED', 'RESOLVED'];
    if (!allowed.includes(b.status)) return fail(res, 422, 'INVALID_INPUT', 'Invalid status');
    const item = find(list, r[2], res); if (!item) return;
    if (!bump(item, b.version, res)) return;
    item.status = b.status;
    return send(res, 200, item);
  }
  return undefined;
}

/** Student Data API RPCs of 0017 (the student is db.students[0]). Returns {status, body} or undefined. */
export function studentRpc(name, args, db, randomUUID) {
  init(db);
  const me = db.students[0];
  const err = (status, code, message = code) => ({ status, body: { code, message } });
  if (name === 'my_demographics') {
    return { body: { ageBracket: me.ageBracket || null, employmentStatus: me.employmentStatus || null, examInterest: me.examInterest || null } };
  }
  if (name === 'set_my_demographics') {
    const exam = (args.p_exam || '').trim();
    if ((args.p_age && !AGE.includes(args.p_age)) || (args.p_employment && !EMPLOYMENT.includes(args.p_employment)) || exam.length > 60) {
      return err(400, '23514', 'invalid');
    }
    Object.assign(me, { ageBracket: args.p_age || null, employmentStatus: args.p_employment || null, examInterest: exam || null });
    return studentRpc('my_demographics', {}, db, randomUUID);
  }
  if (name === 'submit_feedback') {
    const message = (args.p_message || '').trim();
    if (!CATEGORIES.includes(args.p_category) || !message || message.length > 2000) return err(400, '23514', 'invalid');
    const recent = db.feedback.filter((f) => f.userId === me.id && Date.now() - Date.parse(f.createdAt) < 3_600_000);
    if (recent.length >= 5) return err(400, 'PSU29', 'TOO_MANY_FEEDBACK');
    const f = { id: randomUUID(), userId: me.id, category: args.p_category, message, status: 'NEW', version: 1, createdAt: new Date().toISOString() };
    db.feedback.push(f);
    return { body: { id: f.id, category: f.category, status: f.status, createdAt: f.createdAt } };
  }
  const course = () => db.courses.find((c) => c.id === args.p_course && c.status === 'published');
  if (name === 'my_review') {
    const r = db.reviews.find((x) => x.courseId === args.p_course && x.userId === me.id);
    return { body: r || null };
  }
  if (name === 'submit_review') {
    if (!me.emailVerified || !course()) return err(403, '42501', 'REVIEW_NOT_ALLOWED');
    const rating = Number(args.p_rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return err(400, '22023', 'INVALID_RATING');
    const text = (args.p_body || '').trim();
    if (text.length > 2000) return err(400, '23514', 'invalid');
    let r = db.reviews.find((x) => x.courseId === args.p_course && x.userId === me.id);
    if (r) Object.assign(r, { rating, body: text, status: 'pending', version: r.version + 1 });
    else db.reviews.push(r = { id: randomUUID(), courseId: args.p_course, userId: me.id, rating, body: text, status: 'pending', version: 1, createdAt: new Date().toISOString() });
    return { body: r };
  }
  return undefined;
}

/** GET /api/reviews?course= : published reviews of a published course. */
export function publicReviews(db, courseId) {
  init(db);
  if (!db.courses.some((c) => c.id === courseId && c.status === 'published')) return null;
  const pub = db.reviews.filter((r) => r.courseId === courseId && r.status === 'published');
  return { courseId, count: pub.length, average: pub.length ? pub.reduce((s, r) => s + r.rating, 0) / pub.length : null,
    reviews: pub.map((r) => ({ rating: r.rating, body: r.body, date: r.createdAt })) };
}

/** POST /api/analytics/collect: refused while off; otherwise the beacon is stored for inspection. */
export function collect(db, beacon, mode, headers) {
  init(db);
  if (mode.analytics !== 'on') return { status: 404, body: { error: 'COLLECTION_OFF' } };
  const allowed = ['sid', 'events', 'dev', 'ref', 'auth', 'active'];
  if (!beacon || Object.keys(beacon).some((k) => !allowed.includes(k)) || !Array.isArray(beacon.events) || !beacon.events.length) {
    return { status: 400, body: { error: 'INVALID_EVENT' } };
  }
  db.beacons.push({ ...beacon, at: new Date().toISOString() });
  if (beacon.active && headers['x-psu-session']) db.activeMarks.push({ day: today(), userId: db.students[0].id });
  return { status: 202, body: { accepted: beacon.events.length } };
}
