// Owner page — one resource row (Study resources and Previous papers): status, access and actions.
import { ACCESS_SHORT, stateBadge, typeLabel } from '../model.js';
import { badge, button, confirmAction, node, safeDelete } from './common.js';
import { editPanel, publishPanel, replacePanel, versionsPanel } from './resource-panels.js';
import { itemPricing } from './item-price.js';

/**
 * opts: { done: re-render, move(step) | null, linkCourses: [{id,title}] | null,
 *         editFields: () => [fields], editPayload: (values) => ({}) }
 */
export function resourceRow(ctx, a, opts) {
  const li = node('li', 'list-group-item');
  const top = node('div', 'd-flex flex-wrap align-items-center gap-2');
  const [label, color] = stateBadge(a.state);
  top.append(node('strong', 'me-1', a.title), badge(label, color), badge(ACCESS_SHORT[a.accessPolicy] || a.accessPolicy, 'light border'),
    node('span', 'small text-body-secondary me-auto', typeLabel(a.kind)));
  li.append(top);
  if (a.description) li.append(node('div', 'small text-body-secondary', a.description));
  if (a.courseIds && a.courseIds.length) {
    const names = a.courseIds.map((id) => ctx.catalog.courses.find((c) => c.id === id)?.title).filter(Boolean);
    li.append(node('div', 'small', `In course: ${names.join(', ')}`));
  }
  // D86: Free or its own ₹ price (a Paid document can also be sold on its own).
  if (a.state !== 'archived') {
    li.append(itemPricing(ctx, { kind: 'asset', id: a.id, title: a.title, redraw: opts.done, paidByPolicy: a.accessPolicy === 'entitled' }));
  }

  const bar = node('div', 'd-flex flex-wrap gap-1 mt-2');
  const slot = node('div');
  const open = async (make) => {
    slot.replaceChildren();
    try {
      slot.append(await make());
    } catch (err) {
      slot.append(node('div', 'alert alert-danger small mt-2', err.message || 'Could not open this panel.'));
    }
  };
  const close = () => slot.replaceChildren();
  const act = (text, question, fn, variant) => {
    const b = button(text, () => {
      if (question && !confirmAction(question)) return;
      ctx.submit(b, `res-${a.id}`, fn);
    }, variant);
    return b;
  };

  bar.append(button('Preview', () => window.open(`/library/read/?id=${encodeURIComponent(a.id)}&preview=1`, '_blank', 'noopener')));
  if (a.state !== 'archived') {
    bar.append(button('Edit details', () => open(() => editPanel(ctx, a, opts.done, close, opts.editFields ? opts.editFields() : [], opts.editPayload))));
    if (a.state === 'draft') bar.append(button('Publish…', () => open(() => publishPanel(ctx, a, opts.done, close)), 'success'));
    if (a.state === 'published') {
      bar.append(act('Unpublish', `Unpublish "${a.title}"? Students stop seeing it at once.`, async () => {
        await ctx.api.unpublishResource(a.id);
        await opts.done();
        return `"${a.title}" is unpublished.`;
      }));
    }
    bar.append(button('Replace file…', () => open(() => replacePanel(ctx, a, opts.done, close))),
      button('Versions…', () => open(() => versionsPanel(ctx, a, opts.done, close))));
    if (opts.move) bar.append(button('↑', () => opts.move(-1)), button('↓', () => opts.move(1)));
    if (opts.linkCourses) {
      const choices = opts.linkCourses.filter((c) => !(a.courseIds || []).includes(c.id));
      if (choices.length) {
        const pick = node('select', 'form-select form-select-sm w-auto');
        pick.setAttribute('aria-label', `Course to add "${a.title}" to`);
        pick.add(new Option('Add to course…', ''));
        for (const c of choices) pick.add(new Option(c.title, c.id));
        const add = button('Add', () => {
          if (!pick.value) {
            pick.classList.add('is-invalid');
            pick.focus();
            return;
          }
          ctx.submit(add, `res-${a.id}`, async () => {
            await ctx.api.linkResource(pick.value, a.id);
            await opts.done();
            return 'Added to the course (the same file is reused).';
          });
        });
        bar.append(pick, add);
      }
    }
    bar.append(act('Archive', `Archive "${a.title}"? It is hidden from students and can be restored.`, async () => {
      await ctx.api.archiveResource(a.id, a.version, true);
      await opts.done();
      // The server restores an archived file as unpublished, so the action says exactly what it will do.
      return {
        message: 'Archived.',
        undoLabel: 'Restore as unpublished',
        undo: async () => {
          const now = (await ctx.refresh()).assets.find((x) => x.id === a.id);
          await ctx.api.archiveResource(a.id, now.version, false);
          await ctx.rerender();
          return 'Restored as unpublished.';
        },
      };
    }, 'outline-danger'));
  } else {
    bar.append(act('Restore', null, async () => {
      await ctx.api.archiveResource(a.id, a.version, false);
      await opts.done();
      return 'Restored as unpublished.';
    }));
  }
  if (!a.everPublished && !(a.courseIds || []).length) {
    // D80: confirmed in a dialog; the server removes the row and then its private file(s) in storage.
    const del = button('Delete', () => safeDelete(ctx, {
      target: del, title: `"${a.title}"`,
      what: 'This permanently deletes the resource and its PDF file from storage.',
      run: async () => { await ctx.api.deleteResource(a.id, a.version); return 'Deleted, with its file.'; },
      fallback: { label: 'Archive instead', run: async () => { await ctx.api.archiveResource(a.id, a.version, true); return 'Archived.'; } },
    }), 'outline-danger');
    bar.append(del);
  }
  li.append(bar, slot);
  if (a.everPublished && a.state !== 'archived') {
    li.append(node('div', 'small text-body-secondary mt-1', 'Published before, so it is kept for students\' records: archive it to hide it instead of deleting.'));
  }
  return li;
}
