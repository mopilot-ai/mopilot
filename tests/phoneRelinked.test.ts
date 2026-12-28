// The phone's "read again in place" signal (mobile/src/remote/relinked.ts): fires for a quiet gap on one computer, not for a told outage or another computer; the hooks use the newest callback, wait and stop.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { READ_AGAIN_MS } from '../mobile/src/remote/readAgain';
const relinkedPath = '../mobile/src/remote/relinked';
const { onRelinked, useRelinked, useFollowedAgain } = await import(relinkedPath);

function rig(start: Record<string, unknown> = {}) {
  let snap: any = { phase: 'online', selectedPair: 'p', generation: 1, relinks: 0, ...start };
  const listeners = new Set<() => void>();
  const calls: [string, any][] = [];
  let answer: (method: string) => unknown = () => ({});
  const runtime: any = {
    snapshot: () => snap,
    subscribe: (f: () => void) => (listeners.add(f), () => listeners.delete(f)),
    request: async (method: string, params: any) => {
      calls.push([method, params]);
      return answer(method);
    },
  };
  return {
    runtime,
    calls,
    listeners,
    answerWith: (f: (method: string) => unknown) => (answer = f),
    set: (next: Record<string, unknown>) => {
      snap = { ...snap, ...next };
      for (const f of [...listeners]) f();
    },
  };
}

test('a gap too short to be told of calls the screen once per gap', () => {
  const r = rig();
  let n = 0;
  onRelinked(r.runtime, () => n++);
  r.set({ relinks: 1 });
  assert.equal(n, 1);
  r.set({ generation: 1 });
  assert.equal(n, 1, 'a change of something else is not a gap');
  r.set({ relinks: 2 });
  r.set({ relinks: 3 });
  assert.equal(n, 3);
});

test('an outage the person was told of is not a gap, and neither are the phases around it', () => {
  const r = rig();
  let n = 0;
  onRelinked(r.runtime, () => n++);
  r.set({ phase: 'offline', relinks: 1 });
  r.set({ phase: 'online', relinks: 2 });
  assert.equal(n, 0, 'the end of a told outage starts the screens over by itself');
  r.set({ relinks: 3 });
  assert.equal(n, 1, 'the next quiet gap after it counts again');
  r.set({ phase: 'offline', relinks: 4 });
  r.set({ relinks: 5 });
  assert.equal(n, 1, 'both ends must be online');
});

test('another computer being chosen is not a gap on this one', () => {
  const r = rig();
  let n = 0;
  onRelinked(r.runtime, () => n++);
  r.set({ selectedPair: 'q', generation: 2, relinks: 0 });
  assert.equal(n, 0);
  r.set({ relinks: 1 });
  assert.equal(n, 1);
});

test('stopping the watch ends the calls, and a runtime that cannot be subscribed to is only never called', () => {
  const r = rig();
  let n = 0;
  const off = onRelinked(r.runtime, () => n++);
  assert.equal(r.listeners.size, 1);
  off();
  assert.equal(r.listeners.size, 0);
  r.set({ relinks: 1 });
  assert.equal(n, 0);
  const bare = { snapshot: () => ({ phase: 'online', relinks: 0 }) } as any;
  assert.doesNotThrow(() => onRelinked(bare, () => n++)());
});

async function mountHook(use: () => void) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const Probe = () => (use(), null);
  await act(async () => root.render(createElement(Probe)));
  return {
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test('the hook calls the newest callback of the screen and stops at unmount', async () => {
  const r = rig();
  const seen: string[] = [];
  let tag = 'first';
  const Probe = () => (useRelinked(r.runtime, () => seen.push(tag)), null);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(Probe)));
  assert.equal(r.listeners.size, 1);
  tag = 'second';
  await act(async () => root.render(createElement(Probe)));
  assert.equal(r.listeners.size, 1, 'a new callback does not subscribe again');
  r.set({ relinks: 1 });
  assert.deepEqual(seen, ['second']);
  await act(async () => root.unmount());
  host.remove();
  assert.equal(r.listeners.size, 0);
  r.set({ relinks: 2 });
  assert.deepEqual(seen, ['second']);
});

test('after a gap the chat is followed first, and the screen reads again only once the computer answered', async () => {
  const r = rig();
  let reads = 0;
  const view = await mountHook(() => useFollowedAgain(r.runtime, 'c1', () => reads++));
  r.set({ relinks: 1 });
  await flush();
  assert.deepEqual(
    r.calls.map(([m]) => m),
    ['chat.follow'],
  );
  assert.equal(reads, 1);
  await view.unmount();
  r.set({ relinks: 2 });
  await flush();
  assert.equal(r.calls.length, 1, 'a screen that is gone asks nothing');
});

test('a follow that fails is asked again after 2, 4 and 8 seconds, then the screen keeps what it has', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.deepEqual(READ_AGAIN_MS, [2000, 4000, 8000]);
  const r = rig();
  r.answerWith(() => {
    throw new Error('Connection closed');
  });
  let reads = 0;
  const view = await mountHook(() => useFollowedAgain(r.runtime, 'c1', () => reads++));
  r.set({ relinks: 1 });
  await flush();
  assert.equal(r.calls.length, 1);
  for (const [i, wait] of READ_AGAIN_MS.entries()) {
    t.mock.timers.tick(wait - 1);
    await flush();
    assert.equal(r.calls.length, i + 1, `not before ${wait} ms`);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(r.calls.length, i + 2);
  }
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(r.calls.length, 4, 'three more asks, then none');
  assert.equal(reads, 0);
  await view.unmount();
});

test('a newer gap starts the follow over, and a follow answered after the screen left reads nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const r = rig();
  let fail = true;
  r.answerWith(() => {
    if (fail) throw new Error('Connection closed');
    return {};
  });
  let reads = 0;
  const view = await mountHook(() => useFollowedAgain(r.runtime, 'c1', () => reads++));
  r.set({ relinks: 1 });
  await flush();
  fail = false;
  r.set({ relinks: 2 });
  await flush();
  assert.equal(reads, 1, 'the newer gap followed and read');
  t.mock.timers.tick(10_000);
  await flush();
  assert.equal(r.calls.length, 2, 'the timer of the first gap is gone');
  fail = true;
  r.set({ relinks: 3 });
  await flush();
  await view.unmount();
  t.mock.timers.tick(10_000);
  await flush();
  assert.equal(r.calls.length, 3, 'leaving the screen stops the asking again');
  assert.equal(reads, 1);
});
