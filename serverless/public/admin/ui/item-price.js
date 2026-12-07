// Owner page — D86 Free / Paid for one item: a subject, chapter, document, previous paper, question set or mock test.
// The ₹ price is display and intent only: checkout re-reads it inside the database (app_private.cms_create_order).
// Subjects, chapters and mock tests have a Free switch; a document is Free or Paid by "Who can open it".
import { badge, button, field, node, notify, values } from './common.js';

/** "199" or "199.50" → paise (₹1 … ₹1,00,000); anything else → null. */
export function rupeesToPaise(v) {
  const s = String(v ?? '').trim().replace(/,/g, '');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(s)) return null;
  const p = Math.round(Number(s) * 100);
  return p >= 100 && p <= 10_000_000 ? p : null;
}

export const rupees = (paise) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** The price + days inputs an upload form shows next to "Who can open them". */
export function priceFields(what = 'each document') {
  return [
    field({ label: `Price for ${what} (₹, optional; leave blank to sell only through a course or bundle)`, name: 'priceRupees',
            attrs: { inputmode: 'decimal', autocomplete: 'off' } }),
    field({ label: 'Access days after purchase', name: 'validityDays', type: 'number', value: '365', attrs: { min: '1', max: '3650' } }),
  ];
}

/** The form's price as the API body, null when left blank; throws a message the owner can act on. */
export function readPrice(v) {
  if (!String(v.priceRupees ?? '').trim()) return null;
  const pricePaise = rupeesToPaise(v.priceRupees);
  const validityDays = Number(v.validityDays);
  if (pricePaise === null) throw new Error('Enter a price from ₹1 to ₹1,00,000, for example 199 or 199.50.');
  if (!Number.isInteger(validityDays) || validityDays < 1 || validityDays > 3650) throw new Error('Access days must be a whole number from 1 to 3650.');
  return { pricePaise, validityDays, onSale: true };
}

/** What the owner set for one item, from ctx.itemPrices (null on a database before 0035). */
export function itemState(ctx, id) {
  const p = ctx.itemPrices;
  return { free: Boolean(p?.free?.some((f) => f.id === id)), price: p?.prices?.find((x) => x.targetId === id) || null };
}

/** One-line summary for a row: "Free", "₹199 / 365 days", "₹199 / 365 days (off sale)" or "Paid, no price set". */
export function priceLabel({ free, price }) {
  if (free) return 'Free';
  if (!price) return 'Paid, no price set';
  return `${rupees(price.pricePaise)} / ${price.validityDays} days${price.onSale ? '' : ' (off sale)'}`;
}

/**
 * The Free / Paid control for an existing item. kind: 'subject' | 'chapter' | 'mock' | 'asset'.
 * paidByPolicy: for a document, false when "Who can open it" already makes it Free (then no price is offered).
 */
export function itemPricing(ctx, { kind, id, title, redraw, paidByPolicy = true }) {
  const box = node('div', 'item-pricing d-flex flex-wrap align-items-center gap-1');
  if (!ctx.itemPrices) return box;                                    // before 0035: nothing to show
  const st = itemState(ctx, id);
  box.dataset.itemPricing = id;
  const save = async (b, fn) => ctx.submit(b, `price-${id}`, async () => { const msg = await fn(); await ctx.refresh(); await redraw(); return msg; });
  if (kind !== 'asset') {
    const group = node('div', 'btn-group btn-group-sm');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', `Free or Paid: ${title}`);
    for (const [label, free] of [['Free', true], ['Paid', false]]) {
      const b = button(label, () => {
        if (free === st.free) return;
        save(b, async () => {
          await ctx.api.setItemFree(kind, id, free);
          return free ? `"${title}" is Free for signed-in students${kind === 'mock' ? '' : ', with everything inside it'}.` : `"${title}" is Paid.`;
        });
      }, free === st.free ? 'primary' : 'outline-primary');
      b.setAttribute('aria-pressed', String(free === st.free));
      group.append(b);
    }
    box.append(group);
    if (kind !== 'mock') box.append(node('span', 'small text-body-secondary', `Free opens every ${kind === 'subject' ? 'chapter and document' : 'document'} inside it to signed-in students.`));
    else box.append(node('span', 'small text-body-secondary', 'Free removes this test’s prices. Adding a price makes it Paid and locks it at once (D91).'));
  }
  if (st.free || !paidByPolicy) { box.append(badge('Free', 'success')); return box; }
  box.append(badge(priceLabel(st), st.price ? 'light border' : 'warning'));
  if (kind === 'mock') return box;                                     // a paid mock test keeps its standalone plans
  const form = node('form', 'd-flex flex-wrap align-items-end gap-1');
  form.noValidate = true;
  const [p, d] = priceFields(title);
  if (st.price) {
    p.querySelector('input').value = String(st.price.pricePaise / 100);
    d.querySelector('input').value = String(st.price.validityDays);
  }
  const ok = node('button', 'btn btn-sm btn-outline-primary', st.price ? 'Save price' : 'Set price');
  ok.type = 'submit';
  form.append(p, d, ok);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    let body;
    try { body = readPrice(values(form)); } catch (err) { notify(err.message, { kind: 'danger' }); return; }
    if (!body) return;
    save(ok, async () => {
      await ctx.api.setItemPrice(kind, id, { ...body, onSale: st.price ? st.price.onSale : true });
      return `"${title}" now costs ${rupees(body.pricePaise)} for ${body.validityDays} days.`;
    });
  });
  box.append(form);
  if (st.price) {
    const sale = button(st.price.onSale ? 'Take off sale' : 'Put on sale', () => save(sale, async () => {
      await ctx.api.setItemPrice(kind, id, { pricePaise: st.price.pricePaise, validityDays: st.price.validityDays, onSale: !st.price.onSale });
      return st.price.onSale ? `"${title}" is off sale.` : `"${title}" is on sale.`;
    }));
    const rm = button('Remove price', () => save(rm, async () => {
      await ctx.api.clearItemPrice(id);
      return `"${title}" has no price: it opens only through a course, bundle or parent that includes it.`;
    }));
    box.append(sale, rm);
  }
  return box;
}
