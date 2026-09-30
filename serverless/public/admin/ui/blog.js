// Owner page — Blog tab (REQ-WEB-05, REQ-CMS-08): list, create, edit, publish/unpublish.
// The body is plain text (paragraphs separated by blank lines) and is shown escaped to readers.
// The blog API arrives with migration 0009; until then list/save report PENDING_0009.
import { ApiError, blogPayload } from '../model.js';
import { clear, field, node, showErrors, values } from './common.js';

export async function render(ctx, view) {
  const listBox = node('div', 'panel');
  const editor = node('div', 'panel');
  view.append(listBox, editor);

  listBox.append(node('h2', 'h5', 'Blog posts'), node('p', 'text-body-secondary', 'Loading…'));
  try {
    const posts = await ctx.api.blogList();
    clear(listBox).append(node('h2', 'h5', `Blog posts (${posts.length})`));
    const ul = node('ul');
    for (const p of posts) ul.append(node('li', '', `${p.title} — ${p.status === 'published' ? 'Published' : 'Unpublished'}`));
    listBox.append(ul);
  } catch (err) {
    clear(listBox).append(node('h2', 'h5', 'Blog posts'), node('div',
      err instanceof ApiError && err.code === 'PENDING_0009' ? 'alert alert-secondary mb-0' : 'alert alert-danger mb-0',
      err instanceof ApiError ? err.message : 'Could not load blog posts.'));
  }

  const form = node('form');
  form.noValidate = true;
  form.append(node('h2', 'h5', 'New post'),
    field({ label: 'Title', name: 'title', attrs: { maxlength: '160' } }),
    field({ label: 'Web address (optional; made from the title if blank)', name: 'slug', attrs: { maxlength: '80' },
      help: 'Letters, digits and dashes, e.g. aai-junior-executive-2026-pattern' }),
    field({ label: 'Short summary for the list (optional)', name: 'excerpt', rows: 2, attrs: { maxlength: '300' } }),
    field({ label: 'Article', name: 'body', rows: 10, help: 'Plain text. Leave a blank line between paragraphs.' }));
  const save = node('button', 'btn btn-primary', 'Save as unpublished');
  save.type = 'submit';
  form.append(save);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const { errors, payload } = blogPayload(values(form));
    if (!showErrors(form, errors)) return;
    ctx.submit(form, 'blog-new', async () => {
      await ctx.api.saveBlog(null, payload);
      form.reset();
      return `Saved "${payload.title}" (unpublished).`;
    });
  });
  editor.append(form);
}
