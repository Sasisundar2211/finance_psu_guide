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
export const ACCESS_POLICIES = Object.freeze(['private-preview', 'authenticated-free', 'entitled']);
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
  if (!['authenticated-free', 'entitled'].includes(asset.accessPolicy)) {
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
    paper: row.paper ? { paperNumber: row.paper.paperNumber, company: row.paper.company, roleOrExam: row.paper.roleOrExam, year: row.paper.year } : null,
  };
}
