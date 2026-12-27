// Context compaction state follows main's queue and isolates pending requests by chat and invocation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act } from 'react';
import { fakeStore, render, settle } from './support/shell-panels-kit';
import { mockContextModules } from './support/context-kit';
import { deferred } from './support/async-scenarios';

const store = fakeStore({ runtime: {}, segments: {} });
const ctx = mockContextModules(store);
const { useCompact } = await import('../src/components/context/useCompact');
let action: ReturnType<typeof useCompact>;
function Probe({ id = 'a', running = false }: { id?: string; running?: boolean }) {
  action = useCompact(id, running);
  return h('span', null, action.label);
}
function reset() {
  store.set({ runtime: {}, segments: {} });
  Object.assign(ctx, {
    blocked: null,
    compactCap: 'native',
    turn: 'idle',
    queue: [],
    compaction: null,
    activeTurn: null,
    compactWait: Promise.resolve(),
    compactReceipt: { action: 'started', id: 'compact' },
  });
  ctx.compacted.length = 0;
}

test('the shared hook refuses blocked, queued and already compacting actions at execution', async () => {
  reset();
  ctx.blocked = 'Unavailable';
  const r = await render(h(Probe));
  await act(() => action.compact());
  assert.deepEqual(ctx.compacted, []);
  ctx.blocked = null;
  ctx.queue = [{ opts: { compact: { args: '' } } }];
  await r.rerender(h(Probe));
  assert.equal(action.queued, true);
  await act(() => action.compact());
  ctx.queue = [];
  ctx.compaction = 'active';
  await r.rerender(h(Probe));
  assert.equal(action.compacting, true);
  await act(() => action.compact());
  assert.deepEqual(ctx.compacted, []);
  await r.unmount();
});

test('manual compaction stays active on a second surface and after remount until main ends the turn', async () => {
  reset();
  ctx.activeTurn = { id: 'at-native', human: true, compact: true };
  const first = await render(h(Probe, { running: true }));
  assert.equal(action.label, 'Compacting…');
  await act(() => action.compact());
  const second = await render(h(Probe, { running: true }));
  assert.equal(action.label, 'Compacting…');
  await act(() => action.compact());
  await first.unmount();
  const reopened = await render(h(Probe, { running: true }));
  assert.equal(action.label, 'Compacting…');
  assert.deepEqual(ctx.compacted, []);
  ctx.activeTurn = null;
  await reopened.rerender(h(Probe));
  assert.equal(action.label, 'Compact now');
  await second.unmount();
  await reopened.unmount();
});

test('a queued or refused receipt cannot claim a later empty turn as its own compaction', async () => {
  for (const receipt of [{ action: 'queued', id: 'q' }, undefined]) {
    reset();
    ctx.compactReceipt = receipt;
    const r = await render(h(Probe));
    await act(() => action.compact());
    await settle(act);
    await act(() => store.set({ runtime: { a: { turns: [{ id: 'later', status: 'inProgress', items: [] }] } } }));
    await r.rerender(h(Probe, { running: true }));
    assert.equal(action.compacting, false);
    assert.equal(action.label, 'Compact after turn');
    await r.unmount();
  }
});

test('a compaction that fails on its own request ends the pending state and reports no receipt', async () => {
  reset();
  const failing = deferred<void>();
  ctx.compactWait = failing.promise;
  const r = await render(h(Probe));
  await act(() => action.compact());
  assert.equal(action.compacting, true);
  await act(() => failing.reject(new Error('refused')));
  await settle(act);
  assert.equal(action.compacting, false);
  await r.unmount();
});

for (const oldOutcome of ['success', 'failure', 'queued', 'refused']) {
  test(`an old ${oldOutcome} cannot clear another chat's pending compaction`, async () => {
    reset();
    const old = deferred<void>();
    const next = deferred<void>();
    ctx.compactWait = old.promise;
    const r = await render(h(Probe));
    await act(() => action.compact());
    assert.equal(action.compacting, true);
    await r.rerender(h(Probe, { id: 'b' }));
    assert.equal(action.compacting, false);
    ctx.compactWait = next.promise;
    await act(() => action.compact());
    assert.equal(action.compacting, true);
    if (oldOutcome === 'queued') ctx.compactReceipt = { action: 'queued', id: 'old' };
    if (oldOutcome === 'refused') ctx.compactReceipt = undefined;
    await act(() => (oldOutcome === 'failure' ? old.reject(new Error('old failure')) : old.resolve()));
    await settle(act);
    assert.equal(action.compacting, true);
    ctx.compactReceipt = { action: 'started', id: 'new' };
    await act(() => next.resolve());
    await settle(act);
    assert.equal(action.compacting, false);
    assert.deepEqual(ctx.compacted, ['a', 'b']);
    await r.unmount();
  });
}

test('compactAndWait answers true only when the compaction started or was queued, and says why when it was refused', async () => {
  const cases: [unknown, boolean, string | null][] = [
    [{ action: 'started', id: 'c' }, true, null],
    [{ action: 'queued', id: 'c' }, true, null],
    [{ action: 'failed', id: 'c', error: 'The harness is busy.' }, false, 'The harness is busy.'],
    [{ action: 'queued', id: 'c', error: 'Kept for retry.' }, false, 'Kept for retry.'],
    [{ action: 'discarded', id: 'c' }, false, "Compaction didn't start."],
    [undefined, false, "Compaction didn't start."],
    [false, false, "Compaction didn't start."],
  ];
  for (const [receipt, took, why] of cases) {
    reset();
    ctx.compactReceipt = receipt;
    const r = await render(h(Probe));
    let answer: boolean | undefined;
    await act(async () => {
      answer = await action.compactAndWait();
    });
    assert.equal(answer, took, JSON.stringify(receipt));
    assert.equal(action.refused, why, JSON.stringify(receipt));
    await r.unmount();
  }
});

test('compactAndWait answers false, with the reason, when the request throws or the chat cannot compact; the next ask clears it', async () => {
  reset();
  ctx.compactWait = Promise.reject(new Error('transport down'));
  ctx.compactWait.catch(() => undefined);
  const r = await render(h(Probe));
  let answer: boolean | undefined;
  await act(async () => {
    answer = await action.compactAndWait();
  });
  assert.equal(answer, false);
  assert.equal(action.refused, 'Error: transport down');
  ctx.compactWait = Promise.resolve();
  await act(async () => {
    answer = await action.compactAndWait();
  });
  assert.equal(answer, true);
  assert.equal(action.refused, null);
  // blocked: nothing is asked, and nothing is said of a refusal
  ctx.blocked = 'Unavailable';
  await r.rerender(h(Probe));
  ctx.compacted.length = 0;
  await act(async () => {
    answer = await action.compactAndWait();
  });
  assert.equal(answer, false);
  assert.deepEqual(ctx.compacted, []);
  await r.unmount();
});
