// LOCAL UI TEST TOOL ONLY: student search / access routes of the fake owner API.
// D63 (0028): list rows carry the profile answers with the mobile masked like app_private.cms_mask_phone.
const listProfile = (pr) => ({ fullName: pr?.fullName ?? null, qualification: pr?.qualification ?? null,
  referralSource: pr?.referralSource ?? null, pinCode: pr?.pinCode ?? null, profileComplete: Boolean(pr?.completedAt),
  mobile: pr?.mobile ? '•'.repeat(pr.mobile.length - 4) + pr.mobile.slice(-4) : null });
export async function handle({ res, M, p, b, db, send, fail, now, url }) {
  let r;
  if (M === 'GET' && p === '/students') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    if (q.length < 2) return fail(res, 422, 'QUERY_TOO_SHORT', 'Type at least 2 characters of the e-mail or name.');
    return send(res, 200, db.students.filter((s) => s.email.includes(q) || s.name.toLowerCase().includes(q))
      .map(({ access, ...s }) => s));
  }
  // D44 directory: same filters as the database (verified = e-mail verified; today = registered today), 25 a page.
  if (M === 'GET' && p === '/student-directory') {
    const filter = url.searchParams.get('filter') || 'all';
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const offset = Number(url.searchParams.get('offset') || 0);
    if (!['all', 'verified', 'today'].includes(filter)) return fail(res, 422, 'INVALID_INPUT', 'Unknown student filter');
    if (q && q.length < 2) return fail(res, 422, 'QUERY_TOO_SHORT', 'Type at least 2 characters of the e-mail, name or phone');
    const today = new Date().toISOString().slice(0, 10);
    const all = db.students.filter((s) => (filter === 'all' || (filter === 'verified' && s.emailVerified)
      || (filter === 'today' && s.createdAt.slice(0, 10) === today))
      && (!q || s.email.includes(q) || s.name.toLowerCase().includes(q) || (s.phone || '').includes(q)))
      .sort((a, z) => z.createdAt.localeCompare(a.createdAt));
    return send(res, 200, { filter, offset, limit: 25, total: all.length, items: all.slice(offset, offset + 25)
      .map((s) => ({ id: s.id, email: s.email, name: s.name || null, phone: s.phone, emailVerified: s.emailVerified,
        createdAt: s.createdAt, isOwner: false, ...listProfile(s.profile) })) });
  }
  if ((r = p.match(/^\/students\/([^/]+)\/details$/)) && M === 'GET') {
    const s = db.students.find((x) => x.id === r[1]);
    if (!s) return fail(res, 404, 'NOT_FOUND');
    return send(res, 200, { id: s.id, email: s.email, name: s.name || null, username: null, emailVerified: s.emailVerified,
      phoneRecorded: true, phone: s.phone, phoneVerified: s.phone ? false : null, registeredAt: s.createdAt,
      lastSignInAt: null, suspended: false, suspendedUntil: null, isOwner: false,
      fullName: s.profile?.fullName ?? null, mobile: s.profile?.mobile ?? null, qualification: s.profile?.qualification ?? null,
      referralSource: s.profile?.referralSource ?? null, pinCode: s.profile?.pinCode ?? null,
      profileCompletedAt: s.profile?.completedAt ?? null,
      courses: s.access.map((e) => ({ ...e, courseTitle: db.courses.find((c) => c.id === e.courseId)?.title,
        active: !e.revokedAt && (!e.expiresAt || Date.parse(e.expiresAt) > Date.now()) })),
      mocks: [], orders: [] });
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
