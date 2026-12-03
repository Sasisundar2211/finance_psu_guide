// Owner page: shared form, message and rendering helpers. No server logic (admin/model.js owns it).
// All text is set with textContent, never innerHTML, so owner- or student-entered text cannot
// become markup.

export function node(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined && text !== null) n.textContent = String(text);
  return n;
}

export function button(label, onClick, variant = 'outline-secondary', size = 'sm') {
  const b = node('button', `btn btn-${variant}${size ? ` btn-${size}` : ''}`, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

export function badge(label, color) {
  return node('span', `badge text-bg-${color}`, label);
}

/** A labelled input/select/textarea with an error slot below it (data-error="<name>"). */
export function field({ label, name, type = 'text', value = '', options, rows, help, attrs = {} }) {
  const wrap = node('div', 'mb-2');
  const id = `f-${name}-${Math.random().toString(36).slice(2, 8)}`;
  let input;
  if (options) {
    input = node('select', 'form-select');
    for (const o of options) {
      const opt = new Option(o.label, o.value);
      input.add(opt);
    }
    input.value = value ?? '';
  } else if (rows) {
    input = node('textarea', 'form-control');
    input.rows = rows;
    input.value = value ?? '';
  } else if (type === 'checkbox') {
    wrap.className = 'form-check mb-2';
    input = node('input', 'form-check-input');
    input.type = 'checkbox';
    input.checked = Boolean(value);
  } else {
    input = node('input', 'form-control');
    input.type = type;
    if (type !== 'file') input.value = value ?? '';
  }
  input.id = id;
  input.name = name;
  for (const [k, v] of Object.entries(attrs)) input.setAttribute(k, v);
  const lab = node('label', type === 'checkbox' ? 'form-check-label' : 'form-label', label);
  lab.htmlFor = id;
  const err = node('div', 'invalid-feedback');
  err.dataset.error = name;
  if (type === 'checkbox') wrap.append(input, lab, err);
  else wrap.append(lab, input, err);
  if (help) wrap.append(node('div', 'form-text', help));
  return wrap;
}

/** Plain object of a form's values (checkboxes → true/false, files → File or null). */
export function values(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'file') out[el.name] = el.files && el.files[0] ? el.files[0] : null;
    else out[el.name] = el.value;
  }
  return out;
}

/** Show { field: message } next to each field; returns true when there were none. */
export function showErrors(form, errors = {}) {
  for (const el of form.querySelectorAll('.is-invalid')) el.classList.remove('is-invalid');
  for (const slot of form.querySelectorAll('[data-error]')) slot.textContent = '';
  let first = null;
  for (const [name, message] of Object.entries(errors)) {
    const input = form.elements.namedItem(name);
    const slot = form.querySelector(`[data-error="${CSS.escape(name)}"]`);
    if (input && input.classList) input.classList.add('is-invalid');
    if (slot) {
      slot.textContent = message;
      slot.style.display = 'block';
    }
    first ||= input;
  }
  if (first && first.focus) first.focus();
  return !first && Object.keys(errors).length === 0;
}

/** The message line under a form (role=alert): kind = 'success' | 'danger' | 'info'. */
export function formMessage(form, message, kind = 'danger') {
  let line = form.querySelector(':scope > .form-message');
  if (!line) {
    line = node('div', 'form-message small mt-2');
    line.setAttribute('role', 'alert');
    form.append(line);
  }
  line.className = `form-message small mt-2 text-${kind === 'info' ? 'body-secondary' : kind}`;
  line.textContent = message || '';
}

/** Disable every control of a form (or one button) while its request runs. */
export function setBusy(target, on) {
  const controls = target.tagName === 'FORM' ? target.querySelectorAll('button, input, select, textarea') : [target];
  for (const c of controls) c.disabled = on;
  target.setAttribute('aria-busy', on ? 'true' : 'false');
}

/** Page-level banner (#status). */
export function banner(message, kind = 'info') {
  const box = document.getElementById('status');
  box.className = `alert alert-${kind}`;
  box.textContent = message;
  box.hidden = !message;
}

/** The live region must exist before its first message, or screen readers can miss that message: created at boot. */
export function toastRegion() {
  let region = document.getElementById('toasts');
  if (!region) {
    region = node('div', 'toast-region');
    region.id = 'toasts';
    region.setAttribute('aria-live', 'polite');
    document.body.append(region);
  }
  return region;
}

/**
 * Shared notification (D50-7): a polite status, or an alert for errors, with an optional single-use action such as
 * Undo. It stays until dismissed if it carries an action the pointer or keyboard is using; otherwise it leaves after
 * `timeout` ms. A new toast never takes keyboard focus.
 */
export function notify(message, { kind = 'success', action = null, timeout = 10000 } = {}) {
  const region = toastRegion();
  const before = document.activeElement;
  const toast = node('div', `psu-toast psu-toast-${kind}`);
  toast.setAttribute('role', kind === 'danger' ? 'alert' : 'status');
  toast.append(node('span', 'psu-toast-text', message));
  // Removing a focused button would drop the keyboard user to the top of the page.
  const dismiss = () => {
    const hadFocus = toast.contains(document.activeElement);
    toast.remove();
    if (hadFocus) (before && before !== document.body && before.isConnected ? before : document.getElementById('main'))?.focus({ preventScroll: true });
  };
  if (action) {
    const act = button(action.label, async () => {
      act.disabled = true;
      dismiss();
      await action.run();
    }, 'outline-primary');
    toast.append(act);
  }
  const close = button('Dismiss', dismiss, 'outline-secondary');
  toast.append(close);
  let timer = setTimeout(dismiss, timeout);
  const hold = () => clearTimeout(timer);
  const resume = () => {
    clearTimeout(timer);
    if (!toast.matches(':focus-within, :hover')) timer = setTimeout(dismiss, timeout);
  };
  toast.addEventListener('mouseenter', hold);
  toast.addEventListener('mouseleave', resume);
  toast.addEventListener('focusin', hold);
  toast.addEventListener('focusout', resume);
  region.append(toast);
  return toast;
}

/**
 * Optimistic status (D50-8), for reversible owner actions only and never for money or access: show the expected badge
 * now and return a function that puts the old one back if the server refuses.
 */
export function pendingBadge(current, label, color) {
  const next = badge(`${label} (saving…)`, color);
  current.replaceWith(next);
  return () => { if (next.isConnected) next.replaceWith(current); };
}

const DRAFT_PREFIX = 'psu.draft.';
const draftFields = (form) => [...form.elements].filter((el) => el.name && !['file', 'password', 'submit', 'button'].includes(el.type));
const fieldValue = (el) => (el.type === 'checkbox' ? el.checked : el.value);

/**
 * Keep a form's unsaved text in sessionStorage (this tab only, cleared on sign-out, D50-6), never localStorage. Files
 * and passwords are left out. Offers to restore a saved draft that differs from what the form shows.
 */
export function draftable(form, key) {
  const storageKey = DRAFT_PREFIX + key;
  const read = () => {
    try { return JSON.parse(sessionStorage.getItem(storageKey) || 'null'); } catch { return null; }
  };
  const clearDraft = () => { try { sessionStorage.removeItem(storageKey); } catch { /* storage blocked */ } };
  const now = () => Object.fromEntries(draftFields(form).map((el) => [el.name, fieldValue(el)]));
  const blank = JSON.stringify(now());
  let bar = null;
  let timer = null;
  const save = () => {
    // A keystroke just before Log out must not write the draft back after sign-out cleared it.
    try { if (!localStorage.getItem('psu.session')) return; } catch { return; }
    const values_ = JSON.stringify(now());
    try {
      if (values_ === blank) sessionStorage.removeItem(storageKey);
      else sessionStorage.setItem(storageKey, JSON.stringify({ at: Date.now(), values: JSON.parse(values_) }));
    } catch { /* storage blocked or full: the form still works */ }
  };
  form.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(save, 400); });
  const saved = read();
  if (saved && saved.values && JSON.stringify(saved.values) !== blank) {
    bar = node('div', 'alert alert-info small d-flex flex-wrap align-items-center gap-2');
    bar.setAttribute('role', 'status');
    bar.append(node('span', 'me-auto', `Unsaved draft from ${new Date(saved.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}.`),
      button('Restore', () => {
        for (const el of draftFields(form)) {
          if (!(el.name in saved.values)) continue;
          if (el.type === 'checkbox') el.checked = Boolean(saved.values[el.name]);
          else el.value = saved.values[el.name];
        }
        bar.remove();
        form.dispatchEvent(new Event('input', { bubbles: true }));
      }, 'outline-primary'),
      button('Discard', () => { clearDraft(); bar.remove(); }));
    form.prepend(bar);
  }
  return { clear() { clearTimeout(timer); clearDraft(); bar?.remove(); } };
}

/** Destructive or visible-to-students actions ask first. */
export function confirmAction(message) {
  return window.confirm(message);
}

/**
 * D80: an accessible confirmation (native modal <dialog>: Escape, backdrop and Cancel all answer no; focus returns to
 * the opener). `body` is plain text: say exactly what will be removed. Resolves true only for the confirm button.
 */
export function confirmDialog({ title, body, confirmLabel = 'Delete', variant = 'danger' }) {
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const d = node('dialog', 'psu-dialog confirm-dialog');
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-modal', 'true');
    d.setAttribute('aria-labelledby', 'confirm-dialog-title');
    d.setAttribute('aria-describedby', 'confirm-dialog-body');
    const h = node('h2', 'h5', title);
    h.id = 'confirm-dialog-title';
    const p = node('p', '', body);
    p.id = 'confirm-dialog-body';
    const bar = node('div', 'd-flex flex-wrap gap-2 justify-content-end');
    let answer = false;
    const cancel = button('Cancel', () => d.close(), 'outline-secondary', '');
    const ok = button(confirmLabel, () => { answer = true; d.close(); }, variant, '');
    bar.append(cancel, ok);
    d.append(h, p, bar);
    d.addEventListener('click', (e) => {   // a click on the backdrop (outside the box) is a "no"
      const r = d.getBoundingClientRect();
      if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
    });
    d.addEventListener('close', () => {
      d.remove();
      if (opener && opener.isConnected) opener.focus();
      resolve(answer);
    });
    document.body.append(d);
    d.showModal();
    cancel.focus();   // the safe answer has focus first
  });
}

// Refusals that mean "keep it, hide it instead" (migrations 0008/0015/0032): the owner is offered the fallback.
const KEEP_CODES = new Set(['HAS_ORDERS', 'HAS_STUDENTS', 'HAS_REVIEWS', 'HAS_ATTEMPTS', 'FREE_COURSE', 'EVER_PUBLISHED', 'ARCHIVE_INSTEAD', 'IN_USE']);

/**
 * D80 safe delete: confirm in a dialog, delete, and when the server refuses because the item is in use or has history,
 * say why in plain English and offer the one-click fallback (Unpublish / Archive) instead.
 * `fallback` = { label, run: async () => message } or null.
 */
export async function safeDelete(ctx, { target, title, what, run, fallback = null }) {
  if (!(await confirmDialog({ title: `Delete ${title}?`, body: `${what} This cannot be undone.` }))) return;
  try {
    setBusy(target, true);
    const message = await run();
    notify(message || 'Deleted.');
  } catch (err) {
    if (!KEEP_CODES.has(err && err.code)) {
      notify(err.message || 'It could not be deleted.', { kind: 'danger' });
      return;
    }
    if (fallback && (await confirmDialog({ title: `${title} cannot be deleted`, body: `${err.message}`, confirmLabel: fallback.label, variant: 'primary' }))) {
      try { notify(await fallback.run()); } catch (e) { notify(e.message || 'That did not work.', { kind: 'danger' }); }
    } else if (!fallback) {
      notify(err.message, { kind: 'danger' });
    }
  } finally {
    if (target && target.isConnected) setBusy(target, false);
    await ctx.rerender();
  }
}

export function clear(el) {
  el.replaceChildren();
  return el;
}

export function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
