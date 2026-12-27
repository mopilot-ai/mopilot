// The machines a paired Mac listed, while it is away or could not be asked: which stand on, how they read, and which do not come back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';

const at = (name: string) => import(`../mobile/src/${name}`);
const { MacLinkProvider } = await at('macLink');
const { useKnownMachines, useListedMachines, forgetMachines } = await at('remote/knownMachines');

type Listed = { id: string; name: string; line: string; reach?: string };
const machine = (id: string, name: string) => ({ id, name, status: 'online', line: 'Online', tone: 'ok', keepRunning: null, agents: [] });
const LOCAL = machine('local', 'This Mac');
const STUDIO = machine('h1', 'Studio');
const state = (phase: 'online' | 'offline', generation = 1) => ({
  phase,
  generation,
  user: { id: 'u' },
  pairs: [{ pairId: 'p1', macId: 'm1', name: 'MacBook Pro' }],
  selectedPair: 'p1',
  calm: { line: null, chip: phase === 'online' ? null : { kind: 'macOffline' }, announce: null },
  presence: {},
  reconnect: null,
  outbox: [],
  error: null,
});

/** The app's link over a Mac that lists `mac.machines` (an Error: it cannot be asked), on a phone enrolled with `own`. */
async function link() {
  forgetMachines();
  const mac: { machines: unknown[] | Error } = { machines: [LOCAL, STUDIO] };
  const own: { machineId: string; name: string }[] = [];
  const subs = new Set<() => void>();
  const nothing = () => undefined;
  const runtime = {
    request: async (method: string) => {
      if (method === 'machine.hello') return { capabilities: { machines: true } };
      if (mac.machines instanceof Error) throw mac.machines;
      return { machines: mac.machines };
    },
    snapshot: () => ({ phase: 'online', relinks: 0, selectedPair: 'p1' }),
    onEvent: () => nothing,
    direct: {
      phones: {
        load: async () => undefined,
        records: () => [...own],
        reachable: () => true,
        agents: () => null,
        hostKeyOf: (id: string) => id,
        macSays: nothing,
      },
      cards: { waiting: () => 0 },
      subscribe: (f: () => void) => (subs.add(f), () => void subs.delete(f)),
    },
  };
  const seen: { listed: string[]; named: string[] } = { listed: [], named: [] };
  const Probe = () => {
    seen.listed = ((useListedMachines() ?? []) as Listed[])
      .filter((m) => m.id !== 'local')
      .map((m) => `${m.name}: ${m.line}, ${m.reach ?? 'no way'}`);
    seen.named = ((useKnownMachines() ?? []) as Listed[]).filter((m) => m.id !== 'local').map((m) => m.name);
    return null;
  };
  const root = createRoot(document.createElement('div'));
  const show = async (now: object) => {
    await act(async () => root.render(createElement(MacLinkProvider, { state: now, runtime }, createElement(Probe))));
    await flush();
    await flush();
  };
  await show(state('online'));
  return {
    mac,
    own,
    seen,
    show,
    /** The phone's own paths changed. */
    paths: async () => {
      await act(async () => subs.forEach((f) => f()));
      await flush();
    },
    done: () => act(async () => root.unmount()),
  };
}

test('a machine of a Mac that is away is offline, and nothing offers the way through that Mac', async () => {
  const { seen, show, done } = await link();
  assert.deepEqual(seen.listed, ['Studio: Online, through']);
  await show(state('offline'));
  assert.deepEqual(seen.listed, ['Studio: Offline, no way']);
  await show(state('online', 2));
  assert.deepEqual(seen.listed, ['Studio: Online, through']);
  await done();
});

test('a machine only this phone had is gone once it is removed, also while the Mac is away', async () => {
  const { own, seen, show, paths, done } = await link();
  own.push({ machineId: 'h9', name: 'Garage' });
  await paths();
  assert.deepEqual(seen.listed, ['Studio: Online, through', 'Garage: Online, direct']);
  await show(state('offline'));
  assert.deepEqual(seen.listed, ['Garage: Online, direct', 'Studio: Offline, no way'], 'its own path does not need the Mac');
  own.length = 0;
  await paths();
  assert.deepEqual(seen.listed, ['Studio: Offline, no way']);
  await done();
});

test('a list that could not be read is no answer: the machines stand as they were, and are offline once the Mac goes', async () => {
  const { mac, seen, show, done } = await link();
  mac.machines = new Error('timed out');
  await show(state('online', 2));
  assert.equal(seen.listed.length, 1);
  assert.match(seen.listed[0], /^Studio: Online/);
  await show(state('offline', 2));
  assert.deepEqual(seen.listed, ['Studio: Offline, no way']);
  await done();
});

test('a Mac that answers it has none ends them, and their names still name old chats', async () => {
  const { mac, seen, show, done } = await link();
  mac.machines = [LOCAL];
  await show(state('online', 2));
  assert.deepEqual(seen.listed, []);
  await show(state('offline', 2));
  assert.deepEqual(seen.listed, []);
  assert.deepEqual(seen.named, ['Studio']);
  await done();
});
