// Owner Analytics charts (REQ-ANALYTICS-01): tiny inline-SVG bar and line charts, no library (D38; no new
// technology). Built with DOM methods and textContent only; colours come from CSS classes (the CSP forbids inline
// styles). Every chart has an accessible label, and every chart is paired with a plain table in the tab, so the
// numbers stay usable without the graphics.
const SVG = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}, text) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = String(text);
  return n;
}

function figure(title, svg) {
  const f = document.createElement('figure');
  f.className = 'chart mb-2';
  const cap = document.createElement('figcaption');
  cap.className = 'small text-body-secondary';
  cap.textContent = title;
  f.append(svg, cap);
  return f;
}

/** Horizontal bars: rows = [{ label, value }]. */
export function barChart(title, rows) {
  const W = 480;
  const bar = 22;
  const gap = 8;
  const labelW = 170;
  const H = Math.max(1, rows.length) * (bar + gap) + gap;
  const max = Math.max(1, ...rows.map((r) => Number(r.value) || 0));
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img',
    'aria-label': `${title}: ${rows.map((r) => `${r.label} ${r.value}`).join(', ') || 'no data'}` });
  rows.forEach((r, i) => {
    const y = gap + i * (bar + gap);
    const w = Math.round(((Number(r.value) || 0) / max) * (W - labelW - 60));
    svg.append(svgEl('text', { x: 0, y: y + bar * 0.7, class: 'chart-label' }, String(r.label).slice(0, 28)),
      svgEl('rect', { x: labelW, y, width: Math.max(w, 1), height: bar, rx: 3, class: 'chart-bar' }),
      svgEl('text', { x: labelW + Math.max(w, 1) + 6, y: y + bar * 0.7, class: 'chart-value' }, r.value));
  });
  return figure(title, svg);
}

/** Lines over days: days = ['YYYY-MM-DD', ...], series = [{ name, values: [n, ...], cls }]. */
export function lineChart(title, days, series) {
  const W = 600;
  const H = 200;
  const pad = { l: 34, r: 10, t: 10, b: 28 };
  const max = Math.max(1, ...series.flatMap((s) => s.values.map((v) => Number(v) || 0)));
  const x = (i) => pad.l + (days.length <= 1 ? 0 : (i * (W - pad.l - pad.r)) / (days.length - 1));
  const y = (v) => H - pad.b - ((Number(v) || 0) / max) * (H - pad.t - pad.b);
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img',
    'aria-label': `${title}: ${series.map((s) => `${s.name} total ${s.values.reduce((a, b) => a + (Number(b) || 0), 0)}`).join('; ')}` });
  svg.append(svgEl('line', { x1: pad.l, y1: H - pad.b, x2: W - pad.r, y2: H - pad.b, class: 'chart-axis' }),
    svgEl('text', { x: 0, y: pad.t + 8, class: 'chart-label' }, max),
    svgEl('text', { x: 0, y: H - pad.b, class: 'chart-label' }, 0));
  if (days.length) {
    svg.append(svgEl('text', { x: pad.l, y: H - 8, class: 'chart-label' }, days[0].slice(5)),
      svgEl('text', { x: W - pad.r - 40, y: H - 8, class: 'chart-label' }, days[days.length - 1].slice(5)));
  }
  for (const s of series) {
    const pts = s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    svg.append(svgEl('polyline', { points: pts, class: `chart-line ${s.cls || ''}` }));
    if (days.length === 1) svg.append(svgEl('circle', { cx: x(0), cy: y(s.values[0]), r: 4, class: `chart-dot ${s.cls || ''}` }));
  }
  const f = figure(title, svg);
  const legend = document.createElement('p');
  legend.className = 'small mb-0 chart-legend';
  for (const s of series) {
    const k = document.createElement('span');
    k.className = 'me-3 chart-key';
    const sw = document.createElement('span');   // series colour on the swatch only; the name stays body text (4.5:1)
    sw.className = `chart-swatch ${s.cls || ''}`;
    sw.setAttribute('aria-hidden', 'true');
    k.append(sw, s.name);
    legend.append(k);
  }
  f.append(legend);
  return f;
}
