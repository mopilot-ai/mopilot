// A Host records an input as soon as it accepts it, before a message queued behind a running turn starts (electron/host/remoteChats.cjs, remoteSendProjection.cjs): its row must wait for the turn start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAT, FakeItems, ev, fakeHost, world } from './support/host/remoteChatsKit.ts';

test('a Host user record settles only when its turn starts, not when the Host accepts it behind a turn', async () => {
  const calls: any[][] = [];
  const w = world(fakeHost(), new FakeItems(), {
    take: () => undefined,
    seen: (...a: any[]) => calls.push(a),
    attached: () => undefined,
    settleSteered: () => undefined,
  });
  w.chats.follow(CHAT);
  await w.chats.settled(CHAT);
  const user = {
    t: 'user',
    turnId: 't2',
    messageKey: 'k2',
    text: 'later',
    user: { id: 'u2', clientId: 'k2', content: [{ type: 'text', text: 'later' }] },
  };
  w.host.fire.patch(CHAT, 1, user);
  await w.chats.settled(CHAT);
  assert.deepEqual(calls, [], 'the Host recorded it before its turn started');
  // the Host starts that turn later, with no user message of its own: the pairing supplies it
  w.host.fire.patch(CHAT, 2, ev({ kind: 'turnStart', turnId: 't2' }));
  await w.chats.settled(CHAT);
  assert.deepEqual(calls, [[CHAT, 'later', 'k2', { unnamed: false, empty: false }]]);
});
test('a steered event passes no text: only its own key settles it', async () => {
  const calls: any[][] = [];
  const w = world(fakeHost(), new FakeItems(), {
    take: () => undefined,
    seen: (...a: any[]) => calls.push(a),
    attached: () => undefined,
    settleSteered: () => undefined,
  });
  w.chats.follow(CHAT);
  await w.chats.settled(CHAT);
  w.host.fire.patch(CHAT, 1, ev({ kind: 'steered', turnId: 't3', user: { clientId: 'k3' } }));
  await w.chats.settled(CHAT);
  assert.deepEqual(calls, [[CHAT, undefined, 'k3']]);
});
test('a textless start carries the flag that settles an image-only accepted message', async () => {
  const calls: any[][] = [];
  const w = world(fakeHost(), new FakeItems(), {
    take: () => undefined,
    seen: (...a: any[]) => calls.push(a),
    attached: () => undefined,
    settleSteered: () => undefined,
  });
  w.chats.follow(CHAT);
  await w.chats.settled(CHAT);
  w.host.fire.patch(CHAT, 1, {
    t: 'user',
    turnId: 'k4',
    messageKey: 'k4',
    user: { id: 'u4', clientId: 'k4', content: [{ type: 'image', data: 'x', mimeType: 'image/png' }] },
  });
  await w.chats.settled(CHAT);
  assert.deepEqual(calls, [], 'no text and no turn start yet');
  w.host.fire.patch(
    CHAT,
    2,
    ev({
      kind: 'turnStart',
      turnId: '347e',
      user: { id: 'u4', clientId: '347e', content: [{ type: 'image', data: 'x', mimeType: 'image/png' }] },
    }),
  );
  await w.chats.settled(CHAT);
  assert.deepEqual(calls, [[CHAT, undefined, '347e', { unnamed: true, empty: true }]]);
});
test('a turn start with no user content settles nothing', async () => {
  const calls: any[][] = [];
  const w = world(fakeHost(), new FakeItems(), {
    take: () => undefined,
    seen: (...a: any[]) => calls.push(a),
    attached: () => undefined,
    settleSteered: () => undefined,
  });
  w.chats.follow(CHAT);
  await w.chats.settled(CHAT);
  w.host.fire.patch(CHAT, 1, ev({ kind: 'turnStart', turnId: 't9', user: { id: 'u9' } }));
  await w.chats.settled(CHAT);
  assert.deepEqual(calls, []);
});
