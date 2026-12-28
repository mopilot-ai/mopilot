// The Mac's machines through a quiet gap (mobile/src/macLink.ts, remote/machines.ts): read again in place, the list on screen kept when that read fails, the follow before it let go.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { READ_AGAIN_MS } from '../mobile/src/remote/readAgain';
const linkPath = '../mobile/src/macLink';
const machinesPath = '../mobile/src/remote/machines';
const { MacLinkProvider, useMachines } = await import(linkPath);
const { followMachines } = await import(machinesPath);

const local = { id: 'local', name: 'Studio Mac', status: 'online', line: 'This Mac', tone: 'ok', agents: [] };
const box = (id: string) => ({ id, name: id, status: 'online', line: 'Online', tone: 'ok', agents: [] });

function rig() {
  let snap: any = {
    phase: 'online',
    generation: 1,
    user: { id: 'u' },
    pairs: [{ pairId: 'p1', macId: 'm1', name: 'Studio Mac' }],
    selectedPair: 'p1',
    presence: {},
    reconnect: null,
    outbox: [],
    error: null,
    relinks: 0,
  };
  const subscribers = new Set<() => void>();
  const events = new Set<(m: any) => void>();
  const reads: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }> = [];
  const runtime: any = {
    snapshot: () => snap,
    subscribe: (f: () => void) => (subscribers.add(f), () => subscribers.delete(f)),
    onEvent: (f: (m: any) => void) => (events.add(f), () => events.delete(f)),
    request: (method: string) =>
      method === 'machine.hello'
        ? Promise.resolve({ capabilities: { machines: true } })
        : new Promise((resolve, reject) => reads.push({ resolve, reject })),
  };
  return {
    runtime,
    reads,
    events,
    subscribers,
    state: () => snap,
    relink: async () => {
      snap = { ...snap, relinks: snap.relinks + 1 };
      await act(async () => subscribers.forEach((f) => f()));
      await flush();
    },
  };
}

test('a read of the machines that fails is told as nothing to show, unless a list is already on screen', async () => {
  for (const held of [false, true]) {
    const r = rig();
    const told: unknown[] = [];
    const stop = followMachines(r.runtime, (list: unknown) => told.push(list), held);
    await flush();
    r.reads[0].reject(new Error('Connection closed'));
    await flush();
    assert.deepEqual(
      told,
      held ? [] : [null],
      held ? 'the list on screen outlives a read again that failed' : 'a first read that failed shows no Hosts',
    );
    stop();
  }
});

test('a read of the machines that fails is made again, a few times, and not after the follow has ended', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pass = async (ms: number) => {
    t.mock.timers.tick(ms);
    await flush();
  };
  const r = rig();
  const told: unknown[] = [];
  const stop = followMachines(r.runtime, (list: unknown) => told.push(list));
  await flush();
  r.reads[0].reject(new Error('Request timed out'));
  await flush();
  await pass(READ_AGAIN_MS[0]);
  r.reads[1].resolve({ machines: [local, box('vm')] });
  await flush();
  assert.equal(told.length, 2);
  assert.equal((told[1] as unknown[]).length, 2, 'the machines are there after all');
  stop();
  const never = rig();
  const leave = followMachines(never.runtime, () => {});
  await flush();
  for (let i = 0; i < 6; i++) {
    never.reads[i]?.reject(new Error('Request timed out'));
    await flush();
    await pass(10_000);
  }
  assert.equal(never.reads.length, 1 + READ_AGAIN_MS.length);
  leave();
  const left = rig();
  const end = followMachines(left.runtime, () => {});
  await flush();
  left.reads[0].reject(new Error('Request timed out'));
  await flush();
  end();
  await pass(10_000);
  assert.equal(left.reads.length, 1);
});

test('a read again after a gap keeps the machines shown, replaces them with the answer, and lets the follow before it go', async () => {
  const r = rig();
  const seen: any[] = [];
  const Probe = () => (seen.push(useMachines()), null);
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(createElement(MacLinkProvider, { state: r.state(), runtime: r.runtime }, createElement(Probe))));
  await flush();
  r.reads[0].resolve({ machines: [local, box('h1')] });
  await flush();
  const ids = () => seen.at(-1)?.map((m: any) => m.id);
  assert.deepEqual(ids(), ['local', 'h1']);
  assert.equal(r.events.size, 1);
  await r.relink();
  assert.equal(r.reads.length, 2, 'asked again in place');
  assert.equal(r.events.size, 1, 'the follow before it is let go');
  assert.deepEqual(ids(), ['local', 'h1'], 'the list stays while the answer is out');
  r.reads[1].reject(new Error('Connection closed'));
  await flush();
  assert.deepEqual(ids(), ['local', 'h1'], 'a read that failed changes nothing');
  await r.relink();
  r.reads[2].resolve({ machines: [local, box('h1'), box('h2')] });
  await flush();
  assert.deepEqual(ids(), ['local', 'h1', 'h2']);
  await act(async () => root.unmount());
  assert.equal(r.events.size, 0);
  assert.equal(r.subscribers.size, 0, 'the watch for gaps ends with the screen');
});

test('a told outage ends the follow, and the machines are read from the start when the Mac is back', async () => {
  const r = rig();
  const seen: any[] = [];
  const Probe = () => (seen.push(useMachines()), null);
  const host = document.createElement('div');
  const root = createRoot(host);
  const render = (state: any) =>
    act(async () => root.render(createElement(MacLinkProvider, { state, runtime: r.runtime }, createElement(Probe))));
  await render(r.state());
  await flush();
  r.reads[0].resolve({ machines: [local, box('h1')] });
  await flush();
  await render({ ...r.state(), phase: 'offline' });
  assert.equal(seen.at(-1), null);
  assert.equal(r.events.size, 0);
  await render({ ...r.state(), generation: 2 });
  await flush();
  assert.equal(r.reads.length, 2);
  await act(async () => root.unmount());
});
