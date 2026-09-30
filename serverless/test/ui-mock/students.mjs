// LOCAL UI TEST TOOL ONLY: student search / access routes of the fake owner API.
export async function handle({ res, M, p, b, db, send, fail, now, url }) {
  let r;
  if (M === 'GET' && p === '/students') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    if (q.length < 2) return fail(res, 422, 'QUERY_TOO_SHORT', 'Type at least 2 characters of the e-mail or name.');
    return send(res, 200, db.students.filter((s) => s.email.includes(q) || s.name.toLowerCase().includes(q))
      .map(({ access, ...s }) => s));
  }
  const view = (s) => ({
    user: { id: s.id, email: s.email, name: s.name, emailVerified: s.emailVerified },
    courses: s.access.map((e) => ({ ...e, courseTitle: db.courses.find((c) => c.id === e.courseId)?.title,
      active: !e.revokedAt && (!e.expiresAt || Date.parse(e.expiresAt) > Date.now()) })),
  });
  if ((r = p.match(/^\/students\/([^/]+)$/)) && M === 'GET') {
    const s = db.students.find((x) => x.id === r[1]);
    return s ? send(res, 200, view(s)) : fail(res, 404, 'NOT_FOUND');
  }
  if ((r = p.match(/^\/students\/([^/]+)\/access$/)) && M === 'POST') {
    const s = db.students.find((x) => x.id === r[1]);
    if (!s || !db.courses.some((c) => c.id === b.courseId)) return fail(res, 404, 'NOT_FOUND');
    if (!b.reason || b.reason.trim().length < 3) return fail(res, 422, 'REASON_REQUIRED', 'Give a short reason (3–500 characters).');
    if (b.expiresAt && Date.parse(b.expiresAt) <= Date.now()) return fail(res, 422, 'INVALID_EXPIRY', 'The end date must be in the future.');
    let e = s.access.find((x) => x.courseId === b.courseId);
    if (b.action === 'grant') {
      if (!e) s.access.push(e = { courseId: b.courseId });
      Object.assign(e, { source: 'owner-grant', grantedAt: now(), expiresAt: b.expiresAt, reason: b.reason, revokedAt: null, revokeReason: null });
    } else if (!e || e.revokedAt) {
      return fail(res, 404, 'NOT_FOUND');
    } else if (b.action === 'adjust') {
      e.expiresAt = b.expiresAt;
    } else if (b.action === 'revoke') {
      Object.assign(e, { revokedAt: now(), revokeReason: b.reason });
    }
    return send(res, 200, view(s).courses.find((x) => x.courseId === b.courseId));
  }
  return fail(res, 404, 'NOT_FOUND', 'Not found');
}
