// Owner page — a course's prices and validity (REQ-CMS-07). Prices are owner data; checkout
// reads the server record only, and a price change never alters an existing order.
import { formatPaise, formatValidity, rupeesToPaise, validatePlan } from '../model.js';
import { badge, button, confirmAction, field, node, showErrors, values } from './common.js';

// `ops` lets a mock test reuse this editor with its own plan endpoints (migration 0009).
export function renderPlans(ctx, course, redraw, ops = null) {
  const api = ops || {
    create: (id, b) => ctx.api.createPlan(id, b),
    update: (id, b) => ctx.api.updatePlan(id, b),
    archive: (id, version, archived) => ctx.api.archivePlan(id, version, archived),
  };
  const panel = node('div', 'panel');
  panel.append(node('h3', 'h5', 'Prices and validity'),
    node('p', 'small text-body-secondary', 'Students can buy only plans marked "on sale". Changing a price never changes an order already placed.'));

  const live = (course.plans || []).filter((p) => !p.archivedAt);
  const table = node('table', 'table table-sm align-middle');
  const head = node('thead');
  const hr = node('tr');
  for (const t of ['Validity', 'Price', 'Status', '']) hr.append(node('th', '', t));
  head.append(hr);
  const body = node('tbody');
  if (!live.length) {
    const tr = node('tr');
    const td = node('td', 'text-body-secondary', 'No prices yet. Add the first plan below.');
    td.colSpan = 4;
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
  tr.append(node('td', '', formatValidity(p.validityDays)), node('td', '', formatPaise(p.pricePaise)));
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
  const archive = button('Remove', () => {
    if (!confirmAction(`Remove the ${formatValidity(p.validityDays)} plan? Existing orders are not affected.`)) return;
    ctx.submit(archive, `plan-${p.id}`, async () => {
      await api.archive(p.id, p.version, true);
      await redraw();
      return 'Plan removed.';
    });
  }, 'outline-danger');
  actions.append(toggle, ' ', edit, ' ', archive);
  tr.append(st, actions);
  return tr;
}

function addForm(ctx, course, redraw, api) {
  const form = node('form', 'row g-2 align-items-end');
  form.noValidate = true;
  const days = field({ label: 'Validity (days)', name: 'validityDays', type: 'number', attrs: { min: '1', max: '3650', step: '1', placeholder: 'e.g. 180' } });
  const price = field({ label: 'Price (₹)', name: 'price', attrs: { inputmode: 'decimal', placeholder: 'e.g. 499' } });
  const sale = field({ label: 'On sale now', name: 'onSale', type: 'checkbox' });
  const add = node('button', 'btn btn-outline-primary', 'Add plan');
  add.type = 'submit';
  for (const [el, cls] of [[days, 'col-sm-3'], [price, 'col-sm-3'], [sale, 'col-sm-3'], [add, 'col-sm-auto']]) {
    const col = node('div', cls);
    col.append(el);
    form.append(col);
  }
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = values(form);
    if (!showErrors(form, validatePlan(v))) return;
    ctx.submit(form, `plan-new-${course.id}`, async () => {
      await api.create(course.id, { validityDays: Number(v.validityDays), pricePaise: rupeesToPaise(v.price), onSale: v.onSale });
      form.reset();
      await redraw();
      return 'Plan added.';
    });
  });
  return form;
}
