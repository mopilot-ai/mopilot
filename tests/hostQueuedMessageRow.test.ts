// A message a Host queued behind a running turn keeps its row in the chat's queue until its own turn starts: the Host's record of the input, which comes first, does not settle it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CHAT, start, end, ev, world } from './support/host/remoteChatsKit.ts';

const require = createRequire(import.meta.url);
const { createStartPairs } = require('../shared/host/turnStartPairs.mjs');

/** The Host's record of an input (host/src/chatEffects.mjs): the turn it asks for, its text, and the key the window sent it under. */
const user = (turnId: string, key?: string) => ({
  t: 'user',
  turnId,
  text: 'hello',
  ...(key ? { messageKey: key, user: { clientId: key } } : {}),
});

test('a recorded input settles its row once its turn is drawn, never ahead of it', () => {
  const pairs = createStartPairs();
  // recorded ahead of its turn (queued on the Host): the row stays
  const queued = user('turn-2', 'key-2');
  assert.deepEqual(pairs.take(queued, null), []);
  assert.equal(pairs.settles(queued), false);
  // its turn starts: the start is what the caller settles the row on, and a replay of the record then settles too
  const [start] = pairs.take({}, { kind: 'turnStart', turnId: 'turn-2' });
  assert.equal(start.user.clientId, 'key-2');
  assert.equal(pairs.settles(queued), true);

  // an ACP turn start carries its message: the record that follows settles at once
  pairs.take({}, { kind: 'turnStart', turnId: 'turn-3', user: { clientId: 'key-3', content: [] } });
  const after = user('turn-3', 'key-3');
  assert.deepEqual(pairs.take(after, null), []);
  assert.equal(pairs.settles(after), true);

  // a start that waited for what was asked is released by the record, which settles
  assert.deepEqual(pairs.take({}, { kind: 'turnStart', turnId: 'turn-4' }), []);
  const late = user('turn-4', 'key-4');
  assert.equal(pairs.take(late, null).length, 1);
  assert.equal(pairs.settles(late), true);
});

test('only an input the window keyed settles a row', () => {
  const pairs = createStartPairs();
  // a record nobody keyed, another kind of item, and nothing at all
  assert.equal(pairs.settles(user('turn-1')), false);
  assert.equal(pairs.settles({ t: 'switch', turnId: 'turn-1', messageKey: 'key-1' }), false);
  assert.equal(pairs.settles(null), false);
  // an input with no text is never held for a start, so it settles
  assert.equal(pairs.settles({ t: 'user', turnId: 'turn-5', messageKey: 'key-5' }), true);
  // the Host's numbering starting again forgets what waited
  const queued = user('turn-6', 'key-6');
  pairs.take(queued, null);
  assert.equal(pairs.settles(queued), false);
  pairs.reset();
  assert.equal(pairs.settles(queued), true);
});

test('through the mirror of a Host chat: the record of a queued message settles nothing, and its turn start settles it by its key', async () => {
  const settled: unknown[] = [];
  const w = world(undefined, undefined, {
    take: () => undefined,
    seen: (...args) => settled.push(args),
    settleSteered: () => undefined,
  });
  w.chats.follow(CHAT);
  await w.chats.settled(CHAT);
  w.host.fire.patch(CHAT, 1, start('t1'));
  // sent while t1 runs: the Host queues it and records it at once
  const mine = { id: 'u-key-2', clientId: 'key-2', messageKey: 'key-2', content: [{ type: 'text', text: 'second' }] };
  w.host.fire.patch(CHAT, 2, { t: 'user', turnId: 't2', text: 'second', messageKey: 'key-2', user: mine });
  await w.chats.settled(CHAT);
  assert.deepEqual(settled, [], 'the row stays in the queue while the message waits');
  // t1 ends and the queued message's own turn starts
  w.host.fire.patch(CHAT, 3, end('t1'));
  w.host.fire.patch(CHAT, 4, ev({ kind: 'turnStart', turnId: 't2', user: mine, cwd: '/srv/work' }));
  await w.chats.settled(CHAT);
  assert.deepEqual(settled, [[CHAT, 'second', 'key-2', { unnamed: false, empty: false }]]);
  // a record that follows its turn's start (the next message, sent to an idle chat) settles by its key at once, as before
  w.host.fire.patch(CHAT, 5, end('t2'));
  const next = { id: 'u-key-3', clientId: 'key-3', messageKey: 'key-3', content: [{ type: 'text', text: 'third' }] };
  w.host.fire.patch(CHAT, 6, ev({ kind: 'turnStart', turnId: 't3', user: next, cwd: '/srv/work' }));
  w.host.fire.patch(CHAT, 7, { t: 'user', turnId: 't3', text: 'third', messageKey: 'key-3', user: next });
  await w.chats.settled(CHAT);
  assert.deepEqual(settled.slice(1), [
    [CHAT, 'third', 'key-3', { unnamed: false, empty: false }],
    [CHAT, undefined, 'key-3'],
  ]);
});
