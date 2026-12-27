// A machine's Host says it knows the "Only run if" check (feature `scheduleGate`): the registry keeps what its last status said, the machines list carries it to the windows, and the renderer's row keeps only that mark (electron/host/registry.cjs, machines.cjs, src/lib/hostMachines.ts). An older Host says nothing, and a task with a command is not sent there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { useFakeClock as installFakeClock } from './support/ports/clock.ts';
import { createMachines } from './support/hostKeySafe.ts';
import { setup } from './support/settings-harness.ts';
const require = createRequire(import.meta.url);
const { createRegistry } = require('../electron/host/registry.cjs');
await setup();
const { parseMachineList } = await import('../src/lib/hostMachines.ts');

const ready = { harnesses: [{ id: 'claude', detected: true, signedIn: true }], capabilities: { shell: true } };
const tick = () => new Promise((r) => setImmediate(r));

test('a machine row says its Host knows the check only once a status said so, and an older Host stays without it', async (t) => {
  const clock = installFakeClock(t, 1_000_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-feature-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let known: boolean | undefined = true;
  const call = async () => ({ ...ready, ...(known === undefined ? {} : { scheduleGate: known }) });
  const file = path.join(dir, 'host-registry.json');
  const registry = createRegistry({ file, status: call });
  t.after(() => registry.dispose());
  const m = createMachines({
    dir,
    root: dir,
    allowed: () => true,
    watch: () => undefined,
    call,
    onChange: () => undefined,
    onStep: () => undefined,
    installer: {},
    registry,
  });
  t.after(() => m.dispose());
  registry.add({ id: 'h1', name: 'box', address: 'me@box', socketPath: '/s' });
  assert.equal('scheduleGate' in m.list().machines[0], false, 'nothing said yet');
  clock.advance(30_000);
  await tick();
  assert.equal(m.list().machines[0].scheduleGate, true);
  known = undefined;
  clock.advance(30_000);
  await tick();
  assert.equal('scheduleGate' in m.list().machines[0], false, 'an older Host (or one that downgraded) does not say it');
  known = true;
  clock.advance(30_000);
  await tick();
  assert.equal(registry.list()[0].scheduleGate, true);
  const again = createRegistry({ file, status: async () => ready });
  t.after(() => again.dispose());
  assert.equal(again.list()[0].scheduleGate, true, 'kept across a restart of the app');
});

test('a machine row in the windows keeps the mark that its Host knows the check, and only that mark', () => {
  const row = {
    id: 'ssh:a',
    name: 'a',
    status: 'online',
    note: '',
    signin: null,
    capabilities: { iab: false, cu: false, desktop: false },
    agents: [],
    installable: [],
    lastSeen: null,
    localNetwork: 'unknown',
    waitingForLogin: null,
    startsAtBoot: 'unknown',
    fileVault: 'unknown',
    address: '',
    hostVersion: '',
    platform: '',
  };
  const of = (extra: object) => parseMachineList({ machines: [{ ...row, ...extra }], resolved: true })!.machines[0];
  assert.equal(of({ scheduleGate: true }).scheduleGate, true);
  assert.equal('scheduleGate' in of({}), false, 'an older Host says nothing');
  assert.equal('scheduleGate' in of({ scheduleGate: 'yes' }), false);
});
