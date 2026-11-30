// Owner page — D76-5 (migration 0031): where a mock test sits on /mock-tests/: Subject -> Chapter, from the same subjects and
// chapters as Study Material (Courses tab). Archived subjects/chapters are never offered. Both are optional.
import { node } from './common.js';

const live = (x) => x && !x.archivedAt;

/** "Accounts › Chapter 1", "Accounts", or "" for an unplaced test. */
export function placementLabel(catalog, m) {
  const s = (catalog.subjects || []).find((x) => x.id === m.subjectId);
  const c = (catalog.chapters || []).find((x) => x.id === m.chapterId);
  return [s && s.title, c && c.title].filter(Boolean).join(' › ');
}

/** Two linked selects. → { el, read() → { subjectId, chapterId } } ('' = none). */
export function placementFields(catalog, { subjectId = '', chapterId = '' } = {}, idPrefix = 'mp') {
  const subjects = (catalog.subjects || []).filter(live);
  const wrap = node('div', 'row g-2 mb-2');
  wrap.dataset.mockPlacement = '';
  const select = (label, name) => {
    const col = node('div', 'col-md-6');
    const id = `${idPrefix}-${name}-${Math.random().toString(36).slice(2, 8)}`;
    const lb = node('label', 'form-label', label);
    lb.htmlFor = id;
    const sel = node('select', 'form-select');
    sel.id = id;
    sel.name = name;
    col.append(lb, sel);
    wrap.append(col);
    return sel;
  };
  const subj = select('Subject (where it is listed on Mock Tests)', 'placementSubject');
  const chap = select('Chapter (optional)', 'placementChapter');
  const opt = (sel, value, label) => { const o = node('option', '', label); o.value = value; sel.append(o); return o; };
  opt(subj, '', '— not placed (listed under Other) —');
  for (const s of subjects) opt(subj, s.id, s.title);
  subj.value = subjects.some((s) => s.id === subjectId) ? subjectId : '';
  const fillChapters = (keep) => {
    chap.replaceChildren();
    opt(chap, '', '— whole subject —');
    for (const c of (catalog.chapters || []).filter((x) => live(x) && x.subjectId === subj.value)) opt(chap, c.id, c.title);
    chap.value = [...chap.options].some((o) => o.value === keep) ? keep : '';
    chap.disabled = !subj.value;
  };
  fillChapters(chapterId);
  subj.addEventListener('change', () => fillChapters(''));
  return { el: wrap, read: () => ({ subjectId: subj.value, chapterId: chap.value }) };
}
