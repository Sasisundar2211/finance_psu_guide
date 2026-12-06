// Owner page — Blog tab (REQ-WEB-05, REQ-CMS-08): list, create, edit, publish/unpublish, delete a
// never-published draft. The body is plain text (paragraphs separated by blank lines) and is shown
// escaped to readers. Published posts appear on /blog/ within about 10 s (D22.1 / D89 edge cache).
import { blogPayload } from '../model.js';
import { badge, button, clear, confirmAction, confirmDialog, draftable, field, formatDate, node, pendingBadge, showErrors, values } from './common.js';

export async function render(ctx, view) {
  const listBox = node('div', 'panel');
  const editor = node('div', 'panel');
  view.append(listBox, editor);

  async function drawList() {
    clear(listBox).append(node('h2', 'h5', 'Blog posts'), node('p', 'text-body-secondary', 'Loading…'));
    let posts;
    try {
      posts = await ctx.api.blogList();
    } catch (err) {
      clear(listBox).append(node('h2', 'h5', 'Blog posts'), node('div', 'alert alert-danger mb-0', err.message || 'Could not load blog posts.'));
      return;
    }
    clear(listBox).append(node('h2', 'h5', `Blog posts (${posts.length})`));
    const ul = node('ul', 'list-group');
    for (const p of posts) ul.append(row(p));
    if (!posts.length) ul.append(node('li', 'list-group-item text-body-secondary', 'No posts yet.'));
    listBox.append(ul);
  }

  function row(p) {
    const li = node('li', 'list-group-item d-flex justify-content-between align-items-center gap-2 flex-wrap');
    li.dataset.slug = p.slug;
    const info = node('div');
    const state = p.status === 'published' ? badge('Published', 'success') : badge('Unpublished', 'secondary');
    info.append(node('strong', '', p.title), ' ', state,
      node('div', 'small text-body-secondary', `/blog/post/?slug=${p.slug}${p.publishedAt ? ` · first published ${formatDate(p.publishedAt)}` : ''}`));
    const bar = node('div', 'd-flex gap-1');
    bar.append(button('Edit', () => { drawEditor(p); editor.scrollIntoView(); }));
    // F3: see the article as readers will, before publishing (owner-only; drafts stay invisible to everyone else).
    bar.append(button('Preview', () => window.open(`/blog/post/?preview=${encodeURIComponent(p.id)}`, '_blank', 'noopener')));
    const publishing = p.status !== 'published';
    const toggle = button(publishing ? 'Publish' : 'Unpublish', () => {
      if (!publishing && !confirmAction(`Unpublish "${p.title}"? Readers will no longer find it.`)) return;
      ctx.submit(toggle, `blog-${p.id}`, async () => {
        const revert = pendingBadge(state, publishing ? 'Published' : 'Unpublished', publishing ? 'success' : 'secondary');
        try {
          await ctx.api.setBlogStatus(p.id, p.version, publishing ? 'published' : 'draft');
        } catch (err) {
          revert();
          throw err;
        }
        await drawList();
        return {
          message: publishing ? `"${p.title}" is published.` : `"${p.title}" is unpublished.`,
          undo: async () => {
            const now = (await ctx.api.blogList()).find((x) => x.id === p.id);
            await ctx.api.setBlogStatus(p.id, now.version, p.status);
            await ctx.rerender();
            // The server keeps a first publication on record, so this undo cannot bring back Delete.
            const once = publishing && !p.firstPublishedAt ? ' It has been published once, so it can no longer be deleted.' : '';
            return `"${p.title}" is ${publishing ? 'unpublished' : 'published'} again.${once}`;
          },
        };
      });
    }, 'outline-primary');
    bar.append(toggle);
    if (!p.firstPublishedAt) {
      const del = button('Delete', async () => {   // D80: accessible dialog; only never-published drafts reach here
        if (!(await confirmDialog({ title: `Delete the draft "${p.title}"?`, body: 'This draft post is permanently deleted. It was never published.' }))) return;
        ctx.submit(del, `blog-${p.id}`, async () => {
          await ctx.api.deleteBlog(p.id, p.version);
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
    form.append(node('h2', 'h5', edit ? `Edit "${edit.title}"` : 'New post'),
      field({ label: 'Title', name: 'title', value: edit?.title || '', attrs: { maxlength: '160' } }),
      field({ label: 'Web address (optional; made from the title if blank)', name: 'slug', value: edit?.slug || '', attrs: { maxlength: '80' },
        help: 'Letters, digits and dashes, e.g. aai-junior-executive-2026-pattern' }),
      field({ label: 'Short summary for the list (optional)', name: 'excerpt', rows: 2, value: edit?.excerpt || '', attrs: { maxlength: '300' } }),
      field({ label: 'Category (optional)', name: 'category', value: edit?.category || '', attrs: { maxlength: '40' },
        help: 'e.g. Recruitment, Exam updates, Results' }),
      field({ label: 'Article', name: 'body', rows: 10, value: edit?.body || '', help: 'Plain text. Leave a blank line between paragraphs.' }));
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
      const { errors, payload } = blogPayload(values(form));
      if (!showErrors(form, errors)) return;
      ctx.submit(form, edit ? `blog-${edit.id}` : 'blog-new', async () => {
        if (edit) await ctx.api.updateBlog(edit.id, { version: edit.version, ...payload });
        else await ctx.api.createBlog(payload);
        draft.clear();
        drawEditor();
        await drawList();
        return edit ? `Saved "${payload.title}".` : `Saved "${payload.title}" (unpublished).`;
      });
    });
    clear(editor).append(form);
    const draft = draftable(form, edit ? `blog-${edit.id}` : 'blog-new');
  }

  drawEditor();
  await drawList();
}
