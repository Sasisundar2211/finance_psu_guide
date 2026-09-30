// LOCAL UI TEST TOOL ONLY: resource/paper/student routes of the fake owner API.
// Mirrors the real rules the owner page depends on (PDF only, versions, rights for publish and
// replace, old file kept, delete only before first publish). A replacement file named
// "fail.pdf" simulates a failed server-side switch. Unknown routes → 404 (the page reports
// "not available" for 0009 features).
const RIGHTS = (b) => b.attest === true && b.evidence && b.evidence.trim().length >= 12
  && ['owned', 'written-permission', 'public-domain', 'compatible-license'].includes(b.licenseKind);

export async function handle({ req, res, M, p, b, db, send, fail, find, bump, now, randomUUID }) {
  let r;
  const url = new URL(req.url, 'http://x');
  if (M === 'POST' && p === '/resources') {
    const meta = b.metadata || {};
    if (!/\.pdf$/i.test(b.fileName || '')) return fail(res, 422, 'INVALID_PDF', 'PDF signature missing');
    const a = { id: randomUUID(), title: meta.title, kind: meta.kind, description: meta.description || '', chapterId: meta.chapterId || null,
      accessPolicy: meta.accessPolicy || 'entitled', state: 'draft', rightsStatus: 'pending', version: 1, everPublished: false,
      sortOrder: db.assets.filter((x) => x.chapterId === (meta.chapterId || null)).length, courseIds: [], paper: meta.paper || null,
      byteSize: b.size, createdAt: now() };
    db.assets.push(a);
    db.objects.push({ id: randomUUID(), assetId: a.id, name: b.fileName, byteSize: b.size, uploadedAt: now(), current: true });
    return send(res, 201, a);
  }
  if ((r = p.match(/^\/resources\/([^/]+)$/))) {
    const a = find(db.assets, r[1], res); if (!a) return;
    if (M === 'PATCH') {
      if (!bump(a, b.version, res)) return;
      for (const k of ['title', 'description', 'accessPolicy', 'paper']) if (k in b) a[k] = b[k];
      return send(res, 200, a);
    }
    if (M === 'DELETE') {
      if (Number(url.searchParams.get('version')) !== a.version) return fail(res, 409, 'CONFLICT', 'This item changed in the meantime. Reload and try again.');
      if (a.everPublished) return fail(res, 409, 'EVER_PUBLISHED', 'Items that were ever published can only be archived, not deleted.');
      db.assets = db.assets.filter((x) => x !== a);
      return send(res, 200, { deleted: true, filesRemoved: 1, filesLeft: 0 });
    }
  }
  if ((r = p.match(/^\/resources\/([^/]+)\/replace$/))) {
    const a = find(db.assets, r[1], res); if (!a) return;
    const meta = b.metadata || {};
    if (!RIGHTS(meta)) return fail(res, 422, 'ATTEST_REQUIRED', 'Confirm that you hold the rights to publish this file');
    if (!/\.pdf$/i.test(b.fileName || '')) return fail(res, 422, 'INVALID_PDF', 'PDF signature missing');
    if (b.fileName === 'fail.pdf') return fail(res, 409, 'CONFLICT', 'This item changed in the meantime. Reload and try again.');
    if (!bump(a, meta.version, res)) return;
    for (const o of db.objects) if (o.assetId === a.id) o.current = false;
    db.objects.push({ id: randomUUID(), assetId: a.id, name: b.fileName, byteSize: b.size, uploadedAt: now(), current: true });
    return send(res, 200, a);
  }
  if ((r = p.match(/^\/resources\/([^/]+)\/versions$/))) {
    return send(res, 200, db.objects.filter((o) => o.assetId === r[1]).map(({ name, assetId, ...o }) => o));
  }
  if ((r = p.match(/^\/resources\/([^/]+)\/restore$/))) {
    const a = find(db.assets, r[1], res); if (!a) return;
    if (!RIGHTS(b)) return fail(res, 422, 'ATTEST_REQUIRED', 'Confirm that you hold the rights to publish this file');
    const o = db.objects.find((x) => x.id === b.objectId && x.assetId === a.id); if (!o) return fail(res, 404, 'NOT_FOUND');
    if (!bump(a, b.version, res)) return;
    for (const x of db.objects) if (x.assetId === a.id) x.current = x === o;
    return send(res, 200, a);
  }
  if ((r = p.match(/^\/resources\/([^/]+)\/archive$/))) {
    const a = find(db.assets, r[1], res); if (!a || !bump(a, b.version, res)) return;
    a.state = b.archived ? 'archived' : 'draft';
    return send(res, 200, a);
  }
  if ((r = p.match(/^\/resources\/([^/]+)\/publish$/))) {
    const a = find(db.assets, r[1], res); if (!a) return;
    if (!RIGHTS(b) || b.editorialApproved !== true) return fail(res, 422, 'NOT_APPROVED', 'Rights and editorial approval are required first.');
    if (!bump(a, b.version, res)) return;
    Object.assign(a, { state: 'published', accessPolicy: b.accessPolicy, rightsStatus: 'cleared', everPublished: true });
    return send(res, 200, a);
  }
  if ((r = p.match(/^\/assets\/([^/]+)\/unpublish$/))) {
    const a = find(db.assets, r[1], res); if (!a) return;
    if (a.state !== 'published') return fail(res, 409, 'NOT_PUBLISHED', 'This item is not published.');
    a.state = 'draft'; a.version += 1;
    return send(res, 200, a);
  }
  const students = await import('./students.mjs').catch(() => null);
  if (students) return students.handle({ req, res, M, p, b, db, send, fail, find, now, url });
  return fail(res, 404, 'NOT_FOUND', 'Not found');
}
