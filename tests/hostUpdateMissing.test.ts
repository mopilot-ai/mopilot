// A failed Host update says its cause in plain words and offers its fix (#5840): a Node stack dump is never what a person reads (shared/userError.mjs takes its `Error:` line), and a Host that is not where the app installed it is said as such, with Reinstall Host (the Add install, keeping the machine) or, with no ssh, the Add by command line, instead of a Try again that fails the same way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { userError } from '../shared/userError.mjs';
import { machineStatus } from '../src/lib/machineStatus.ts';
import { parseMachineList } from '../src/lib/hostMachines.ts';
import { keySafe } from './support/hostKeySafe.ts';
import { useFakeClock as installFakeClock } from './support/ports/clock.ts';

const require = createRequire(import.meta.url);
const { createHostUpdater } = require('../electron/host/hostUpdate.cjs');
const { createUpdateStates } = require('../electron/host/updateStates.cjs');
const { loadIdentity } = require('../electron/host/pairingClient.cjs');
const { HOST_CLI } = require('../electron/host/install.cjs');

const STACK = [
  'node:internal/modules/cjs/loader:1433',
  '  throw err;',
  '  ^',
  '',
  "Error: Cannot find module '/home/me/.mopilot-host/current/host/bin/mopilot-host.mjs'",
  '    at Function._resolveFilename (node:internal/modules/cjs/loader:1430:15)',
].join('\n');

test('a Node stack dump is read by its Error line; one with none says nothing readable; a plain first line is as before', () => {
  assert.equal(userError(new Error(STACK)), 'Cannot find module.');
  assert.equal(userError(new Error('/srv/app/x.js:12\n  boom\nTypeError: x is not a function')), 'X is not a function.');
  assert.equal(userError(new Error('    at f (x.js:1:1)')), 'Something went wrong.');
  assert.equal(userError(new Error('Disk full on the machine.\nError: other')), 'Disk full on the machine.');
});

function updater(t: any, reply: (command: string) => { code: number; stdout: string; stderr: string }) {
  installFakeClock(t, 1_700_000_000_000);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-update-missing-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'host.tgz');
  fs.writeFileSync(file, 'a Host tarball');
  const identity = loadIdentity(path.join(dir, 'key.json'), keySafe);
  return createHostUpdater({
    session: async () => ({ close: () => undefined }),
    allowed: () => true,
    channel: async (_d: string, command: string) =>
      command.includes('process.report') ? { code: 0, stdout: 'linux-x64-gnu\n', stderr: '' } : reply(command),
    registry: { list: () => [{ id: 'ssh:me@box', address: 'me@box' }], hostKey: () => 'ab'.repeat(16) },
    bundle: async () => ({ file, sha256: createHash('sha256').update('a Host tarball').digest('hex'), version: '9.9.9' }),
    identity: () => identity,
  });
}

test('an update whose Host command is not there fails as host_missing in plain words; another failure keeps its own cause', async (t) => {
  const missing = updater(t, (c) => (c.includes(HOST_CLI) ? { code: 1, stdout: '', stderr: STACK } : { code: 0, stdout: '', stderr: '' }));
  await assert.rejects(
    missing.update('ssh:me@box'),
    (e: any) => e.code === 'host_missing' && e.message === 'MoPilot’s Host is not where this app installed it on this machine.',
  );
  const gone = updater(t, (c) =>
    c.includes(HOST_CLI) ? { code: 127, stdout: '', stderr: 'sh: 1: mopilot-host: not found' } : { code: 0, stdout: '', stderr: '' },
  );
  await assert.rejects(gone.update('ssh:me@box'), (e: any) => e.code === 'host_missing');
  const full = updater(t, (c) =>
    c.includes(HOST_CLI) ? { code: 1, stdout: '', stderr: 'No space left: disk full' } : { code: 0, stdout: '', stderr: '' },
  );
  await assert.rejects(full.update('ssh:me@box'), (e: any) => e.code === 'update_failed' && /disk full/i.test(e.message));
  // the upload's own "No such file" is not the Host's command missing
  const upload = updater(t, (c) =>
    c.includes('cat >') ? { code: 1, stdout: '', stderr: 'No such file or directory' } : { code: 0, stdout: '', stderr: '' },
  );
  await assert.rejects(upload.update('ssh:me@box'), (e: any) => e.code === 'update_failed');
});

test('the row says the Host is missing and offers Reinstall Host (or the command where there is no ssh), never Remove or a Try again that fails the same way', async (t) => {
  installFakeClock(t, 1_000);
  const s = createUpdateStates({ appBuild: () => 'b2', appVersion: () => '1.0.0' });
  await assert.rejects(
    s.run(
      'm',
      async () =>
        Promise.reject(
          Object.assign(new Error('MoPilot’s Host is not where this app installed it on this machine.'), { code: 'host_missing' }),
        ),
      () => undefined,
    ),
  );
  const row = s.rowFor('m', 'b1', true);
  assert.deepEqual(row, {
    hostStale: true,
    update: 'failed',
    updateError: 'MoPilot’s Host is not where this app installed it on this machine.',
    updateHostMissing: true,
  });
  // reinstalled: the Host now runs this app's build, and the failure is gone with it
  assert.deepEqual(s.rowFor('m', 'b2', true), {});
  const base = {
    id: 'ssh:m',
    name: 'm',
    address: 'me@m',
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
  };
  const parsed = parseMachineList({
    machines: [
      { ...base, ...row },
      { ...base, id: 'ssh:n', update: 'failed', updateHostMissing: 'yes' },
    ],
    resolved: true,
  })!.machines;
  assert.equal(parsed[0].updateHostMissing, true);
  assert.equal('updateHostMissing' in parsed[1], false);
  const ctx = { now: 0, signin: null, installing: undefined } as any;
  assert.deepEqual(machineStatus(parsed[0], ctx), {
    dot: 'warn',
    text: 'Host missing',
    title: 'MoPilot’s Host is not where this app installed it on this machine.',
    reinstall: { label: 'Reinstall Host', by: 'ssh' },
  });
  assert.equal(machineStatus({ ...parsed[0], updateError: '' }, ctx).title, 'MoPilot’s Host is not where this app installed it.');
  const relay = machineStatus({ ...parsed[0], id: 'relay:far', name: 'Far' }, ctx);
  assert.deepEqual(relay.reinstall, { label: 'Get the command', by: 'command' });
  assert.match(relay.title ?? '', /No ssh from here: run the Add by command line on Far to install it again\.$/);
  // no address to reach it by: the command too, never an install to nowhere
  assert.deepEqual(machineStatus({ ...parsed[0], address: '' }, ctx).reinstall, { label: 'Get the command', by: 'command' });
});
