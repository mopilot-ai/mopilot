// src/components/harnessPicker/ModelSearch.tsx: the picker's search field, starred models, numbered rows, folded older models, empty and signed-out states.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { $, $$, click, fire, flush, mount } from './support/composer-kit.ts';
import { favoriteKey } from '../src/harness/modelSearch.ts';

const { ModelSearch } = await import('../src/components/harnessPicker/ModelSearch.tsx');
const { MenuList } = await import('../src/components/ui/MenuList.tsx');
const { useStore } = await import('../src/store/core.ts');
const { takePickerNumber } = await import('../src/lib/pickerNumberKeys.ts');

const picked: string[] = [];
const model = (agent: string, id: string, label: string, over: Record<string, unknown> = {}) => ({
  agent,
  agentLabel: agent === 'claude' ? 'Claude Code' : agent,
  id,
  label,
  icon: h('i', { className: 'mark' }),
  current: false,
  pick: () => void picked.push(`${agent}:${id}`),
  ...over,
});
const BASE = [
  model('claude', 'opus', 'Opus 5.5', { current: true }),
  model('claude', 'sonnet', 'Sonnet 5.5'),
  model('codex', 'gpt', 'GPT-5.5'),
  model('claude', 'opus-4', 'Opus 4', { more: true }),
];
const SIGNED_OUT = [
  { agent: 'agy', label: 'Antigravity', icon: h('i'), signInLabel: 'Sign in', signIn: () => void picked.push('signin:agy') },
];

let searching: boolean[] = [];
async function open(models: any[] = BASE, signedOut: any[] = []) {
  picked.length = 0;
  searching = [];
  useStore.setState((s: any) => ({ prefs: { ...s.prefs, modelFavorites: [] } }));
  const m = await mount(
    h(
      MenuList as any,
      { label: 'Harness' },
      h(
        ModelSearch as any,
        { models, signedOut, onSearching: (v: boolean) => searching.push(v) },
        h('div', { className: 'rows' }, 'harness rows'),
      ),
    ),
  );
  await flush(20);
  return m;
}
const input = () => $('input[aria-label="Search models"]') as HTMLInputElement;
const type = async (text: string) => {
  const el = input();
  const set = Object.getOwnPropertyDescriptor((window as any).HTMLInputElement.prototype, 'value')!.set!;
  set.call(el, text);
  await fire(el, new (window as any).Event('input', { bubbles: true }));
  await flush(20);
};
const keydown = (el: Element | Document, key: string, init: Record<string, unknown> = {}) =>
  fire(el, new (window as any).KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
const titles = () => $$('.mp-model .menu-title').map((e) => e.textContent);

test('the field takes focus when the list opens; with nothing typed and nothing starred the harness rows stand alone', async () => {
  const m = await open();
  try {
    assert.equal(document.activeElement, input());
    assert.equal($('.rows').textContent, 'harness rows');
    assert.deepEqual(titles(), []);
    assert.equal($$('.hp-head').length, 0);
    assert.equal(searching.at(-1), false);
  } finally {
    await m.unmount();
  }
});

test('typing lists matches from every agent, hides the harness rows, and says it to the caller; clearing brings them back', async () => {
  const m = await open();
  try {
    await type('5.5');
    assert.equal(searching.at(-1), true);
    assert.deepEqual(titles(), ['Opus 5.5', 'Sonnet 5.5', 'GPT-5.5']);
    assert.equal($('.rows'), null);
    // the agent under each name; the one in use is checked
    assert.equal($('.mp-model .menu-desc').textContent, 'Claude Code');
    assert.equal($('.mp-model [role=menuitemradio]').getAttribute('aria-checked'), 'true');
    await type('');
    assert.equal(searching.at(-1), false);
    assert.equal($('.rows').textContent, 'harness rows');
  } finally {
    await m.unmount();
  }
});

test('older models stay folded behind Show older models, unless nothing newer fits', async () => {
  const m = await open();
  try {
    await type('opus');
    assert.deepEqual(titles(), ['Opus 5.5']);
    const fold = $$('.hp-more').find((e) => e.textContent === 'Show older models (1)')!;
    await click(fold);
    assert.deepEqual(titles(), ['Opus 5.5', 'Opus 4']);
    assert.equal(
      $$('.hp-more').some((e) => /older/.test(e.textContent!)),
      false,
    );
    await type('opus 4');
    assert.deepEqual(titles(), ['Opus 4']);
  } finally {
    await m.unmount();
  }
  const only = await open();
  try {
    await type('opus 4');
    assert.deepEqual(titles(), ['Opus 4'], 'with no newer match the older ones show at once');
  } finally {
    await only.unmount();
  }
});

test('no match says so; a signed-out agent is one row with its sign-in, found by its name', async () => {
  const m = await open(BASE, SIGNED_OUT);
  try {
    await type('zzzzzz');
    assert.equal($('.menu-empty').textContent, 'No models found');
    await type('antigravity');
    assert.equal($('.menu-empty'), null);
    const row = $('[data-harness="agy"]');
    assert.equal(row.querySelector('.hp-title')!.textContent, 'Antigravity');
    assert.equal(row.querySelector('.hp-badge')!.textContent, 'Signed out');
    await click(row.querySelector('.hp-mini')!);
    assert.deepEqual(picked, ['signin:agy']);
  } finally {
    await m.unmount();
  }
});

test('a star pins a model to Favorites at the top for the next time; a second press removes it', async () => {
  const m = await open();
  try {
    await type('gpt');
    const star = () => $('.mp-star') as HTMLElement;
    assert.equal(star().getAttribute('aria-label'), 'Add to favorites: GPT-5.5');
    await click(star());
    assert.deepEqual(useStore.getState().prefs.modelFavorites, [favoriteKey('codex', 'gpt')]);
    assert.equal(star().getAttribute('aria-pressed'), 'true');
    assert.equal(star().getAttribute('aria-label'), 'Remove from favorites: GPT-5.5');
    await type('');
    assert.equal($('.hp-head').textContent, 'Favorites');
    assert.deepEqual(titles(), ['GPT-5.5']);
    assert.equal($('.rows').textContent, 'harness rows');
    await click(star());
    assert.deepEqual(useStore.getState().prefs.modelFavorites, []);
    assert.deepEqual(titles(), []);
  } finally {
    await m.unmount();
  }
});

test('favorites keep their order (the newest first) and skip a model its agent no longer lists', async () => {
  const m = await open();
  try {
    useStore.setState((s: any) => ({
      prefs: {
        ...s.prefs,
        modelFavorites: [favoriteKey('claude', 'sonnet'), favoriteKey('claude', 'gone'), favoriteKey('codex', 'gpt')],
      },
    }));
    await flush(20);
    assert.deepEqual(titles(), ['Sonnet 5.5', 'GPT-5.5']);
  } finally {
    await m.unmount();
  }
});

test('Command or Control with 1 to 9 picks that row, from the key and from the native route; other keys and empty slots do nothing', async () => {
  const m = await open();
  try {
    await type('5.5');
    // the first rows are numbered
    assert.deepEqual(
      $$('.mp-num').map((e) => e.textContent),
      ['⌘1', '⌘2', '⌘3'],
    );
    const mac = (window as any).navigator.platform.includes('Mac') || true;
    assert.ok(mac);
    await keydown(document, '2', { metaKey: true });
    await keydown(document, '2', { ctrlKey: true });
    // exactly one of the two is the platform's modifier
    assert.equal(picked.length, 1);
    assert.equal(picked[0], 'claude:sonnet');
    await keydown(document, '9', { metaKey: true, ctrlKey: true });
    await keydown(document, '2', { metaKey: true, shiftKey: true });
    await keydown(document, '2');
    await keydown(document, '9', { metaKey: true });
    await keydown(document, '9', { ctrlKey: true });
    assert.equal(picked.length, 1);
    assert.equal(takePickerNumber(3), true);
    assert.equal(takePickerNumber(8), false);
    assert.equal(picked.at(-1), 'codex:gpt');
  } finally {
    await m.unmount();
  }
  // the keys are released with the list
  assert.equal(takePickerNumber(1), false);
});

test('arrow keys move over the results from the field and Return picks; Return alone picks the first', async () => {
  const m = await open();
  try {
    await type('5.5');
    await keydown(input(), 'ArrowDown');
    await keydown(input(), 'ArrowDown');
    await keydown(input(), 'Enter');
    assert.deepEqual(picked, ['claude:sonnet']);
    picked.length = 0;
    // no row highlighted yet
    await type('gpt');
    await keydown(input(), 'Enter');
    assert.deepEqual(picked, ['codex:gpt']);
    // nothing typed, nothing to pick; a held key repeats nothing; no match picks nothing
    picked.length = 0;
    await type('');
    await keydown(input(), 'Enter');
    await type('gpt');
    await keydown(input(), 'Enter', { repeat: true });
    await keydown(input(), 'a');
    await type('zzzzzz');
    await keydown(input(), 'Enter');
    assert.deepEqual(picked, []);
  } finally {
    await m.unmount();
  }
});

test('a long list renders one page and shows the rest on request', async () => {
  const many = Array.from({ length: 95 }, (_, i) => model('opencode', `p/m${i}`, `Model ${i}`));
  const m = await open(many);
  try {
    await type('model');
    assert.equal($$('.mp-model').length, 40);
    assert.equal($$('.mp-num').length, 9);
    await click($$('.hp-more').find((e) => e.textContent === 'Show 40 more')!);
    assert.equal($$('.mp-model').length, 80);
    await click($$('.hp-more').find((e) => e.textContent === 'Show 15 more')!);
    assert.equal($$('.mp-model').length, 95);
    assert.equal($$('.hp-more').length, 0);
    // a new query starts at the first page again
    await type('model 1');
    assert.ok($$('.mp-model').length <= 40);
  } finally {
    await m.unmount();
  }
});

test('the star keeps focus in the field (a press does not take it)', async () => {
  const m = await open();
  try {
    await type('opus');
    const star = $('.mp-star');
    const down = new (window as any).MouseEvent('mousedown', { bubbles: true, cancelable: true });
    await fire(star, down);
    assert.equal(down.defaultPrevented, true);
    assert.equal(document.activeElement, input());
  } finally {
    await m.unmount();
  }
});

test('with an empty field every favorite is listed, an older one included, and the numbers count it', async () => {
  const m = await open();
  try {
    // the older model starred through search, then a newer one
    await type('opus 4');
    await click($('.mp-star'));
    await type('sonnet');
    await click($('.mp-star'));
    await type('');
    assert.deepEqual(titles(), ['Sonnet 5.5', 'Opus 4']);
    assert.deepEqual(
      $$('.mp-num').map((e) => e.textContent),
      ['⌘1', '⌘2'],
    );
    assert.equal(takePickerNumber(2), true);
    assert.equal(picked.at(-1), 'claude:opus-4');
    assert.equal($$('.hp-more').length, 0, 'no fold row without a query');
  } finally {
    await m.unmount();
  }
});

test('another query starts folded and on its first page again; clearing the field does too', async () => {
  const many = [
    ...Array.from({ length: 45 }, (_, i) => model('opencode', `p/m${i}`, `Model ${i}`)),
    model('claude', 'opus', 'Opus 5.5'),
    model('claude', 'opus-4', 'Opus 4', { more: true }),
  ];
  const m = await open(many);
  try {
    await type('opus');
    await click($$('.hp-more').find((e) => /older/.test(e.textContent!))!);
    assert.deepEqual(titles(), ['Opus 5.5', 'Opus 4']);
    await type('');
    await type('opus');
    assert.deepEqual(titles(), ['Opus 5.5'], 'retyping the query folds the older ones again');
    await type('model');
    await click($$('.hp-more').find((e) => e.textContent === 'Show 5 more')!);
    assert.equal($$('.mp-model').length, 45);
    await type('model 1');
    assert.ok($$('.mp-model').length < 45, 'a shorter list has no stale page count');
  } finally {
    await m.unmount();
  }
});

test('the field is a combobox over the list: it names the highlighted row, and none once the highlight is gone', async () => {
  const m = await open();
  try {
    await type('5.5');
    const field = input();
    const list = $('[data-menu-keyboard]');
    assert.equal(field.getAttribute('role'), 'combobox');
    assert.equal(field.getAttribute('aria-controls'), list.id);
    assert.ok(list.id);
    assert.equal(field.getAttribute('aria-activedescendant'), null);
    await keydown(field, 'ArrowDown');
    await flush(20);
    const lit = list.getAttribute('aria-activedescendant')!;
    assert.ok(document.getElementById(lit)!.classList.contains('kbd-active'));
    assert.equal(field.getAttribute('aria-activedescendant'), lit);
    list.removeAttribute('aria-activedescendant');
    await flush(20);
    assert.equal(field.getAttribute('aria-activedescendant'), null);
  } finally {
    await m.unmount();
  }
});

test("an agent still loading or one that failed is one line under the results; No models found waits for every agent; Retry runs the agent's own", async () => {
  picked.length = 0;
  const notes = [
    { key: 'a', text: 'Loading Codex models' },
    {
      key: 'b',
      text: "Couldn't load Claude Code models",
      retry: { label: 'Check Claude Code again', run: () => void picked.push('retry') },
    },
  ];
  useStore.setState((s: any) => ({ prefs: { ...s.prefs, modelFavorites: [] } }));
  const m = await mount(
    h(MenuList as any, { label: 'Harness' }, h(ModelSearch as any, { models: BASE, signedOut: [], notes, onSearching: () => {} }, 'rows')),
  );
  await flush(20);
  try {
    // nothing is said while the field is empty
    assert.equal($$('.mp-note').length, 0);
    await type('zzzzzz');
    assert.deepEqual(
      $$('.mp-note').map((e) => e.textContent),
      ['Loading Codex models', "Couldn't load Claude Code modelsRetry"],
    );
    assert.equal($('.menu-empty'), null);
    // results above the lines when some fit
    await type('sonnet');
    assert.deepEqual(titles(), ['Sonnet 5.5']);
    assert.equal($$('.mp-note').length, 2);
    await click($('.mp-note .hp-mini'));
    assert.deepEqual(picked, ['retry']);
  } finally {
    await m.unmount();
  }
});

test('a seeded field opens holding the typed text, with the caret after it, and lists its matches at once', async () => {
  useStore.setState((s: any) => ({ prefs: { ...s.prefs, modelFavorites: [] } }));
  searching = [];
  const m = await mount(
    h(
      MenuList as any,
      { label: 'Harness' },
      h(ModelSearch as any, { models: BASE, signedOut: [], seed: 'gp', onSearching: (v: boolean) => searching.push(v) }, 'rows'),
    ),
  );
  await flush(20);
  try {
    assert.equal(input().value, 'gp');
    assert.equal(input().selectionStart, 2);
    assert.equal(document.activeElement, input());
    assert.equal(searching.at(-1), true);
    assert.deepEqual(titles(), ['GPT-5.5']);
  } finally {
    await m.unmount();
  }
});

test('ArrowRight in a field with text moves the caret: the list does not open a harness', async () => {
  const m = await open();
  try {
    await type('opus');
    const right = new (window as any).KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    await fire(input(), right);
    assert.equal(right.defaultPrevented, false);
  } finally {
    await m.unmount();
  }
});

test('keys an input method is composing in the field are its own: Return confirms a candidate and picks nothing', async () => {
  const m = await open();
  try {
    await type('gpt');
    await keydown(input(), 'Enter', { isComposing: true });
    await keydown(input(), 'Process', { keyCode: 229 });
    assert.deepEqual(picked, []);
    await keydown(input(), 'Enter');
    assert.deepEqual(picked, ['codex:gpt']);
  } finally {
    await m.unmount();
  }
});
