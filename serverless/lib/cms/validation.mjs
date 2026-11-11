// Ported unchanged from the supplied finance_psu_cms_starter/src/validation.mjs (2026-09-27).
/** Pure owner-CMS validations. These helpers do not authorize users or publish content. */
export class CmsError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = 'CmsError';
    this.code = code;
    this.status = status;
  }
}
export const PDF_MAX_BYTES = 15 * 1024 * 1024; // provisional small browser demo limit, not a final PDF size policy
export const ASSET_KINDS = Object.freeze(['MCQ_PDF', 'SUMMARY_PDF', 'MIND_MAP_PDF', 'PAPER_PDF', 'MODEL_PDF']);
export const STUDY_KINDS = Object.freeze(['MCQ_PDF', 'SUMMARY_PDF', 'MIND_MAP_PDF']);
export const ACCESS_POLICIES = Object.freeze(['private-preview', 'public', 'authenticated-free', 'entitled']);
export const LICENSE_KINDS = Object.freeze(['owned', 'written-permission', 'public-domain', 'compatible-license']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function uuid(value, field = 'id') {
  if (typeof value !== 'string' || !UUID.test(value)) throw new CmsError('INVALID_INPUT', 422, `Invalid ${field}`);
  return value;
}
export function textField(value, field, limit = 140, required = true) {
  if (typeof value !== 'string') {
    if (!required && (value === null || value === undefined)) return '';
    throw new CmsError('INVALID_INPUT', 422, `Invalid ${field}`);
  }
  const out = value.trim();
  if (out.length > limit || (required && out.length === 0)) throw new CmsError('INVALID_INPUT', 422, `Invalid ${field}`);
  return out;
}
export function checkName(payload, type) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new CmsError('INVALID_INPUT', 422, `Invalid ${type}`);
  return { title: textField(payload.title, 'title'), description: textField(payload.description, 'description', 1000, false) };
}
export function courseInput(payload) {
  const fields = checkName(payload, 'course');
  const offeringKind = payload.offeringKind ?? 'generic';
  if (!['generic', 'exam-specific'].includes(offeringKind)) throw new CmsError('INVALID_INPUT', 422, 'Invalid course kind');
  const examTag = textField(payload.examTag, 'examTag', 140, false);
  if (offeringKind === 'exam-specific' && !examTag) throw new CmsError('INVALID_INPUT', 422, 'Exam-specific course needs an exam name');
  return { ...fields, offeringKind, examTag, status: 'draft' };
}
export function chapterInput(payload) {
  const val = checkName(payload, 'chapter');
  return { ...val, subjectId: uuid(payload.subjectId, 'subjectId') };
}
export function assetInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new CmsError('INVALID_INPUT', 422, 'Invalid metadata');
  if (!ASSET_KINDS.includes(input.kind)) throw new CmsError('INVALID_KIND', 422, 'Unknown resource type');
  const out = {
    title: textField(input.title, 'title'),
    kind: input.kind,
    chapterId: null,
    subjectId: null,
    examTag: textField(input.examTag, 'examTag', 140, false),
    versionLabel: textField(input.versionLabel, 'versionLabel', 60, false),
    paper: null,
    // Restrictive default: upload never becomes public or entitled automatically.
    accessPolicy: 'private-preview',
  };
  if (STUDY_KINDS.includes(out.kind)) {
    out.chapterId = uuid(input.chapterId, 'chapterId');
  } else if (out.kind === 'MODEL_PDF') {
    if (input.subjectId) out.subjectId = uuid(input.subjectId, 'subjectId');
    if (!out.subjectId && !out.examTag) throw new CmsError('INVALID_INPUT', 422, 'Model set needs a subject or exam');
  } else if (out.kind === 'PAPER_PDF') {
    const p = input.paper;
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new CmsError('INVALID_INPUT', 422, 'Paper metadata required');
    const paperNumber = Number(p.paperNumber);
    if (!Number.isSafeInteger(paperNumber) || paperNumber < 1) throw new CmsError('INVALID_INPUT', 422, 'Invalid paper number');
    const year = p.year === null || p.year === undefined || p.year === '' ? null : Number(p.year);
    if (year !== null && (!Number.isInteger(year) || year < 1950 || year > 2100)) throw new CmsError('INVALID_INPUT', 422, 'Invalid exam year');
    out.paper = {
      paperNumber,
      company: textField(p.company, 'company', 140, false),
      roleOrExam: textField(p.roleOrExam, 'roleOrExam', 140, false),
      year,
    };
    if (!out.paper.company && !out.paper.roleOrExam) throw new CmsError('INVALID_INPUT', 422, 'Paper needs company or exam/role');
  }
  return out;
}
export function clearanceInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || input.attest !== true || input.editorialApproved !== true) {
    throw new CmsError('NOT_APPROVED', 422, 'Explicit rights attestation and editorial approval required');
  }
  if (!LICENSE_KINDS.includes(input.licenseKind)) throw new CmsError('NOT_APPROVED', 422, 'Explicit rights basis required');
  const evidence = textField(input.evidence, 'rights evidence', 500, true);
  if (evidence.length < 12) throw new CmsError('NOT_APPROVED', 422, 'Document the rights basis');
  const accessPolicy = input.accessPolicy;
  if (!ACCESS_POLICIES.includes(accessPolicy)) throw new CmsError('INVALID_INPUT', 422, 'Invalid access policy');
  return { licenseKind: input.licenseKind, evidence, editorialApproved: true, rightsStatus: 'cleared', accessPolicy };
}
export function assertPublishable(asset) {
  if (!asset || asset.state !== 'draft') throw new CmsError('NOT_DRAFT', 409, 'Only draft content can be published');
  if (asset.rightsStatus !== 'cleared' || asset.editorialApproved !== true || !asset.rightsEvidence) {
    throw new CmsError('NOT_APPROVED', 409, 'Rights and editorial approval are required');
  }
  if (!LAUNCH_POLICIES.includes(asset.accessPolicy)) {
    throw new CmsError('ACCESS_POLICY_PENDING', 409, 'A launch access policy must be approved');
  }
  if (!ASSET_KINDS.includes(asset.kind) || !asset.storageKey) {
    throw new CmsError('INVALID_ASSET', 409, 'Asset is incomplete');
  }
}
export async function assertPdf(file) {
  if (!file || typeof file !== 'object' || typeof file.slice !== 'function' || typeof file.stream !== 'function') {
    throw new CmsError('INVALID_PDF', 422, 'PDF attachment required');
  }
  if (typeof file.name !== 'string' || !file.name.toLowerCase().endsWith('.pdf')) throw new CmsError('INVALID_PDF', 422, 'PDF extension required');
  if (!['application/pdf', 'application/octet-stream', ''].includes(file.type)) throw new CmsError('INVALID_PDF', 422, 'PDF MIME type required');
  if (!Number.isSafeInteger(file.size) || file.size < 8 || file.size > PDF_MAX_BYTES) throw new CmsError('INVALID_PDF', 413, 'PDF is empty or exceeds the initial 15 MB limit');
  const header = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  const signature = [37, 80, 68, 70, 45]; // %PDF-
  if (header.length !== 5 || !signature.every((b, i) => header[i] === b)) throw new CmsError('INVALID_PDF', 422, 'PDF signature missing');
}
export function safePublicAsset(row) {
  // Never return private storage keys, rights evidence or internal owner identifiers.
  return {
    id: row.id, title: row.title, kind: row.kind,
    chapterId: row.chapterId ?? null,
    chapterTitle: row.chapterTitle ?? null,
    subjectId: row.subjectId ?? null,
    subjectTitle: row.subjectTitle ?? null,
    examTag: row.examTag ?? '',
    // 0008: who may open it (Public / Signed-in / Entitled) is public information, as is the description.
    accessPolicy: LAUNCH_POLICIES.includes(row.accessPolicy) ? row.accessPolicy : null,
    description: typeof row.description === 'string' ? row.description : '',
    paper: row.paper ? { paperNumber: row.paper.paperNumber, company: row.paper.company, roleOrExam: row.paper.roleOrExam,
                         year: row.paper.year, examDate: row.paper.examDate ?? null } : null,
  };
}

// ---------------------------------------------------------------------------
// 0008 owner CMS inputs (REQ-CMS-01..04, 07, 08; D25.2). The database re-checks every rule.
// ---------------------------------------------------------------------------
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const RESOURCE_KINDS = Object.freeze(['MCQ_PDF', 'STUDY_PDF', 'SUMMARY_PDF', 'MIND_MAP_PDF', 'PAPER_PDF', 'OTHER_PDF']);
const CHAPTER_KINDS = ['MCQ_PDF', 'STUDY_PDF', 'SUMMARY_PDF', 'MIND_MAP_PDF'];
export const LAUNCH_POLICIES = Object.freeze(['public', 'authenticated-free', 'entitled']);
const REORDER_KINDS = ['courses', 'course-subjects', 'chapters', 'resources'];
const bad = (message, code = 'INVALID_INPUT') => new CmsError(code, 422, message);
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

export function version(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw bad('Reload the page and try again (missing version)');
  return value;
}

function optionalInt(value, field, min, max) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(n) || n < min || n > max) throw bad(`Invalid ${field}`);
  return n;
}

function paperInput(p) {
  const src = p === null || p === undefined ? {} : p;
  if (!isObject(src)) throw bad('Invalid paper details');
  let examDate = null;
  if (src.examDate !== null && src.examDate !== undefined && src.examDate !== '') {
    const ok = typeof src.examDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(src.examDate);
    const d = ok ? new Date(`${src.examDate}T00:00:00Z`) : null;
    if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== src.examDate) throw bad('Invalid exam date');
    examDate = src.examDate;
  }
  return {
    paperNumber: optionalInt(src.paperNumber, 'paper number', 1, 1_000_000),
    company: textField(src.company, 'organisation', 140, false),
    roleOrExam: textField(src.roleOrExam, 'role or exam', 140, false),
    year: optionalInt(src.year, 'exam year', 1950, 2100),
    examDate,
  };
}

function launchPolicy(value, fallback) {
  const p = value === undefined ? fallback : value;
  if (!LAUNCH_POLICIES.includes(p)) throw bad('Choose who may open it: Public, Signed-in or Entitled');
  return p;
}

/** Metadata of a new resource upload. Uploading never publishes (D25.2: default draft + Entitled). */
export function resourceInput(raw) {
  if (!isObject(raw)) throw bad('Invalid metadata');
  if (!RESOURCE_KINDS.includes(raw.kind)) throw new CmsError('INVALID_KIND', 422, 'Unknown resource type');
  const out = {
    title: textField(raw.title, 'title'),
    kind: raw.kind,
    description: textField(raw.description, 'description', 2000, false),
    chapterId: raw.chapterId ? uuid(raw.chapterId, 'chapterId') : null,
    accessPolicy: launchPolicy(raw.accessPolicy, 'entitled'),
    paper: null,
  };
  if (CHAPTER_KINDS.includes(out.kind) && !out.chapterId) throw bad('Choose the chapter for this resource');
  if (out.kind === 'PAPER_PDF') {
    if (out.chapterId) throw bad('Previous papers are not filed under a chapter');
    out.paper = paperInput(raw.paper);
  }
  return out;
}

/** Partial metadata edit of an existing resource (any state but archived). */
export function resourceEdit(raw) {
  if (!isObject(raw)) throw bad('Invalid metadata');
  const fields = {};
  if ('title' in raw) fields.title = textField(raw.title, 'title');
  if ('description' in raw) fields.description = textField(raw.description, 'description', 2000, false);
  if ('accessPolicy' in raw) fields.accessPolicy = launchPolicy(raw.accessPolicy);
  if ('chapterId' in raw) fields.chapterId = raw.chapterId ? uuid(raw.chapterId, 'chapterId') : null;
  if ('paper' in raw) fields.paper = paperInput(raw.paper);
  return { version: version(raw.version), fields };
}

/** The owner's content-rights re-confirmation (replacement, restore, publish). */
export function rightsInput(raw) {
  if (!isObject(raw) || raw.attest !== true) throw new CmsError('ATTEST_REQUIRED', 422, 'Confirm that you hold the rights to publish this file');
  if (!LICENSE_KINDS.includes(raw.licenseKind)) throw new CmsError('NOT_APPROVED', 422, 'Choose the rights basis');
  const evidence = textField(raw.evidence, 'rights record', 500, true);
  if (evidence.length < 12) throw new CmsError('NOT_APPROVED', 422, 'Describe the rights record (at least 12 characters)');
  return { licenseKind: raw.licenseKind, evidence, attest: true };
}

export function courseEdit(raw) {
  if (!isObject(raw)) throw bad('Invalid course');
  const fields = {};
  if ('title' in raw) fields.title = textField(raw.title, 'title');
  if ('description' in raw) fields.description = textField(raw.description, 'description', 5000, false);
  if ('offeringKind' in raw) {
    if (!['generic', 'exam-specific'].includes(raw.offeringKind)) throw bad('Invalid course kind');
    fields.offeringKind = raw.offeringKind;
  }
  if ('examTag' in raw) fields.examTag = textField(raw.examTag, 'exam name', 140, false);
  return { version: version(raw.version), fields };
}

export function courseStatus(raw) {
  if (!isObject(raw) || !['draft', 'published', 'archived'].includes(raw.status)) throw new CmsError('INVALID_STATUS', 422, 'Invalid status');
  return { version: version(raw.version), status: raw.status };
}

/** Price plan: whole paise (₹1 … ₹1,00,000), validity in days (1 … 3650), on-sale flag. */
export function planInput(raw, partial = false) {
  if (!isObject(raw)) throw bad('Invalid price plan');
  const out = {};
  if (!partial || 'validityDays' in raw) {
    if (!Number.isSafeInteger(raw.validityDays) || raw.validityDays < 1 || raw.validityDays > 3650) throw bad('Validity must be 1–3650 days');
    out.validityDays = raw.validityDays;
  }
  if (!partial || 'pricePaise' in raw) {
    if (!Number.isSafeInteger(raw.pricePaise) || raw.pricePaise < 100 || raw.pricePaise > 10_000_000) {
      throw bad('Price must be ₹1 – ₹1,00,000 in whole paise');
    }
    out.pricePaise = raw.pricePaise;
  }
  if (!partial || 'onSale' in raw) {
    const v = raw.onSale ?? false;
    if (typeof v !== 'boolean') throw bad('Invalid sale status');
    out.onSale = v;
  }
  // D36-2: optional "original price" shown struck through; null = not configured. Must exceed the price.
  if ('originalPricePaise' in raw) {
    const o = raw.originalPricePaise ?? null;
    if (o !== null && (!Number.isSafeInteger(o) || o < 100 || o > 10_000_000)) throw bad('Original price must be ₹1 – ₹1,00,000 in whole paise');
    if (o !== null && 'pricePaise' in out && o <= out.pricePaise) throw bad('The original price must be higher than the price');
    out.originalPricePaise = o;
  }
  return out;
}

export function flag(raw, name) {
  if (!isObject(raw) || typeof raw[name] !== 'boolean') throw bad(`Invalid ${name}`);
  return raw[name];
}

export function nodeEdit(raw) {
  if (!isObject(raw)) throw bad('Invalid input');
  const out = {};
  if ('title' in raw) out.title = textField(raw.title, 'title');
  if ('description' in raw) out.description = textField(raw.description, 'description', 1000, false);
  return out;
}

export function reorderInput(raw) {
  if (!isObject(raw) || !REORDER_KINDS.includes(raw.kind)) throw bad('Invalid order');
  if (!Array.isArray(raw.ids) || raw.ids.length > 1000) throw bad('Invalid order');
  return {
    kind: raw.kind,
    parentId: raw.kind === 'courses' ? null : uuid(raw.parentId, 'parentId'),
    ids: raw.ids.map((id) => uuid(id, 'id')),
  };
}

export function studentQuery(q) {
  const s = typeof q === 'string' ? q.trim() : '';
  if (s.length < 2 || s.length > 254) throw new CmsError('QUERY_TOO_SHORT', 422, 'Type at least 2 characters of the e-mail or name');
  return s;
}

/** Owner student directory (D44): filter all | verified | today, optional search (2–254 chars), page offset. */
export function studentListInput(params) {
  const get = (k) => (params && typeof params.get === 'function' ? params.get(k) : null);
  const filter = get('filter') || 'all';
  if (!['all', 'verified', 'today', 'phone-verified'].includes(filter)) throw bad('Unknown student filter');
  const q = (get('q') || '').trim();
  if (q && (q.length < 2 || q.length > 254)) throw new CmsError('QUERY_TOO_SHORT', 422, 'Type at least 2 characters of the e-mail, name or phone');
  const raw = get('offset') || '0';
  if (!/^\d{1,6}$/.test(raw) || Number(raw) > 100000) throw bad('Invalid page offset');
  return { filter, q: q || null, offset: Number(raw) };
}

/** Owner access change: grant / adjust (expiry) / revoke, always with a reason. */
export function accessInput(raw, now = Date.now()) {
  if (!isObject(raw) || !['grant', 'adjust', 'revoke'].includes(raw.action)) throw bad('Invalid access action');
  const reason = typeof raw.reason === 'string' ? raw.reason.trim() : '';
  if (reason.length < 3 || reason.length > 500) throw new CmsError('REASON_REQUIRED', 422, 'Give a short reason (3–500 characters)');
  let expiresAt = null;
  if (raw.action !== 'revoke' && raw.expiresAt !== null && raw.expiresAt !== undefined && raw.expiresAt !== '') {
    const t = typeof raw.expiresAt === 'string' ? Date.parse(raw.expiresAt) : NaN;
    if (Number.isNaN(t) || t <= now) throw new CmsError('INVALID_EXPIRY', 422, 'The end date must be in the future');
    expiresAt = raw.expiresAt;
  }
  return { action: raw.action, courseId: uuid(raw.courseId, 'courseId'), expiresAt, reason };
}

// D62-6: owner account actions on a student (database re-checks the reason, the target and owner-only).
export function accountActionInput(raw) {
  if (!isObject(raw) || !['suspend', 'unsuspend', 'unlink-phone'].includes(raw.action)) throw bad('Invalid account action');
  const reason = typeof raw.reason === 'string' ? raw.reason.trim() : '';
  if (reason.length < 3 || reason.length > 500) throw new CmsError('REASON_REQUIRED', 422, 'Give a short reason (3–500 characters)');
  return { action: raw.action, reason };
}

// ---------------------------------------------------------------------------
// 0021 homepage hero + module cards (D48). The database re-checks every rule.
// ---------------------------------------------------------------------------
export const HOMEPAGE_SLOTS = Object.freeze(['hero', 'previous-papers', 'study-material', 'model-question-sets', 'mock-tests']);
const HOMEPAGE_FIELDS = ['version', 'title', 'subtitle', 'availability', 'imageAlt', 'image', 'heroText'];
const HERO_TEXT_PLACES = Object.freeze(['line1', 'line2', 'tag1', 'tag2', 'tag3', 'feature1', 'feature2', 'feature3', 'feature4']);

/** D51 (0022): the hero's words, only the fixed places. An empty place = the shipped wording; none left = null. */
function heroText(raw) {
  if (raw === null) return null;
  if (!isObject(raw) || Object.keys(raw).some((k) => !HERO_TEXT_PLACES.includes(k))) throw bad('Invalid banner text');
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== 'string' || v.trim().length > 40 || v.includes('\u0000')) throw bad('Each banner text must be at most 40 characters');
    if (v.trim()) out[k] = v.trim();
  }
  return Object.keys(out).length ? out : null;
}

function imageAlt(value) {
  const alt = typeof value === 'string' ? value.trim() : '';
  if (alt.length < 1 || alt.length > 250) throw bad('Describe the image for screen readers (1–250 characters)');
  return alt;
}

/** Text / availability edit or restore-default ({image: null}); a field sent as null or '' = the built-in default. */
export function homepageEdit(slot, raw) {
  if (!HOMEPAGE_SLOTS.includes(slot)) throw new CmsError('NOT_FOUND', 404, 'Not found');
  if (!isObject(raw) || Object.keys(raw).some((k) => !HOMEPAGE_FIELDS.includes(k))) throw bad('Invalid homepage change');
  const fields = {};
  const text = (k, limit, label) => {
    if (!(k in raw)) return;
    const v = raw[k] === null ? '' : raw[k];
    if (typeof v !== 'string' || v.trim().length > limit) throw bad(`${label} must be at most ${limit} characters`);
    fields[k] = v.trim() || null;
  };
  text('title', 60, 'The title');
  text('subtitle', 200, 'The short text');
  if ('availability' in raw) {
    if (raw.availability !== null && !['coming-soon', 'available'].includes(raw.availability)) throw bad('Choose Coming Soon or Available');
    fields.availability = raw.availability;
  }
  if ('imageAlt' in raw) fields.imageAlt = imageAlt(raw.imageAlt);
  if ('image' in raw) {
    if (raw.image !== null) throw bad('Upload a new image, or restore the default artwork');
    fields.image = null;
  }
  if ('heroText' in raw) {
    if (slot !== 'hero') throw bad('Only the banner has banner text');
    fields.heroText = heroText(raw.heroText);
  }
  if (slot === 'hero' && ['title', 'subtitle', 'availability'].some((k) => k in fields)) {
    throw bad('The banner has its own text fields; title, short text and status belong to the cards');
  }
  if (!Object.keys(fields).length) throw bad('Nothing to change');
  return { version: version(raw.version), fields };
}

/** Metadata of a homepage image upload: the slot's version and the new image's description. */
export function homepageImageInput(slot, raw) {
  if (!HOMEPAGE_SLOTS.includes(slot)) throw new CmsError('NOT_FOUND', 404, 'Not found');
  if (!isObject(raw)) throw bad('Invalid metadata');
  return { version: version(raw.version), imageAlt: imageAlt(raw.imageAlt) };
}

/** JPEG, PNG or WebP by content signature (never by name or declared type); at most 2 MB. */
export async function assertImage(file) {
  if (!file || typeof file !== 'object' || typeof file.slice !== 'function') throw new CmsError('INVALID_IMAGE', 422, 'Image attachment required');
  if (!Number.isSafeInteger(file.size) || file.size > IMAGE_MAX_BYTES) {
    throw new CmsError('INVALID_IMAGE', 413, 'Image must be a JPEG, PNG or WebP of at most 2 MB');
  }
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const is = (bytes, at = 0) => b.length >= at + bytes.length && bytes.every((x, i) => b[at + i] === x);
  if (is([0xff, 0xd8, 0xff])) return { contentType: 'image/jpeg', ext: 'jpg' };
  if (is([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { contentType: 'image/png', ext: 'png' };
  if (is([0x52, 0x49, 0x46, 0x46]) && is([0x57, 0x45, 0x42, 0x50], 8)) return { contentType: 'image/webp', ext: 'webp' };
  throw new CmsError('INVALID_IMAGE', 422, 'Image must be a JPEG, PNG or WebP');
}

export async function sha256Hex(file) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  return [...digest].map((x) => x.toString(16).padStart(2, '0')).join('');
}
