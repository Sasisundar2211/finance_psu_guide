// Server-side input checks for practice MCQs, mock tests and the blog (migration 0009;
// REQ-CMS-05/06/07/08, D25.2 item 4). The database re-checks every rule; these give the owner a
// precise 422 before a query and keep malformed JSON away from the SQL functions.
import { CmsError, uuid } from './validation.mjs';

const bad = (message, code = 'INVALID_INPUT') => new CmsError(code, 422, message);
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function text(v, field, min, max) {
  if (typeof v !== 'string') throw bad(`Invalid ${field}`);
  const out = v.trim();
  if (out.length < min || out.length > max) throw bad(`Invalid ${field}`);
  return out;
}

/** Optional text (D36-2): null / '' / whitespace = not configured (null); otherwise trimmed, 1..max. */
function optionalText(v, field, max) {
  if (v == null) return null;
  if (typeof v !== 'string') throw bad(`Invalid ${field}`);
  const out = v.trim();
  if (out === '') return null;
  if (out.length > max) throw bad(`${field} is too long (max ${max})`);
  return out;
}

export function versionOf(raw) {
  const v = raw?.version;
  if (!Number.isSafeInteger(v) || v < 1) throw bad('Invalid version');
  return v;
}

/** A multiple-choice question. kind 'practice' needs a 3+ char stem and an explanation. */
export function mcqInput(raw, { kind, partial = false } = {}) {
  if (!isObject(raw)) throw bad('Invalid question');
  const out = {};
  const has = (k) => !partial || k in raw;
  if (kind === 'practice' && !partial) out.chapterId = uuid(raw.chapterId, 'chapterId');
  if (has('stem')) out.stem = text(raw.stem, 'question', kind === 'practice' ? 3 : 1, kind === 'practice' ? 2000 : 4000);
  if (has('options')) {
    if (!Array.isArray(raw.options) || raw.options.length < 2 || raw.options.length > 6) throw bad('Give 2 to 6 options');
    out.options = raw.options.map((o) => text(o, 'option', 1, 500));
  }
  if (has('correctIndex')) {
    const n = out.options ? out.options.length : 6;
    if (!Number.isSafeInteger(raw.correctIndex) || raw.correctIndex < 0 || raw.correctIndex >= n) throw bad('Mark the correct option');
    out.correctIndex = raw.correctIndex;
  }
  if (has('explanation')) {
    if (kind === 'practice') out.explanation = text(raw.explanation, 'explanation', 1, 4000);
    else out.explanation = raw.explanation == null ? '' : text(raw.explanation, 'explanation', 0, 4000);
  }
  if (partial && Object.keys(out).length === 0) throw bad('Nothing to change');
  return out;
}

export const PRACTICE_STATES = ['draft', 'published', 'archived'];
export const MOCK_STATUSES = ['draft', 'published', 'archived'];
export const BLOG_STATUSES = ['draft', 'published'];
const RESULT = ['on_submit', 'after_close', 'owner_release'];
const SOLUTION = ['never', ...RESULT];

export function stateInput(raw, allowed, field = 'status') {
  if (!isObject(raw) || !allowed.includes(raw[field])) throw bad(`Invalid ${field}`);
  return { version: versionOf(raw), value: raw[field] };
}

const marks = (v, field, min, max) => {
  // At most 2 decimals (numeric(6,2)); compare with a tolerance: 0.1 * 100 is 10.000000000000002.
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || Math.abs(Math.round(v * 100) - v * 100) > 1e-6) {
    throw bad(`Invalid ${field}`);
  }
  return v;
};

/** Mock-test rules (D25.2 item 4); every value is per test. */
export function mockInput(raw, partial = false) {
  if (!isObject(raw)) throw bad('Invalid mock test');
  const out = {};
  const has = (k) => !partial || k in raw;
  if (has('title')) out.title = text(raw.title, 'title', 1, 140);
  if (has('description')) out.description = raw.description == null ? '' : text(raw.description, 'description', 0, 5000);
  if (has('classification')) {
    if (!['subject-wise', 'exam-wise'].includes(raw.classification)) throw bad('Invalid classification');
    out.classification = raw.classification;
  }
  if (has('durationMinutes')) {
    if (!Number.isSafeInteger(raw.durationMinutes) || raw.durationMinutes < 1 || raw.durationMinutes > 600) throw bad('Duration: 1–600 minutes');
    out.durationMinutes = raw.durationMinutes;
  }
  if (has('marksCorrect')) {
    out.marksCorrect = marks(raw.marksCorrect, 'marks for a correct answer', 0.01, 100);
  }
  if (has('negativeMarks')) out.negativeMarks = marks(raw.negativeMarks, 'negative marks', 0, 100);
  if (has('unansweredMarks')) out.unansweredMarks = marks(raw.unansweredMarks ?? 0, 'unanswered marks', -100, 100);
  if (has('maxAttempts')) {
    const a = raw.maxAttempts ?? null;
    if (a !== null && (!Number.isSafeInteger(a) || a < 1 || a > 100)) throw bad('Attempts: 1–100 or unlimited');
    out.maxAttempts = a;
  }
  if (has('resultVisibility')) {
    if (!RESULT.includes(raw.resultVisibility)) throw bad('Invalid result visibility');
    out.resultVisibility = raw.resultVisibility;
  }
  if (has('solutionVisibility')) {
    if (!SOLUTION.includes(raw.solutionVisibility)) throw bad('Invalid solution visibility');
    out.solutionVisibility = raw.solutionVisibility;
  }
  if (has('closeAt')) {
    const c = raw.closeAt ?? null;
    if (c !== null && (typeof c !== 'string' || Number.isNaN(Date.parse(c)))) throw bad('Invalid closing date');
    out.closeAt = c;
  }
  if (!partial && [out.resultVisibility, out.solutionVisibility].includes('after_close') && !out.closeAt) {
    throw bad('Pick the closing date');
  }
  if ('examPattern' in raw) out.examPattern = optionalText(raw.examPattern, 'exam pattern', 4000);
  if ('highlights' in raw) out.highlights = optionalText(raw.highlights, 'highlights', 2000);
  if ('courseIds' in raw) out.courseIds = idList(raw.courseIds, 'courseIds');
  else if (!partial) out.courseIds = [];
  if (partial && Object.keys(out).length === 0) throw bad('Nothing to change');
  return out;
}

export function idList(v, field = 'ids') {
  if (!Array.isArray(v) || v.length > 1000) throw bad(`Invalid ${field}`);
  return v.map((id) => uuid(id, field));
}

export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function blogInput(raw, partial = false) {
  if (!isObject(raw)) throw bad('Invalid post');
  const out = {};
  const has = (k) => !partial || k in raw;
  if (has('title')) out.title = text(raw.title, 'title', 1, 160);
  if (has('slug')) {
    if (typeof raw.slug !== 'string' || raw.slug.length > 80 || !SLUG.test(raw.slug)) throw bad('The web address may use lowercase letters, digits and dashes');
    out.slug = raw.slug;
  }
  if (has('excerpt')) out.excerpt = raw.excerpt == null ? '' : text(raw.excerpt, 'summary', 0, 300);
  if (has('body')) out.body = text(raw.body, 'article', 1, 50000);
  if ('category' in raw) out.category = optionalText(raw.category, 'category', 40);
  if (partial && Object.keys(out).length === 0) throw bad('Nothing to change');
  return out;
}

// ---- announcements (migration 0015, D36-1)
export const ANNOUNCEMENT_KINDS = ['exam_update', 'course', 'mock_test', 'result', 'important', 'general'];
export const ANNOUNCEMENT_STATUSES = ['draft', 'published'];
// Same rule as the database CHECK: a site path ("/" or "/x…", never "//host") or an https URL.
const LINK = /^(\/|\/[A-Za-z0-9._~?#&=%+-][A-Za-z0-9._~/?#&=%+-]*|https:\/\/[^\s<>"/][^\s<>"]*)$/;

const when = (v, field) => {
  if (v == null || v === '') return null;
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) throw bad(`Invalid ${field}`);
  return new Date(v).toISOString();
};

export function announcementInput(raw, partial = false) {
  if (!isObject(raw)) throw bad('Invalid announcement');
  const out = {};
  const has = (k) => !partial || k in raw;
  if (has('title')) out.title = text(raw.title, 'title', 1, 120);
  if (has('kind')) {
    if (!ANNOUNCEMENT_KINDS.includes(raw.kind)) throw bad('Invalid type');
    out.kind = raw.kind;
  }
  if (has('shortMessage')) out.shortMessage = text(raw.shortMessage, 'message', 1, 280);
  if ('linkUrl' in raw) {
    const l = raw.linkUrl == null ? '' : String(raw.linkUrl).trim();
    if (l !== '' && (l.length > 500 || !LINK.test(l))) throw bad('The link must be a site path such as /courses/ or an https:// address');
    out.linkUrl = l === '' ? null : l;
  }
  if ('priority' in raw || !partial) {
    const pr = raw.priority ?? 0;
    if (!Number.isSafeInteger(pr) || pr < 0 || pr > 100) throw bad('Priority: 0–100');
    out.priority = pr;
  }
  if ('startsAt' in raw) out.startsAt = when(raw.startsAt, 'start time');
  if ('expiresAt' in raw) out.expiresAt = when(raw.expiresAt, 'end time');
  if (out.startsAt && out.expiresAt && Date.parse(out.expiresAt) <= Date.parse(out.startsAt)) {
    throw bad('The end time must be after the start time');
  }
  if (partial && Object.keys(out).length === 0) throw bad('Nothing to change');
  return out;
}

export function slugOf(v) {
  if (typeof v !== 'string' || v.length > 80 || !SLUG.test(v)) throw new CmsError('NOT_FOUND', 404, 'Not found');
  return v;
}

/** Standalone mock access: grant (optional future end date) or revoke, always with a reason. */
export function mockAccessInput(raw, now = Date.now()) {
  if (!isObject(raw) || !['grant', 'revoke'].includes(raw.action)) throw bad('Invalid access action');
  const reason = typeof raw.reason === 'string' ? raw.reason.trim() : '';
  if (reason.length < 3 || reason.length > 500) throw new CmsError('REASON_REQUIRED', 422, 'Give a short reason (3–500 characters)');
  let expiresAt = null;
  if (raw.action === 'grant' && raw.expiresAt != null && raw.expiresAt !== '') {
    const t = typeof raw.expiresAt === 'string' ? Date.parse(raw.expiresAt) : NaN;
    if (Number.isNaN(t) || t <= now) throw new CmsError('INVALID_EXPIRY', 422, 'The end date must be in the future');
    expiresAt = raw.expiresAt;
  }
  return { action: raw.action, mockId: uuid(raw.mockId, 'mockId'), expiresAt, reason };
}
