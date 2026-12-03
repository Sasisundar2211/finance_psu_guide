// Owner page — Students & access tab (REQ-CMS-08, D44): a server-filtered directory (all / verified / registered
// today; search by name, e-mail or phone), a read-only student record ("View details", audited server-side), and the
// existing access tools ("View access"): grant, change the end date, or revoke — each with a reason, audited.
// A manual grant is its own source ("owner grant"), never a payment.
import { endOfDayIso, formatPaise, validateAccessChange } from '../model.js';
import { badge, button, clear, confirmAction, field, formatDate, node, showErrors, toastRegion, values } from './common.js';

const SOURCE = { 'owner-grant': 'Owner grant', payment: 'Payment', 'free-registered': 'Free for registered users', 'dev-grant': 'Development grant' };
const FILTERS = [['all', 'All students'], ['verified', 'Verified students'], ['today', 'New registrations today'], ['phone-verified', 'Verified phones']];
const ORDER_STATUS = { verified: 'Paid (verified)', pending: 'Pending', created: 'Checkout started', failed: 'Failed' };
// D63 profile answers (codes from migration 0028; the same lists as /accounts/complete-profile/).
export const QUALIFICATION = { CA: 'Chartered Accountant (CA)', CMA: 'Cost and Management Accountant (CMA)', CS: 'Company Secretary (CS)',
  MBA_FINANCE: 'MBA (Finance)', MCOM: 'M.Com', BCOM: 'B.Com', PURSUING: 'Pursuing CA / CMA / CS', OTHER: 'Other' };
export const REFERRAL = { GOOGLE: 'Google search', YOUTUBE: 'YouTube', INSTAGRAM: 'Instagram', TELEGRAM: 'Telegram',
  WHATSAPP: 'WhatsApp', LINKEDIN: 'LinkedIn', FRIEND: 'Friend or colleague', OTHER: 'Other' };
let current = null; // selected student id

export async function render(ctx, view) {
  const searchBox = node('div', 'panel');
  const profile = node('div');
  profile.hidden = true;
  const detail = node('div');
  // D79-2: "View details" and "View access" open in a modal dialog over the list, in the current viewport.
  const dialog = node('dialog', 'psu-dialog');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'student-dialog-title');
  const dialogHead = node('div', 'psu-dialog-head align-items-center gap-2');
  const dialogTitle = node('h2', 'h6 mb-0 me-auto', 'Student record');
  dialogTitle.id = 'student-dialog-title';
  dialogHead.append(dialogTitle, button('Close', () => dialog.close()));
  dialog.append(dialogHead, profile, detail);
  view.append(searchBox, dialog);
  let opener = null;
  const openDialog = () => {
    if (dialog.open) return;
    opener = document.activeElement;
    dialog.append(toastRegion());   // the page behind a modal is inert: results and errors must show inside it
    dialog.showModal();
  };
  dialog.addEventListener('click', (e) => {   // a click on the backdrop, outside the dialog box, closes it
    const r = dialog.getBoundingClientRect();
    if (e.target === dialog && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) dialog.close();
  });
  dialog.addEventListener('close', () => {   // Close, Escape or the backdrop
    document.body.append(toastRegion());
    profile.hidden = true;
    clear(profile);
    clear(detail);
    // The list may have been redrawn meanwhile: fall back to the same student's row.
    const back = opener && opener.isConnected ? opener : results.querySelector(`[data-student-id="${CSS.escape(current || '')}"] button`);
    back?.focus();
  });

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
    const top = node('div', 'fw-semibold text-break', s.fullName || s.name || 'Name not provided');
    top.append(' ', s.emailVerified ? badge('Verified', 'success') : badge('Not verified', 'secondary'));
    if (s.isOwner) top.append(' ', badge('Owner', 'dark'));
    else if (!s.profileComplete) top.append(' ', badge('Profile incomplete', 'warning'));
    const meta = node('div', 'small text-body-secondary');
    // D69: the profile mobile is NOT an encrypted token. The list receives a masked value
    // by design; an audited owner-only detail request reveals the full E.164 number.
    // Older accounts may have no collected mobile at all — say so explicitly.
    if (s.mobile) meta.append(phoneReveal(s, 'mobile', 'Mobile No.'), ' · ');
    else if (!s.isOwner) meta.append(node('span', '', 'Mobile No.: Not provided yet'), ' · ');
    // The obsolete phone-auth field is distinct from the D63 student-profile mobile.
    // Only show it for legacy accounts that actually have a value.
    if (s.phone && !s.mobile) meta.append(phoneReveal(s, 'phone', 'Legacy phone'), ' · ');
    meta.append(`Registered ${formatDate(s.createdAt)}`);
    info.append(top, node('div', 'small text-break', s.email), meta);
    if (s.profileComplete) {
      info.append(node('div', 'small text-body-secondary', `${QUALIFICATION[s.qualification] || s.qualification} · Heard via ${REFERRAL[s.referralSource] || s.referralSource}`));
    }
    if (!s.isOwner) {
      info.append(node('div', 'small text-body-secondary', s.pinCode ? `PIN Code ${s.pinCode}` : 'PIN Code not provided yet'));
    }
    const acts = node('div', 'd-flex gap-2');
    acts.append(button('View details', () => { current = s.id; showDetails(); }, 'outline-primary'),
      button('View access', () => { current = s.id; showStudent(); }));
    li.append(info, acts);
    return li;
  }

  // The list carries only the database-masked number. "Reveal number" fetches the student record, which the server
  // returns only to an owner and audits as a view (actor, time, student); nothing full is cached or kept in the list.
  // key: 'mobile' (the D63 profile answer) or 'phone' (the auth schema's number, D35/D57).
  // name: the visible label; it says "(masked)" only while the masked value is shown.
  function phoneReveal(s, key, name) {
    const who = s.fullName || s.name || s.email;
    const wrap = node('span', 'd-inline-flex align-items-center gap-2 flex-wrap');
    const lab = node('span', '', `${name} (masked):`);
    const num = node('span', 'font-monospace', s[key]);
    const reveal = button('Reveal number', async () => {
      reveal.disabled = true;
      reveal.textContent = 'Revealing…';
      try {
        const d = await ctx.api.studentDetail(s.id);
        if (!d[key]) throw new Error('No phone number is recorded for this student.');
        num.textContent = d[key];
        lab.textContent = `${name}:`;
        reveal.replaceWith(copyButton(d[key], who));
      } catch (err) {
        reveal.disabled = false;
        reveal.textContent = 'Reveal number';
        wrap.append(node('span', 'text-danger', err.message || 'Could not reveal this number.'));
      }
    }, 'link', 'sm');
    reveal.classList.add('p-0', 'align-baseline');
    reveal.setAttribute('aria-label', `Reveal the full mobile number of ${who}`);
    wrap.append(lab, num, reveal);
    return wrap;
  }

  // Read-only student record (D44). Missing values are said plainly; nothing is inferred.
  async function showDetails() {
    clear(detail);
    profile.hidden = false;
    clear(profile).append(node('p', 'text-body-secondary', 'Loading…'));
    openDialog();
    let d;
    try {
      d = await ctx.api.studentDetail(current);
    } catch (err) {
      clear(profile).append(node('div', 'alert alert-danger', err.message || 'Could not load this student.'));
      return;
    }
    const head = node('div', 'd-flex justify-content-between align-items-center gap-2 flex-wrap mb-2');
    head.append(node('h3', 'h5 mb-0 text-break', `Student details: ${d.name || d.email}`));
    const dl = node('dl', 'row mb-3');
    dl.dataset.studentDetails = '';
    const row = (label, value) => {
      const dd = node('dd', 'col-sm-8 col-lg-9 text-break');
      dd.dataset.field = label;
      dd.append(value);
      dl.append(node('dt', 'col-sm-4 col-lg-3 fw-normal text-body-secondary', label), dd);
    };
    const verified = (v) => (v ? badge('Verified', 'success') : badge('Not verified', 'secondary'));
    row('Full name', d.fullName || d.name || 'Not provided');
    row('Username', d.username || 'Not provided');
    row('E-mail', d.email);
    row('E-mail verification', verified(d.emailVerified));
    if (d.mobile) {
      const mobile = node('span', 'd-inline-flex align-items-center gap-2 flex-wrap');
      mobile.append(node('span', 'font-monospace', d.mobile), copyButton(d.mobile, d.fullName || d.name || d.email),
        node('span', 'small text-body-secondary', 'Not verified by SMS'));
      row('Mobile No.', mobile);
    } else row('Mobile No.', 'Not provided yet — the student has not supplied a mobile number in the profile form.');
    row('Qualification', QUALIFICATION[d.qualification] || d.qualification || 'Not provided yet');
    row('How did you hear about us?', REFERRAL[d.referralSource] || d.referralSource || 'Not provided yet');
    row('PIN Code', d.pinCode || 'Not provided yet');
    row('Profile completed', d.profileCompletedAt ? formatDate(d.profileCompletedAt) : 'Not completed yet');
    // Do not show a second 'Phone: Not recorded' row from the retired phone-auth
    // schema: it looks like the actual profile mobile is missing or encrypted.
    if (d.phoneRecorded && d.phone) {
      const phone = node('span', 'd-inline-flex align-items-center gap-2 flex-wrap');
      phone.append(node('span', 'font-monospace', d.phone), copyButton(d.phone, d.name || d.email));
      row('Legacy phone', phone);
      row('Legacy phone verification', typeof d.phoneVerified === 'boolean' ? verified(d.phoneVerified) : 'Not recorded');
    }
    row('Registered', formatDate(d.registeredAt));
    row('Last sign-in', d.lastSignInAt ? formatDate(d.lastSignInAt) : 'Not recorded');
    row('Account status', d.suspended ? `Suspended${d.suspendedUntil ? ` until ${formatDate(d.suspendedUntil)}` : ''}`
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
      button('Manage access', () => showStudent(), 'outline-primary'));
  }

  function table(title, headers, rows, empty, cells) {
    const box = node('div', 'mb-3');
    box.append(node('h3', 'h6', title));
    if (!rows.length) {
      box.append(node('p', 'small text-body-secondary mb-0', empty));
      return box;
    }
    const wrap = node('div', 'table-responsive');
    // On narrow screens the table scrolls sideways: a keyboard user must be able to reach and scroll it.
    wrap.tabIndex = 0;
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', title);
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
    profile.hidden = true;
    clear(profile);
    clear(detail).append(node('p', 'text-body-secondary', 'Loading…'));
    openDialog();
    let data;
    try {
      data = await ctx.api.studentAccess(current);
    } catch (err) {
      clear(detail).append(node('div', 'alert alert-danger', err.message || 'Could not load this student.'));
      return;
    }
    clear(detail).append(node('h3', 'h5', `Access for ${data.user.email}`));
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
    const scroll = node('div', 'table-responsive');   // scrolls sideways inside the dialog on narrow screens
    scroll.tabIndex = 0;
    scroll.setAttribute('role', 'region');
    scroll.setAttribute('aria-label', 'Course access');
    scroll.append(table);
    const mockBox = node('div', 'mt-4');
    detail.append(scroll, grantForm(data), mockBox);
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
