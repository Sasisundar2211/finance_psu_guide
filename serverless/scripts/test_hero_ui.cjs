// REQ-WEB-01/06, REQ-COURSE-05: the public hero demo uses authored sample
// content, not formal mock answer keys. This adapter verifies shipped JS state;
// browser layout, touch, and assistive-technology behavior need separate checks.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup({ reducedMotion = false, width = 1440 } = {}) {
  let activeElement = null;
  const animations = [];
  class Element {
    constructor(dataset = {}) {
      this.dataset = dataset; this.attrs = {}; this.handlers = {};
      this.hidden = false; this.disabled = false; this.checked = false;
      this.textContent = ''; this.parentElement = null; this.style = {};
      const classes = new Set();
      this.classList = { add: key => classes.add(key), remove: key => classes.delete(key),
        toggle: (key, on) => on ? classes.add(key) : classes.delete(key), contains: key => classes.has(key) };
    }
    setAttribute(key, value) { this.attrs[key] = String(value); if (key === 'tabindex') this.tabIndex = Number(value); }
    getAttribute(key) { return this.attrs[key] ?? null; }
    removeAttribute(key) { delete this.attrs[key]; }
    addEventListener(type, handler) { (this.handlers[type] ||= []).push(handler); }
    focus(options) { activeElement = this; this.focusOptions = options; }
    scrollIntoView(options) { (this.scrollCalls ||= []).push(options); }
    matches(selector) {
      if (selector === 'label') return this.tagName === 'LABEL';
      if (selector === '[data-hero-tab]') return 'heroTab' in this.dataset;
      if (selector === '[data-demo-answer]') return 'demoAnswer' in this.dataset;
      return false;
    }
    closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) || null; }
    contains(element) { return element === this || element?.parentElement === this; }
    dispatch(type, detail = {}) {
      const event = { type, target: this, key: '', defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; }, ...detail };
      let current = this;
      while (current) {
        event.currentTarget = current;
        (current.handlers[type] || []).forEach(handler => handler(event));
        current = current.parentElement;
      }
      return event;
    }
    click(detail = 1) { if (!this.disabled) return this.dispatch('click', { detail }); }
    animate() {
      const animation = { cancelled: false, cancel() { this.cancelled = true; },
        finished: new Promise(() => {}) };
      animations.push(animation); return animation;
    }
    getAnimations() { return animations.filter(animation => !animation.cancelled); }
  }
  const names = ['material', 'practice', 'exam', 'support'];
  const root = new Element(), tablist = new Element(); tablist.parentElement = root;
  const tabs = names.map((name, index) => {
    const tab = new Element({ heroTab: name });
    tab.id = 'hero-tab-' + name; tab.parentElement = tablist;
    tab.setAttribute('aria-selected', String(index === 0)); tab.setAttribute('tabindex', index === 0 ? '0' : '-1');
    return tab;
  });
  const panels = names.map((name, index) => {
    const panel = new Element({ heroPanel: name });
    panel.id = 'hero-panel-' + name; panel.hidden = index !== 0; panel.parentElement = root;
    return panel;
  });
  const choices = new Element(); choices.disabled = true;
  const answers = ['earned', 'cash', 'invoice'].map(value => {
    const label = new Element(); label.tagName = 'LABEL'; label.parentElement = choices;
    const answer = new Element({ demoAnswer: '' }); answer.value = value; answer.parentElement = label; return answer;
  });
  choices.parentElement = root;
  const feedback = new Element(); feedback.hidden = true;
  const reset = new Element(); reset.disabled = true; reset.parentElement = root;
  const singles = { '[data-hero-tabs]': tablist, '[data-demo-choices]': choices,
    '[data-demo-feedback]': feedback, '[data-demo-reset]': reset };
  const multis = { '[data-hero-tab]': tabs, '[data-hero-panel]': panels, '[data-demo-answer]': answers };
  root.querySelector = selector => singles[selector] || null;
  root.querySelectorAll = selector => multis[selector] || [];
  tablist.querySelectorAll = selector => multis[selector] || [];
  choices.querySelectorAll = selector => multis[selector] || [];
  const document = { querySelector: selector => selector === '[data-hero]' ? root : null,
    querySelectorAll: selector => multis[selector] || [], get activeElement() { return activeElement; } };
  const motionListeners = [];
  const motion = { matches: reducedMotion, addEventListener(type, handler) { motionListeners.push(handler); } };
  const matchMedia = () => motion;
  let source = fs.readFileSync(require('node:path').join(__dirname, '../public/static/js/hero.js'), 'utf8');
  source = source.replace(/^\s*<script[^>]*>/, '').replace(/<\/script>\s*$/, '')
    .replaceAll('{% verbatim %}', '').replaceAll('{% endverbatim %}', '');
  vm.runInNewContext(source, { document, window: { matchMedia, innerWidth: width }, matchMedia,
    requestAnimationFrame: fn => fn(), console });
  return { root, tablist, tabs, panels, choices, answers, feedback, reset, animations,
    active: () => activeElement,
    reduceMotion() { motion.matches = true; motionListeners.forEach(handler => handler()); },
    choose(value) {
      if (choices.disabled) return;
      answers.forEach(answer => { answer.checked = answer.value === value; });
      answers.find(answer => answer.value === value).dispatch('change');
    } };
}

function selected(app, index) {
  app.tabs.forEach((tab, current) => {
    assert.equal(tab.getAttribute('aria-selected'), String(current === index));
    assert.equal(tab.tabIndex, current === index ? 0 : -1);
    assert.equal(app.panels[current].hidden, current !== index);
  });
}

test('all four tabs activate exactly one corresponding panel', () => {
  const app = setup();
  assert.equal(app.choices.disabled, false);
  selected(app, 0);
  app.tabs.forEach((tab, index) => { tab.click(); selected(app, index); });
});

test('arrow keys wrap and Home/End activate and focus the correct tab', () => {
  const app = setup();
  for (const [from, key, to] of [[0, 'ArrowLeft', 3], [3, 'ArrowRight', 0],
    [0, 'ArrowUp', 3], [3, 'ArrowDown', 0], [0, 'End', 3], [3, 'Home', 0]]) {
    app.tabs[from].click();
    const event = app.tabs[from].dispatch('keydown', { key });
    assert.equal(event.defaultPrevented, true);
    selected(app, to); assert.equal(app.active(), app.tabs[to]);
  }
});

test('demo feedback explains correct and incorrect choices; reset clears and restores focus', () => {
  const app = setup(); app.tabs[1].click();
  app.choose('cash');
  assert.equal(app.feedback.hidden, false);
  assert.equal(app.feedback.dataset.correct, 'false');
  assert.match(app.feedback.textContent, /earned|earn|accrual/i);
  assert.equal(app.reset.disabled, false);
  app.reset.click();
  assert.equal(app.answers.some(answer => answer.checked), false);
  assert.equal(app.feedback.hidden, true);
  assert.equal(app.active(), app.answers[0]);
  app.choose('earned');
  assert.match(app.feedback.textContent, /correct/i);
  assert.equal(app.feedback.hidden, false);
});

test('changing tabs retains the selected demo answer and feedback', () => {
  const app = setup(); app.tabs[1].click(); app.choose('earned');
  const feedback = app.feedback.textContent;
  app.tabs[3].click(); app.tabs[1].click();
  assert.equal(app.answers[0].checked, true);
  assert.equal(app.feedback.textContent, feedback);
  assert.equal(app.feedback.hidden, false);
});

test('reduced motion switches panels without animation', () => {
  const app = setup({ reducedMotion: true });
  app.tabs[1].click(); app.tabs[3].click(); selected(app, 3);
  assert.equal(app.animations.length, 0);
});

test('rapid switching cancels previous animations and keeps the final panel selected', () => {
  const app = setup();
  app.tabs[1].click(); const previous = [...app.animations];
  app.tabs[2].click(); app.tabs[3].click(); selected(app, 3);
  assert.ok(previous.length > 0);
  assert.ok(previous.every(animation => animation.cancelled));
});

test('reselecting an active feature preserves its animation and state without replay', () => {
  const app = setup();
  app.tabs[0].click();
  assert.equal(app.animations.length, 0);
  app.tabs[1].click();
  const animation = app.animations[0];
  app.tabs[1].click(); selected(app, 1);
  assert.equal(app.animations.length, 1);
  assert.equal(Boolean(animation.cancelled), false);
});


test('Space and keyboard-origin click activate tabs without motion', () => {
  const app = setup();
  const event = app.tabs[2].dispatch('keydown', { key: ' ' });
  assert.equal(event.defaultPrevented, true); selected(app, 2);
  app.tabs[3].click(0); selected(app, 3);
  assert.equal(app.animations.length, 0);
});

test('changing reduced-motion preference cancels a current animation', () => {
  const app = setup(); app.tabs[1].click();
  assert.equal(app.animations.length, 1);
  app.reduceMotion();
  assert.equal(app.animations[0].cancelled, true);
  app.tabs[2].click(); selected(app, 2);
  assert.equal(app.animations.length, 1);
});


for (const [width, reducedMotion, behavior] of [[390, false, 'smooth'], [767, true, 'auto']]) {
  test('mobile pointer selection focuses and reveals panel at ' + width + 'px with ' + behavior + ' scrolling', () => {
    const app = setup({ width, reducedMotion });
    app.tabs[1].click(); selected(app, 1);
    assert.equal(app.active(), app.panels[1]);
    assert.equal(app.panels[1].focusOptions.preventScroll, true);
    assert.equal(app.panels[1].scrollCalls.length, 1);
    assert.equal(app.panels[1].scrollCalls[0].behavior, behavior);
    assert.equal(app.panels[1].scrollCalls[0].block, 'start');
  });
}

test('mobile keyboard activation preserves tab focus and does not programmatically scroll', () => {
  const app = setup({ width: 390 });
  app.tabs[1].focus(); app.tabs[1].click(0); selected(app, 1);
  assert.equal(app.active(), app.tabs[1]);
  app.tabs[1].dispatch('keydown', { key: 'ArrowDown' }); selected(app, 2);
  assert.equal(app.active(), app.tabs[2]);
  assert.equal(app.panels.some(panel => panel.scrollCalls?.length), false);
  assert.equal(app.animations.length, 0);
});

test('desktop pointer selection does not move focus or programmatically scroll panels', () => {
  const app = setup({ width: 768 });
  app.tabs[1].focus(); app.tabs[1].click(); selected(app, 1);
  assert.equal(app.active(), app.tabs[1]);
  assert.equal(app.panels.some(panel => panel.scrollCalls?.length), false);
});
