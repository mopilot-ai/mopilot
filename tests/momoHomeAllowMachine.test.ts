// "Allow MoMo to use <machine>" through the Mac's real home (shared/momoHomeReal.mjs, shared/momoHomeFix.mjs, electron/momo/homeService.cjs, #5474): the intent names the machine, the home is the one a fresh look finds, and the app's machine link is asked with both; never for the home itself, never with no home, and a build without the link says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';
import { realMachines } from './support/momoRealMachines.ts';
import { MINI, RUNNING, STUDIO, hostSays, start, tmp } from './support/momoServiceKit.ts';

const require = createRequire(import.meta.url);
const { getHomeApi, setHomeApi } = require('../electron/momo/homeSlot.cjs');

async function home(t: any, o: { running?: boolean; momoLink?: object | null; listed?: () => any } = {}) {
  setHomeApi(null);
  const r = realMachines(
    t,
    [
      { id: 'studio', name: 'Studio', hostId: STUDIO },
      { id: 'mini', name: 'Mac mini', hostId: MINI },
    ],
    hostSays(o.running === false ? null : RUNNING, (_id, method, p) =>
      method === 'host.momoLink' && p?.op === 'machines' && o.listed ? o.listed() : undefined,
    ),
  );
  await r.beat();
  const asked: any[] = [];
  const momoLink =
    o.momoLink === null
      ? undefined
      : (o.momoLink ?? {
          allowMachine: async (which: object) => void asked.push(['allow', which]),
          removeMachine: async (which: object) => void asked.push(['remove', which]),
        });
  const stop = start({ machines: r.m, dir: tmp(t), watch: () => () => undefined, momoLink });
  t.after(() => {
    stop();
    setHomeApi(null);
  });
  await waitFor(() => getHomeApi(), 'the home');
  return { api: getHomeApi(), asked };
}

test('allowing a machine, and removing it, asks the app’s machine link with MoMo’s home and that machine', async (t) => {
  const { api, asked } = await home(t);
  assert.equal((await api.intent({ kind: 'allow-machine', machineId: 'mini' })).ok, true);
  assert.equal((await api.intent({ kind: 'remove-machine', machineId: 'mini' })).ok, true);
  assert.deepEqual(asked, [
    ['allow', { home: 'studio', target: 'mini' }],
    ['remove', { home: 'studio', target: 'mini' }],
  ]);
});

test('the home itself, a machine not in the list, and a time MoMo runs nowhere are refused in words before the app does anything', async (t) => {
  const { api, asked } = await home(t);
  assert.match((await api.intent({ kind: 'allow-machine', machineId: 'studio' })).cause, /already runs on that machine/);
  assert.match((await api.intent({ kind: 'allow-machine', machineId: 'nowhere' })).cause, /not available/);
  assert.deepEqual(asked, []);
  const none = await home(t, { running: false });
  assert.match((await none.api.intent({ kind: 'allow-machine', machineId: 'mini' })).cause, /isn’t running anywhere/);
  assert.deepEqual(none.asked, []);
});

test('the link’s own refusal is the answer, and a build without the link says it can’t do that', async (t) => {
  const refusing = await home(t, {
    momoLink: {
      allowMachine: async () => {
        throw new Error('Mac mini isn’t reachable through the relay yet.');
      },
    },
  });
  assert.match((await refusing.api.intent({ kind: 'allow-machine', machineId: 'mini' })).cause, /isn’t reachable through the relay/);
  const without = await home(t, { momoLink: null });
  assert.match((await without.api.intent({ kind: 'allow-machine', machineId: 'mini' })).cause, /can’t do that from here/);
});

test('the scripted home takes both kinds and shows nothing new: it keeps no other machine’s key', async () => {
  // @ts-ignore: plain ESM without declarations
  const { createFakeHome } = await import('../shared/momoHomeFake.mjs');
  const fake: any = createFakeHome({});
  // outside the host-link scenario nothing is listed, and allowing or removing changes nothing
  assert.equal((await fake.api.view()).view.linkedMachines, undefined);
  const before = JSON.stringify((await fake.api.view()).view.home.machines);
  for (const kind of ['allow-machine', 'remove-machine']) assert.equal((await fake.api.intent({ kind, machineId: 'mini' })).ok, true, kind);
  assert.equal(JSON.stringify((await fake.api.view()).view.home.machines), before);
});

test('the view lists the machines MoMo may use, from the home’s Host, never their links; a Host that cannot say lists none', async (t) => {
  let listed: any = {
    machines: [
      { id: 'mini', name: 'Mac mini', needsAllow: false, link: 'mhl1:secret' },
      { id: 'pc', name: 'PC', needsAllow: true },
      { id: 7, name: 'no id' },
    ],
  };
  const { api } = await home(t, {
    listed: () => {
      if (listed instanceof Error) throw listed;
      return listed;
    },
  });
  const linked = async () => {
    await api.view();
    let last: any;
    await waitFor(async () => {
      last = (await api.view()).view.linkedMachines;
      return last?.length > 0;
    }, 'the side read');
    return last;
  };
  assert.deepEqual(await linked(), [
    { machineId: 'mini', name: 'Mac mini', needsAllow: false },
    { machineId: 'pc', name: 'PC', needsAllow: true },
  ]);
  // an intent reads the side parts again: a machine removed there leaves the list
  listed = { machines: [{ id: 'pc', name: 'PC', needsAllow: false }] };
  assert.equal((await api.intent({ kind: 'remove-machine', machineId: 'mini' })).ok, true);
  await waitFor(async () => (await api.view()).view.linkedMachines.length === 1, 'the list read again');
  // a Host that cannot say (older, or the link off there), or answers nothing usable, lists none
  listed = new Error('That is not something to do with MoMo and another machine.');
  await api.intent({ kind: 'allow-machine', machineId: 'mini' });
  await waitFor(async () => (await api.view()).view.linkedMachines.length === 0, 'none listed');
  listed = { nothing: true };
  await api.intent({ kind: 'allow-machine', machineId: 'mini' });
  await waitFor(async () => (await api.view()).view.linkedMachines.length === 0, 'none listed');
});

test('the scripted home’s host-link scenario lists tasks and machines, and allowing or removing one changes them', async () => {
  // @ts-ignore: plain ESM without declarations
  const { createFakeHome } = await import('../shared/momoHomeFake.mjs');
  const fake: any = createFakeHome({ scenario: 'host-link', stepMs: 0 });
  const view = async () => (await fake.api.view()).view;
  assert.equal((await view()).tasks.find((x: any) => x.id === 't-allow').failure.fix.id, 'allow|mini|claude');
  assert.deepEqual(
    (await view()).linkedMachines.map((m: any) => [m.machineId, m.needsAllow]),
    [
      ['ssh:runner@localhost', false],
      ['cloud', true],
    ],
  );
  await fake.api.intent({ kind: 'allow-machine', machineId: 'mini' });
  await fake.api.intent({ kind: 'allow-machine', machineId: 'cloud' });
  assert.match((await fake.api.intent({ kind: 'allow-machine', machineId: 'nowhere' })).cause, /not available/);
  const after = await view();
  assert.equal(after.tasks.find((x: any) => x.id === 't-allow').state, 'working');
  assert.equal(after.tasks.find((x: any) => x.id === 't-allow').failure, null);
  assert.deepEqual(
    after.linkedMachines.map((m: any) => [m.machineId, m.name, m.needsAllow]),
    [
      ['ssh:runner@localhost', 'Runner', false],
      ['cloud', 'Cloud machine', false],
      ['mini', 'Mac mini', false],
    ],
  );
  await fake.api.intent({ kind: 'remove-machine', machineId: 'cloud' });
  assert.deepEqual(
    (await view()).linkedMachines.map((m: any) => m.machineId),
    ['ssh:runner@localhost', 'mini'],
  );
});
