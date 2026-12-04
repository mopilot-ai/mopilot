// The compatibility contract (shared/compat.mjs): floors, which side must update, the one sentence, and what the Mac, the Host and the phone say and read of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { keySafe } from './support/hostKeySafe.ts';
import { ANY, FLOORS, belowFloor, hostAsks, macAsks, readFloors, updateLine, updateNeed } from '../shared/compat.mjs';
import { hostStatus } from '../host/src/status.mjs';
import { parseMachineList } from '../src/lib/hostMachines.ts';
import { updateNotice } from '../mobile/src/presentation/updateNotice.ts';
import { updateCardOn } from '../mobile/src/remote/updateCardFlag.ts';

const require = createRequire(import.meta.url);
const read = require('../electron/remote/methods/read.cjs');
const { createRegistry } = require('../electron/host/registry.cjs');
const { createMachines } = require('../electron/host/machines.cjs');

const raised = {
  phoneMac: { phone: '2.0.0', mac: '0.5.0' },
  phoneHost: { phone: '1.5.0', host: '0.6.0' },
  macHost: { mac: '0.7.0', host: '0.8.0' },
};

test('a version is below a floor only when both can be read; a pre-release or build suffix is ignored', () => {
  assert.equal(belowFloor('0.4.9', '0.4.10'), true);
  assert.equal(belowFloor('v0.4.10', '0.4.10'), false);
  assert.equal(belowFloor('0.5.0-dogfood.3', '0.5.0'), false);
  assert.equal(belowFloor('0.4.9+abc', '0.5.0'), true);
  assert.equal(belowFloor('', '0.5.0'), false);
  assert.equal(belowFloor('0.1.0', undefined), false);
  assert.equal(belowFloor('0.1.0', 'soon'), false);
});

test('floors a peer sends are read side by side; zero and unreadable ones are dropped', () => {
  assert.deepEqual(readFloors({ phone: '1.0.0', mac: ANY, host: 'x', tv: '9.0.0' }), { phone: '1.0.0' });
  for (const raw of [null, 'x', {}, { mac: ANY }]) assert.equal(readFloors(raw), undefined);
});

test('every shipped pair is served: the floors ask for nothing yet', () => {
  assert.equal(macAsks(), undefined);
  assert.equal(hostAsks(), undefined);
  assert.deepEqual(Object.keys(FLOORS), ['phoneMac', 'phoneHost', 'macHost']);
});

test('every floor is a whole version, so none is silently read as no floor', () => {
  for (const pair of Object.values(FLOORS)) for (const floor of Object.values(pair)) assert.match(floor!, /^\d+\.\d+\.\d+$/);
});

test('what each side asks of the others', () => {
  assert.deepEqual(macAsks(raised), { phone: '2.0.0' });
  assert.deepEqual(hostAsks(raised), { mac: '0.7.0', phone: '1.5.0' });
});

test('this side updates when below the peer’s floor, else the peer when below ours', () => {
  const need = (mine: string, theirs: string, floors?: unknown) =>
    updateNeed({
      pair: 'macHost',
      mine: { side: 'mac', version: mine },
      theirs: { side: 'host', version: theirs, floors },
      floors: raised,
    });
  assert.deepEqual(need('0.7.0', '0.9.0', { mac: '0.9.0' }), { side: 'mac', at: '0.9.0' });
  assert.deepEqual(need('0.9.0', '0.7.9', { mac: '0.9.0' }), { side: 'host', at: '0.8.0' });
  assert.equal(need('0.9.0', '0.8.0', { mac: '0.9.0' }), null);
  assert.equal(need('', '', undefined), null);
  assert.equal(
    updateNeed({ pair: 'phoneMac', mine: { side: 'phone', version: '1.0.0' }, theirs: { side: 'mac', version: '0.1.0' } }),
    null,
  );
});

test('one sentence asks for the update', () => {
  assert.equal(updateLine('your computer'), 'Update MoPilot on your computer.');
  assert.equal(updateLine('your Mac', 'rename chats'), 'Update MoPilot on your Mac to rename chats.');
});

test('a Host says the floors it asks for in its status, and nothing when it works with any', () => {
  assert.equal('floors' in hostStatus({ running: true, harnesses: [] }), false);
  assert.deepEqual(hostStatus({ running: true, asks: { mac: '0.7.0' } }).floors, { mac: '0.7.0' });
});

const svc = (floors?: unknown) => ({
  version: '0.9.0',
  floors,
  machineName: () => 'Studio',
  methodsFor: () => [],
  momoAllowed: () => false,
  homeOffered: () => false,
  mirror: { available: () => false },
  policy: {},
  ops: {},
});

test('the Mac’s hello carries the oldest phone it works with, only when it names one', async () => {
  assert.equal('floors' in (await read['machine.hello'](svc(), {})), false);
  assert.deepEqual((await read['machine.hello'](svc(raised), {})).floors, { phone: '2.0.0' });
});

test('the phone’s notice names this phone or the computer', () => {
  const mac = { kind: 'mac' as const, name: 'your computer', version: '0.9.0', floors: { phone: '2.0.0' } };
  assert.deepEqual(updateNotice('1.0.0', mac), { phone: true, text: 'Update MoPilot on this phone.' });
  assert.deepEqual(updateNotice('2.0.0', { kind: 'host', name: 'mini', version: '0.5.0', floors: undefined }, raised), {
    phone: false,
    text: 'Update MoPilot on mini.',
  });
  assert.equal(updateNotice('2.0.0', { ...mac, version: '0.5.0' }, raised), null);
  assert.equal(updateNotice(undefined, mac), null);
});

test('the notice is off unless the build turns it on', (t) => {
  const was = process.env.EXPO_PUBLIC_MOPILOT_UPDATE_CARD;
  t.after(() => {
    if (was === undefined) delete process.env.EXPO_PUBLIC_MOPILOT_UPDATE_CARD;
    else process.env.EXPO_PUBLIC_MOPILOT_UPDATE_CARD = was;
  });
  delete process.env.EXPO_PUBLIC_MOPILOT_UPDATE_CARD;
  assert.equal(updateCardOn(), false);
  process.env.EXPO_PUBLIC_MOPILOT_UPDATE_CARD = '1';
  assert.equal(updateCardOn(), true);
});

test('the Mac keeps the floors a Host said, through a restart, and drops them when the Host stops saying', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'floors-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const file = path.join(d, 'hosts.json');
  let floors: unknown = { mac: '0.7.0', phone: 'x' };
  const status = async () => ({ harnesses: [], capabilities: {}, ...(floors ? { floors } : {}) });
  const make = () => createRegistry({ file, status, report: assert.fail });
  const registry = make();
  registry.add({ id: 'h1', name: 'Build box', address: 'me@build.example' });
  await registry.check();
  assert.deepEqual(registry.list()[0].hostFloors, { mac: '0.7.0' });
  registry.dispose();
  const again = make();
  assert.deepEqual(again.list()[0].hostFloors, { mac: '0.7.0' });
  floors = undefined;
  await again.check();
  assert.equal(again.list()[0].hostFloors, undefined);
  again.dispose();
});

test('a machine row carries its Host’s floors to the window only when it asks for some', () => {
  const row = (extra: object) =>
    parseMachineList({ machines: [{ id: 'ssh:box', name: 'box', note: '', status: 'online', capabilities: {}, ...extra }], resolved: true })
      ?.machines[0] as { hostFloors?: unknown };
  assert.deepEqual(row({ hostFloors: { mac: '0.7.0' } }).hostFloors, { mac: '0.7.0' });
  assert.equal('hostFloors' in row({ hostFloors: { mac: ANY } }), false);
});

test('the machines list sends the window the floors a Host asks for', async (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'floors-machines-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const call = async () => ({ harnesses: [], capabilities: {}, appVersion: '0.6.0', floors: { mac: '9.0.0' } });
  const registry = createRegistry({ file: path.join(d, 'r.json'), status: call, report: assert.fail });
  registry.add({ id: 'ssh:me@box', name: 'box', address: 'me@box', socketPath: '/h/host.sock' });
  const machines = createMachines({
    safeStorage: keySafe,
    dir: d,
    root: process.cwd(),
    allowed: () => true,
    watch: () => undefined,
    call,
    registry,
    channel: async () => ({ code: 0, stdout: '', stderr: '' }),
    installer: { install: async () => ({ ok: true }) },
  });
  t.after(() => machines.dispose());
  await registry.check();
  const [row] = machines.list().machines;
  assert.deepEqual([row.hostVersion, row.hostFloors], ['0.6.0', { mac: '9.0.0' }]);
});
