// "Clone a repository" in the window (src/components/dialogs/CloneDialog.tsx): what it says before and while git runs, where
// the folder goes, and what the clone becomes.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act } from 'react';
import { $, click, flush, key, mount } from './support/composer-kit.ts';
import { installNativeStub } from './support/ports/native.ts';
import { mockSource } from './support/stubs.ts';

const calls: any[] = [];
let answer: Promise<any> = Promise.resolve({ ok: true, path: '/code/widget', existed: false });
let picked: () => Promise<string | null> = async () => null;
let project: string | null = 'p9';
let saving: Promise<string> | null = null;
let beside: any = { id: 'p1', roots: [{ path: '/Users/me/code/app' }] };
const listeners = new Set<(p: any) => void>();
installNativeStub({
  git: {
    clone: (...a: any[]) => (calls.push(['clone', ...a]), answer),
    cloneStop: async (k: string) => (calls.push(['stop', k]), true),
    onCloneProgress: (cb: any) => (listeners.add(cb), () => listeners.delete(cb)),
  },
  dialog: { openFolder: () => picked() },
});
mockSource('src/store/projects.ts', {
  createProject: async (p: string) => (calls.push(['create', p]), saving ?? project),
  newChatProject: () => beside,
});
mockSource('src/store/panes.ts', { navigate: (to: any) => void calls.push(['navigate', to]) });
mockSource('src/store/localProjectDraft.ts', { selectLocalProject: (id: string) => void calls.push(['select', id]) });
const { useStore } = await import('../src/store/core.ts');
const { openClone, closeClone, useCloneDialog } = await import('../src/store/cloneDialog.ts');
const { CloneDialog } = await import('../src/components/dialogs/CloneDialog.tsx');
useStore.setState({ home: '/Users/me' });

let view: Awaited<ReturnType<typeof mount>> | null = null;
const show = async () => (view = await mount(h(CloneDialog)));
const field = () => $('input[aria-label="Repository"]') as HTMLInputElement;
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement;
const place = () => $('.host-picker-path span').textContent;
const alert = () => $('[role=alert]')?.textContent ?? null;
const write = (text: string) =>
  act(async () => {
    const input = field();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, text);
    input.dispatchEvent(new window.Event('input', { bubbles: true }) as any);
  });
const pending = () => {
  let done!: (v: any) => void;
  answer = new Promise((r) => (done = r));
  return (v: any) => act(async () => (done(v), void (await answer)));
};

afterEach(async () => {
  await act(async () => closeClone());
  await view?.unmount();
  view = null;
  calls.length = 0;
  answer = Promise.resolve({ ok: true, path: '/code/widget', existed: false });
  project = 'p9';
  saving = null;
  beside = { id: 'p1', roots: [{ path: '/Users/me/code/app' }] };
});

test('it says where the folder goes as the address is typed, and becomes the next chat’s project', async () => {
  await show();
  assert.equal(field(), null, 'nothing until it is asked for');
  await act(async () => openClone());
  assert.equal(document.activeElement, field());
  assert.equal(place(), '~/code', 'beside the project the next chat would be in');
  assert.equal(button('Clone').disabled, true);
  assert.equal(alert(), null, 'nothing typed is no mistake');
  await key(field(), 'Enter');
  await write('acme');
  assert.equal(alert(), 'Paste a repository’s https or ssh address.');
  await write('https://github.com/acme/widget/issues/3');
  assert.equal(alert(), null);
  assert.equal(place(), '~/code/widget');
  // another folder; a dialog closed without one, or one that fails, changes nothing
  picked = async () => '/Users/me/other';
  await click(button('Change folder'));
  assert.equal(place(), '~/other/widget');
  picked = async () => null;
  await click(button('Change folder'));
  picked = () => Promise.reject(new Error('no window'));
  await click(button('Change folder'));
  assert.equal(place(), '~/other/widget');
  // the path is cut at its beginning by a right-to-left line: on its own in it, or its first slash would be drawn last
  assert.ok($('.host-picker-path span > bdi'));

  const finish = pending();
  await key(field(), 'Enter');
  const [, id, source, parent] = calls[0];
  assert.deepEqual([source, parent], ['https://github.com/acme/widget/issues/3', '/Users/me/other']);
  assert.equal($('[role=status]').textContent, 'Connecting…');
  assert.deepEqual([field().readOnly, button('Clone').disabled, button('Change folder').disabled], [true, true, true]);
  await act(async () => listeners.forEach((cb) => cb({ key: 'another', phase: 'Receiving objects', percent: 9 })));
  assert.equal($('[role=status]').textContent, 'Connecting…', 'another window’s clone is not this one’s');
  await act(async () => listeners.forEach((cb) => cb({ key: id, phase: 'Receiving objects', percent: 45 })));
  assert.equal($('[role=status]').textContent, 'Receiving objects 45%');
  // neither Enter nor Escape touches a clone that runs
  await key(field(), 'Enter');
  await key(window as any, 'Escape');
  assert.equal(calls.length, 1);
  assert.ok(field());
  await finish({ ok: true, path: '/Users/me/other/widget', existed: false });
  await flush();
  assert.deepEqual(calls.slice(1), [
    ['create', '/Users/me/other/widget'],
    ['select', 'p9'],
    ['navigate', { name: 'home', cwd: '/Users/me/other/widget' }],
  ]);
  assert.equal(useCloneDialog.getState().request, null);
  assert.equal(listeners.size, 0);
});

test('Stop ends git and says nothing; a failure is said and goes with the next change; Cancel closes', async () => {
  await show();
  await act(async () => openClone({ source: 'acme/widget' }));
  assert.equal(field().value, 'acme/widget');
  const finish = pending();
  await click(button('Clone'));
  await click(button('Stop'));
  assert.deepEqual(calls[1], ['stop', calls[0][1]]);
  await finish({ ok: false, error: '', stopped: true });
  assert.equal(alert(), null);
  assert.equal(button('Clone').disabled, false);

  answer = Promise.resolve({ ok: false, error: 'This Mac can’t reach that address.' });
  await click(button('Clone'));
  await flush();
  assert.equal(alert(), 'This Mac can’t reach that address.');
  await write('acme/widgets');
  assert.equal(alert(), null);
  // another folder makes it go too: it was about the one before
  await click(button('Clone'));
  await flush();
  assert.ok(alert());
  picked = async () => '/elsewhere';
  await click(button('Change folder'));
  assert.equal(alert(), null);
  answer = Promise.reject(new Error('the window lost main'));
  await click(button('Clone'));
  await flush();
  assert.equal(alert(), 'the window lost main');
  await click(button('Cancel'));
  assert.equal(field(), null);
  await act(async () => openClone());
  await key(window as any, 'Escape');
  assert.equal(field(), null, 'Escape closes it while nothing runs');
});

test('a clone asked for by another page goes on there; a project that could not be saved keeps the dialog', async () => {
  let went = 0;
  await show();
  project = null;
  await act(async () => openClone({ source: 'acme/widget', then: () => went++ }));
  await click(button('Clone'));
  await flush();
  assert.deepEqual([went, !!field()], [0, true]);
  project = 'p9';
  await click(button('Clone'));
  await flush();
  assert.deepEqual([went, field()], [1, null]);
  assert.deepEqual(
    calls.map(([what]) => what),
    ['clone', 'create', 'clone', 'create'],
  );
});

test('while the project is being saved the dialog stays, and nothing in it can be pressed', async () => {
  await show();
  await act(async () => openClone({ source: 'acme/widget' }));
  let saved!: (id: string) => void;
  saving = new Promise((r) => (saved = r));
  await click(button('Clone'));
  await flush();
  assert.deepEqual(
    calls.map(([what]) => what),
    ['clone', 'create'],
  );
  assert.deepEqual([button('Stop').disabled, button('Clone').disabled, button('Change folder').disabled], [true, true, true]);
  await key(field(), 'Enter');
  await key(window as any, 'Escape');
  assert.ok(field());
  await act(async () => saved('p9'));
  await flush();
  assert.equal(field(), null);
  assert.deepEqual(calls.at(-1)[0], 'navigate');
  assert.equal(calls.filter(([what]) => what === 'clone').length, 1);
});

test('with no project, or one that is the home folder, it goes into the home folder', async () => {
  await show();
  for (const next of [null, { id: 'p1', roots: [{ path: '/Users/me' }] }, { id: 'p2', roots: [] }]) {
    beside = next;
    await act(async () => openClone());
    assert.equal(place(), '~');
    await act(async () => closeClone());
  }
});
