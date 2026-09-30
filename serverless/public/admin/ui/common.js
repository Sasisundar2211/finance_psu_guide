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

/** Destructive or visible-to-students actions ask first. */
export function confirmAction(message) {
  return window.confirm(message);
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
