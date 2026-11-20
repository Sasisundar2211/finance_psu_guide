// Owner page — Analytics tab (REQ-ANALYTICS-01, DECISIONS.md D38). One server-side aggregate call per range
// (GET /api/admin/analytics, owner-only, bounded to 366 days): the browser never receives raw events. Metrics from
// records the platform already keeps (registrations, mocks, orders, access, catalogue, reviews, feedback) always
// show; event-based metrics show "—" with the activation notice until collection is switched on (D38-3). Nothing
// is estimated or invented: an empty set is "No data yet"; demographic buckets under 5 people are suppressed by the
// database (D38-10). Every chart has a table next to it.
import { ANALYTICS_LABELS as L, AWAITING_COLLECTION, analyticsCustom, analyticsPreset, formatPaise } from '../model.js';
import { badge, button, clear, formatDate, node } from './common.js';
import { barChart, lineChart } from './charts.js';

const PRESETS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7', '7 days'], ['30', '30 days']];
const label = (map, k) => (map && map[k]) || k;

function table(head, rows, empty = 'No data yet') {
  if (!rows.length) return node('p', 'text-body-secondary small mb-0', empty);
  const wrap = node('div', 'table-responsive');
  const t = node('table', 'table table-sm align-middle mb-0');
  const tr = node('tr');
  for (const h of head) tr.append(node('th', '', h));
  const thead = node('thead');
  thead.append(tr);
  const tbody = node('tbody');
  for (const r of rows) {
    const row = node('tr');
    for (const c of r) {
      const td = node('td');
      if (c instanceof Node) td.append(c); else td.textContent = c === null || c === undefined ? '—' : String(c);
      row.append(td);
    }
    tbody.append(row);
  }
  t.append(thead, tbody);
  wrap.append(t);
  return wrap;
}

function section(title, ...children) {
  const s = node('section', 'panel analytics-section');
  s.dataset.section = title;
  s.append(node('h2', 'h5', title), ...children.filter(Boolean));
  return s;
}

function kpi(title, value, note, open) {
  const col = node('div', 'col-6 col-md-4 col-xl-3');
  const card = node('div', 'kpi-card h-100');
  card.dataset.kpi = title;
  card.append(node('div', 'small text-body-secondary', title), node('div', 'fs-3 fw-semibold kpi-value', value));
  if (note) card.append(node('div', 'small text-body-secondary', note));
  if (open) card.append(button('View students', open, 'link', 'sm'));   // D44: the same set, listed in Students
  col.append(card);
  return col;
}

function buckets(title, data, map) {
  const box = node('div', 'col-md-4');
  box.dataset.demographic = title;
  box.append(node('h3', 'h6', title));
  const b = (data && data.buckets) || [];
  if (!b.length) {
    box.append(node('p', 'text-body-secondary small mb-0',
      data && data.suppressedBuckets ? 'Too few answers to show (groups under 5 are hidden).' : 'No data yet'));
    return box;
  }
  const rows = b.map((x) => ({ label: label(map, x.k), value: x.n }));
  box.append(barChart(title, rows), table(['Answer', 'People'], rows.map((r) => [r.label, r.value])));
  const notes = [];
  if (data.answered) notes.push(`${data.answered} answered`);
  if (data.suppressedBuckets) notes.push(`${data.suppressedBuckets} small group(s) hidden`);
  if (notes.length) box.append(node('p', 'small text-body-secondary mb-0 mt-1', notes.join(' · ')));
  return box;
}

// D68: one owner-only aggregate snapshot powers both downloads. No raw visitor events, student identities,
// review text or feedback messages are included. Suppressed demographic buckets stay suppressed.
export function exportRows(d, range) {
  const rows = [['Finance PSU Guide — Analytics report', '', ''], ['From', range.from, ''], ['To', range.to, ''],
    ['Generated (IST)', new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }), ''],
    ['Collection status', d.collectionEnabled ? 'Enabled' : 'Not enabled — event-based metrics unavailable', ''],
    ['Section', 'Metric', 'Value']];
  const add = (section, label_, value) => rows.push([section, label_, value == null ? '—' : String(value)]);
  const ev = (v) => d.collectionEnabled || d.collection?.hasEvents ? v : 'Not collected';
  // A missing section exports as "—", never as an invented figure.
  const k = d.kpis || {}, t = d.traffic || {}, u = d.users || {}, l = d.learning || {}, p = d.payments || {};
  const c = { topCourses: [], topResources: [], ...d.content, catalogue: d.content?.catalogue || {} };
  const reviews = d.reviews || {}, feedback = d.feedback || {}, demo = d.demographics || {};
  [
    ['Visitors today', ev(k.visitorsToday)], ['Visitors last 7 days', ev(k.visitors7)],
    ['Visitors last 30 days', ev(k.visitors30)], ['Active registered users today', ev(k.activeToday)],
    ['New registrations today', k.registrationsToday], ['Total verified students', k.verifiedStudents],
    ['Returning visitors (%)', ev(t.returningPct)], ['Course views', ev(c.courseViews)],
    ['Study-resource opens', ev(c.resourceOpens)], ['Practice starts', ev(l.practiceStarts)],
    ['Mock starts', l.mockStarts], ['Mock completions', l.mockCompletions],
    ['Reviews received', reviews.received], ['Feedback received', feedback.received],
  ].forEach(([name, value]) => add('Overview', name, value));
  [['Page views', ev(t.pageViews)], ['Unique sessions', ev(t.uniqueSessions)],
    ['Returning visitors (%)', ev(t.returningPct)]].forEach(([name, value]) => add('Traffic', name, value));
  for (const day of d.series || []) {
    for (const [name, value] of [['Registrations', day.registrations], ['Mock starts', day.mockStarts],
      ['Mock completions', day.mockCompletions], ['Page views', ev(day.pageViews)],
      ['Active registered users', ev(day.activeUsers)]]) add('Daily: ' + day.day, name, value);
  }
  [['Registrations in range', u.registrations], ['Verified accounts', u.verified],
    ['Unverified accounts', u.unverified], ['Daily active users', ev(u.dau)],
    ['Weekly active users', ev(u.wau)], ['Monthly active users', ev(u.mau)],
    ['Students with course access', u.withCourseAccess], ['Students with mock activity', u.withMockActivity]]
    .forEach(([name, value]) => add('Users', name, value));
  [['Course views', ev(c.courseViews)], ['Study-resource opens', ev(c.resourceOpens)],
    ['Blog views', ev(c.blogViews)], ['Published courses', c.catalogue.publishedCourses],
    ['Chapters', c.catalogue.chapters], ['Published resources', c.catalogue.publishedResources],
    ['Published mock tests', c.catalogue.publishedMocks], ['Published practice questions', c.catalogue.publishedPractice],
    ['Published blog posts', c.catalogue.publishedPosts]].forEach(([name, value]) => add('Content', name, value));
  for (const x of c.topCourses) add('Top courses', x.title, x.views);
  for (const x of c.topResources) add('Top study resources', x.title, x.opens);
  [['Mock starts', l.mockStarts], ['Mock completions', l.mockCompletions],
    ['Practice starts', ev(l.practiceStarts)]].forEach(([name, value]) => add('Learning', name, value));
  [['Checkout starts', p.checkoutStarts], ['Verified orders', p.verifiedOrders],
    ['Verified revenue (INR)', p.revenuePaise == null ? null : formatPaise(p.revenuePaise)]].forEach(([name, value]) => add('Payments', name, value));
  [['Reviews received', reviews.received], ['Reviews total', reviews.total],
    ['Reviews pending moderation', reviews.pending], ['Feedback received', feedback.received],
    ['Feedback total', feedback.total], ['Feedback unresolved', feedback.unresolved]]
    .forEach(([name, value]) => add('Reviews and feedback', name, value));
  for (const [name, data = {}, map] of [['Age bracket', demo.age, L.age],
    ['Employment status', demo.employment, L.employment],
    ['Preparing for', demo.examInterest, null]]) {
    if (!data.buckets?.length) add(name, 'No publishable groups', data.suppressedBuckets ? 'Groups under 5 hidden' : 'No data yet');
    for (const b of data.buckets || []) add(name, label(map, b.k), b.n);
    if (data.suppressedBuckets) add(name, 'Suppressed groups (no values exported)', data.suppressedBuckets);
  }
  return rows;
}

// RFC 4180 quoting + spreadsheet formula-injection protection for untrusted course/category labels.
export function csvCell(v) {
  let s = String(v ?? '');
  if (/^[\t\r\n ]*[=+@-]|^[\t\r]/.test(s)) s = "'" + s;   // OWASP CSV injection: = + - @ TAB CR
  return '"' + s.replace(/"/g, '""') + '"';
}
// UTF-8 BOM (Excel reads the ₹ and — correctly), CRLF rows.
export function reportCsv(rows) {
  return '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
function downloadReportCsv(rows, filename) {
  const content = reportCsv(rows);
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// The PDF action opens the browser's print dialog. Select "Save as PDF"; no external PDF/CDN or
// client-side event tracker is required. The printable table contains the same aggregates as CSV.
function printReport(rows) {
  const old = document.getElementById('analytics-print-report');
  old?.remove();
  const print = node('div');
  print.id = 'analytics-print-report';
  print.setAttribute('aria-label', 'Printable analytics report');
  print.append(node('h1', '', 'Finance PSU Guide — Analytics report'));
  const t = node('table', 'table table-sm');
  const head = rows.findIndex((r) => r[0] === 'Section');
  const thead = node('thead');
  const htr = node('tr');
  for (const h of rows[head]) htr.append(node('th', '', h));   // repeats on every printed A4 page
  thead.append(htr);
  // Report details (dates, generated time, collection status) above the table; metrics in the table.
  for (const [k, v] of rows.slice(1, head)) print.append(node('p', 'report-meta', `${k}: ${v}`));
  const tbody = node('tbody');
  for (const row of rows.slice(head + 1)) {
    const tr = node('tr');
    for (const value of row) tr.append(node('td', '', value));
    tbody.append(tr);
  }
  t.append(thead, tbody);
  print.append(t);
  document.body.append(print);
  // Removed after printing, so a later Ctrl+P on the admin page never prints a stale report.
  window.addEventListener('afterprint', () => print.remove(), { once: true });
  window.print();
}

export async function render(ctx, view) {
  // D44: a tile opens the Students tab filtered to exactly the accounts it counts (same server definition).
  const openStudents = (filter) => { ctx.studentFilter = filter; location.hash = 'students'; };
  const filters = node('div', 'panel analytics-filters');
  const out = node('div');
  view.append(filters, out);
  let current = analyticsPreset('today');
  let active = 'today';
  let latest = null;
  let requestId = 0;

  const presetBar = node('div', 'd-flex flex-wrap gap-2 align-items-end');
  const from = node('input', 'form-control form-control-sm');
  from.type = 'date';
  from.name = 'from';
  from.setAttribute('aria-label', 'From');
  const to = node('input', 'form-control form-control-sm');
  to.type = 'date';
  to.name = 'to';
  to.setAttribute('aria-label', 'To');
  const note = node('p', 'small text-body-secondary mb-0 mt-2');
  note.setAttribute('role', 'status');
  const choose = (key, range) => {
    active = key;
    current = range;
    for (const b of presetBar.querySelectorAll('[data-preset]')) {
      b.className = `btn btn-sm ${b.dataset.preset === key ? 'btn-primary' : 'btn-outline-primary'}`;
    }
    load();
  };
  for (const [key, text] of PRESETS) {
    const b = node('button', 'btn btn-sm btn-outline-primary', text);
    b.type = 'button';
    b.dataset.preset = key;
    b.addEventListener('click', () => choose(key, analyticsPreset(key)));
    presetBar.append(b);
  }
  const apply = button('Apply custom range', () => {
    const r = analyticsCustom(from.value, to.value);
    if (r.error) { note.textContent = r.error; return; }
    choose('custom', r);
  });
  const custom = node('div', 'd-flex flex-wrap gap-1 align-items-center');
  custom.append(node('span', 'small', 'Custom:'), from, node('span', 'small', 'to'), to, apply);
  presetBar.append(custom);
  const downloadCsv = button('Download CSV', () => {
    if (!latest) return;
    downloadReportCsv(exportRows(latest, current), `finance-psu-analytics-${current.from}-to-${current.to}.csv`);
  }, 'outline-primary');
  const savePdf = button('Save as PDF', () => {
    if (!latest) return;
    printReport(exportRows(latest, current));
  }, 'outline-primary');
  const exportsBar = node('div', 'd-flex flex-wrap gap-2 align-items-center mt-3');
  exportsBar.append(downloadCsv, savePdf,
    node('span', 'small text-body-secondary', 'PDF: choose Save as PDF in the print dialog. Exports contain aggregated figures only.'));
  filters.append(node('h2', 'h5', 'Analytics'), presetBar, exportsBar, note);

  async function load() {
    const id = ++requestId;
    latest = null;
    downloadCsv.disabled = savePdf.disabled = true;
    clear(out).append(node('p', 'text-body-secondary', 'Loading analytics…'));
    note.textContent = `${current.from} – ${current.to}`;
    let d;
    try {
      d = await ctx.api.analytics(current.from, current.to);
    } catch (err) {
      if (id !== requestId) return;   // a newer range is already loading
      clear(out).append(node('div', 'alert alert-danger', err.message || 'Could not load analytics.'));
      return;
    }
    if (id !== requestId) return;
    latest = d;
    downloadCsv.disabled = savePdf.disabled = false;
    draw(d);
  }

  function moderation(kind, item, statuses) {
    const bar = node('div', 'd-flex gap-1 flex-wrap');
    for (const [status, text, variant] of statuses) {
      if (item.status === status) continue;
      const b = button(text, () => ctx.submit(b, `${kind}-${item.id}`, async () => {
        if (kind === 'review') await ctx.api.setReviewStatus(item.id, item.version, status);
        else await ctx.api.setFeedbackStatus(item.id, item.version, status);
        await load();
        return `${kind === 'review' ? 'Review' : 'Feedback'} marked ${text.toLowerCase()}.`;
      }), variant);
      b.dataset.action = status;
      bar.append(b);
    }
    return bar;
  }

  function draw(d) {
    clear(out);
    const live = d.collectionEnabled === true;
    const has = d.collection && d.collection.hasEvents;
    const ev = (v) => (live || has ? v : '—');
    if (!live) {
      const a = node('div', 'alert alert-warning');
      a.dataset.collection = 'off';
      a.append(node('strong', '', AWAITING_COLLECTION), node('div', 'small mt-1',
        'Visitor, page-view, content-view, practice and active-user figures appear once the approved privacy wording and the opt-in banner are live and collection is switched on. Figures from existing records are shown below.'));
      out.append(a);
    } else if (!has) {
      out.append(node('div', 'alert alert-info', 'Collection is on. No opted-in visits have been recorded yet.'));
    }
    const k = d.kpis;
    const tr = d.traffic;
    const u = d.users;
    const c = d.content;
    const lg = d.learning;
    const grid = node('div', 'row g-2');
    grid.append(
      kpi('Visitors today', ev(k.visitorsToday)), kpi('Visitors last 7 days', ev(k.visitors7)),
      kpi('Visitors last 30 days', ev(k.visitors30)), kpi('Active registered users today', ev(k.activeToday)),
      kpi('New registrations today', k.registrationsToday, null, () => openStudents('today')),
      kpi('Total verified students', k.verifiedStudents, null, () => openStudents('verified')),
      kpi('Returning visitors', ev(tr.returningPct === null ? '—' : `${tr.returningPct}%`), 'in the selected range'),
      kpi('Course views', ev(c.courseViews)), kpi('Study-resource opens', ev(c.resourceOpens)),
      kpi('Practice starts', ev(lg.practiceStarts)), kpi('Mock starts', lg.mockStarts), kpi('Mock completions', lg.mockCompletions),
      kpi('Reviews received', d.reviews.received), kpi('Feedback received', d.feedback.received));
    out.append(section('Overview', grid));

    const days = d.series.map((s) => s.day);
    out.append(section('Traffic',
      live || has ? lineChart('Visitors and active users per day', days, [
        { name: 'Unique sessions', values: d.series.map((s) => s.sessions), cls: 'series-a' },
        { name: 'Page views', values: d.series.map((s) => s.pageViews), cls: 'series-b' },
        { name: 'Active registered users', values: d.series.map((s) => s.activeUsers), cls: 'series-c' }])
        : node('p', 'text-body-secondary small', AWAITING_COLLECTION),
      table(['Measure', 'Value'], [['Page views', ev(tr.pageViews)], ['Unique sessions', ev(tr.uniqueSessions)],
        ['Returning visitors', ev(tr.returningPct === null ? '—' : `${tr.returningPct}%`)]]),
      node('h3', 'h6 mt-3', 'Top pages'), table(['Page', 'Views'], tr.topPages.map((p) => [p.path, p.views])),
      node('h3', 'h6 mt-3', 'Device class'), tr.devices.length ? barChart('Page views by device', tr.devices.map((x) => ({ label: label(L.device, x.k), value: x.n }))) : null,
      table(['Device', 'Page views'], tr.devices.map((x) => [label(L.device, x.k), x.n])),
      node('h3', 'h6 mt-3', 'Referrer category'),
      table(['Source', 'Page views'], tr.referrers.map((x) => [label(L.referrer, x.k), x.n]))));

    out.append(section('Users',
      lineChart('New registrations per day', days, [{ name: 'Registrations', values: d.series.map((s) => s.registrations), cls: 'series-a' }]),
      table(['Measure', 'Value'], [
        ['Registrations in range', u.registrations], ['Verified accounts', u.verified], ['Unverified accounts', u.unverified],
        ['Daily active users (today)', ev(u.dau)], ['Weekly active users', ev(u.wau)], ['Monthly active users', ev(u.mau)],
        ['Students with course access', u.withCourseAccess], ['Students with mock activity (range)', u.withMockActivity]])));

    out.append(section('Content',
      table(['Measure', 'Value'], [['Course views', ev(c.courseViews)], ['Study-resource opens', ev(c.resourceOpens)], ['Blog views', ev(c.blogViews)]]),
      node('h3', 'h6 mt-3', 'Top courses'),
      c.topCourses.length ? barChart('Course views', c.topCourses.map((x) => ({ label: x.title, value: x.views }))) : null,
      table(['Course', 'Views'], c.topCourses.map((x) => [x.title, x.views])),
      node('h3', 'h6 mt-3', 'Top study resources'), table(['Resource', 'Opens'], c.topResources.map((x) => [x.title, x.opens])),
      node('h3', 'h6 mt-3', 'Top practice topics'), table(['Chapter', 'Practice starts'], c.topChapters.map((x) => [x.title, x.starts])),
      node('h3', 'h6 mt-3', 'Catalogue'),
      table(['Item', 'Count'], [['Published courses', c.catalogue.publishedCourses], ['Chapters', c.catalogue.chapters],
        ['Published resources', c.catalogue.publishedResources], ['Draft resources', c.catalogue.draftResources],
        ['Published mock tests', c.catalogue.publishedMocks], ['Published practice questions', c.catalogue.publishedPractice],
        ['Published blog posts', c.catalogue.publishedPosts]])));

    out.append(section('Practice and mock tests',
      lineChart('Mock tests per day', days, [
        { name: 'Started', values: d.series.map((s) => s.mockStarts), cls: 'series-a' },
        { name: 'Completed', values: d.series.map((s) => s.mockCompletions), cls: 'series-b' }]),
      table(['Measure', 'Value'], [['Mock starts', lg.mockStarts], ['Mock completions', lg.mockCompletions], ['Practice starts', ev(lg.practiceStarts)]])));

    const p = d.payments;
    out.append(section('Payments', table(['Measure', 'Value'], [['Checkout starts', p.checkoutStarts], ['Verified orders', p.verifiedOrders],
      ...(p.revenuePaise ? [['Verified revenue', formatPaise(p.revenuePaise)]] : [])])));

    const r = d.reviews;
    out.append(section('Reviews',
      table(['Measure', 'Value'], [['Received (range)', r.received], ['All reviews', r.total],
        ['Average rating (published)', r.averagePublished === null ? 'No data yet' : r.averagePublished], ['Waiting for moderation', r.pending]]),
      r.total ? barChart('Rating distribution', r.distribution.map((x) => ({ label: `${x.rating} ★`, value: x.n }))) : null,
      node('h3', 'h6 mt-3', 'Moderation queue'),
      table(['Course', 'Rating', 'Review', 'Received', ''], r.queue.map((x) => [x.course, `${x.rating} ★`, x.body || '—', formatDate(x.createdAt),
        moderation('review', x, [['published', 'Publish', 'outline-success'], ['rejected', 'Reject', 'outline-danger']])]), 'Nothing waiting'),
      node('h3', 'h6 mt-3', 'Recently moderated'),
      table(['Course', 'Rating', 'Review', 'Status', ''], r.recent.map((x) => [x.course, `${x.rating} ★`, x.body || '—',
        badge(x.status, x.status === 'published' ? 'success' : 'secondary'),
        moderation('review', x, [['published', 'Publish', 'outline-success'], ['rejected', 'Reject', 'outline-danger']])])),
      node('h3', 'h6 mt-3', 'By course'), table(['Course', 'Published reviews', 'Average'], r.byCourse.map((x) => [x.course, x.count, x.average]))));

    const f = d.feedback;
    out.append(section('Feedback',
      table(['Measure', 'Value'], [['Received (range)', f.received], ['All feedback', f.total], ['Unresolved', f.unresolved]]),
      f.categories.length ? barChart('Feedback by topic (range)', f.categories.map((x) => ({ label: label(L.feedback, x.k), value: x.n }))) : null,
      table(['Topic', 'Messages'], f.categories.map((x) => [label(L.feedback, x.k), x.n])),
      node('h3', 'h6 mt-3', 'Recent feedback'),
      table(['Topic', 'Message', 'Received', 'Status', ''], f.recent.map((x) => [label(L.feedback, x.category), x.message, formatDate(x.createdAt),
        badge(x.status, x.status === 'RESOLVED' ? 'success' : x.status === 'REVIEWED' ? 'info' : 'warning'),
        moderation('feedback', x, [['REVIEWED', 'Reviewed', 'outline-primary'], ['RESOLVED', 'Resolved', 'outline-success']])]))));

    const dm = d.demographics;
    const row = node('div', 'row g-3');
    row.append(buckets('Age bracket', dm.age, L.age), buckets('Employment status', dm.employment, L.employment),
      buckets('Preparing for', dm.examInterest, null));
    out.append(section('Demographics (optional, self-reported)', row,
      node('p', 'small text-body-secondary mb-0 mt-2', 'Only totals are shown; any answer given by fewer than 5 people is hidden.')));
  }

  for (const b of presetBar.querySelectorAll('[data-preset]')) {
    b.className = `btn btn-sm ${b.dataset.preset === active ? 'btn-primary' : 'btn-outline-primary'}`;
  }
  await load();
}
