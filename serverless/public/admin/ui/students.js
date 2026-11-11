// Owner page — Students & access tab (REQ-CMS-08, D44): a server-filtered directory (all / verified / registered
// today; search by name, e-mail or phone), a read-only student record ("View details", audited server-side), and the
// existing access tools ("View access"): grant, change the end date, or revoke — each with a reason, audited.
// A manual grant is its own source ("owner grant"), never a payment.
import { endOfDayIso, formatPaise, validateAccessChange } from '../model.js';
import { badge, button, clear, confirmAction, field, formatDate, node, showErrors, values } from './common.js';

const SOURCE = { 'owner-grant': 'Owner grant', payment: 'Payment', 'free-registered': 'Free for registered users', 'dev-grant': 'Development grant' };
const FILTERS = [['all', 'All students'], ['verified', 'Verified students'], ['today', 'New registrations today'], ['phone-verified', 'Verified phones']];
const ORDER_STATUS = { verified: 'Paid (verified)', pending: 'Pending', created: 'Checkout started', failed: 'Failed' };
// D62-5: how the account signs in (from the database; absent before migration 0026).
const METHOD = { 'email-password': 'E-mail and password', google: 'Google', 'phone-otp': 'Mobile OTP' };
const methods = (m) => (Array.isArray(m) && m.length ? m.map((k) => METHOD[k] || k).join(', ') : null);
let current = null; // selected student id

export async function render(ctx, view) {
  const searchBox = node('div', 'panel');
  const profile = node('div', 'panel');
  profile.hidden = true;
  const detail = node('div', 'panel');
  view.append(searchBox, profile, detail);

  // The Analytics tiles open this tab pre-filtered (ctx.studentFilter, read once).
  let filter = FILTERS.some(([k]) => k === ctx.studentFilter) ? ctx.studentFilter : 'all';
  ctx.studentFilter = null;
  let query = '';
  let offset = 0;

  const chips = node('div', 'd-flex flex-wrap gap-2 mb-3');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', 'Show');
  for (const [key, label] of FILTERS) {
    const b = button(label, () => { filter = key; offset = 0; load(); }, 'outline-primary');
    b.dataset.filter = key;
    chips.append(b);
  }
  const form = node('form', 'd-flex gap-2 align-items-start flex-wrap');
  form.noValidate = true;
  form.append(field({ label: 'Search by name, e-mail or phone (optional)', name: 'q', attrs: { maxlength: '254', autocomplete: 'off' } }));
  const go = node('button', 'btn btn-primary mt-4', 'Search');
  go.type = 'submit';
  form.append(go);
  const summary = node('p', 'small text-body-secondary mt-2 mb-2');
  summary.setAttribute('aria-live', 'polite');
  const results = node('ul', 'list-group');
  results.dataset.studentList = '';
  const pager = node('div', 'd-flex gap-2 mt-2');
  searchBox.append(node('h2', 'h5', 'Students'), chips, form, summary, results, pager);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = values(form).q.trim();
    if (!showErrors(form, !q || q.length >= 2 ? {} : { q: 'Type at least 2 characters, or leave it empty.' })) return;
    query = q;
    offset = 0;
    load();
  });

  async function load() {
    for (const b of chips.children) {
      const on = b.dataset.filter === filter;
      b.className = `btn btn-sm btn-${on ? '' : 'outline-'}primary`;
      b.setAttribute('aria-pressed', String(on));
    }
    clear(results);
    clear(pager);
    summary.textContent = 'Loading…';
    let data;
    try {
      data = await ctx.api.studentDirectory(filter, query, offset);
    } catch (err) {
      summary.textContent = '';
      results.append(node('li', 'list-group-item text-danger', err.message || 'Could not load students.'));
      return;
    }
    const { total, items, limit } = data;
    summary.textContent = total ? `Showing ${offset + 1}–${offset + items.length} of ${total}` : 'No matching students.';
    for (const s of items) results.append(studentRow(s));
    if (offset > 0) pager.append(button('Previous', () => { offset = Math.max(0, offset - limit); load(); }));
    if (offset + items.length < total) pager.append(button('Next', () => { offset += limit; load(); }));
  }

  function studentRow(s) {
    const li = node('li', 'list-group-item d-flex justify-content-between align-items-center gap-2 flex-wrap');
    li.dataset.studentId = s.id;
    const info = node('div');
    const top = node('div', 'fw-semibold text-break', s.name || 'Name not provided');
    top.append(' ', s.emailVerified || s.phoneVerified ? badge('Verified', 'success') : badge('Not verified', 'secondary'));
    if (s.isOwner) top.append(' ', badge('Owner', 'dark'));
    if (s.suspended) top.append(' ', badge('Suspended', 'danger'));
    const meta = node('div', 'small text-body-secondary');
    if (s.phone) meta.append(phoneReveal(s), ' · ');
    if (methods(s.methods)) meta.append(`Signs in with ${methods(s.methods)} · `);
    if (s.lastSignInAt !== undefined) meta.append(`Last sign-in ${s.lastSignInAt ? formatDate(s.lastSignInAt) : 'not recorded'} · `);
    meta.append(`Registered ${formatDate(s.createdAt)}`);
    info.append(top, node('div', 'small text-break', s.email || 'No e-mail (mobile sign-in)'), meta);
    const acts = node('div', 'd-flex gap-2');
    acts.append(button('View details', () => { current = s.id; showDetails(); }, 'outline-primary'),
      button('View access', () => { current = s.id; profile.hidden = true; showStudent(); }));
    li.append(info, acts);
    return li;
  }

  // The list carries only the database-masked number. "Reveal number" fetches the student record, which the server
  // returns only to an owner and audits as a view (actor, time, student); nothing full is cached or kept in the list.
  function phoneReveal(s) {
    const who = s.name || s.email || 'this student';
    const wrap = node('span', 'd-inline-flex align-items-center gap-2 flex-wrap');
    const num = node('span', 'font-monospace', s.phone);
    const reveal = button('Reveal number', async () => {
      reveal.disabled = true;
      reveal.textContent = 'Revealing…';
      try {
        const d = await ctx.api.studentDetail(s.id);
        if (!d.phone) throw new Error('No phone number is recorded for this student.');
        num.textContent = d.phone;
        reveal.replaceWith(copyButton(d.phone, who));
      } catch (err) {
        reveal.disabled = false;
        reveal.textContent = 'Reveal number';
        wrap.append(node('span', 'text-danger', err.message || 'Could not reveal this number.'));
      }
    }, 'link', 'sm');
    reveal.classList.add('p-0', 'align-baseline');
    reveal.setAttribute('aria-label', `Reveal the full mobile number of ${who}`);
    wrap.append(num, reveal);
    return wrap;
  }

  // Read-only student record (D44). Missing values are said plainly; nothing is inferred.
  async function showDetails() {
    profile.hidden = false;
    clear(profile).append(node('p', 'text-body-secondary', 'Loading…'));
    let d;
    try {
      d = await ctx.api.studentDetail(current);
    } catch (err) {
      clear(profile).append(node('div', 'alert alert-danger', err.message || 'Could not load this student.'));
      return;
    }
    const head = node('div', 'd-flex justify-content-between align-items-center gap-2 flex-wrap mb-2');
    head.append(node('h2', 'h5 mb-0 text-break', `Student details: ${d.name || d.email || d.username || 'mobile student'}`),
      button('Close', () => { profile.hidden = true; clear(profile); }));
    const dl = node('dl', 'row mb-3');
    dl.dataset.studentDetails = '';
    const row = (label, value) => {
      const dd = node('dd', 'col-sm-8 col-lg-9 text-break');
      dd.dataset.field = label;
      dd.append(value);
      dl.append(node('dt', 'col-sm-4 col-lg-3 fw-normal text-body-secondary', label), dd);
    };
    const verified = (v) => (v ? badge('Verified', 'success') : badge('Not verified', 'secondary'));
    row('Full name', d.name || 'Not provided');
    row('Username', d.username || 'Not provided');
    row('E-mail', d.email || 'Not provided');
    row('E-mail verification', d.email ? verified(d.emailVerified) : 'Not applicable');
    if (d.methods !== undefined) row('Sign-in methods', methods(d.methods) || 'Not recorded');
    if (d.phoneRecorded && d.phone) {
      const phone = node('span', 'd-inline-flex align-items-center gap-2 flex-wrap');
      phone.append(node('span', 'font-monospace', d.phone), copyButton(d.phone, d.name || d.email || 'this student'));
      row('Phone', phone);
    } else row('Phone', !d.phoneRecorded ? 'Not recorded' : 'Not provided');
    row('Phone verification', d.phoneRecorded && d.phone && typeof d.phoneVerified === 'boolean' ? verified(d.phoneVerified) : 'Not recorded');
    row('Registered', formatDate(d.registeredAt));
    row('Last sign-in', d.lastSignInAt ? formatDate(d.lastSignInAt) : 'Not recorded');
    const why = d.suspension ? ` (${d.suspension.kind === 'deletion-request' ? 'student asked to delete the account' : 'by owner'}`
      + ` on ${formatDate(d.suspension.at)}: ${d.suspension.reason})` : '';
    row('Account status', d.suspended ? `Suspended${d.suspendedUntil ? ` until ${formatDate(d.suspendedUntil)}` : ''}${why}`
      : d.isOwner ? 'Active (owner account)' : 'Active');
    const status = (e) => (e.active ? badge('Active', 'success') : badge(e.revokedAt ? 'Revoked' : 'Expired', 'secondary'));
    profile.replaceChildren(head, dl,
      table('Course access', ['Course', 'Source', 'Granted', 'Ends', 'Status'], d.courses, 'No course access.', (e) => [
        e.courseTitle || e.courseId, SOURCE[e.source] || e.source, formatDate(e.grantedAt),
        e.expiresAt ? formatDate(e.expiresAt) : 'No end date', status(e)]),
      table('Mock tests bought or granted separately', ['Mock test', 'Source', 'Granted', 'Ends', 'Status'], d.mocks,
        'No separate mock-test access.', (g) => [g.mockTitle || g.mockId, SOURCE[g.source] || g.source, formatDate(g.grantedAt),
          g.expiresAt ? formatDate(g.expiresAt) : 'No end date', status(g)]),
      table('Orders', ['Product', 'Amount', 'Status', 'Started', 'Paid'], d.orders, 'No orders.', (o) => [
        o.product, formatPaise(o.amountPaise), ORDER_STATUS[o.status] || o.status, formatDate(o.createdAt),
        o.verifiedAt ? formatDate(o.verifiedAt) : '—']),
      button('Manage access', () => showStudent(), 'outline-primary'),
      ...(d.methods !== undefined && !d.isOwner ? [accountActions(d)] : []));
  }

  // D62-6: suspend / unsuspend / unlink the mobile sign-in. Each needs a reason, is confirmed, audited by the database,
  // and never erases anything.
  function accountActions(d) {
    const box = node('section', 'mt-3');
    box.append(node('h3', 'h6', 'Account actions'));
    const act = (action, label, variant, question) => button(label, () => box.append(smallForm(
      [field({ label: 'Reason', name: 'reason', attrs: { maxlength: '500' } })], label, variant, (f) => {
        const reason = String(values(f).reason || '').trim();
        if (!showErrors(f, reason.length < 3 ? { reason: 'Give a short reason (3–500 characters).' } : {})) return;
        if (!confirmAction(question)) return;
        ctx.submit(f, `account-${current}-${action}`, async () => {
          await ctx.api.accountAction(current, { action, reason });
          await showDetails();
          return 'Account updated.';
        });
      })), `outline-${variant}`);
    const who = d.name || d.email || 'this student';
    if (d.suspension) box.append(act('unsuspend', 'Unsuspend', 'primary', `Let ${who} sign in again?`));
    else box.append(act('suspend', 'Suspend', 'danger', `Suspend ${who}? They are signed out everywhere and cannot sign in until you unsuspend them. Nothing is deleted.`));
    if (d.phoneLinked) box.append(' ', act('unlink-phone', 'Unlink mobile sign-in', 'danger',
      `Unlink the mobile number from ${who}? They can no longer sign in with it, and the number becomes free for a new account.`));
    return box;
  }

  function table(title, headers, rows, empty, cells) {
    const box = node('div', 'mb-3');
    box.append(node('h3', 'h6', title));
    if (!rows.length) {
      box.append(node('p', 'small text-body-secondary mb-0', empty));
      return box;
    }
    const wrap = node('div', 'table-responsive');
    const t = node('table', 'table table-sm align-middle mb-0');
    const hr = node('tr');
    for (const h of headers) hr.append(node('th', '', h));
    const thead = node('thead');
    thead.append(hr);
    const tbody = node('tbody');
    for (const r of rows) {
      const tr = node('tr');
      for (const c of cells(r)) {
        const td = node('td');
        td.append(c);
        tr.append(td);
      }
      tbody.append(tr);
    }
    t.append(thead, tbody);
    wrap.append(t);
    box.append(wrap);
    return box;
  }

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

  await load();
  if (current) await showStudent();
}

// Copies a revealed number; the result is announced to screen readers. The number itself is never logged.
function copyButton(phone, who) {
  const status = node('span', 'visually-hidden');
  status.setAttribute('role', 'status');
  const b = button('Copy number', async () => {
    try {
      await navigator.clipboard.writeText(phone);
      b.textContent = 'Copied';
      status.textContent = 'Number copied to the clipboard.';
    } catch {
      b.textContent = 'Copy failed';
      status.textContent = 'Could not copy. Select the number and copy it manually.';
    }
    setTimeout(() => { b.textContent = 'Copy number'; }, 2000);
  });
  b.setAttribute('aria-label', `Copy the mobile number of ${who}`);
  const wrap = node('span');
  wrap.append(b, status);
  return wrap;
}
