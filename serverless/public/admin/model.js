// Owner CMS page: pure helpers (no DOM), unit-tested in test/admin-model.test.js.
// They shape what the owner typed into the API payloads; the Worker and the database
// validate everything again, so these checks are for friendly messages only.

export const RESOURCE_TYPES = Object.freeze([
  { kind: 'STUDY_PDF', label: 'Study Material / Notes', chapter: true },
  { kind: 'SUMMARY_PDF', label: 'Summary', chapter: true },
  { kind: 'MIND_MAP_PDF', label: 'Mind Map', chapter: true },
  { kind: 'OTHER_PDF', label: 'Other PDF / document', chapter: false },
]);
export const LEGACY_TYPES = Object.freeze({ MCQ_PDF: 'MCQ PDF (older upload)', MODEL_PDF: 'Model questions (older upload)', PAPER_PDF: 'Previous Paper' });
export const ACCESS = Object.freeze([
  { value: 'entitled', label: 'Entitled — students with access to a course that contains it' },
  { value: 'authenticated-free', label: 'Signed-in — any signed-in student' },
  { value: 'public', label: 'Public — anyone, no sign-in needed' },
]);
export const ACCESS_SHORT = Object.freeze({ entitled: 'Entitled', 'authenticated-free': 'Signed-in', public: 'Public', 'private-preview': 'Private' });
export const LICENSES = Object.freeze([
  { value: 'owned', label: 'Our own original content' },
  { value: 'written-permission', label: 'Written permission received' },
  { value: 'public-domain', label: 'Public domain (verified)' },
  { value: 'compatible-license', label: 'Licence explicitly permits this use' },
]);

export function typeLabel(kind) {
  return RESOURCE_TYPES.find((t) => t.kind === kind)?.label || LEGACY_TYPES[kind] || kind;
}

export function needsChapter(kind) {
  return Boolean(RESOURCE_TYPES.find((t) => t.kind === kind)?.chapter);
}

/** "499" / "499.5" / "1,499.00" rupees → integer paise; null if not a valid amount. */
export function rupeesToPaise(text) {
  const s = String(text ?? '').replace(/[,\s₹]/g, '');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return null;
  const [whole, frac = ''] = s.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

/** 49950 → "₹499.50"; 50000 → "₹500" (Indian digit grouping). */
export function formatPaise(paise) {
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  const grouped = rupees.toLocaleString('en-IN');
  return `₹${grouped}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`;
}

/** 30 → "30 days", 90/180/365/730 → months/years in plain words. */
export function formatValidity(days) {
  const named = { 30: '1 month', 90: '3 months', 180: '6 months', 365: '1 year', 730: '2 years' };
  return named[days] || `${days} day${days === 1 ? '' : 's'}`;
}

const trimmed = (v) => (typeof v === 'string' ? v.trim() : '');
const optional = (v) => (trimmed(v) === '' ? null : trimmed(v));

/** Upload metadata for a chapter resource or a course-level document. */
export function resourceMeta(values) {
  const meta = {
    title: trimmed(values.title),
    kind: values.kind,
    description: trimmed(values.description),
    accessPolicy: values.accessPolicy || 'entitled',
  };
  if (optional(values.chapterId)) meta.chapterId = values.chapterId;
  return meta;
}

/** Previous paper: the name is the only required field (D29: nothing is invented). */
export function paperMeta(values) {
  const num = optional(values.paperNumber);
  const year = optional(values.year);
  return {
    title: trimmed(values.title),
    kind: 'PAPER_PDF',
    description: trimmed(values.description),
    accessPolicy: values.accessPolicy || 'entitled',
    paper: {
      paperNumber: num === null ? null : Number(num),
      company: trimmed(values.company),
      roleOrExam: trimmed(values.roleOrExam),
      year: year === null ? null : Number(year),
      examDate: optional(values.examDate),
    },
  };
}

/** Rights confirmation shared by publish / replace / restore. */
export function rightsPayload(values) {
  return {
    licenseKind: values.licenseKind,
    evidence: trimmed(values.evidence),
    attest: values.attest === true || values.attest === 'on',
  };
}

/** A date input (YYYY-MM-DD, local end of day) → ISO instant, or null for "no end date". */
export function endOfDayIso(dateText, tzOffsetMinutes = new Date().getTimezoneOffset()) {
  const s = trimmed(dateText);
  if (!s) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const utc = Date.parse(`${s}T23:59:59Z`);
  if (Number.isNaN(utc)) return undefined;
  return new Date(utc + tzOffsetMinutes * 60_000).toISOString();
}

/** Move an id one step up (-1) or down (+1); returns a new array (unchanged at the ends). */
export function moved(ids, id, step) {
  const i = ids.indexOf(id);
  const j = i + step;
  if (i < 0 || j < 0 || j >= ids.length) return ids.slice();
  const out = ids.slice();
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** Quick pre-checks before a large upload (the server decides by content). */
export function fileProblem(file, kind) {
  if (!file || !file.size) return 'Choose a file first.';
  if (kind === 'pdf') {
    if (!/\.pdf$/i.test(file.name || '')) return 'Choose a PDF file (.pdf).';
    if (file.size > 15 * 1024 * 1024) return 'The PDF is larger than 15 MB.';
  } else {
    if (!/\.(jpe?g|png|webp)$/i.test(file.name || '')) return 'Choose a JPEG, PNG or WebP image.';
    if (file.size > 2 * 1024 * 1024) return 'The image is larger than 2 MB.';
  }
  return null;
}

export function stateBadge(state) {
  return { draft: ['Unpublished', 'secondary'], published: ['Published', 'success'], archived: ['Archived', 'dark'] }[state]
    || [state, 'secondary'];
}
