// The followed thread lives outside React state (#6332): a delta writes the store and the chat screen redraws only when a fact it reads changes.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { useState } from 'react';
import { act, createElement, createRoot } from './support/phone/component-kit';

const storePath = '../mobile/src/remote/threadStore';
const { createThreadStore, useThreadMeta, useThreadView, viewOf } = await import(storePath);

afterEach(() => document.body.replaceChildren());

const thread = (over: Record<string, unknown> = {}) => ({
  rev: 1,
  feedSeq: 0,
  session: { turnStatus: 'idle', cards: [] },
  history: [{ role: 'note' }, { role: 'user' }],
  items: [{ id: 'a' }],
  ...over,
});

test('A: the store keeps one value, tells its listeners of a change only, and forgets a listener that left', () => {
  const store = createThreadStore();
  let told = 0;
  const off = store.subscribe(() => (told += 1));
  assert.equal(store.get(), null);
  const accepted = { owner: 'o', value: thread(), link: 1 };
  store.set(accepted);
  store.set(accepted);
  assert.equal(told, 1, 'the same value is not a change');
  off();
  store.set(null);
  assert.equal(told, 1);
});

test('A: a thread is the chat’s only over its own link and while the computer is reachable; a view is it whatever the link', () => {
  const accepted = { owner: 'o', value: thread(), link: 1 };
  assert.deepEqual(viewOf(accepted, 'o', 1, false), { thread: accepted.value, viewThread: accepted.value });
  assert.deepEqual(viewOf(accepted, 'o', 2, false), { thread: null, viewThread: accepted.value });
  assert.deepEqual(viewOf(accepted, 'o', 1, true), { thread: null, viewThread: accepted.value });
  assert.deepEqual(viewOf(accepted, 'other', 1, false), { thread: null, viewThread: null });
  assert.deepEqual(viewOf(null, 'o', 1, false), { thread: null, viewThread: null });
});

test('A: a streamed word redraws the reader of the thread and not the reader of its facts; a new status, step or note redraws both', async () => {
  const store = createThreadStore();
  const draws = { list: 0, shell: 0 };
  const seen: unknown[] = [];
  const List = () => {
    draws.list += 1;
    useThreadView(store, 'o', 1, false);
    return null;
  };
  const Shell = () => {
    draws.shell += 1;
    seen.push(useThreadMeta(store, 'o', 1, false));
    return createElement(List);
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(Shell)));
  assert.deepEqual(seen[0], {
    loaded: false,
    displayed: false,
    status: undefined,
    cards: undefined,
    notes: 0,
    move: 'none',
    running: false,
    stands: '',
    steps: 0,
  });
  const base = thread();
  await act(async () => store.set({ owner: 'o', value: base, link: 1 }));
  assert.deepEqual(seen.at(-1), {
    loaded: true,
    displayed: true,
    status: 'idle',
    cards: base.session.cards,
    notes: 1,
    move: 'none',
    running: false,
    stands: '[null,false,"idle",false]',
    steps: 3,
  });
  const shellBefore = draws.shell;
  const listBefore = draws.list;
  for (let i = 0; i < 5; i += 1)
    await act(async () =>
      store.set({ owner: 'o', value: thread({ session: base.session, items: [{ id: 'a', text: 'w'.repeat(i) }] }), link: 1 }),
    );
  assert.equal(draws.shell, shellBefore, 'a word does not draw the screen around the list');
  assert.equal(draws.list, listBefore + 5, 'every word draws the list');
  await act(async () => store.set({ owner: 'o', value: thread({ session: { turnStatus: 'running', cards: [] } }), link: 1 }));
  assert.equal(draws.shell, shellBefore + 1, 'a new status draws the screen');
  await act(async () =>
    store.set({ owner: 'o', value: thread({ session: { turnStatus: 'running', cards: [] }, items: [{ id: 'a' }, { id: 'b' }] }), link: 1 }),
  );
  assert.equal(draws.shell, shellBefore + 2, 'a new step draws the screen');
  const moving = { turnStatus: 'running', cards: [], pendingSwitch: { to: 'x' } };
  await act(async () => store.set({ owner: 'o', value: thread({ session: moving, items: [{ id: 'a' }, { id: 'b' }] }), link: 1 }));
  assert.deepEqual([(seen.at(-1) as { move: string }).move, (seen.at(-1) as { running: boolean }).running], ['held', true]);
  await act(async () =>
    store.set({ owner: 'o', value: thread({ session: { ...moving, switching: true }, items: [{ id: 'a' }, { id: 'b' }] }), link: 1 }),
  );
  assert.equal((seen.at(-1) as { move: string }).move, 'settling', 'the Mac carrying out the move draws the screen');
  await act(async () => root.unmount());
});

test('A: a store change and a state set in the same moment draw the list once, never the new thread over the old state (#6332 lane split)', async () => {
  const store = createThreadStore();
  const commits: string[] = [];
  let setPaged: (n: number) => void = () => undefined;
  const List = () => {
    const [paged, set] = useState(0);
    setPaged = set;
    const { viewThread } = useThreadView(store, 'o', 1, false);
    commits.push(`${paged}:${viewThread ? (viewThread as { rev: number }).rev : '-'}`);
    return null;
  };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(List)));
  await act(async () => store.set({ owner: 'o', value: thread({ rev: 1 }), link: 1 }));
  commits.length = 0;
  // a read again: the rows paged above change and the snapshot arrives, one after the other, in one task
  await act(async () => {
    setPaged(1);
    store.set({ owner: 'o', value: thread({ rev: 2 }), link: 1 });
  });
  assert.deepEqual(commits, ['1:2'], 'one commit holds both');
  await act(async () => root.unmount());
});
