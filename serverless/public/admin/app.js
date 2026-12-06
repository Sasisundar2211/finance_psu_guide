// Owner CMS page boot and tab routing (REQ-CMS-01..10). Server calls go through admin/model.js
// only; every owner operation is authorised again by the Worker and the database, so hiding
// or showing tabs here is presentation, never authorisation.
import { ApiError, createApi, createLocks } from './model.js';
import { banner, button, clear, formMessage, node, notify, setBusy, toastRegion } from './ui/common.js';
import { commandMenu } from './ui/command-menu.js';

const TABS = ['courses', 'resources', 'papers', 'question-sets', 'mocks', 'practice', 'blog', 'announcements', 'homepage', 'students', 'analytics'];
// D80: one plain line under the tabs saying what each one is for.
const SUBTITLES = Object.freeze({
  courses: 'Create bundles (courses) from Study Resources, Model Question Sets and Previous Papers, and set Free or Paid ₹ prices',
  resources: 'Create Subjects → Chapters → Batch-upload Notes, MCQs & Mind Maps',
  papers: 'Upload exam papers to the protected PDF viewer',
  'question-sets': 'Create exam folders → Topics → Upload question-set PDFs',
  practice: 'Add practice questions students answer chapter by chapter',
  mocks: 'Import MCQ PDFs into timed quizzes with set attempts',
  blog: 'Write and publish articles for the public blog',
  announcements: 'Publish a notice to trigger the live website popup',
  homepage: 'Edit the homepage banner, cards and text',
  students: 'Find a student and see or change their access',
  analytics: 'Visits, sign-ups, sales and test activity',
});
const view = document.getElementById('view');
const tabs = document.getElementById('tabs');

const ctx = {
  api: null,
  locks: createLocks(),
  catalog: null,
  dirty: false,
  async refresh() {
    // D86: item prices load beside the catalogue; a database before 0035 (404) just shows no price controls.
    const [catalog, prices] = await Promise.all([ctx.api.catalog(), ctx.api.itemPrices().catch(() => null)]);
    ctx.catalog = catalog;
    ctx.itemPrices = prices;
    return ctx.catalog;
  },
  /**
   * Run one form/button action: one request at a time per key, controls disabled meanwhile,
   * the outcome shown next to the form. `fn` returns the success message, or { message, undo } where `undo` reverses
   * the action and returns its own message (or throws).
   */
  async submit(target, key, fn) {
    const form = target.tagName === 'FORM' ? target : target.closest('form');
    const out = await ctx.locks.run(key, async () => {
      setBusy(target, true);
      if (form) formMessage(form, 'Working…', 'info');
      try {
        const result = await fn();
        const message = (typeof result === 'string' ? result : result?.message) || 'Saved.';
        const undo = result?.undo;
        // A successful action usually re-renders its screen; if its form is gone, confirm with a notification.
        if (form && form.isConnected) formMessage(form, message, 'success');
        if (undo || !form || !form.isConnected) notify(message, undo ? { action: { label: result.undoLabel || 'Undo', run: () => ctx.runUndo(key, undo) } } : {});
        ctx.dirty = false;
        return true;
      } catch (err) {
        const text = err instanceof ApiError ? err.message : 'Something went wrong. Nothing was confirmed; reload and check.';
        if (form) formMessage(form, text, 'danger');
        else banner(text, 'danger');
        if (err instanceof ApiError && err.code === 'SESSION_ENDED') banner(err.message, 'warning');
        return false;
      } finally {
        setBusy(target, false);
      }
    });
    return out.skipped ? false : out.value;
  },
  /**
   * Reverse a just-finished action. The server still authorises it; a refusal is reported, never hidden. An undo reads
   * the row's current version first, so a status change made elsewhere meanwhile is overwritten, by the owner's own click.
   */
  async runUndo(key, undo) {
    const out = await ctx.locks.run(key, async () => {
      try {
        notify(await undo() || 'Undone.');
      } catch (err) {
        notify(err instanceof ApiError ? err.message : 'Could not undo. Reload and check.', { kind: 'danger', timeout: 20000 });
      }
    });
    if (out.skipped) notify('Another change to this item is still running. Nothing was undone.', { kind: 'danger', timeout: 20000 });
  },
  /** Redraw whichever tab is open now, from fresh data (an undo may outlive the screen that offered it). */
  async rerender() {
    await ctx.refresh();
    await show(location.hash.slice(1));
  },
};

view.addEventListener('input', () => { ctx.dirty = true; });

// A slow tab must not draw over the one chosen after it: each render gets its own host, and only the newest stays in #view.
let showing = 0;

async function show(tab) {
  if (!TABS.includes(tab)) tab = 'courses';
  if (ctx.dirty && !window.confirm('You have unsaved changes on this screen. Leave without saving?')) return;
  ctx.dirty = false;
  showing += 1;
  const mine = showing;
  for (const b of tabs.querySelectorAll('[data-tab]')) {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-current', on ? 'page' : 'false');
    // The tab row scrolls on narrow screens: keep the current tab visible (no page scroll, no animation).
    if (on && b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  if (location.hash !== `#${tab}`) history.replaceState(null, '', `#${tab}`);
  clear(view).append(node('p', 'text-body-secondary', 'Loading…'));
  let mod;
  try {
    mod = await import(`./ui/${tab}.js`);
  } catch (err) {
    // A missing module means the section is not built yet; any other failure is a defect and
    // must be visible to the developer (console), not disguised as "not built".
    console.error('owner page: could not load section', tab, err);
    if (mine === showing) clear(view).append(node('div', 'alert alert-secondary', 'This section is not available in this development slice.'));
    return;
  }
  if (mine !== showing) return;
  const host = node('div');
  clear(view).append(node('p', 'tab-subtitle text-body-secondary', SUBTITLES[tab]), host);
  try {
    await mod.render(ctx, host);
  } catch (err) {
    if (mine === showing) clear(host).append(node('div', 'alert alert-danger',
      err instanceof ApiError ? err.message : 'This section could not be loaded. Reload the page to try again.'));
  }
}

async function boot() {
  if (!window.PSU || typeof window.PSU.apiFetch !== 'function') {
    banner('The sign-in client did not load. Reload the page.', 'danger');
    return;
  }
  ctx.api = createApi((url, init) => window.PSU.apiFetch(url, init));
  try {
    await ctx.refresh(); // owner-only, server-authorised: 403 for anyone else
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) {
      banner('', 'info');
      clear(view).append(
        node('h2', 'h4', 'Owner access required'),
        node('p', '', 'This account is signed in but is not a content owner, so the content manager is not available.'),
      );
      return;
    }
    if (err instanceof ApiError && err.code === 'SESSION_ENDED') {
      banner(err.message, 'warning');
      return;
    }
    banner(err instanceof ApiError ? err.message : 'The content manager could not start.', 'danger');
    clear(view).append(button('Try again', () => location.reload(), 'primary', ''));
    return;
  }
  banner('', 'info');
  tabs.hidden = false;
  document.getElementById('pillar-guide').hidden = false;
  toastRegion();
  commandMenu(tabs, [
    ...[...tabs.querySelectorAll('[data-tab]')].map((b) => ({ label: `Go to ${b.textContent}`, run: () => show(b.dataset.tab) })),
    ...[['New course', 'courses'], ['New blog post', 'blog'], ['New announcement', 'announcements']].map(([label, tab]) => ({
      label,
      run: async () => {
        await show(tab);
        view.querySelector('form input:not([type=hidden]), form textarea')?.focus();
      },
    })),
  ]);
  tabs.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) show(b.dataset.tab);
  });
  window.addEventListener('hashchange', () => show(location.hash.slice(1)));
  window.addEventListener('beforeunload', (e) => {
    if (ctx.dirty) e.preventDefault();
  });
  show(location.hash.slice(1));
}

boot();
