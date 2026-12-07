// Owner page — Homepage tab (D48, D51, migrations 0021-0022): the banner and the four module cards on the homepage.
// Five fixed places, never created or deleted: change the banner or card wording, switch Coming Soon ↔ Available (D75: by default each card follows what is published), replace an
// image, or restore the original. Changes are live on the homepage within about 10 s (D22.1 / D89 edge cache); there is
// no draft step. Card links are fixed per card; the owner never types a web address here.
import { AVAILABILITY, HOMEPAGE_SLOTS, heroTextPayload, homepageImagePayload, homepagePayload } from '../model.js';
import { badge, button, clear, confirmAction, field, node, showErrors, values } from './common.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function render(ctx, view) {
  const intro = node('div', 'panel');
  intro.append(node('h2', 'h5', 'Homepage'),
    node('p', 'small text-body-secondary mb-1',
      'Change the banner and the four learning-module cards. Changes show on the homepage within about 10 seconds; '
      + 'nothing else on the site is affected. Leave a text box empty to keep the original wording.'));
  const open = node('a', 'small', 'View live homepage ↗');   // D92
  open.setAttribute('aria-label', 'View live homepage (opens in a new tab)');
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
      // D75: with no status chosen the card follows what is published (Available Now while anything is published).
      const status = row.availability;
      head.append(status ? badge(status === 'available' ? 'Available Now (your choice)' : 'Coming Soon (your choice)', status === 'available' ? 'success' : 'secondary')
        : badge('Automatic: follows published content', 'light'));
    }
    head.append(badge(row.imageId ? 'Your image' : 'Original artwork', 'light'));
    panel.append(head);

    const preview = node('img', 'img-fluid border rounded mb-2 d-block');
    preview.src = row.imageId && UUID.test(row.imageId) ? `/api/thumbs/${row.imageId}` : d.image;
    preview.alt = row.imageAlt || `Original artwork: ${d.label}`;
    preview.style.maxWidth = d.slot === 'hero' ? 'min(100%, 480px)' : 'min(100%, 240px)';
    panel.append(preview);

    panel.append(d.slot === 'hero' ? heroForm(d, row) : textForm(d, row));
    panel.append(imageForm(d, row));
    return panel;
  }

  function heroForm(d, row) {
    const LABELS = { line1: 'Heading, first line', line2: 'Heading, second line', tag1: 'Line under the heading, part 1',
      tag2: 'Line under the heading, part 2', tag3: 'Line under the heading, part 3', feature1: 'Benefit 1', feature2: 'Benefit 2',
      feature3: 'Benefit 3', feature4: 'Benefit 4' };
    const form = node('form', 'mb-3');
    form.noValidate = true;
    const saved = row.heroText || {};
    for (const [place, original] of Object.entries(d.text)) {
      form.append(field({ label: LABELS[place], name: place, value: saved[place] || '',
        attrs: { maxlength: '40', placeholder: original }, help: `Original: ${original}` }));
    }
    const save = node('button', 'btn btn-primary btn-sm', 'Save banner text');
    save.type = 'submit';
    form.append(save);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const { errors, payload } = heroTextPayload(values(form));
      if (!showErrors(form, errors)) return;
      ctx.submit(form, 'homepage-hero', async () => {
        try {
          await ctx.api.updateHomepage('hero', { version: row.version, ...payload });
        } catch (err) {
          // Without 0022 the database still moves the version: redraw so the next Save explains again instead of a 409.
          if (err.code === 'BANNER_TEXT_UNAVAILABLE') await draw();
          throw err;
        }
        await draw();
        return 'Banner text: Saved — live on homepage within ~10 seconds.';
      });
    });
    return form;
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
        { value: '', label: 'Automatic (Available Now while anything is published)' },
        ...Object.entries(AVAILABILITY).map(([value, label]) => ({ value, label }))],
      help: `Automatic opens the card as a link to ${d.link} as soon as you publish something for it, with the live count, `
        + 'and shows Coming Soon when nothing is published. Choose Available or Coming Soon to fix it yourself.' }));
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
        return `${d.label}: Saved — live on homepage within ~10 seconds.`;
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
        help: `Best size: ${d.size}. Other shapes are shown whole with white space around them. On the banner, use a picture without words; its text is edited above. Under 300 KB loads fastest.` }),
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
          return 'Original artwork restored. Saved — live on homepage within ~10 seconds.';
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
      if (!confirmAction(`Put this image on the ${d.label}? Visitors see it within about 10 seconds.`)) return;
      ctx.submit(form, `homepage-${d.slot}`, async () => {
        await ctx.api.setHomepageImage(d.slot, row.version, imageAlt, v.file);
        await draw();
        return 'Image: Saved — live on homepage within ~10 seconds.';
      });
    });
    return form;
  }

  await draw();
}
