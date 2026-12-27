// The app's background work through a quiet gap (widgets/controller.ts, share/controller.ts): the widgets read the computer's chats again, and a share that the gap interrupted goes on after asking the computer again what it can do.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './support/phone/register.ts';
import { another, ITEM, memoryStore, NOW, tick } from './support/phone/share-kit.ts';
import { widgetRig } from './support/phone/widget-kit.ts';

const { createShare } = await import(new URL('../mobile/src/share/controller.ts', import.meta.url).href);

test('after a quiet gap the widgets read the computer’s chats again, once for a burst of gaps, and not for a told outage', async () => {
  const r = widgetRig({ soonMs: 40 });
  const stop = r.widgets.start();
  await r.settle();
  const reads = () => r.calls.filter((method) => method === 'chats.recent').length;
  const first = reads();
  const gap = (n: number, phase = 'online') => {
    Object.assign(r.state, { relinks: n, phase });
    for (const fn of [...r.listeners]) fn();
  };
  const later = async () => {
    await new Promise((resolve) => setTimeout(resolve, 120));
    await r.settle();
  };
  gap(1);
  await later();
  assert.equal(reads(), first + 1);
  gap(2);
  gap(3);
  await later();
  assert.equal(reads(), first + 2, 'two gaps close together are one read');
  gap(4, 'offline');
  gap(5, 'online');
  await later();
  assert.equal(reads(), first + 3, 'the end of a told outage reads once, from the connection coming back');
  stop();
  gap(6);
  await later();
  assert.equal(reads(), first + 3, 'a stopped controller reads nothing');
});

function shareRig() {
  const memory = memoryStore();
  const listeners = new Set<() => void>();
  const state: any = {
    phase: 'online',
    user: { id: 'user-1' },
    selectedPair: 'pair-1',
    generation: 1,
    relinks: 0,
    pairs: [{ pairId: 'pair-1', macId: 'm', name: 'Studio' }],
  };
  const calls: [string, any][] = [];
  const replies: Record<string, (params: any) => unknown> = {
    'chats.recent': () => ({ chats: [{ id: 'claude:abc', title: 'Fix login', at: 5 }] }),
    'machine.hello': () => ({ capabilities: { sendId: true } }),
    'chat.send': () => ({}),
  };
  const runtime = {
    snapshot: () => ({ ...state }),
    subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
    request: async (method: string, params: any) => {
      calls.push([method, params]);
      return replies[method](params);
    },
  };
  const share = createShare({ runtime, store: memory.store, foreground: () => () => undefined, now: () => NOW });
  const settle = async () => {
    for (let i = 0; i < 20; i++) await tick();
    await share.settled();
  };
  return {
    ...memory,
    share,
    calls,
    replies,
    listeners,
    settle,
    relink: async () => {
      state.relinks++;
      for (const fn of [...listeners]) fn();
      await settle();
    },
    told: async (phase: string) => {
      state.phase = phase;
      state.relinks++;
      for (const fn of [...listeners]) fn();
      await settle();
    },
  };
}

test('a share the gap interrupted goes on after the computer is asked again what it can do', async () => {
  const r = shareRig();
  r.replies['chat.send'] = () => {
    throw new Error('Connection closed');
  };
  r.add(ITEM);
  const stop = r.share.start();
  await r.settle();
  const hellos = () => r.calls.filter(([m]) => m === 'machine.hello').length;
  assert.equal(r.share.entries()[0].status, 'waiting');
  assert.equal(hellos(), 1);
  r.replies['chat.send'] = () => ({});
  await r.relink();
  assert.equal(hellos(), 2, 'the computer may be another version by now');
  assert.deepEqual(r.share.entries(), [], 'the share went');
  assert.equal(r.calls.filter(([m]) => m === 'chat.send').length, 2);
  r.add(another(1));
  await r.relink();
  assert.equal(hellos(), 3);
  stop();
  assert.equal(r.listeners.size, 0);
  r.add(another(2));
  await r.relink();
  assert.equal(hellos(), 3, 'a stopped controller asks nothing');
});

test('a told outage leaves the share waiting, and a gap is not one', async () => {
  const r = shareRig();
  r.share.start();
  await r.settle();
  r.add(ITEM);
  await r.told('offline');
  assert.equal(r.calls.filter(([m]) => m === 'chat.send').length, 0, 'nothing is sent to a computer that is away');
  await r.told('online');
  assert.equal(r.calls.filter(([m]) => m === 'chat.send').length, 1);
});
