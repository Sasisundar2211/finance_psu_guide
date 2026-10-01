// Owner page — Students & access tab (REQ-CMS-08): search, see a student's course access, grant,
// change the end date, or revoke — each with a reason, recorded in the audit log server-side.
// A manual grant is its own source ("owner grant"), never a payment.
import { endOfDayIso, validateAccessChange } from '../model.js';
import { badge, button, clear, confirmAction, field, formatDate, node, showErrors, values } from './common.js';

const SOURCE = { 'owner-grant': 'Owner grant', payment: 'Payment', 'dev-grant': 'Development grant' };
let current = null; // selected student id

export async function render(ctx, view) {
  const searchBox = node('div', 'panel');
  const detail = node('div', 'panel');
  view.append(searchBox, detail);

  const form = node('form', 'd-flex gap-2 align-items-start');
  form.noValidate = true;
  form.append(field({ label: 'Find a student by e-mail or name', name: 'q', attrs: { maxlength: '254', autocomplete: 'off' } }));
  const go = node('button', 'btn btn-primary mt-4', 'Search');
  go.type = 'submit';
  form.append(go);
  const results = node('ul', 'list-group mt-2');
  searchBox.append(node('h2', 'h5', 'Students'), form, results);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = values(form).q.trim();
    if (!showErrors(form, q.length >= 2 ? {} : { q: 'Type at least 2 characters.' })) return;
    ctx.submit(form, 'student-search', async () => {
      const found = await ctx.api.searchStudents(q);
      clear(results);
      if (!found.length) results.append(node('li', 'list-group-item text-body-secondary', 'No matching students.'));
      for (const s of found) {
        const li = node('li', 'list-group-item d-flex justify-content-between align-items-center');
        li.append(node('span', '', `${s.email}${s.name ? ` — ${s.name}` : ''}`),
          button('View access', () => { current = s.id; showStudent(); }, 'outline-primary'));
        results.append(li);
      }
      return `${found.length} student${found.length === 1 ? '' : 's'} found.`;
    });
  });

  async function showStudent() {
    clear(detail).append(node('p', 'text-body-secondary', 'Loading…'));
    let data;
    try {
      data = await ctx.api.studentAccess(current);
    } catch (err) {
      clear(detail).append(node('div', 'alert alert-danger', err.message || 'Could not load this student.'));
      return;
    }
    clear(detail).append(node('h2', 'h5', `Access for ${data.user.email}`));
    if (!data.user.emailVerified) detail.append(node('p', 'small text-warning', 'This e-mail address is not verified yet; the student cannot sign in until it is.'));
    const table = node('table', 'table table-sm align-middle');
    const hr = node('tr');
    for (const t of ['Course', 'Source', 'Granted', 'Ends', 'Status', '']) hr.append(node('th', '', t));
    const head = node('thead');
    head.append(hr);
    const body = node('tbody');
    if (!data.courses.length) {
      const tr = node('tr');
      const td = node('td', 'text-body-secondary', 'No course access yet.');
      td.colSpan = 6;
      tr.append(td);
      body.append(tr);
    }
    for (const e of data.courses) body.append(accessRow(e));
    table.append(head, body);
    const mockBox = node('div', 'mt-4');
    detail.append(table, grantForm(data), mockBox);
    await showMocks(mockBox);
  }

  // Standalone mock-test access (owner grant / revoke; migration 0009). Course-linked tests come
  // with the course access above and are not listed here.
  async function showMocks(box) {
    clear(box).append(node('h3', 'h6', 'Mock tests bought separately'));
    let grants;
    let mocks;
    try {
      [grants, mocks] = await Promise.all([ctx.api.studentMocks(current), ctx.api.mockList()]);
    } catch (err) {
      box.append(node('div', 'alert alert-danger', err.message || 'Could not load mock-test access.'));
      return;
    }
    const ul = node('ul', 'list-group mb-2');
    if (!grants.length) ul.append(node('li', 'list-group-item text-body-secondary', 'No separate mock-test access.'));
    for (const g of grants) {
      const li = node('li', 'list-group-item d-flex justify-content-between align-items-center gap-2 flex-wrap');
      li.dataset.mockId = g.mockId;
      const info = node('div');
      info.append(node('span', '', g.mockTitle || g.mockId), ' ',
        g.active ? badge('Active', 'success') : badge(g.revokedAt ? 'Revoked' : 'Expired', 'secondary'),
        node('div', 'small text-body-secondary', `${SOURCE[g.source] || g.source} · ${g.expiresAt ? `ends ${formatDate(g.expiresAt)}` : 'no end date'}${g.revokeReason || g.reason ? ` · ${g.revokeReason || g.reason}` : ''}`));
      li.append(info);
      if (g.active) {
        const rv = button('Revoke', () => li.append(smallForm([field({ label: 'Reason', name: 'reason', attrs: { maxlength: '500' } })],
          'Revoke mock access', 'danger', (f) => changeMock(f, { action: 'revoke', mockId: g.mockId }, `Revoke access to "${g.mockTitle}"?`))), 'outline-danger');
        li.append(rv);
      }
      ul.append(li);
    }
    const have = new Set(grants.filter((g) => g.active).map((g) => g.mockId));
    const options = mocks.filter((m) => m.status !== 'archived' && !have.has(m.id)).map((m) => ({ value: m.id, label: m.title }));
    box.append(ul, smallForm([
      field({ label: 'Mock test', name: 'mockId', value: '', options: [{ value: '', label: 'Choose a mock test…' }, ...options] }),
      field({ label: 'Access ends on (blank = no end date)', name: 'expiresOn', type: 'date' }),
      field({ label: 'Reason (kept in the audit log)', name: 'reason', attrs: { maxlength: '500' } }),
    ], 'Grant mock access', 'success', (f) => changeMock(f, { action: 'grant' })));
  }

  function changeMock(f, body, question) {
    const v = { ...values(f), ...body };
    const errors = {};
    if (!v.mockId) errors.mockId = 'Choose a mock test.';
    if ((v.reason || '').trim().length < 3) errors.reason = 'Give a short reason (3–500 characters).';
    const expiresAt = v.action === 'grant' && v.expiresOn ? endOfDayIso(v.expiresOn) : null;
    if (v.action === 'grant' && v.expiresOn && !(expiresAt && Date.parse(expiresAt) > Date.now())) errors.expiresOn = 'The end date must be in the future (or leave blank).';
    if (!showErrors(f, errors)) return;
    if (question && !confirmAction(question)) return;
    ctx.submit(f, `mock-access-${current}-${v.mockId}`, async () => {
      await ctx.api.changeMockAccess(current, { action: v.action, mockId: v.mockId, expiresAt, reason: v.reason.trim() });
      await showStudent();
      return 'Mock-test access updated.';
    });
  }

  function accessRow(e) {
    const tr = node('tr');
    const status = node('td');
    status.append(e.active ? badge('Active', 'success') : badge(e.revokedAt ? 'Revoked' : 'Expired', 'secondary'));
    if (e.reason) status.append(node('div', 'small text-body-secondary', e.revokeReason || e.reason));
    const acts = node('td', 'text-end');
    if (!e.revokedAt) {
      const change = button('Change end date', () => acts.append(changeForm(e)));
      const revoke = button('Revoke', () => acts.append(revokeForm(e)), 'outline-danger');
      acts.append(change, ' ', revoke);
    }
    tr.append(node('td', '', e.courseTitle || e.courseId), node('td', '', SOURCE[e.source] || e.source),
      node('td', '', formatDate(e.grantedAt)), node('td', '', e.expiresAt ? formatDate(e.expiresAt) : 'No end date'), status, acts);
    return tr;
  }

  function smallForm(fields, label, variant, onSubmit) {
    const f = node('form', 'border rounded p-2 mt-2 text-start');
    f.noValidate = true;
    f.append(...fields);
    const b = node('button', `btn btn-${variant} btn-sm`, label);
    b.type = 'submit';
    f.append(b);
    f.addEventListener('submit', (ev) => { ev.preventDefault(); onSubmit(f); });
    return f;
  }

  function submitChange(f, body, question) {
    const v = { ...values(f), ...body };
    if (!showErrors(f, validateAccessChange(v))) return;
    if (question && !confirmAction(question)) return;
    ctx.submit(f, `access-${current}-${v.courseId}`, async () => {
      await ctx.api.changeAccess(current, { action: v.action, courseId: v.courseId, expiresAt: v.action === 'revoke' ? null : endOfDayIso(v.expiresOn), reason: v.reason.trim() });
      await showStudent();
      return 'Access updated.';
    });
  }

  function changeForm(e) {
    return smallForm([field({ label: 'New end date (blank = no end date)', name: 'expiresOn', type: 'date' }),
      field({ label: 'Reason', name: 'reason', attrs: { maxlength: '500' } })], 'Save end date', 'primary',
    (f) => submitChange(f, { action: 'adjust', courseId: e.courseId }));
  }

  function revokeForm(e) {
    return smallForm([field({ label: 'Reason', name: 'reason', attrs: { maxlength: '500' } })], 'Revoke access', 'danger',
      (f) => submitChange(f, { action: 'revoke', courseId: e.courseId }, `Revoke access to "${e.courseTitle}"? The student loses access at once.`));
  }

  function grantForm(data) {
    const have = new Set(data.courses.filter((e) => e.active).map((e) => e.courseId));
    const options = ctx.catalog.courses.filter((c) => c.status !== 'archived' && !have.has(c.id)).map((c) => ({ value: c.id, label: c.title }));
    const f = smallForm([
      node('h3', 'h6', 'Give access to a course'),
      field({ label: 'Course', name: 'courseId', value: '', options: [{ value: '', label: 'Choose a course…' }, ...options] }),
      field({ label: 'Access ends on (blank = no end date)', name: 'expiresOn', type: 'date' }),
      field({ label: 'Reason (kept in the audit log)', name: 'reason', attrs: { maxlength: '500' } }),
    ], 'Grant access', 'success', (form) => submitChange(form, { action: 'grant' }));
    return f;
  }

  if (current) await showStudent();
}
