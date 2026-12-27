// Settings › Voice: the vocabulary list (add by pasted lines, edit, remove, a project's own, the limit) and the two
// dictation switches beside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  setup,
  resetCtl,
  defaultState,
  useStore,
  render,
  row,
  pick,
  click,
  setValue,
  calls,
  flush,
  lastPrefs,
  responses,
} from './support/settings-harness.ts';
await setup();
const { createElement, act } = await import('react');
const { Settings } = await import('../src/components/pages/Settings.tsx');

const byLabel = (root: Element, label: string) => root.querySelector(`[aria-label="${label}"]`) as HTMLElement;
const button = (root: Element, label: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement;
const type = (el: Element, value: string) => setValue(el, value);
const enter = (el: Element) =>
  act(async () => void el.dispatchEvent(new (window as any).KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));

test('words are added, edited and removed; silence and cleanup are saved', async () => {
  resetCtl();
  useStore.setState(defaultState(), true);
  useStore.setState({
    savedProjects: [
      { id: 'p', name: 'Infra', roots: [{ path: '/work/infra' }] },
      { id: 'e', name: 'Empty', roots: [] },
    ],
  });
  responses['speech.options'] = { engine: 'credits', chain: ['credits'], choices: [] };
  const m = await render(createElement(Settings, { section: 'voice' }));
  try {
    await flush();
    const group = () => m.host.querySelector('#voice-vocabulary')!;
    const area = () => byLabel(group(), 'Words to add');
    assert.equal(button(group(), 'Add').disabled, true);
    await type(area(), ' = nothing');
    await click(button(group(), 'Add'));
    assert.equal(lastPrefs(), undefined);
    await type(area(), 'MoPilot = mo pilot\nuseThreadStore');
    await click(button(group(), 'Add'));
    assert.equal(document.activeElement, area());
    assert.deepEqual(lastPrefs().dictationVocabulary, [
      { term: 'MoPilot', heard: ['mo pilot'] },
      { term: 'useThreadStore', heard: [] },
    ]);
    assert.match(row(group(), 'MoPilot').textContent!, /Heard as mo pilot/);
    await pick(row(group(), 'Add words'), 'Infra');
    await type(area(), 'Kubernetes = cube');
    await click(button(group(), 'Add'));
    assert.match(row(group(), 'Kubernetes').textContent!, /Heard as cube · Infra/);

    await click(byLabel(group(), 'Edit useThreadStore'));
    await click(button(group(), 'Cancel'));
    await click(byLabel(group(), 'Edit useThreadStore'));
    await type(byLabel(group(), 'Word'), '');
    await enter(byLabel(group(), 'Word'));
    assert.equal(button(group(), 'Save').disabled, true);
    await type(byLabel(group(), 'Word'), 'useStore');
    await type(byLabel(group(), 'Heard as'), 'use store, you store');
    await enter(byLabel(group(), 'Heard as'));
    assert.deepEqual(lastPrefs().dictationVocabulary[1], { term: 'useStore', heard: ['use store', 'you store'] });
    assert.equal(document.activeElement, byLabel(group(), 'Edit useStore'));
    await click(byLabel(group(), 'Edit MoPilot'));
    await click(button(group(), 'Save'));
    assert.deepEqual(
      lastPrefs().dictationVocabulary.map((e: any) => e.term),
      ['MoPilot', 'useStore', 'Kubernetes'],
      'an edited entry keeps its place',
    );
    assert.equal(document.activeElement, byLabel(group(), 'Edit MoPilot'));
    await click(byLabel(group(), 'Edit Kubernetes'));
    await click(button(group(), 'Cancel'));
    assert.equal(document.activeElement, byLabel(group(), 'Edit Kubernetes'));
    await click(byLabel(group(), 'Remove MoPilot'));
    assert.equal(document.activeElement, byLabel(group(), 'Edit useStore'));
    assert.deepEqual(
      lastPrefs().dictationVocabulary.map((e: any) => e.term),
      ['useStore', 'Kubernetes'],
    );

    // an entry renamed onto another of its scope joins it; removing the last row moves the focus to what is left
    await click(byLabel(group(), 'Edit useStore'));
    await type(byLabel(group(), 'Word'), 'Zed');
    await enter(byLabel(group(), 'Word'));
    await click(byLabel(group(), 'Remove Zed'));
    assert.equal(document.activeElement, byLabel(group(), 'Edit Kubernetes'));
    await type(area(), 'Zed');
    await click(button(group(), 'Add'));
    await click(byLabel(group(), 'Remove Zed'));
    // a key other than Enter leaves the row open
    await click(byLabel(group(), 'Edit Kubernetes'));
    await act(
      async () => void byLabel(group(), 'Word').dispatchEvent(new (window as any).KeyboardEvent('keydown', { key: 'a', bubbles: true })),
    );
    assert.ok(byLabel(group(), 'Word'));
    await click(button(group(), 'Cancel'));

    // a removed project's words stay, named by their folder
    await act(async () => useStore.setState({ savedProjects: [] }));
    assert.match(row(group(), 'Kubernetes').textContent!, /\/work\/infra/);

    calls.length = 0;
    await act(async () =>
      useStore.setState({
        prefs: { ...useStore.getState().prefs, dictationVocabulary: Array.from({ length: 500 }, (_, i) => ({ term: `w${i}`, heard: [] })) },
      }),
    );
    await type(area(), 'one more');
    await click(button(group(), 'Add'));
    assert.ok(calls.some((c) => c[0] === 'toast' && /1 were not added/.test(c[1])));
    await act(async () =>
      useStore.setState({ prefs: { ...useStore.getState().prefs, dictationVocabulary: [{ term: 'only', heard: [] }] } }),
    );
    await click(byLabel(group(), 'Remove only'));
    assert.equal(document.activeElement, area());

    await pick(row(m.host, 'Stop after silence'), '4 seconds');
    assert.deepEqual(lastPrefs(), { dictationSilenceMs: 4000 });
    await click(row(m.host, 'Clean up dictation').querySelector('[role="switch"]')!);
    assert.deepEqual(lastPrefs(), { dictationCleanup: true });
    assert.match(row(m.host, 'Clean up dictation').textContent!, /the text, never the audio, to the chat’s AI/);
  } finally {
    await m.unmount();
  }
});
