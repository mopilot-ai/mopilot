// Queued messages survive a restart as held rows; peer, audio, Host-run and deleted chats' rows never come back twice or at all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createQueueJournal, promoteReady, RESTORED } = require('../electron/session/queueJournal.cjs');
const { guardInput } = require('../electron/session/contract/inputGuard.cjs');

function dir(t: any) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-journal-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return path.join(root, 'nested', 'queued-messages.json');
}
const row = (id: string, extra: any = {}) => ({ id, text: id, attachments: [], opts: {}, ...extra });

/** A session store whose patches reach the journal, as main's publisher does. */
function store(journal: () => any) {
  const queues = new Map<string, any[]>();
  return {
    queues,
    state: {
      get: (id: string) => ({ queue: queues.get(id) ?? [] }),
      patch: (id: string, p: { queue: any[] }) => {
        queues.set(id, p.queue);
        journal().note(id, p.queue);
      },
    },
  };
}

test('a queue comes back after a restart held for review, behind what the chat already queues', (t) => {
  const file = dir(t);
  const before = createQueueJournal(file);
  before.note('chat', [row('a'), row('b')]);
  let after: any;
  after = createQueueJournal(file);
  const s = store(() => after);
  s.queues.set('chat', [row('b'), row('live')]);
  after.restore(s, () => true);
  assert.deepEqual(
    s.queues.get('chat')!.map((q) => [q.id, q.waitingFor]),
    [
      ['b', undefined],
      ['live', undefined],
      ['a', RESTORED],
    ],
  );
  // the held rows are what the journal now keeps, so another restart brings them back once
  const third: any = createQueueJournal(file);
  const s3 = store(() => third);
  third.restore(s3, () => true);
  assert.deepEqual(
    s3.queues.get('chat')!.map((q) => q.id),
    ['b', 'live', 'a'],
  );
});

test('rows another owner keeps, automatic inputs, and chats this app does not run, are never written', (t) => {
  const file = dir(t);
  const auto = row('continue');
  const j = createQueueJournal(file, { local: (id: string) => id !== 'on-host', automatic: (q: any) => q === auto });
  j.note('chat', [
    row('peer', { peer: { from: 'x' } }),
    row('voice', { attachments: [{ kind: 'audio', path: '/a.wav' }] }),
    row('brief', { sideSession: { id: 's' } }),
    row('authored', { authored: { by: 'momo' } }),
    row('plan', { planApproval: { id: 'p' } }),
    ...['host', 'hostMoving', 'hostMoved', 'hostRefused', 'orgSignin'].map((w) => row(w, { waitingFor: w })),
    auto,
    null,
  ]);
  j.note('on-host', [row('h')]);
  j.note('weird', 'not a queue');
  assert.equal(fs.existsSync(file), false, 'nothing to keep, nothing written');
});

test('a queue emptied by sending, or a chat deleted, leaves the journal', (t) => {
  const file = dir(t);
  const j = createQueueJournal(file);
  j.note('sent', [row('a')]);
  j.note('deleted', [row('b')]);
  j.note('sent', [row('a')]);
  j.note('sent', []);
  j.delete('deleted');
  j.delete('never-there');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { version: 1, chats: {} });
});

test('restore drops the rows of a chat that is gone or now runs on a Host, and keeps the rest', (t) => {
  const file = dir(t);
  const j = createQueueJournal(file);
  j.note('gone', [row('g')]);
  j.note('moved', [row('m')]);
  j.note('kept', [row('k')]);
  let after: any;
  after = createQueueJournal(file, { local: (id: string) => id !== 'moved' });
  const s = store(() => after);
  after.restore(s, (id: string) => id !== 'gone');
  assert.deepEqual([...s.queues.keys()], ['kept']);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).chats), ['kept']);
});

test('a restore with nothing missing and nothing gone writes nothing', (t) => {
  const file = dir(t);
  createQueueJournal(file).note('chat', [row('a')]);
  const stamp = fs.statSync(file).mtimeMs;
  const j = createQueueJournal(file);
  const s = store(() => j);
  s.queues.set('chat', [row('a')]);
  j.restore(s, () => true);
  assert.equal(s.queues.get('chat')!.length, 1);
  assert.equal(fs.statSync(file).mtimeMs, stamp);
});

test('a file from a newer build is left alone and refused; an unreadable one is reported', (t) => {
  const file = dir(t);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"version":2,"chats":{}}');
  const newer = createQueueJournal(file);
  assert.throws(() => newer.note('chat', [row('a')]), /newer version/);
  assert.throws(
    () =>
      newer.restore(
        store(() => newer),
        () => true,
      ),
    /newer version/,
  );
  assert.equal(fs.readFileSync(file, 'utf8'), '{"version":2,"chats":{}}');
  fs.writeFileSync(file, '{"version":1,"chats":null}');
  const empty = createQueueJournal(file);
  const s = store(() => empty);
  empty.restore(s, () => true);
  assert.equal(s.queues.size, 0);
  fs.writeFileSync(file, '{"version":1}');
  createQueueJournal(file).restore(
    store(() => null),
    () => true,
  );
  fs.writeFileSync(file, '{oops');
  assert.throws(() =>
    createQueueJournal(file).restore(
      store(() => null),
      () => true,
    ),
  );
});

const { mainQueueJournal } = require('../electron/session/queueJournal.cjs');

test("main's journal keeps only chats this app runs and keeps on disk, and a failed write never throws", (t) => {
  const file = dir(t);
  const records = new Map([
    ['chat', {}],
    ['temp', {}],
    ['hosted', {}],
  ]);
  let controller: any = null;
  const live: any = { chats: { records } };
  const j = mainQueueJournal(
    path.dirname(file),
    live,
    () => controller,
    (ref: any) => ref.id === 'temp',
  );
  assert.ok(live.queueJournal, 'chat deletion finds it on live');
  j.sessionPatch({ chatId: 'chat', patch: { queue: [row('early')] } });
  assert.equal(fs.existsSync(file), false, 'nothing is kept before the controller exists');
  const mirror: Record<string, any[]> = {};
  controller = {
    remote: { owns: (id: string) => id === 'hosted' },
    ref: (id: string) => ({ id }),
    state: { get: (id: string) => ({ queue: mirror[id] ?? [] }) },
  };
  const patch = (id: string, queue: any[]) => ((mirror[id] = queue), j.sessionPatch({ chatId: id, patch: { queue } }));
  j.sessionPatch({ chatId: 'chat', patch: { turn: 'idle' } });
  for (const id of ['chat', 'temp', 'hosted', 'unknown']) patch(id, [row(`${id}-row`)]);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).chats), ['chat']);
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.doesNotThrow(() => patch('chat', [row('unsaved')]));
});

test("main's journal restores held rows at startup, skipping deleted chats, and survives a newer file", (t) => {
  const file = dir(t);
  const records = new Map([
    ['chat', {}],
    ['deleted', {}],
  ]);
  const mirror: Record<string, any[]> = {};
  const controller: any = { remote: {}, ref: (id: string) => ({ id }), state: { get: (id: string) => ({ queue: mirror[id] ?? [] }) } };
  const first = mainQueueJournal(
    path.dirname(file),
    { chats: { records } },
    () => controller,
    () => false,
  );
  for (const [id, q] of [
    ['chat', [row('a')]],
    ['deleted', [row('d')]],
  ] as const) {
    mirror[id] = [...q];
    first.sessionPatch({ chatId: id, patch: { queue: mirror[id] } });
  }
  const live: any = { chats: { records }, chatDeletion: { isDeleted: (id: string) => id === 'deleted' } };
  let j: any;
  const s = store(() => ({ note: (id: string, q: any[]) => j.sessionPatch({ chatId: id, patch: { queue: q } }) }));
  j = mainQueueJournal(
    path.dirname(file),
    live,
    () => ({ ...controller, state: s.state }),
    () => false,
  );
  j.restoreInto(s);
  assert.deepEqual(
    [...s.queues].map(([id, q]) => [id, q.map((r: any) => r.waitingFor)]),
    [['chat', [RESTORED]]],
  );
  fs.writeFileSync(file, '{"version":2}');
  const newer = mainQueueJournal(
    path.dirname(file),
    live,
    () => controller,
    () => false,
  );
  assert.doesNotThrow(() => newer.restoreInto(s));
});

test('a saved row drops its inline image preview, and keeps the rest of its attachments', (t) => {
  const file = dir(t);
  const j = createQueueJournal(file);
  j.note('chat', [
    row('img', {
      attachments: [
        { kind: 'image', path: '/p.png', name: 'p', previewUrl: 'data:image/png;base64,AAAA' },
        { kind: 'image', path: '/q.png', name: 'q', previewUrl: 'file:///q.png' },
        null,
      ],
    }),
    { id: 'bare', text: 'no attachments field' },
  ]);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).chats.chat;
  assert.deepEqual(saved[0].attachments, [
    { kind: 'image', path: '/p.png', name: 'p' },
    { kind: 'image', path: '/q.png', name: 'q', previewUrl: 'file:///q.png' },
    null,
  ]);
  assert.deepEqual(saved[1].attachments, []);
});

test('while it is not known whose a chat is, its saved rows stay as they were', (t) => {
  const file = dir(t);
  createQueueJournal(file).note('chat', [row('a')]);
  const unknown = createQueueJournal(file, { local: () => null });
  unknown.note('chat', []);
  const s = store(() => unknown);
  unknown.restore(s, () => true);
  assert.deepEqual(
    s.queues.get('chat')!.map((q) => q.id),
    ['a'],
    'restore keeps a chat whose owner is not known yet',
  );
});

test('a ready row moves ahead of held restored rows; nothing moves otherwise', () => {
  const held = (id: string) => row(id, { waitingFor: RESTORED });
  assert.deepEqual(
    promoteReady([held('a'), held('b'), row('new'), row('later')]).map((q: any) => q.id),
    ['new', 'a', 'b', 'later'],
  );
  assert.equal(promoteReady([held('a'), row('c', { waitingFor: 'compaction' })]), null, 'nothing ready to move');
  assert.equal(promoteReady([row('ready'), held('a')]), null, 'the head is not a held row');
  assert.equal(promoteReady([]), null);
});

test("main's journal reads main's own queue, where an automatic input still carries its owner check", (t) => {
  const file = dir(t);
  const records = new Map([['chat', {}]]);
  const typed = row('typed');
  const auto = row('auto');
  guardInput(auto, () => true);
  const controller: any = { remote: {}, ref: (id: string) => ({ id }), state: { get: () => ({ queue: [typed, auto] }) } };
  const j = mainQueueJournal(
    path.dirname(file),
    { chats: { records } },
    () => controller,
    () => false,
  );
  // the published patch is a clone: the guard is gone from it, so it alone would keep both
  j.sessionPatch({ chatId: 'chat', patch: { queue: structuredClone([typed, auto]) } });
  assert.deepEqual(
    JSON.parse(fs.readFileSync(file, 'utf8')).chats.chat.map((q: any) => q.id),
    ['typed'],
  );
});
