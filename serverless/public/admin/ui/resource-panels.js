// Owner page — inline panels for one resource: edit details, publish (rights + access),
// replace the file (D25.2 item 1) and file versions. Shared by Study resources and Previous papers.
import { ACCESS, LICENSES, fileProblem, rightsPayload, validateRights } from '../model.js';
import { button, field, formatDate, node, showErrors, values } from './common.js';

function panelForm(title, note) {
  const form = node('form', 'border rounded p-3 mt-2 bg-body-tertiary');
  form.noValidate = true;
  form.append(node('h4', 'h6', title));
  if (note) form.append(node('p', 'small text-body-secondary', note));
  return form;
}

function rightsFields() {
  return [
    field({ label: 'Rights basis', name: 'licenseKind', value: '', options: [{ value: '', label: 'Choose…' }, ...LICENSES] }),
    field({ label: 'Where the rights record is kept', name: 'evidence', rows: 2, attrs: { maxlength: '500' },
      help: 'For example "Written by our faculty, file ref F-12". Do not paste passwords.' }),
    field({ label: 'I confirm we hold the rights to distribute this file.', name: 'attest', type: 'checkbox' }),
  ];
}

function actions(form, submitLabel, onCancel) {
  const row = node('div', 'd-flex gap-2 mt-2');
  const ok = node('button', 'btn btn-primary btn-sm', submitLabel);
  ok.type = 'submit';
  row.append(ok, button('Cancel', onCancel));
  form.append(row);
}

/** Edit title / description / access (no file, no rights change); papers add their own fields. */
export function editPanel(ctx, a, done, close, extraFields = [], extraPayload = () => ({})) {
  const form = panelForm('Edit details');
  form.append(
    field({ label: 'Title', name: 'title', value: a.title, attrs: { maxlength: '140' } }),
    field({ label: 'Description (optional)', name: 'description', rows: 2, value: a.description || '', attrs: { maxlength: '2000' } }),
    field({ label: 'Who can open it', name: 'accessPolicy', value: a.accessPolicy === 'private-preview' ? 'entitled' : a.accessPolicy, options: ACCESS }),
    ...extraFields);
  actions(form, 'Save', close);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = values(form);
    if (!showErrors(form, v.title.trim() ? {} : { title: 'Enter a title.' })) return;
    ctx.submit(form, `res-${a.id}`, async () => {
      await ctx.api.updateResource(a.id, { version: a.version, title: v.title, description: v.description, accessPolicy: v.accessPolicy, ...extraPayload(v) });
      await done();
      return 'Details saved.';
    });
  });
  return form;
}

/** Publish: the owner confirms rights and that the file was checked, and chooses who can open it. */
export function publishPanel(ctx, a, done, close) {
  const form = panelForm('Publish', 'Students who may open it will see it on their next page load.');
  form.append(...rightsFields(),
    field({ label: 'I checked the file, title and details.', name: 'editorialApproved', type: 'checkbox' }),
    field({ label: 'Who can open it', name: 'accessPolicy', value: a.accessPolicy === 'private-preview' ? 'entitled' : a.accessPolicy, options: ACCESS }));
  actions(form, 'Publish now', close);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = values(form);
    if (!showErrors(form, validateRights(v, { editorial: true }))) return;
    ctx.submit(form, `res-${a.id}`, async () => {
      await ctx.api.publishResource(a.id, a.version, v.accessPolicy, rightsPayload(v));
      await done();
      return `"${a.title}" is published.`;
    });
  });
  return form;
}

/**
 * Replace the file. The current file stays live until the server has stored and checked the new
 * one and switched to it; a failure leaves the resource exactly as it was.
 */
export function replacePanel(ctx, a, done, close) {
  const form = panelForm('Replace the file',
    `${a.state === 'published' ? 'This resource stays published. ' : ''}The current file stays in use until the new file is uploaded and checked. The old file is kept as a previous version.`);
  form.append(field({ label: 'New PDF file', name: 'file', type: 'file', attrs: { accept: 'application/pdf,.pdf' } }), ...rightsFields());
  actions(form, 'Upload replacement', close);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = values(form);
    const errors = validateRights(v);
    const problem = fileProblem(v.file, 'pdf');
    if (problem) errors.file = problem;
    if (!showErrors(form, errors)) return;
    ctx.submit(form, `res-${a.id}`, async () => {
      await ctx.api.replaceFile(a.id, a.version, rightsPayload(v), v.file);
      await done();
      return `File replaced. Students now get the new file for "${a.title}".`;
    });
  });
  return form;
}

/** Earlier file versions, with restore (rights re-confirmed). */
export async function versionsPanel(ctx, a, done, close) {
  const form = panelForm('File versions', 'Every uploaded file is kept. Restoring makes an earlier file current again.');
  const list = await ctx.api.versions(a.id);
  const ul = node('ul', 'list-unstyled small');
  for (const o of list) {
    const li = node('li', 'mb-1');
    const label = `${formatDate(o.uploadedAt)} · ${Math.max(1, Math.round(o.byteSize / 1024))} KB${o.current ? ' · current' : ''}`;
    const radio = node('input', 'form-check-input me-2');
    radio.type = 'radio';
    radio.name = 'objectId';
    radio.value = o.id;
    radio.disabled = o.current;
    li.append(radio, node('span', o.current ? 'fw-semibold' : '', label));
    ul.append(li);
  }
  form.append(ul, node('div', 'invalid-feedback', ''), ...rightsFields());
  form.querySelector('.invalid-feedback').dataset.error = 'objectId';
  actions(form, 'Restore selected version', close);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = values(form);
    const picked = form.querySelector('input[name=objectId]:checked');
    const errors = validateRights(v);
    if (!picked) errors.objectId = 'Choose the version to restore.';
    if (!showErrors(form, errors)) return;
    ctx.submit(form, `res-${a.id}`, async () => {
      await ctx.api.restoreVersion(a.id, a.version, picked.value, rightsPayload(v));
      await done();
      return 'Earlier version restored.';
    });
  });
  return form;
}
