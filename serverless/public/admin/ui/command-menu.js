// Owner page — command menu (D50-5): Ctrl/⌘+K, or the Commands button, jumps to a section or starts a new item.
// Navigation only: every action still goes through its own screen, confirmation and server authorisation.
import { button, node } from './common.js';
import { commandMatches } from '../model.js';

export function commandMenu(host, commands) {
  const dialog = node('dialog', 'command-menu');
  dialog.setAttribute('aria-label', 'Commands');
  const label = node('label', 'form-label fw-semibold', 'Go to or start');
  label.htmlFor = 'command-input';
  const input = node('input', 'form-control');
  input.id = 'command-input';
  input.type = 'search';
  input.autocomplete = 'off';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', 'command-list');
  const list = node('ul', 'command-list list-unstyled');
  list.id = 'command-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Commands');
  const empty = node('p', 'small text-body-secondary mb-0', 'No command matches.');
  empty.setAttribute('role', 'status');
  dialog.append(label, input, list, empty);
  document.body.append(dialog);

  let shown = [];
  let active = 0;
  const run = (command) => {
    dialog.close();
    command.run();
  };
  const paint = () => {
    shown = commandMatches(commands, input.value);
    active = Math.min(active, Math.max(0, shown.length - 1));
    list.replaceChildren();
    shown.forEach((c, i) => {
      const li = node('li', `command-item${i === active ? ' active' : ''}`, c.label);
      li.id = `command-${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === active));
      li.addEventListener('click', () => run(c));
      list.append(li);
    });
    if (shown.length) input.setAttribute('aria-activedescendant', `command-${active}`);
    else input.removeAttribute('aria-activedescendant');
    empty.hidden = shown.length > 0;
  };
  input.addEventListener('input', () => { active = 0; paint(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (shown.length) active = (active + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
      paint();
      list.children[active]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (shown[active]) run(shown[active]);
    }
  });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  const open = () => {
    input.value = '';
    active = 0;
    paint();
    dialog.showModal();
    input.focus();
  };
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && String(e.key).toLowerCase() === 'k') {
      e.preventDefault();
      if (dialog.open) dialog.close();
      else open();
    }
  });
  host.append(button('Commands (Ctrl K)', open, 'outline-secondary', 'sm'));
}
