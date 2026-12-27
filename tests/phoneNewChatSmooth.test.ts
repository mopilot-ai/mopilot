// New chat opens quietly (#6082): what the Mac has not answered yet is never read as "offline" or "none", a chat on this Mac never waits for it, and the wait is capped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { scripted, fakeMedia, menus } from './support/phone/m3';
import { mount, has, button, chip, offers, tap, typeIn, row } from './support/phone/newchat-kit';

const macPath = '../mobile/src/macLink';
const pickPath = '../mobile/src/remote/useMachinePick';
const macLinkModule = await import(macPath);
const { MacLinkProvider, MACHINES_WAIT_MS } = macLinkModule;
const { useMachinePick } = await import(pickPath);
const { useMachinesState } = macLinkModule;

const SNAP = { phase: 'online', generation: 1, selectedPair: 'p', pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }], presence: {} };
const LOCAL = { id: 'local', name: 'Studio Mac', status: 'online', line: 'This Mac', tone: 'ok', agents: [] };
const OFF_HOST = { id: 'h2', name: 'Old box', status: 'offline', line: 'Offline', tone: 'off', agents: [] };
const NEGATIVE = /offline|No agent is ready|Could not|not connected/i;

type Opts = { direct?: unknown; harnesses?: unknown; fail?: boolean };
/** A Mac whose machines.list is held until the test lets it answer (or refuse); everything else answers at once. */
function slowMac(list: unknown, o: Opts = {}) {
  let release: () => void = () => {};
  let gate = Promise.resolve();
  const hold = () => (gate = new Promise<void>((r) => (release = r)));
  hold();
  const listeners = new Set<(e: any) => void>();
  const made = scripted((m) => {
    if (m === 'machine.hello') return { ...menus.hello, capabilities: { ...menus.hello.capabilities, machines: true } };
    if (m === 'machines.list') return gate.then(() => (o.fail ? Promise.reject(new Error('no answer')) : list));
    if (m === 'harnesses.list' && o.harnesses) return o.harnesses;
    return undefined;
  });
  made.runtime.onEvent = (f: (e: any) => void) => (listeners.add(f), () => listeners.delete(f));
  if (o.direct) made.runtime.direct = o.direct;
  return {
    ...made,
    emit: (e: any) => act(async () => (listeners.forEach((f) => f(e)), await flush())),
    /** The next machines.list is held again, as on a new connection to a slow Mac. */
    hold,
    release: () => act(async () => (release(), await flush())),
  };
}
const lonely = {
  phones: {
    load: async () => {},
    records: () => [{ machineId: 'h9', name: 'Lone box' }],
    hostKeyOf: () => 'k',
    reachable: () => null,
    agents: () => null,
    macSays() {},
  },
  cards: { waiting: () => 0, list: () => [] },
  subscribe: () => () => {},
};
const wait = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

test('a chat on this Mac starts while the machines are pending; no Host row is drawn from the phone alone; the real list follows', async () => {
  const { runtime, release } = slowMac({ machines: [LOCAL, OFF_HOST] }, { direct: lonely });
  const { host } = await mount(runtime, fakeMedia().media, {}, SNAP);
  await flush();
  assert.doesNotMatch(host.textContent!, NEGATIVE);
  await typeIn('hello');
  assert.equal(button(host, 'Start chat')!.disabled, false, 'a slow Mac does not hold up a chat on itself');
  await tap(chip(host, 'Computer'));
  assert.doesNotMatch(document.body.textContent!, /Lone box/);
  await release();
  await flush();
  await tap(chip(host, 'Computer'));
  await row('Old box');
  has(host, /Old box is offline\./);
});

test('causes that do not depend on the machines show while they are pending', async () => {
  const { runtime } = slowMac({ machines: [LOCAL] }, { harnesses: { harnesses: [] } });
  const { host } = await mount(runtime, fakeMedia().media, {}, SNAP);
  await flush();
  has(host, /No agent is ready on your computer\./);
});

test('the wait for the machines is capped: after it the page is as before, and a late answer still arrives', async () => {
  const { runtime, release } = slowMac({ machines: [LOCAL, OFF_HOST] }, { direct: lonely });
  const { host } = await mount(runtime, fakeMedia().media, {}, SNAP);
  await wait(MACHINES_WAIT_MS + 200);
  await typeIn('hi');
  assert.equal(button(host, 'Start chat')!.disabled, false);
  await tap(chip(host, 'Computer'));
  has(document.body as HTMLElement, /Lone box/, 'the Host the phone knows is listed after the cap');
  has(document.body as HTMLElement, /Checking…/);
  assert.doesNotMatch(document.body.textContent!, /Lone box[^]*offline/i, 'with no offline claim');
  const lone = [...document.querySelectorAll('button')].filter((b) => /Lone box/.test(b.getAttribute('aria-label') ?? ''));
  assert.equal(lone.length, 0, 'a row that cannot be picked yet is not a button');
  assert.equal(await offers('Folder'), false, 'no machine is picked');
  await release();
  await flush();
  await tap(chip(host, 'Computer'));
  await row('Old box');
  has(host, /Old box is offline\./);
});

test('a Mac that refuses machines.list ends the wait: the page is as before this wait existed', async () => {
  const { runtime, release } = slowMac(null, { direct: lonely, fail: true });
  const { host } = await mount(runtime, fakeMedia().media, {}, SNAP);
  await flush();
  await release();
  await flush();
  await typeIn('hi');
  assert.equal(button(host, 'Start chat')!.disabled, false);
  await tap(chip(host, 'Computer'));
  has(host, /Lone box/);
});

/** useMachinePick alone, in a provider whose connection the test changes. */
async function pickRig(mac: ReturnType<typeof slowMac>) {
  const seen: any[] = [];
  const states: any[] = [];
  const Probe = () => (seen.push(useMachinePick([])), states.push(useMachinesState()), null);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = (state: any) =>
    act(async () => root.render(createElement(MacLinkProvider, { state, runtime: mac.runtime }, createElement(Probe))));
  await render(SNAP);
  await flush();
  return {
    seen,
    render,
    last: () => seen.at(-1),
    state: () => states.at(-1),
    done: () => act(async () => (root.unmount(), host.remove())),
  };
}

test('a machine picked stays picked, with its agents and folder, while a new connection waits for the list (reconnect, then a late machines.changed)', async () => {
  const mac = slowMac({
    machines: [LOCAL, { ...OFF_HOST, status: 'online', agents: [{ id: 'codex', label: 'Codex', state: 'ready', via: 'own' }] }],
  });
  const rig = await pickRig(mac);
  await mac.release();
  await flush();
  await act(async () => rig.last().pick('h2'));
  assert.equal(rig.last().host, 'h2');
  mac.hold();
  // the computer goes, and comes back without its list yet: the machine last seen is still the one picked
  for (const state of [
    { ...SNAP, phase: 'offline' },
    { ...SNAP, generation: 2 },
  ]) {
    await rig.render(state);
    await flush();
    const { host, remote, machine, harnesses } = rig.last();
    assert.deepEqual([host, remote, machine.name, harnesses.map((h: any) => h.id)], ['h2', true, 'Old box', ['codex']]);
  }
  // the Mac's machines.changed is an answer too
  await mac.emit({ ev: 'machines.changed', machines: [LOCAL, { ...OFF_HOST, status: 'online', agents: [] }] });
  await flush();
  assert.equal(rig.last().remote, true);
  assert.deepEqual(rig.last().harnesses, [], 'what the Mac says now counts');
  await rig.done();
});

test('a machine picked whose wait runs out is still the one picked; the Mac naming none puts the pick back on this Mac', async () => {
  const known = { ...lonely, phones: { ...lonely.phones, records: () => [{ machineId: 'h2', name: 'Old box' }] } };
  const mac = slowMac({ machines: [LOCAL, OFF_HOST] }, { direct: known });
  const rig = await pickRig(mac);
  await mac.release();
  await flush();
  await act(async () => rig.last().pick('h2'));
  mac.hold();
  await rig.render({ ...SNAP, generation: 2 });
  await wait(MACHINES_WAIT_MS + 200);
  assert.equal(rig.last().host, 'h2', 'a chat never starts on another machine than the one picked');
  await rig.done();
  // no path of the phone's own: the Mac alone knows the machine, and says it is gone
  const alone = slowMac({ machines: [LOCAL, OFF_HOST] });
  const other = await pickRig(alone);
  await alone.release();
  await flush();
  await act(async () => other.last().pick('h2'));
  alone.hold();
  await other.render({ ...SNAP, generation: 2 });
  assert.equal(other.last().host, 'h2');
  await alone.emit({ ev: 'machines.changed', machines: [LOCAL] });
  await flush();
  assert.equal(other.last().host, 'local');
  await other.done();
});

test('a new connection starts the wait again: the cap of the old one does not carry over', async () => {
  const mac = slowMac({ machines: [LOCAL] });
  const rig = await pickRig(mac);
  assert.equal(rig.state().pending, true);
  await wait(MACHINES_WAIT_MS + 200);
  assert.equal(rig.state().pending, false, 'the wait ran out');
  await rig.render({ ...SNAP, generation: 2, selectedPair: 'q' });
  await flush();
  assert.equal(rig.state().pending, true, 'a different connection waits afresh');
  await rig.done();
});
