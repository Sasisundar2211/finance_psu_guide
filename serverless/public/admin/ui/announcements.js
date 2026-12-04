// Owner page — Announcements tab (D36-1, migration 0015): the homepage exam-update strip. Create, edit, schedule,
// publish/unpublish; delete only a never-published draft. The strip shows published announcements inside their
// start/end window, highest priority first (at most 5); changes show on the next page load (D76-3: never cached).
import { ANNOUNCEMENT_KINDS, announcementPayload, isoToLocal } from '../model.js';
import { badge, button, clear, confirmAction, confirmDialog, draftable, field, formatDate, node, pendingBadge, showErrors, values } from './common.js';

const kindLabel = (k) => (ANNOUNCEMENT_KINDS.find((x) => x.value === k) || { label: k }).label;

function stateBadge(a) {
  if (a.status !== 'published') return badge('Unpublished', 'secondary');
  if (a.active) return badge('Showing now', 'success');
  if (a.expiresAt && Date.parse(a.expiresAt) <= Date.now()) return badge('Ended', 'secondary');
  return badge('Scheduled', 'info');
}

export async function render(ctx, view) {
  const listBox = node('div', 'panel');
  const editor = node('div', 'panel');
  view.append(listBox, editor);

  async function drawList() {
    clear(listBox).append(node('h2', 'h5', 'Announcements'), node('p', 'text-body-secondary', 'Loading…'));
    let items;
    try {
      items = await ctx.api.announcementList();
    } catch (err) {
      clear(listBox).append(node('h2', 'h5', 'Announcements'),
        node('div', 'alert alert-danger mb-0', err.message || 'Could not load announcements.'));
      return;
    }
    clear(listBox).append(node('h2', 'h5', `Announcements (${items.length})`),
      node('p', 'small text-body-secondary',
        'The homepage strip shows published announcements between their start and end time, highest priority first (up to 5).'),
      node('p', 'small text-body-secondary', 'Site-wide pop-up: publishing an announcement, or saving changes to a published one, '
        + 'also shows the highest-priority one to every visitor in a pop-up in the middle of the page. A visitor who closes it '
        + 'does not see it again until you edit it or publish a new announcement.'));
    const ul = node('ul', 'list-group');
    for (const a of items) ul.append(row(a));
    if (!items.length) ul.append(node('li', 'list-group-item text-body-secondary', 'No announcements yet.'));
    listBox.append(ul);
  }

  function row(a) {
    const li = node('li', 'list-group-item d-flex justify-content-between align-items-center gap-2 flex-wrap');
    li.dataset.announcement = a.id;
    const info = node('div');
    const span = `${a.startsAt ? `from ${formatDate(a.startsAt)}` : ''}${a.expiresAt ? ` until ${formatDate(a.expiresAt)}` : ' · no end'}`;
    const state = stateBadge(a);
    info.append(node('strong', '', a.title), ' ', state, ' ', badge(kindLabel(a.kind), 'light'),
      node('div', 'small', a.shortMessage),
      node('div', 'small text-body-secondary', `Priority ${a.priority} · ${span}${a.linkUrl ? ` · link ${a.linkUrl}` : ''}`));
    const bar = node('div', 'd-flex gap-1');
    bar.append(button('Edit', () => { drawEditor(a); editor.scrollIntoView(); }));
    const publishing = a.status !== 'published';
    const toggle = button(publishing ? 'Publish' : 'Unpublish', () => {
      if (!publishing && !confirmAction(`Unpublish "${a.title}"? It leaves the homepage strip.`)) return;
      ctx.submit(toggle, `announcement-${a.id}`, async () => {
        const revert = pendingBadge(state, publishing ? 'Published' : 'Unpublished', publishing ? 'success' : 'secondary');
        try {
          await ctx.api.setAnnouncementStatus(a.id, a.version, publishing ? 'published' : 'draft');
        } catch (err) {
          revert();
          throw err;
        }
        await drawList();
        return {
          message: publishing ? `"${a.title}" is published.` : `"${a.title}" is unpublished.`,
          undo: async () => {
            const now = (await ctx.api.announcementList()).find((x) => x.id === a.id);
            await ctx.api.setAnnouncementStatus(a.id, now.version, a.status);
            await ctx.rerender();
            // The server keeps a first publication on record, so this undo cannot bring back Delete.
            const once = publishing && !a.firstPublishedAt ? ' It has been published once, so it can no longer be deleted.' : '';
            return `"${a.title}" is ${publishing ? 'unpublished' : 'published'} again.${once}`;
          },
        };
      });
    }, 'outline-primary');
    bar.append(toggle);
    if (!a.firstPublishedAt) {
      const del = button('Delete', async () => {   // D80: accessible dialog; only never-published drafts reach here
        if (!(await confirmDialog({ title: `Delete the draft "${a.title}"?`, body: 'This draft announcement is permanently deleted. It was never published.' }))) return;
        ctx.submit(del, `announcement-${a.id}`, async () => {
          await ctx.api.deleteAnnouncement(a.id, a.version);
          await drawList();
          return 'Draft deleted.';
        });
      }, 'outline-danger');
      bar.append(del);
    }
    li.append(info, bar);
    return li;
  }

  function drawEditor(edit = null) {
    const form = node('form');
    form.noValidate = true;
    form.append(node('h2', 'h5', edit ? `Edit "${edit.title}"` : 'New announcement'),
      field({ label: 'Title', name: 'title', value: edit?.title || '', attrs: { maxlength: '120' } }),
      field({ label: 'Type', name: 'kind', value: edit?.kind || 'exam_update', options: ANNOUNCEMENT_KINDS }),
      field({ label: 'Short message', name: 'shortMessage', rows: 2, value: edit?.shortMessage || '', attrs: { maxlength: '280' } }),
      field({ label: 'Link (optional)', name: 'linkUrl', value: edit?.linkUrl || '', attrs: { maxlength: '500' },
        help: 'A page on this site such as /courses/, or a full https:// address.' }),
      field({ label: 'Priority (0–100, higher shows first)', name: 'priority', type: 'number', value: edit ? String(edit.priority) : '0',
        attrs: { min: '0', max: '100', step: '1' } }),
      field({ label: 'Start (optional; blank = now)', name: 'startsAt', type: 'datetime-local', value: isoToLocal(edit?.startsAt) }),
      field({ label: 'End (optional; blank = no end)', name: 'expiresAt', type: 'datetime-local', value: isoToLocal(edit?.expiresAt) }));
    const save = node('button', 'btn btn-primary', edit ? 'Save changes' : 'Save as unpublished');
    save.type = 'submit';
    form.append(save);
    if (edit) {
      const cancel = node('button', 'btn btn-link', 'Cancel');
      cancel.type = 'button';
      cancel.addEventListener('click', () => { draft.clear(); drawEditor(); });
      form.append(cancel);
    }
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const { errors, payload } = announcementPayload(values(form));
      if (!showErrors(form, errors)) return;
      ctx.submit(form, edit ? `announcement-${edit.id}` : 'announcement-new', async () => {
        if (edit) await ctx.api.updateAnnouncement(edit.id, { version: edit.version, ...payload });
        else await ctx.api.createAnnouncement(payload);
        draft.clear();
        drawEditor();
        await drawList();
        return edit ? `Saved "${payload.title}".` : `Saved "${payload.title}" (unpublished).`;
      });
    });
    clear(editor).append(form);
    const draft = draftable(form, edit ? `announcement-${edit.id}` : 'announcement-new');
  }

  drawEditor();
  await drawList();
}
