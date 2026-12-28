// The share queue following the app (mobile/src/share/controller.ts): the chat list the share sheet offers, delivery through the runtime's own chat.attach and chat.send, and the wipe at sign-out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './support/phone/register.ts';
import { another, deferred, ITEM, memoryStore, NOW, tick } from './support/phone/share-kit.ts';

const { createShare } = await import(new URL('../mobile/src/share/controller.ts', import.meta.url).href);
const { parseTargets, ownerKey } = await import(new URL('../mobile/src/share/contract.ts', import.meta.url).href);

function rig() {
  const memory = memoryStore();
  const listeners = new Set<() => void>();
  let front: () => void = () => {};
  const state: any = {
    phase: 'online',
    user: { id: 'user-1' },
    selectedPair: 'pair-1',
    generation: 1,
    pairs: [
      { pairId: 'pair-1', macId: 'm', name: 'Studio' },
      { pairId: 'pair-2', macId: 'n' },
    ],
  };
  const calls: [string, any][] = [];
  const replies: Record<string, (params: any) => unknown> = {
    'chats.recent': () => ({ chats: [{ id: 'claude:abc', title: 'Fix login', at: 5 }] }),
    'machine.hello': () => ({ capabilities: { sendId: true } }),
    'chat.attach': (p) => ({ done: p.index === p.total - 1, id: 'att1' }),
    'chat.send': () => ({}),
  };
  const runtime = {
    snapshot: () => ({ ...state }),
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    request: async (method: string, params: any) => {
      calls.push([method, params]);
      return replies[method](params);
    },
  };
  const share = createShare({
    runtime,
    store: memory.store,
    foreground: (fn) => ((front = fn), () => (front = () => {})),
    now: () => NOW,
  });
  const settle = async () => {
    for (let i = 0; i < 20; i++) await tick();
    await share.settled();
  };
  return {
    ...memory,
    share,
    state,
    calls,
    replies,
    listeners,
    settle,
    change: async (next: any) => {
      Object.assign(state, next);
      for (const fn of listeners) fn();
      await settle();
    },
    front: async () => {
      front();
      await settle();
    },
  };
}

test('connected, the app writes the chat list, then sends what waits through chat.attach and chat.send', async () => {
  const r = rig();
  r.add(ITEM, { files: [{ file: 'f0', name: 'a.txt', mime: 'text/plain', size: 2 }] }, { f0: 'aGk=' });
  let changes = 0;
  const off = r.share.subscribe(() => changes++);
  const stop = r.share.start();
  await r.settle();
  const targets = parseTargets(r.targets()!)!;
  assert.equal(targets.owner, ownerKey('user-1'));
  assert.deepEqual(targets.computers, [
    { pairId: 'pair-1', name: 'Studio' },
    { pairId: 'pair-2', name: 'Computer' },
  ]);
  assert.deepEqual(
    targets.chats.map((c) => c.title),
    ['Fix login'],
  );
  const send = r.calls.find(([m]) => m === 'chat.send')![1];
  assert.deepEqual(send, { chatId: 'claude:abc', text: 'Look at this', attachments: ['att1'], sendId: ITEM, deadline: NOW + 30_000 });
  assert.ok(changes > 0);
  assert.deepEqual(r.share.entries(), []);
  off();
  stop();
  assert.equal(r.listeners.size, 0);
});

test('the list is read once per connection and again when the app comes forward; a failed read is tried again', async () => {
  const r = rig();
  const reads = () => r.calls.filter(([m]) => m === 'chats.recent').length;
  r.replies['chats.recent'] = () => {
    throw new Error('Connection closed');
  };
  r.share.start();
  await r.settle();
  assert.equal(r.targets(), null);
  r.replies['chats.recent'] = () => ({ chats: [] });
  await r.change({ pairs: r.state.pairs.slice(0, 1) });
  assert.equal(reads(), 2);
  assert.deepEqual(r.calls.find(([m]) => m === 'chats.recent')?.[1], { limit: 50 }, 'a whole page, of which the newest are offered');
  await r.change({});
  await r.change({ pairs: [...r.state.pairs] });
  assert.equal(reads(), 2);
  await r.front();
  assert.equal(reads(), 3);
  await r.change({ pairs: [...r.state.pairs, { pairId: 'pair-3', macId: 'o' }] });
  assert.equal(reads(), 3);
  await r.change({ phase: 'offline' });
  await r.front();
  assert.equal(reads(), 3);
});

test('a list answered after the computer changed is not written', async () => {
  const r = rig();
  const gate = deferred<unknown>();
  r.replies['chats.recent'] = () => gate.promise;
  r.share.start();
  await tick();
  Object.assign(r.state, { selectedPair: 'pair-2' });
  gate.resolve({ chats: [{ id: 'c', title: 'T' }] });
  await r.settle();
  assert.equal(r.targets(), null);
});

test('a new connection asks the computer again whether it recognises a repeated send', async () => {
  const r = rig();
  r.share.start();
  await r.settle();
  r.add(ITEM);
  await r.front();
  r.add(another(1));
  await r.change({ generation: 2 });
  assert.equal(r.calls.filter(([m]) => m === 'machine.hello').length, 2);
  // the connection moved on while the computer was asked: nothing is sent yet
  r.add(another(2));
  r.replies['machine.hello'] = () => ((r.state.generation = 9), { capabilities: { sendId: true } });
  const sends = r.calls.filter(([m]) => m === 'chat.send').length;
  await r.change({ generation: 3 });
  assert.equal(r.calls.filter(([m]) => m === 'chat.send').length, sends);
  assert.equal(r.share.entries()[0].status, 'waiting');
});

test('a list being written at sign-out is not left on the phone', async () => {
  const r = rig();
  const gate = deferred();
  const read = r.store.readTargets;
  let reads = 0;
  // the first read is the removed-computer check; the second belongs to the list being written
  r.store.readTargets = async () => (++reads === 2 && (await gate.promise), read());
  r.share.start();
  for (let i = 0; i < 10; i++) await tick();
  assert.equal(reads, 2);
  Object.assign(r.state, { phase: 'signedOut', user: null });
  for (const fn of r.listeners) fn();
  gate.resolve();
  await r.settle();
  assert.equal(r.targets(), null);

  const w = rig();
  const held = deferred();
  const write = w.store.writeTargets;
  w.store.writeTargets = async (text: string) => (await held.promise, write(text));
  w.share.start();
  for (let i = 0; i < 10; i++) await tick();
  Object.assign(w.state, { phase: 'signedOut', user: null });
  for (const fn of w.listeners) fn();
  held.resolve();
  await w.settle();
  assert.equal(w.targets(), null);
});

test('a removed computer leaves the share sheet even while nothing is connected', async () => {
  const r = rig();
  r.share.start();
  await r.settle();
  const read = r.store.readTargets;
  r.store.readTargets = async () => {
    throw new Error('locked');
  };
  await r.change({ phase: 'ready', selectedPair: null, pairs: r.state.pairs.slice(1) });
  assert.equal(parseTargets(r.targets()!)!.computers.length, 2);
  r.store.readTargets = read;
  await r.change({ phase: 'offline' });
  const kept = parseTargets(r.targets()!)!;
  assert.deepEqual(
    kept.computers.map((c) => c.pairId),
    ['pair-2'],
  );
  assert.deepEqual(kept.chats, []);
  // nothing left to remove: nothing is written
  let writes = 0;
  const write = r.store.writeTargets;
  r.store.writeTargets = async (text: string) => (writes++, write(text));
  await r.change({ pairs: [...r.state.pairs, { pairId: 'pair-9', macId: 'z' }] });
  assert.equal(writes, 0);
});

test('a lost request waits for the connection to return', async () => {
  const r = rig();
  r.add(ITEM);
  r.replies['chat.send'] = () => {
    throw new Error('Connection closed');
  };
  r.share.start();
  await r.settle();
  assert.equal(r.share.entries()[0].status, 'waiting');
  for (const words of ['relay acknowledgement timed out', 'Computer is offline']) {
    r.replies['chat.send'] = () => {
      throw new Error(words);
    };
    await r.front();
    assert.equal(r.share.entries()[0].status, 'waiting', words);
  }
  r.replies['chat.send'] = () => ({});
  await r.front();
  assert.deepEqual(r.share.entries(), []);
});

test('sign-out, another account and a launch signed out wipe what was shared; loading does not', async () => {
  const r = rig();
  Object.assign(r.state, { phase: 'loading', user: null });
  r.add(ITEM);
  r.share.start();
  await r.settle();
  assert.equal(r.folders.size, 1);
  await r.change({ phase: 'signedOut' });
  assert.equal(r.folders.size, 0);

  const s = rig();
  s.state.phase = 'offline';
  s.share.start();
  await s.settle();
  s.add(ITEM);
  await s.change({ user: { id: 'user-2' } });
  assert.equal(s.folders.size, 0);
  s.add(ITEM, { owner: ownerKey('user-2') });
  await s.change({ phase: 'signedOut', user: null });
  assert.equal(s.folders.size, 0);
  // a wipe that fails is not thrown at the app
  s.store.wipe = async () => {
    throw new Error('disk');
  };
  await s.change({ phase: 'online', user: { id: 'user-1' } });
  await s.change({ phase: 'signedOut', user: null });
});

test('the screens’ actions reach the queue', async () => {
  const r = rig();
  r.state.phase = 'offline';
  r.add(ITEM, { pairId: undefined, chatId: undefined });
  r.share.start();
  await r.settle();
  await r.share.retry(ITEM);
  assert.equal((await r.share.readNewChat(ITEM))?.text, 'Look at this');
  await r.share.drain();
  await r.share.discard(ITEM);
});

test('with no clock given it uses the phone’s', async () => {
  const memory = memoryStore();
  const share = createShare({
    runtime: {
      snapshot: () => ({ phase: 'loading', user: null, selectedPair: null, generation: 0, pairs: [] }) as any,
      subscribe: () => () => {},
      request: async () => null,
    },
    store: memory.store,
    foreground: () => () => {},
    computerName: 'Mac',
  });
  share.start()();
});
