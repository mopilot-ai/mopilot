// electron/platform/handoffTexts.cjs: a window gets every hand-over but its text, and no way a window writes a segment
// back loses that text or changes what is on disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { tmp } from './support/chat-store-profile.ts';

const require = createRequire(import.meta.url);
const { ChatsStore, registerChats } = require('../electron/platform/chats.cjs');
const { windowHandoff, wholeHandoff, handoffTexts } = require('../electron/platform/handoffTexts.cjs');

const TEXT = 'carried over '.repeat(2000);
const handoff = (text = TEXT) => ({ mode: 'auto', tokens: 7, text, lowered: { from: 'full-access', to: 'auto-review' } });
const segments = () => [
  { harness: 'codex', nativeId: 'a', start: 0, count: 2, model: null, handoff: null },
  { harness: 'claude', nativeId: 'claude:b', start: 2, count: null, model: 'opus', handoff: handoff() },
];

/** A store with one switched chat, the chat IPC over it, and what it broadcast. */
function world(t: any) {
  const { threads, ui } = tmp(t);
  const store = new ChatsStore(threads);
  store.setSegments('a', segments());
  const ipc = new Map<string, any>();
  const sent: any[] = [];
  registerChats(
    { handle: (ch: string, f: any) => ipc.set(ch, f) },
    { store, uiState: ui, broadcast: (_ch: string, _from: unknown, payload: any) => sent.push(payload) },
  );
  // what crosses IPC is a copy
  const call = (ch: string, ...args: any[]) => structuredClone(ipc.get(ch)({}, ...structuredClone(args)));
  const file = (id: string) => fs.readFileSync(store.file(id));
  const texts = (id: string) => store.record(id).segments.map((s: any) => s.handoff?.text);
  return { store, threads, call, sent, file, texts, view: (id: string) => call('chats:snapshot').chats[id].segments };
}

test('a window gets everything of a hand-over but its text, in a snapshot and with every unread mark', (t) => {
  const w = world(t);
  const seen = w.view('a')[1].handoff;
  assert.deepEqual({ ...seen, held: 0 }, { mode: 'auto', tokens: 7, lowered: handoff().lowered, held: 0 });
  assert.ok(JSON.stringify(w.call('chats:snapshot')).length < 1000);
  w.call('chats:patchMeta', 'a', { unread: true });
  assert.ok(JSON.stringify(w.sent.at(-1)).length < 1000);
  assert.deepEqual(w.call('chats:handoffTexts', [seen.held, 999]), { [seen.held]: TEXT });
  assert.deepEqual(w.call('chats:handoffTexts', 'no'), {});
});

test('writing back what a window holds changes nothing on disk: unchanged, renamed, marked, and switched back', (t) => {
  const w = world(t);
  const before = w.file('a');
  assert.equal(w.call('chats:setSegments', 'a', w.view('a')), false);
  assert.deepEqual(w.file('a'), before);
  w.call('chats:patchMeta', 'a', { unread: true, title: 'renamed' });
  // a switch back appends a segment of a session the chat had
  const held = w.view('a');
  held[1].count = 1;
  held.push({ harness: 'codex', nativeId: 'a', start: 3, count: null, model: null, handoff: null });
  w.call('chats:setSegments', 'a', held);
  assert.deepEqual(w.texts('a'), [undefined, TEXT, undefined]);
  assert.deepEqual(w.store.record('a').segments[1].handoff, handoff());
  assert.deepEqual(Object.keys(w.store.record('a').segments[1].handoff), Object.keys(handoff()));
});

test('a fork, a fork of that fork and a deleted original keep the text, under new session ids', (t) => {
  const w = world(t);
  const fork = (from: string, id: string) =>
    w.call(
      'chats:setSegments',
      id,
      w.view(from).map((s: any, i: number) => ({ ...s, nativeId: i ? `claude:${id}b` : id })),
    );
  fork('a', 'f1');
  fork('f1', 'f2');
  assert.deepEqual(w.texts('f2'), [undefined, TEXT]);
  // a window's copy made before the deletion, written after it
  const copy = w.view('a').map((s: any, i: number) => ({ ...s, nativeId: i ? 'claude:f3b' : 'f3' }));
  w.store.records.delete('a');
  w.call('chats:setSegments', 'f3', copy);
  assert.deepEqual(w.texts('f3'), [undefined, TEXT]);
  // read again from disk, as after a restart
  const again = new ChatsStore(w.threads);
  const held = again.snapshot().chats.f2.segments[1].handoff;
  assert.equal(held.text, undefined);
  assert.equal(handoffTexts([held.held])[held.held], TEXT);
});

test('two windows writing at once each write the whole hand-over', (t) => {
  const w = world(t);
  const [one, two] = [w.view('a'), w.view('a')];
  one[1].model = 'sonnet';
  two[1].count = 4;
  w.call('chats:setSegments', 'a', one);
  w.call('chats:setSegments', 'a', two);
  assert.deepEqual(w.texts('a'), [undefined, TEXT]);
});

test('a copy whose text cannot be found is never written over the hand-over that has it', (t) => {
  const w = world(t);
  const held = w.view('a');
  held[1].handoff.held = 12345;
  held[1].model = 'sonnet';
  w.call('chats:setSegments', 'a', held);
  assert.deepEqual(w.store.record('a').segments[1].handoff, handoff());
  // nothing to keep either: the rest of the hand-over is written
  w.call('chats:setSegments', 'z', held);
  assert.deepEqual(w.store.record('z').segments[1].handoff, { mode: 'auto', tokens: 7, lowered: handoff().lowered });
});

test('a hand-over without a text, or a segment without one, passes as it is', () => {
  const bare = { mode: 'auto', tokens: 1 };
  assert.equal(windowHandoff(bare), bare);
  assert.equal(windowHandoff(null), null);
  assert.equal(wholeHandoff(bare), bare);
  assert.equal(wholeHandoff(null), null);
  const h = handoff('x');
  assert.equal(windowHandoff(h).held, windowHandoff(h).held);
  assert.equal(wholeHandoff(windowHandoff(h)), h);
});

test('a segment with no start of its own is matched with the one that starts at the first turn', (t) => {
  const w = world(t);
  const held = w.view('a');
  for (const s of held) delete s.start;
  held[1].handoff.held = 999;
  w.call('chats:setSegments', 'a', held);
  assert.deepEqual(w.store.record('a').segments[1].handoff, { mode: 'auto', tokens: 7, lowered: handoff().lowered });
  const record = w.store.record('a');
  delete record.segments[0].start;
  w.call('chats:setSegments', 'a', w.view('a'));
  assert.deepEqual(w.texts('a'), [undefined, undefined]);
});
