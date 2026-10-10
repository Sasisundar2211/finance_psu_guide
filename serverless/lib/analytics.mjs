// First-party analytics ingestion rules (REQ-ANALYTICS-01, DECISIONS.md D38-4..6). The database function
// app_private.cms_analytics_ingest re-checks every rule; this is the Worker's first line so a malformed or abusive
// beacon is refused before any database call. Nothing here reads or forwards the IP address or the user agent.
import { CmsError } from './cms/validation.mjs';

export const EVENTS = Object.freeze(['page_view', 'course_view', 'blog_view', 'resource_open', 'practice_start']);
export const NEEDS_ID = Object.freeze(['course_view', 'resource_open', 'practice_start']);
export const DEVICES = Object.freeze(['mobile', 'tablet', 'desktop']);
export const REFERRERS = Object.freeze(['direct', 'internal', 'search', 'social', 'other']);
export const MAX_EVENTS = 20;
export const MAX_BODY_BYTES = 8192;
const SID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PATH = /^\/[a-z0-9/_.-]{0,100}(\?slug=[a-z0-9-]{1,80})?$/;
const TOP = ['sid', 'events', 'dev', 'ref', 'auth', 'active'];
const EVENT_KEYS = ['t', 'p', 'id'];

const bad = () => new CmsError('INVALID_EVENT', 400, 'Invalid analytics event');
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const onlyKeys = (o, keys) => Object.keys(o).every((k) => keys.includes(k));

/** The browser's raw beacon -> { payload (exactly what the database accepts), active (boolean) }, or 400. */
export function analyticsBatch(raw) {
  if (!isObject(raw) || !onlyKeys(raw, TOP)) throw bad();
  const { sid, events, dev, ref, auth, active } = raw;
  if (typeof sid !== 'string' || !SID.test(sid)) throw bad();
  if (!DEVICES.includes(dev) || !REFERRERS.includes(ref) || typeof auth !== 'boolean') throw bad();
  if (active !== undefined && typeof active !== 'boolean') throw bad();
  if (!Array.isArray(events) || events.length < 1 || events.length > MAX_EVENTS) throw bad();
  const clean = events.map((e) => {
    if (!isObject(e) || !onlyKeys(e, EVENT_KEYS) || !EVENTS.includes(e.t)) throw bad();
    if (typeof e.p !== 'string' || !PATH.test(e.p)) throw bad();
    if (e.id !== undefined && e.id !== null && (typeof e.id !== 'string' || !ID.test(e.id))) throw bad();
    if (NEEDS_ID.includes(e.t) && !e.id) throw bad();
    return e.id ? { t: e.t, p: e.p, id: e.id } : { t: e.t, p: e.p };
  });
  return { payload: { sid, events: clean, dev, ref, auth }, active: active === true };
}

/** Bounded owner date range: two YYYY-MM-DD dates, from <= to, at most 366 days. */
export function analyticsRange(from, to) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(from || '') || !re.test(to || '')) throw new CmsError('INVALID_RANGE', 400, 'Choose a valid date range');
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a > b || (b - a) / 86_400_000 > 365) {
    throw new CmsError('INVALID_RANGE', 400, 'Choose a range of at most 366 days');
  }
  return { from, to };
}
