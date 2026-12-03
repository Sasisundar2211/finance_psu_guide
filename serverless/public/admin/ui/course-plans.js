// Owner page — a course's prices and validity (REQ-CMS-07). Prices are owner data; checkout
// reads the server record only, and a price change never alters an existing order.
import { formatPaise, formatValidity, rupeesToPaise, validatePlan } from '../model.js';
import { badge, button, confirmAction, field, node, safeDelete, showErrors, values } from './common.js';

// `ops` lets a mock test reuse this editor with its own plan endpoints (migration 0009).
export function renderPlans(ctx, course, redraw, ops = null) {
  const api = ops || {
    create: (id, b) => ctx.api.createPlan(id, b),
    update: (id, b) => ctx.api.updatePlan(id, b),
    archive: (id, version, archived) => ctx.api.archivePlan(id, version, archived),
    remove: (id, version) => ctx.api.deletePlan(id, version),   // D80: course plans only (0032)
  };
  const panel = node('div', 'panel');
  panel.append(node('h3', 'h5', 'Prices and validity'),
    node('p', 'small text-body-secondary', 'Students can buy only plans marked "on sale". Changing a price never changes an order already placed.'));

  const live = (course.plans || []).filter((p) => !p.archivedAt);
  const table = node('table', 'table table-sm align-middle');
  const head = node('thead');
  const hr = node('tr');
  for (const t of ['Validity', 'Price', 'Original price', 'Status', '']) hr.append(node('th', '', t));
  head.append(hr);
  const body = node('tbody');
  if (!live.length) {
    const tr = node('tr');
    const td = node('td', 'text-body-secondary', 'No prices yet. Add the first plan below.');
    td.colSpan = 5;
    tr.append(td);
    body.append(tr);
  }
  for (const p of live) body.append(planRow(ctx, p, redraw, api));
  table.append(head, body);
  panel.append(table, addForm(ctx, course, redraw, api));
  return panel;
}

function planRow(ctx, p, redraw, api) {
  const tr = node('tr');
  // D36-2: the optional original price is shown struck through on the public card; blank = not shown.
  tr.append(node('td', '', formatValidity(p.validityDays)), node('td', '', formatPaise(p.pricePaise)),
    node('td', 'text-body-secondary', p.originalPricePaise ? formatPaise(p.originalPricePaise) : '—'));
  const st = node('td');
  st.append(p.onSale ? badge('On sale', 'success') : badge('Not on sale', 'secondary'));
  const actions = node('td', 'text-end');
  const toggle = button(p.onSale ? 'Stop selling' : 'Put on sale', () => {
    ctx.submit(toggle, `plan-${p.id}`, async () => {
      await api.update(p.id, { version: p.version, onSale: !p.onSale });
      await redraw();
      return p.onSale ? 'Plan taken off sale.' : 'Plan is on sale.';
    });
  });
  const edit = button('Change price', () => {
    const text = window.prompt(`New price in ₹ for ${formatValidity(p.validityDays)}:`, String(p.pricePaise / 100));
    if (text === null) return;
    const paise = rupeesToPaise(text);
    if (paise === null || paise < 100) {
      window.alert('Enter a price between ₹1 and ₹1,00,000.');
      return;
    }
    ctx.submit(edit, `plan-${p.id}`, async () => {
      await api.update(p.id, { version: p.version, pricePaise: paise });
      await redraw();
      return `Price set to ${formatPaise(paise)}.`;
    });
  });
  const original = button('Original price', () => {
    const text = window.prompt(`Original (struck-through) price in ₹ for ${formatValidity(p.validityDays)}. Leave blank to show no discount:`,
      p.originalPricePaise ? String(p.originalPricePaise / 100) : '');
    if (text === null) return;
    const blank = text.trim() === '';
    const paise = blank ? null : rupeesToPaise(text);
    if (!blank && (paise === null || paise <= p.pricePaise)) {
      window.alert(`Enter an amount higher than ${formatPaise(p.pricePaise)}, or leave it blank.`);
      return;
    }
    ctx.submit(original, `plan-${p.id}`, async () => {
      await api.update(p.id, { version: p.version, originalPricePaise: paise });
      await redraw();
      return paise ? `Original price set to ${formatPaise(paise)}.` : 'Original price removed (no discount shown).';
    });
  });
  const archive = button('Remove', () => {
    if (!confirmAction(`Remove the ${formatValidity(p.validityDays)} plan? Existing orders are not affected.`)) return;
    ctx.submit(archive, `plan-${p.id}`, async () => {
      await api.archive(p.id, p.version, true);
      await redraw();
      return 'Plan removed.';
    });
  }, 'outline-danger');
  actions.append(toggle, ' ', edit, ' ', original, ' ', archive);
  if (api.remove) {
    const del = button('Delete', () => safeDelete(ctx, {
      target: del, title: `the ${formatValidity(p.validityDays)} plan`,
      what: `This deletes the ${formatPaise(p.pricePaise)} / ${formatValidity(p.validityDays)} plan.`,
      run: async () => { await api.remove(p.id, p.version); await redraw(); return 'Plan deleted.'; },
      fallback: { label: 'Remove from sale instead', run: async () => { await api.archive(p.id, p.version, true); await redraw(); return 'Plan removed from sale. Existing orders are kept.'; } },
    }), 'outline-danger');
    actions.append(' ', del);
  }
  tr.append(st, actions);
  return tr;
}

function addForm(ctx, course, redraw, api) {
  const form = node('form', 'row g-2 align-items-end');
  form.noValidate = true;
  const days = field({ label: 'Validity (days)', name: 'validityDays', type: 'number', attrs: { min: '1', max: '3650', step: '1', placeholder: 'e.g. 180' } });
  const price = field({ label: 'Price (₹)', name: 'price', attrs: { inputmode: 'decimal', placeholder: 'e.g. 499' } });
  const original = field({ label: 'Original price (₹, optional)', name: 'originalPrice', attrs: { inputmode: 'decimal', placeholder: 'e.g. 699' } });
  const sale = field({ label: 'On sale now', name: 'onSale', type: 'checkbox' });
  const add = node('button', 'btn btn-outline-primary', 'Add plan');
  add.type = 'submit';
  for (const [el, cls] of [[days, 'col-sm-2'], [price, 'col-sm-2'], [original, 'col-sm-3'], [sale, 'col-sm-2'], [add, 'col-sm-auto']]) {
    const col = node('div', cls);
    col.append(el);
    form.append(col);
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = values(form);
    const errors = validatePlan(v);
    const originalPaise = String(v.originalPrice || '').trim() === '' ? null : rupeesToPaise(v.originalPrice);
    if (String(v.originalPrice || '').trim() !== '' && (originalPaise === null || originalPaise <= (rupeesToPaise(v.price) || 0))) {
      errors.originalPrice = 'Leave blank, or enter an amount higher than the price.';
    }
    if (!showErrors(form, errors)) return;
    ctx.submit(form, `plan-new-${course.id}`, async () => {
      await api.create(course.id, { validityDays: Number(v.validityDays), pricePaise: rupeesToPaise(v.price), onSale: v.onSale,
        ...(originalPaise ? { originalPricePaise: originalPaise } : {}) });
      form.reset();
      await redraw();
      return 'Plan added.';
    });
  });
  return form;
}
