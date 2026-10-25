// Owner page — Homepage tab (D48, migration 0021): the banner image and the four module cards on the homepage.
// Five fixed places, never created or deleted: change the card wording, switch Coming Soon ↔ Available, replace an
// image, or restore the original. Changes are live on the homepage within about 90 s (D22.1 edge cache); there is
// no draft step. Card links are fixed per card; the owner never types a web address here.
import { AVAILABILITY, HOMEPAGE_SLOTS, homepageImagePayload, homepagePayload } from '../model.js';
import { badge, button, clear, confirmAction, field, node, showErrors, values } from './common.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function render(ctx, view) {
  const intro = node('div', 'panel');
  intro.append(node('h2', 'h5', 'Homepage'),
    node('p', 'small text-body-secondary mb-1',
      'Change the banner and the four learning-module cards. Changes show on the homepage within about 90 seconds; '
      + 'nothing else on the site is affected. Leave a text box empty to keep the original wording.'));
  const open = node('a', 'small', 'Open the homepage in a new tab');
  open.href = '/';
  open.target = '_blank';
  open.rel = 'noopener';
  intro.append(open);
  const list = node('div');
  view.append(intro, list);

  async function draw() {
    clear(list).append(node('p', 'text-body-secondary', 'Loading…'));
    const rows = await ctx.api.homepageList();
    clear(list);
    for (const d of HOMEPAGE_SLOTS) {
      const row = (Array.isArray(rows) ? rows : []).find((r) => r.slot === d.slot);
      if (row) list.append(slotPanel(d, row));
    }
  }

  function slotPanel(d, row) {
    const panel = node('section', 'panel');
    panel.dataset.slot = d.slot;
    const head = node('div', 'd-flex flex-wrap align-items-center gap-2 mb-2');
    head.append(node('h3', 'h6 mb-0 me-auto', d.label));
    if (d.slot !== 'hero') {
      const status = row.availability || d.availability;
      head.append(badge(status === 'available' ? 'Available' : 'Coming Soon', status === 'available' ? 'success' : 'secondary'));
    }
    head.append(badge(row.imageId ? 'Your image' : 'Original artwork', 'light'));
    panel.append(head);

    const preview = node('img', 'img-fluid border rounded mb-2 d-block');
    preview.src = row.imageId && UUID.test(row.imageId) ? `/api/thumbs/${row.imageId}` : d.image;
    preview.alt = row.imageAlt || `Original artwork: ${d.label}`;
    preview.style.maxWidth = d.slot === 'hero' ? '480px' : '240px';
    panel.append(preview);

    if (d.slot !== 'hero') panel.append(textForm(d, row));
    panel.append(imageForm(d, row));
    return panel;
  }

  function textForm(d, row) {
    const form = node('form', 'mb-3');
    form.noValidate = true;
    form.append(
      field({ label: 'Title', name: 'title', value: row.title || '', attrs: { maxlength: '60', placeholder: d.title },
        help: `Original: ${d.title}` }),
      field({ label: 'Short text', name: 'subtitle', rows: 2, value: row.subtitle || '', attrs: { maxlength: '200', placeholder: d.subtitle },
        help: `Original: ${d.subtitle}` }),
      field({ label: 'Status', name: 'availability', value: row.availability || '', options: [
        { value: '', label: `As originally shipped (${d.availability === 'available' ? 'Available' : 'Coming Soon'})` },
        ...Object.entries(AVAILABILITY).map(([value, label]) => ({ value, label }))],
      help: `Available makes the card a link to ${d.link}. Coming Soon shows the card without a link.` }));
    const save = node('button', 'btn btn-primary btn-sm', 'Save card');
    save.type = 'submit';
    form.append(save);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const { errors, payload } = homepagePayload(values(form));
      if (!showErrors(form, errors)) return;
      ctx.submit(form, `homepage-${d.slot}`, async () => {
        await ctx.api.updateHomepage(d.slot, { version: row.version, ...payload });
        await draw();
        return `${d.label} saved. It shows on the homepage within about 90 seconds.`;
      });
    });
    return form;
  }

  function imageForm(d, row) {
    const form = node('form');
    form.noValidate = true;
    form.append(node('h4', 'small fw-semibold mt-2', row.imageId ? 'Replace your image' : 'Replace the original artwork'),
      field({ label: 'Image (JPEG, PNG or WebP, up to 2 MB)', name: 'file', type: 'file',
        attrs: { accept: 'image/jpeg,image/png,image/webp' },
        help: `Best size: ${d.size}. Other shapes are shown whole with white space around them. Under 300 KB loads fastest.` }),
      field({ label: 'Describe the image (read aloud to blind visitors)', name: 'imageAlt', value: '', attrs: { maxlength: '250' } }));
    const upload = node('button', 'btn btn-outline-primary btn-sm', 'Upload image');
    upload.type = 'submit';
    form.append(upload);
    if (row.imageId) {
      const restore = button('Restore original artwork', () => {
        if (!confirmAction(`Show the original artwork on the ${d.label} again? Your uploaded image is kept in the records.`)) return;
        ctx.submit(restore, `homepage-${d.slot}`, async () => {
          await ctx.api.updateHomepage(d.slot, { version: row.version, image: null });
          await draw();
          return 'Original artwork restored.';
        });
      }, 'outline-secondary');
      restore.classList.add('ms-2');
      form.append(restore);
    }
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = values(form);
      const { errors, imageAlt } = homepageImagePayload(v, v.file);
      if (!showErrors(form, errors)) return;
      if (!confirmAction(`Put this image on the ${d.label}? Visitors see it within about 90 seconds.`)) return;
      ctx.submit(form, `homepage-${d.slot}`, async () => {
        await ctx.api.setHomepageImage(d.slot, row.version, imageAlt, v.file);
        await draw();
        return 'Image uploaded and live.';
      });
    });
    return form;
  }

  await draw();
}
