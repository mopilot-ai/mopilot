// MoMo's first run with no machine that can hold it (#5815): this Mac is offered to set up as its home (the background Host), a machine with no Host is set up from the picker, and with nothing at all the picker leads to adding a machine; never a list with no way on.
import './support/tz-la.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  act,
  createElement,
  createFixtureSeam,
  createRoot,
  flush,
  MomoHomePage,
  NOW,
  nav,
  resetMomoHomeStore,
  scenarioView,
  setMomoHomeSeam,
  window,
} from './support/momoHomeRig.ts';
import { waitFor } from './support/waitFor.ts';
import { realMachines } from './support/momoRealMachines.ts';
import { hostSays, start, tmp } from './support/momoServiceKit.ts';

const require = createRequire(import.meta.url);
const { getHomeApi, setHomeApi } = require('../electron/momo/homeSlot.cjs');
const { LOCAL_HOST_ID, localAddressOf } = require('../shared/host/localMachine.mjs');
const { localAddress } = require('../electron/host/localHost.cjs');

async function picker(machines: any[]) {
  const v = scenarioView('first-run');
  v.home.machines = machines;
  const seam = createFixtureSeam(v, () => NOW);
  const calls: any[] = [];
  const real = seam.act;
  seam.act = async (a: any) => (calls.push(a), real(a));
  setMomoHomeSeam(seam);
  resetMomoHomeStore();
  const host = window.document.createElement('div');
  (window.document.body as any).appendChild(host);
  const root = createRoot(host as any);
  await act(async () => root.render(createElement(MomoHomePage, { tab: 'chat', now: NOW })));
  await flush();
  const body = window.document.body as any;
  const button = (label: string) => [...body.querySelectorAll('button')].find((b: any) => b.textContent.trim() === label) as any;
  return {
    calls,
    button,
    press: async (label: string) => {
      await act(async () => button(label).click());
      await flush();
    },
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const thisMac = {
  machineId: LOCAL_HOST_ID,
  name: 'This Mac',
  status: 'not-set-up',
  isHome: false,
  recommended: false,
  stays: 'on',
  agentsSignedIn: [],
  note: null,
};

test('with only this Mac, not set up, the picker offers to set it up', async () => {
  const p = await picker([thisMac]);
  assert.equal(p.button('Add a machine'), undefined);
  assert.ok(p.button('Set up This Mac'));
  await p.press('Set up This Mac');
  assert.deepEqual(p.calls.at(-1), { type: 'machine.setUp', machineId: LOCAL_HOST_ID });
  await p.close();
});

test('with nothing at all the picker leads to adding a machine; beside a machine online, setting one up is the second choice', async () => {
  const none = await picker([]);
  nav.length = 0;
  await none.press('Add a machine');
  assert.deepEqual(nav.at(-1), { name: 'settings', section: 'connections', tab: 'other' });
  await none.close();
  // only machines that are offline: they may come back, and another can be added meanwhile
  const away = await picker([{ ...thisMac, machineId: 'studio', name: 'Studio', status: 'offline' }]);
  assert.ok(away.button('Add a machine'));
  await away.close();
  const both = await picker([{ ...thisMac }, { ...thisMac, machineId: 'studio', name: 'Studio', status: 'online', note: 'Mac Studio' }]);
  assert.ok(both.button('Continue with Studio'));
  assert.ok(both.button('Set up This Mac'));
  assert.equal(both.button('Add a machine'), undefined);
  await both.close();
});

test('the home service lists this Mac to set up while it runs no Host (and the background Host is offered), and sets it up as Settings does', async (t) => {
  setHomeApi(null);
  const r = realMachines(t, [], hostSays(null));
  await r.beat();
  const added: string[] = [];
  let answer: { ok: boolean; error?: string } = { ok: false, error: 'Install failed: no disk.' };
  const machines = Object.assign(Object.create(r.m), { add: async (d: string) => (added.push(d), answer) });
  const stop = start({ machines, dir: tmp(t), localOffered: () => true });
  await waitFor(() => getHomeApi(), 'the home');
  const view = async () => ((await getHomeApi().view()) as any).view;
  const listed = (await view()).home.machines;
  assert.deepEqual(
    listed.map((m: any) => [m.machineId, m.status]),
    [[LOCAL_HOST_ID, 'not-set-up']],
  );
  const failed = await getHomeApi().intent({ kind: 'set-up-machine', machineId: LOCAL_HOST_ID });
  assert.equal(failed.ok, false);
  assert.match(failed.cause, /no disk/);
  answer = { ok: true };
  assert.equal((await getHomeApi().intent({ kind: 'set-up-machine', machineId: LOCAL_HOST_ID })).ok, true);
  assert.deepEqual(added, [localAddress(), localAddress()]);
  assert.equal(localAddress('ann'), localAddressOf('ann'), 'one address rule for the background Host and MoMo');
  answer = { ok: false };
  assert.match((await getHomeApi().intent({ kind: 'set-up-machine', machineId: LOCAL_HOST_ID })).cause, /couldn’t set up this Mac/);
  stop();
  setHomeApi(null);
});

test('this Mac is not offered while the background Host is off, nor twice once its Host is listed', async (t) => {
  setHomeApi(null);
  const off = realMachines(t, [], hostSays(null));
  await off.beat();
  const stopOff = start({ machines: off.m, dir: tmp(t), localOffered: () => false });
  await waitFor(() => getHomeApi(), 'the home');
  assert.deepEqual(((await getHomeApi().view()) as any).view.home.machines, []);
  stopOff();
  setHomeApi(null);
  const listed = realMachines(t, [{ id: LOCAL_HOST_ID, name: 'This Mac · keeps running' }], hostSays(null));
  await listed.beat();
  const stopListed = start({ machines: listed.m, dir: tmp(t), localOffered: () => true });
  await waitFor(() => getHomeApi(), 'the home');
  const ids = ((await getHomeApi().view()) as any).view.home.machines.map((m: any) => m.machineId);
  assert.deepEqual(ids, [LOCAL_HOST_ID]);
  stopListed();
  setHomeApi(null);
});
