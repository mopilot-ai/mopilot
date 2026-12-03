// The steps a machine's row says while this Mac asks it (connectPhases.cjs, #5576 row 9): shown for the first ask and one the person started, never for a routine heartbeat; a failure after the tunnel was up is a failed connection; main's list carries both and Check again shows them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { useFakeClock as installFakeClock } from './support/ports/clock.ts';
import { createMachines } from './support/hostKeySafe.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { createConnectPhases, WAITING_MS, GIVE_UP_MS } = require('../electron/host/connectPhases.cjs');

const OFF = { id: 'm', status: 'offline' };
/** Lets the queued notifications run. */
const flush = () => new Promise((resolve) => setImmediate(resolve));
/** An ask held open until the test settles it. */
function held() {
  let reached: () => void = () => undefined;
  let ok: (v: unknown) => void = () => undefined;
  let fail: (e: Error) => void = () => undefined;
  const run = (r: () => void) => {
    reached = r;
    return new Promise((resolve, reject) => ((ok = resolve), (fail = reject)));
  };
  return { run, reached: () => reached(), ok: (v: unknown = 1) => ok(v), fail: () => fail(new Error('no')) };
}
function phases(t: Parameters<typeof installFakeClock>[0]) {
  const clock = installFakeClock(t, 1_000_000);
  const told: number[] = [];
  const p = createConnectPhases({ onChange: () => told.push(1) });
  const row = (r: { id: string; status: string }) => p.rows([r])[0];
  p.rows([]); // a window has read the list: changes are told from here
  return { clock, told, p: { ...p, row } };
}

test('the first ask of a run says each step it reaches, and nothing once it answered', async (t) => {
  const { clock, told, p } = phases(t);
  const a = held();
  const done = p.ask('m', a.run);
  assert.equal(p.row(OFF).connecting, 'connecting');
  await flush();
  clock.advance(WAITING_MS);
  await flush();
  assert.equal(p.row(OFF).connecting, 'waiting', 'no tunnel yet: the machine itself is awaited');
  a.reached();
  await flush();
  assert.equal(p.row(OFF).connecting, 'confirming');
  assert.deepEqual(p.row({ id: 'm', status: 'online' }), { id: 'm', status: 'online' }, 'a machine counted online says no step');
  a.ok(7);
  assert.equal(await done, 7);
  await flush();
  assert.deepEqual(p.row(OFF), OFF);
  assert.equal(told.length, 3, 'one per step; the row read as online in between silences nothing already queued');
});

test('a tunnel that came up in time never says it waits', async (t) => {
  const { clock, p } = phases(t);
  const a = held();
  const done = p.ask('m', a.run);
  a.reached();
  clock.advance(WAITING_MS);
  assert.equal(p.row(OFF).connecting, 'confirming');
  a.ok();
  await done;
});

test('a routine heartbeat shows no step and tells nobody; Check again shows the one under way or the next', async (t) => {
  const { told, p } = phases(t);
  await p.ask('m', async () => 1);
  await flush();
  told.length = 0;
  const beat = held();
  const one = p.ask('m', beat.run);
  assert.deepEqual(p.row(OFF), OFF);
  assert.equal(told.length, 0);
  p.show(['m']);
  await flush();
  assert.equal(p.row(OFF).connecting, 'connecting', 'the ask under way shows once the person asks');
  assert.equal(told.length, 1);
  p.show(['m']);
  await flush();
  assert.equal(told.length, 1, 'already shown');
  beat.ok();
  await one;
  p.show(['m']);
  const next = held();
  const two = p.ask('m', next.run);
  assert.equal(p.row(OFF).connecting, 'connecting', 'and the next ask');
  next.ok();
  await two;
});

test('Check again on a machine counted online leaves nothing behind: a later drop shows no step at a routine heartbeat', async (t) => {
  const { p } = phases(t);
  await p.ask('m', async () => 1);
  p.rows([{ id: 'm', status: 'online' }]);
  p.show(['m']);
  p.rows([OFF]);
  const beat = held();
  const done = p.ask('m', beat.run);
  assert.deepEqual(p.row(OFF), OFF);
  beat.ok();
  await done;
});

test('an ask that reached the machine and failed is a failed connection until one answers; one that never reached it is not', async (t) => {
  const { told, p } = phases(t);
  await assert.rejects(
    p.ask('m', async (reached: () => void) => {
      reached();
      throw new Error('bad reply');
    }),
    /bad reply/,
  );
  assert.equal(p.row(OFF).connectFailed, true);
  await flush();
  told.length = 0;
  const quiet = async (reached: () => void) => {
    reached();
    throw new Error('again');
  };
  await assert.rejects(p.ask('m', quiet));
  await flush();
  assert.equal(told.length, 0, 'a heartbeat that fails the same way changes nothing');
  await assert.rejects(
    p.ask('m', async () => {
      throw new Error('gone');
    }),
  );
  await flush();
  assert.equal(p.row(OFF).connectFailed, undefined, 'not reached: simply offline');
  assert.equal(told.length, 1);
  await assert.rejects(p.ask('m', quiet));
  await flush();
  told.length = 0;
  await p.ask('m', async () => 1);
  await flush();
  assert.equal(p.row(OFF).connectFailed, undefined);
  assert.equal(told.length, 1);
});

test('an ask that never settles stops saying a step, and a newer ask is never overwritten by an older one', async (t) => {
  const { clock, p } = phases(t);
  const old = held();
  const first = p.ask('m', old.run);
  const a = held();
  p.show(['m']);
  const second = p.ask('m', a.run);
  p.show(['m']);
  old.reached();
  assert.equal(p.row(OFF).connecting, 'connecting', 'the replaced ask says nothing');
  old.fail();
  await assert.rejects(first);
  assert.equal(p.row(OFF).connectFailed, undefined);
  clock.advance(GIVE_UP_MS);
  assert.deepEqual(p.row(OFF), OFF);
  a.reached();
  a.ok();
  await second;
  assert.deepEqual(p.row(OFF), OFF);
});

test('a machine that left the list leaves nothing behind: added again, its first ask shows its steps', async (t) => {
  const { p } = phases(t);
  await p.ask('m', async () => 1);
  const a = held();
  const done = p.ask('m', a.run);
  p.show(['gone']);
  assert.deepEqual(p.rows([]), []);
  const again = held();
  const two = p.ask('m', again.run);
  assert.equal(p.row(OFF).connecting, 'connecting');
  a.ok();
  again.ok();
  await Promise.all([done, two]);
});

test('telling waits for a first read of the list, is put off past the caller, is silent for a machine counted online, and a listener that throws does not fail the ask', async (t) => {
  installFakeClock(t, 1_000_000);
  let told = 0;
  const p = createConnectPhases({
    onChange: () => {
      told++;
      throw new Error('the window is gone');
    },
  });
  await p.ask('early', async () => 1);
  await flush();
  assert.equal(told, 0, 'nobody has read the list yet');
  p.rows([]);
  const done = p.ask('m', async () => 1);
  assert.equal(told, 0, 'nothing is told while the caller still runs');
  await done;
  await flush();
  assert.ok(told >= 1);
  const before = told;
  p.rows([{ id: 'm', status: 'online' }]);
  p.show(['m']);
  await p.ask('m', async () => 1);
  await flush();
  assert.equal(told, before, 'a machine the list counts online');
});

test('a newer ask of a shown one stays shown', async (t) => {
  const { p } = phases(t);
  const old = held();
  const first = p.ask('m', old.run);
  const next = held();
  const second = p.ask('m', next.run);
  assert.equal(p.row(OFF).connecting, 'connecting');
  old.ok();
  next.ok();
  await Promise.all([first, second]);
});

test("main's list says the step of the first ask, the failed connection after it, and shows the steps again on Check again", async (t) => {
  installFakeClock(t, 1_000_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phases-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(dir, 'host-registry.json'),
    JSON.stringify({ version: 1, hosts: [{ id: 'ssh:box', name: 'box', address: 'me@box', socketPath: '/run/host.sock' }] }),
  );
  const events: string[] = [];
  const m = createMachines({
    dir,
    allowed: () => true,
    watch: () => () => undefined,
    pool: {
      get: () => ({ acquire: () => ({ socketPath: '/local.sock', ready: Promise.resolve(true), release: () => events.push('release') }) }),
      closeAll: () => undefined,
    },
    connect: () => {
      events.push('connect');
      throw new Error('the Host sent nothing');
    },
    installer: { install: async () => ({}) },
    onChange: () => undefined,
    onStep: () => undefined,
  });
  t.after(() => m.dispose());
  const row = () => m.list().machines[0];
  await waitFor(() => row().connectFailed === true, 'the ask reached the machine and failed');
  assert.equal(row().connecting, undefined);
  const checking = m.check();
  assert.ok(row().connecting, 'Check again shows its steps');
  await checking;
  m.remove('ssh:box');
  assert.equal(m.list().machines.length, 0);
});
