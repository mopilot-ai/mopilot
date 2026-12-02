// The scripted home's machine link in a dev run (electron/app/momoDevLink.cjs, #5474): the app's real Allow and Remove steps over a scripted relay lane that keeps what it is sent, so a journey sees homelink.add on Allow, homelink.remove on Remove and on Allow again after a move; and the scripted home runs them before it changes its list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
// @ts-ignore: plain ESM without declarations
import { createFakeHome } from '../shared/momoHomeFake.mjs';

const require = createRequire(import.meta.url);
const { createDevMachineLink, relayIdOf } = require('../electron/app/momoDevLink.cjs');

test('Allow sends homelink.add; Allow again after a move cuts the old link first; Remove sends homelink.remove of the kept link', async () => {
  const dev = createDevMachineLink();
  await dev.link.allowMachine({ home: 'studio', target: 'mini' });
  await dev.link.allowMachine({ home: 'studio', target: 'cloud' });
  await dev.link.removeMachine({ home: 'studio', target: 'ssh:runner@localhost' });
  const frames = dev.frames();
  assert.deepEqual(
    frames.map((f: any) => [f.t, f.target ?? f.link]),
    [
      ['homelink.add', relayIdOf('mini')],
      ['homelink.remove', 'p_scriptedOldCloudLink'],
      ['homelink.add', relayIdOf('cloud')],
      ['homelink.remove', 'p_scriptedRunnerLink'],
    ],
  );
  assert.equal(frames[0].home, relayIdOf('studio'));
  assert.match(relayIdOf('x'), /^h_[A-Za-z0-9_-]{16,}$/);
  // a copy: what a caller does with it changes nothing kept
  frames.length = 0;
  assert.equal(dev.frames().length, 4);
});

test('the scripted host-link home runs the link’s steps before it changes its list, and a refused step changes nothing', async () => {
  const calls: unknown[] = [];
  let refuse = false;
  const link = {
    allowMachine: async (which: object) => {
      calls.push(['allow', which]);
      if (refuse) throw new Error('Only the Mac that added Mac mini can allow MoMo there.');
    },
    removeMachine: async (which: object) => void calls.push(['remove', which]),
  };
  const fake: any = createFakeHome({ scenario: 'host-link', stepMs: 0, link });
  assert.equal((await fake.api.intent({ kind: 'allow-machine', machineId: 'mini' })).ok, true);
  assert.equal((await fake.api.intent({ kind: 'remove-machine', machineId: 'cloud' })).ok, true);
  assert.deepEqual(calls, [
    ['allow', { home: 'studio', target: 'mini' }],
    ['remove', { home: 'studio', target: 'cloud' }],
  ]);
  refuse = true;
  const before = (await fake.api.view()).view.linkedMachines;
  const r = await fake.api.intent({ kind: 'allow-machine', machineId: 'mac' });
  assert.equal(r.cause, 'Only the Mac that added Mac mini can allow MoMo there.');
  assert.deepEqual((await fake.api.view()).view.linkedMachines, before);
});
