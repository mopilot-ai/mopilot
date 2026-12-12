// "Update computer" from the phone (#6151, flag host.phoneUpdate): what the Mac offers and carries out, how the phone reads it, and what the machine's page shows and asks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { useFakeClock } from './support/ports/clock.ts';

const require = createRequire(import.meta.url);
const { createPhoneUpdate, ANSWER_MS } = require('../electron/host/phoneUpdate.cjs');
const { createHostPhone } = require('../electron/app/hostPhone.cjs');
const { machinesOf, phoneMachine } = require('../electron/remote/phoneMachines.cjs');

const flagPath = '../mobile/src/ui/support/supportFlag.ts';
const { bindSupportFlag } = await import(flagPath);
const screenPath = '../mobile/src/screens/SettingsMachine';
const { SettingsMachine } = await import(screenPath);
const machinesPath = '../mobile/src/remote/machines';
const { parseMachines } = await import(machinesPath);
const updatePath = '../mobile/src/remote/machineUpdate';
const { updateSection, UPDATE_WORDS, useMachineUpdate } = await import(updatePath);

const row = (o: Record<string, unknown> = {}) => ({ id: 'ssh:box', status: 'online', hostStale: true, ...o });

test('the Mac offers an update only with the flag on, for a machine that is behind and can be reached from it', () => {
  assert.equal(createPhoneUpdate().offer(row()), null);
  const off = createPhoneUpdate({ on: () => false });
  assert.equal(off.offer(row({ update: 'running' })), null);
  const offer = createPhoneUpdate({ on: () => true, relayOn: () => false }).offer;
  assert.deepEqual(offer(row()), { state: 'available' });
  for (const not of [
    { pairedBy: 'code' },
    { pairedBy: 'code', update: 'failed' },
    { hostStale: false },
    { hostDiffers: true },
    { hostNewer: true },
    { status: 'offline' },
    { id: 'relay:h_1' },
  ])
    assert.equal(offer(row(not)), null, JSON.stringify(not));
  assert.deepEqual(createPhoneUpdate({ on: () => true, relayOn: () => true }).offer(row({ id: 'relay:h_1' })), { state: 'available' });
  assert.equal(createPhoneUpdate({ on: () => true }).offer(row({ id: 'relay:h_1' })), null);
  assert.deepEqual(offer(row({ update: 'running' })), { state: 'running' });
  assert.deepEqual(offer(row({ update: 'running', updatePercent: 40 })), { state: 'running', percent: 40 });
  assert.deepEqual(offer(row({ update: 'waiting' })), { state: 'waiting' });
  assert.deepEqual(offer(row({ update: 'failed' })), { state: 'failed' });
  assert.deepEqual(offer(row({ update: 'failed', updateError: 'Off there.', updateCommand: 'run this' })), {
    state: 'failed',
    error: 'Off there.\nrun this',
  });
});

test('a press hears a refusal, and a long upload answers that it started', async (t) => {
  const clock = useFakeClock(t, 1000);
  const off = createPhoneUpdate({ on: () => false });
  assert.deepEqual(await off.carryOut(async () => ({ version: '1' })), { version: '1' });
  const on = createPhoneUpdate({ on: () => true });
  assert.deepEqual(await on.carryOut(async () => ({ version: '2' })), { version: '2' });
  await assert.rejects(
    on.carryOut(async () => Promise.reject(new Error('Host is newer than this app.'))),
    /newer/,
  );
  let fail!: (e: Error) => void;
  const slow = on.carryOut(() => new Promise((_r, reject) => (fail = reject)));
  await Promise.resolve();
  clock.advance(ANSWER_MS);
  assert.deepEqual(await slow, { state: 'started' });
  fail(new Error('the relay went'));
  await new Promise((r) => setImmediate(r));
});

test('the phone’s machine list carries the offer, and its press is the row’s Update', async () => {
  const pressed: string[] = [];
  const listed = [{ id: 'ssh:box', name: 'Box', status: 'online', note: '', agents: [], installable: [], hostStale: true }];
  const host = createHostPhone({
    allowed: () => true,
    watch: () => undefined,
    machines: () => ({ list: () => ({ machines: listed }), row: () => undefined }),
    agents: () => ({ updateHost: async (id: string) => (pressed.push(id), { state: 'updating' }) }),
    changed: () => undefined,
    ownership: { get: () => ({ hostId: 'local' }) },
    phoneUpdate: createPhoneUpdate({ on: () => true }),
  });
  assert.deepEqual(host.updateOf(listed[0]), { state: 'available' });
  assert.deepEqual(await host.agents.update('ssh:box'), { state: 'updating' });
  assert.deepEqual(pressed, ['ssh:box']);
  const o = { now: 0, orgCovers: () => false };
  assert.equal('update' in phoneMachine(listed[0], undefined, o), false);
  assert.equal('update' in phoneMachine(listed[0], undefined, { ...o, updateOf: () => null }), false);
  const svc = {
    host: () => ({ allowed: () => true, rows: () => listed, record: () => undefined, orgCovers: () => false, updateOf: host.updateOf }),
    ops: { harnesses: async () => [] },
    machineName: () => 'Mac',
    now: () => 0,
  };
  assert.deepEqual((await machinesOf(svc))[1].update, { state: 'available' });
  const older = { ...svc, host: () => ({ ...svc.host(), updateOf: undefined }) };
  assert.equal('update' in (await machinesOf(older))[1], false);
});

const listed = (update: unknown) =>
  parseMachines({ machines: [{ id: 'h1', name: 'Box', status: 'online', line: 'Online', tone: 'ok', agents: [], update }] })[0];

test('the phone reads the update defensively and words each state', () => {
  assert.equal(listed(undefined).update, undefined);
  assert.equal(listed({ state: 'odd' }).update, undefined);
  assert.deepEqual(listed({ state: 'running', percent: 140.4 }).update, { state: 'running', percent: 100 });
  assert.deepEqual(listed({ state: 'running', percent: 'x', error: '  ' }).update, { state: 'running' });
  assert.deepEqual(listed({ state: 'failed', error: ' disk full ' }).update, { state: 'failed', error: 'disk full' });
  const say = (u: unknown, asking?: boolean, refused?: string) => updateSection(u, UPDATE_WORDS, asking, refused);
  assert.deepEqual(say({ state: 'available' }), { line: 'Host is out of date', detail: null, action: 'Update computer' });
  assert.deepEqual(say({ state: 'available' }, true), { line: 'Updating…', detail: null, action: null });
  assert.deepEqual(say({ state: 'running', percent: 7 }), { line: 'Updating… 7%', detail: null, action: null });
  assert.deepEqual(say({ state: 'waiting' }), { line: 'Updates when idle', detail: null, action: null });
  assert.deepEqual(say({ state: 'failed' }), { line: 'Update failed', detail: null, action: 'Try again' });
  assert.deepEqual(say({ state: 'failed', error: 'disk full' }), { line: 'Update failed', detail: 'disk full', action: 'Try again' });
  assert.deepEqual(say({ state: 'available' }, false, 'Not reachable.'), {
    line: 'Update failed',
    detail: 'Not reachable.',
    action: 'Try again',
  });
});

const mounted: { root: any; host: Element }[] = [];
async function mount(node: unknown) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node as never));
  await flush();
  return host;
}
test.afterEach(async () => {
  bindSupportFlag(() => false);
  for (const m of mounted.splice(0)) await act(async () => m.root.unmount()), m.host.remove();
});

const runtime = (answer: () => Promise<unknown>) => {
  const asked: [string, unknown][] = [];
  return {
    asked,
    runtime: {
      request: (method: string, params: unknown) => (asked.push([method, params]), answer()),
      snapshot: () => ({ phase: 'online', selectedPair: 'mac-a', generation: 1, presence: {} }),
      onEvent: () => () => undefined,
    },
  };
};
const button = (host: Element, words: string) =>
  [...host.querySelectorAll('[role="button"], button')].find((e) => e.textContent?.includes(words)) as HTMLElement | undefined;

for (const v2 of [false, true]) {
  test(`the machine page (${v2 ? 'new' : 'classic'}) offers Update computer, asks the Mac once, and shows its refusal with a retry`, async () => {
    bindSupportFlag(() => v2);
    let reject!: (e: unknown) => void;
    const m = runtime(() => new Promise((_resolve, r) => (reject = r)));
    const host = await mount(
      createElement(SettingsMachine, { machine: listed({ state: 'available' }), back: () => undefined, runtime: m.runtime as never }),
    );
    assert.match(host.textContent!, /Host is out of date/);
    await click('Update computer');
    assert.deepEqual(
      m.asked.filter(([method]) => method === 'machines.update'),
      [['machines.update', { id: 'h1' }]],
    );
    assert.match(host.textContent!, /Updating…/);
    assert.equal(button(host, 'Update computer'), undefined);
    await act(async () => reject(new Error("Box isn't reachable.")));
    await flush();
    assert.match(host.textContent!, /Update failed/);
    assert.match(host.textContent!, /Box isn't reachable\./);
    assert.ok(button(host, 'Try again'));
  });

  test(`the machine page (${v2 ? 'new' : 'classic'}) shows nothing of it for a Mac that offers none, and clears a press that was taken`, async () => {
    bindSupportFlag(() => v2);
    const m = runtime(async () => ({ state: 'started' }));
    const none = await mount(
      createElement(SettingsMachine, { machine: listed(undefined), back: () => undefined, runtime: m.runtime as never }),
    );
    assert.doesNotMatch(none.textContent!, /Update computer|out of date/);
    const unasked = await mount(createElement(SettingsMachine, { machine: listed({ state: 'available' }), back: () => undefined }));
    assert.doesNotMatch(unasked.textContent!, /Update computer/);
    const taken = await mount(
      createElement(SettingsMachine, { machine: listed({ state: 'available' }), back: () => undefined, runtime: m.runtime as never }),
    );
    await click('Update computer');
    await flush();
    assert.ok(button(taken, 'Update computer'));
    const running = await mount(
      createElement(SettingsMachine, {
        machine: listed({ state: 'running', percent: 55 }),
        back: () => undefined,
        runtime: m.runtime as never,
      }),
    );
    assert.match(running.textContent!, /Updating… 55%/);
  });
}

const failedRow = { state: 'failed', error: 'This machine is out of disk space.' };
test('a failure the Mac reports shows its cause on the phone', async () => {
  const host = await mount(
    createElement(SettingsMachine, {
      machine: listed(failedRow),
      back: () => undefined,
      runtime: runtime(async () => undefined).runtime as never,
    }),
  );
  assert.match(host.textContent!, /out of disk space/);
});

test('a refusal speaks only of the offer it answered: the Mac’s next word replaces it', async () => {
  const m = runtime(async () => Promise.reject(new Error('Not now.')));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const show = async (update: unknown) => {
    await act(async () =>
      root.render(createElement(SettingsMachine, { machine: listed(update), back: () => undefined, runtime: m.runtime as never }) as never),
    );
    await flush();
  };
  await show({ state: 'available' });
  await click('Update computer');
  assert.match(host.textContent!, /Not now\./);
  await show({ state: 'waiting' });
  assert.match(host.textContent!, /Updates when idle/);
  assert.doesNotMatch(host.textContent!, /Not now/);
});

test('one press per machine at a time, even when the Mac’s next offer shows the button again', async () => {
  let reject!: (e: unknown) => void;
  const m = runtime(() => new Promise((_resolve, r) => (reject = r)));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const show = async (update: unknown) => {
    await act(async () =>
      root.render(createElement(SettingsMachine, { machine: listed(update), back: () => undefined, runtime: m.runtime as never }) as never),
    );
    await flush();
  };
  await show({ state: 'available' });
  await click('Update computer');
  await show({ state: 'failed', error: 'x' });
  await click('Try again');
  assert.equal(m.asked.filter(([method]) => method === 'machines.update').length, 1);
  await act(async () => reject('went away'));
  await flush();
  await show({ state: 'available' });
  await click('Update computer');
  await act(async () => reject("Error invoking remote method 'machines.update': Error: went away"));
  await flush();
  assert.match(host.textContent!, /went away/);
  assert.doesNotMatch(host.textContent!, /Error invoking remote method/);
});

test('an old update action and its late refusal cannot affect a new Mac with the same machine ID', async () => {
  let reject!: (error: Error) => void;
  const pending = new Promise((_resolve, refuse) => (reject = refuse));
  let owner = { phase: 'online', selectedPair: 'mac-a', generation: 1 };
  const asked: string[] = [];
  const bridge = {
    snapshot: () => owner,
    request: async () => {
      asked.push(owner.selectedPair);
      if (owner.selectedPair === 'mac-a') return pending;
      return { state: 'started' };
    },
  };
  let section: { action: string | null; detail: string | null; press: () => void } | null = null;
  const probe = () => {
    section = useMachineUpdate(bridge, listed({ state: 'available' }));
    return null;
  };
  const host = await mount(createElement(probe));
  const mountedProbe = mounted.find((entry) => entry.host === host)!;
  const oldPress = section!.press;
  owner = { ...owner, selectedPair: 'mac-b', generation: 2 };
  await act(async () => oldPress());
  assert.deepEqual(asked, []);
  owner = { ...owner, selectedPair: 'mac-a', generation: 1 };
  await act(async () => oldPress());
  owner = { ...owner, selectedPair: 'mac-b', generation: 2 };
  await act(async () => oldPress());
  assert.deepEqual(asked, ['mac-a']);
  await act(async () => mountedProbe.root.render(createElement(probe)));
  assert.equal(section!.action, 'Update computer');
  await act(async () => section!.press());
  await act(async () => reject(new Error('Mac A failed')));
  assert.deepEqual(asked, ['mac-a', 'mac-b']);
  assert.equal(section!.detail, null);
});
