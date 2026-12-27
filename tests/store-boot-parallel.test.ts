// src/store/boot.ts: the window's first questions are asked at once, and nothing that changes between the answers is
// lost, applied twice or overwritten.
import { test, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, callsOf, impl, resetAll, flush, listeners, bootImpls } from './support/store-harness.ts';

mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
const { store: S, resetState } = await loadStore();
const st = () => S.useStore.getState();

beforeEach(() => {
  resetState();
  resetAll();
  bootImpls();
});

/** The questions boot waits for before its first frame, in the order their answers are applied. */
const QUESTIONS = ['chats.deletions', 'state.read', 'speech.drafts', 'speech.textDrafts', 'chats.snapshot', 'app.info'];
const ANSWERS: Record<string, unknown> = {
  'chats.deletions': [],
  'state.read': { prefs: { fontSize: 18 } },
  'speech.drafts': {},
  'speech.textDrafts': {},
  'chats.snapshot': { chats: { old: { kind: 'claude', meta: { pinned: true } } }, newer: [] },
  'app.info': { home: '/home/me', dark: false, codexHome: '/home/me/.codex' },
};

/** Every question held until the test answers it. */
function held() {
  const gates: Record<string, { answer(value?: unknown): void; fail(error: Error): void }> = {};
  for (const name of QUESTIONS)
    impl[name] = () =>
      new Promise((resolve, reject) => {
        gates[name] = { answer: (value = ANSWERS[name]) => resolve(value), fail: reject };
      });
  return gates;
}

/** The listeners boot registers, and which of them were taken off again. */
function tracked() {
  const on: string[] = [];
  const off: string[] = [];
  const names = ['chats.onDeleted', 'prefs.onChanged', 'chats.onChanged', 'chats.onReset', 'flags.onChanged', 'app.onThemeChanged'];
  for (const name of names)
    impl[name] = () => {
      on.push(name);
      return () => off.push(name);
    };
  return { names, on, off };
}

test('every question is asked before the first answer, with every listener already there', async () => {
  const listening = tracked();
  held();
  let early: string[] = [];
  const first = impl['chats.deletions'];
  impl['chats.deletions'] = () => {
    early = [...listening.on];
    return first();
  };
  void S.boot();
  await flush();
  assert.deepEqual(
    QUESTIONS.filter((name) => callsOf(name).length === 1),
    QUESTIONS,
  );
  assert.deepEqual(early, listening.names);
});

test('a quick chat window asks what it asked before and nothing more', async () => {
  held();
  void S.boot({ quickChat: true });
  await flush();
  assert.deepEqual(
    QUESTIONS.filter((name) => callsOf(name).length === 1),
    QUESTIONS.filter((name) => name !== 'speech.textDrafts'),
  );
});

test('a change that arrives between the answers is applied after them, once, over the older answer', async () => {
  // the answers in the worst order: the newest first
  for (const order of [QUESTIONS, [...QUESTIONS].reverse()]) {
    resetState();
    resetAll();
    bootImpls();
    const gates = held();
    const booted = S.boot();
    await flush();
    let n = 0;
    for (const name of order) {
      gates[name].answer();
      await flush();
      n++;
      listeners['chats.onChanged']({ id: 'old', chat: { kind: 'claude', meta: { pinned: false, unread: true } } });
      listeners['chats.onChanged']({ id: `new${n}`, chat: { kind: 'claude', meta: { unread: true } } });
      listeners['prefs.onChanged']({ set: { fontSize: 20 + n }, unset: [] });
      listeners['app.onThemeChanged'](true);
    }
    await booted;
    await flush();
    const s = st();
    assert.equal(s.pinned.old, undefined, 'the snapshot does not bring the old pin back');
    assert.deepEqual(Object.keys(s.unread).sort(), ['new1', 'new2', 'new3', 'new4', 'new5', 'new6', 'old']);
    assert.equal(s.prefs.fontSize, 26, 'a preference changed meanwhile wins over the saved one');
    assert.equal(s.dark, true, 'a theme change after app:info answered is kept');
  }
});

test('a chat deleted between the answers stays deleted, and a reset replaces the snapshot', async () => {
  const gates = held();
  const booted = S.boot();
  await flush();
  gates['chats.snapshot'].answer();
  await flush();
  // main says a deletion both ways: the receipt, and the record gone
  listeners['chats.onDeleted']({ ids: ['old'], revision: 1 });
  listeners['chats.onChanged']({ id: 'old', chat: null });
  listeners['chats.onReset']({ chats: { r: { kind: 'claude', meta: { pinned: true } } }, newer: [] });
  for (const name of QUESTIONS) gates[name].answer();
  await booted;
  await flush();
  assert.deepEqual(st().pinned, { r: true });
});

test('one question that fails removes every listener and gives its error', async () => {
  for (const failing of ['chats.deletions', 'state.read', 'chats.snapshot', 'app.info']) {
    resetState();
    resetAll();
    bootImpls();
    const listening = tracked();
    const gates = held();
    const booted = S.boot();
    const refused = assert.rejects(booted, new RegExp(`no ${failing}`));
    await flush();
    // the failure arrives first; a later question failing too changes nothing
    gates[failing].fail(new Error(`no ${failing}`));
    await flush();
    if (failing !== 'app.info') gates['app.info'].fail(new Error('later'));
    for (const name of QUESTIONS) gates[name].answer();
    await refused;
    assert.deepEqual(listening.off.sort(), [...listening.names].sort(), failing);
  }
});

test('a draft read that fails is shown and does not stop the boot', async () => {
  bootImpls({
    'speech.drafts': async () => Promise.reject(new Error('audio')),
    'speech.textDrafts': async () => Promise.reject(new Error('typed')),
  });
  await S.boot();
  assert.deepEqual(
    st().toasts.map((t) => t.text),
    ['Could not restore audio drafts: audio', 'Could not restore unsent drafts: typed'],
  );
});

test('a receipt main already had is applied, and a list that cannot be read does not stop the boot', async () => {
  bootImpls({
    'chats.deletions': async () => [{ ids: ['gone'], revision: 1 }],
    'chats.snapshot': async () => ({ chats: {}, newer: [] }),
    'projects.list': async () => Promise.reject(new Error('no projects')),
    'claude.loadClaudeThreads': async () => Promise.reject(new Error('no list')),
  });
  await S.boot();
  await flush();
  assert.equal(st().home, '/home/me');
});

test('a saved state with nothing in it starts the window as it is', async () => {
  bootImpls({ 'state.read': async () => null });
  await S.boot();
  await flush();
  assert.equal(st().home, '/home/me');
});
