// A port and an identity file chosen for a machine: the port field becomes part of the address; the file is checked on this Mac, signs in every command of the add (never beside the app's own key options), is the only thing tried for unattended sign-in and is kept on the record; MoPilot never takes a chosen key's line off a machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { withPort } from '../shared/host/sshDestination.mjs';
import { explainFailure, NO_IDENTITY_FILE } from '../shared/host/installFailure.mjs';
import { userError } from '../shared/userError.mjs';
import { bundle, machine, status } from './support/host-install-kit.ts';
import { useFakeProc } from './support/ports/proc.ts';

const require = createRequire(import.meta.url);
const { createInstaller } = require('../electron/host/install.cjs');
const { keySignIn, revokeKey, identityArgs } = require('../electron/host/sshKey.cjs');
const { chosenIdentity } = require('../electron/host/chosenIdentity.cjs');
const { registerHostAdd } = require('../electron/app/ipc/hostAdd.cjs');
const { createSshChannel } = require('../electron/host/sshChannel.cjs');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ssh-identity-'));
const key = path.join(home, 'id_work');
fs.writeFileSync(key, 'k');
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

test('the port field goes into the address, once, and must be a port', () => {
  assert.equal(withPort('me@box', ''), 'me@box');
  assert.equal(withPort('me@box', ' 2222 '), 'me@box:2222');
  assert.equal(withPort('lab', '22'), 'lab');
  assert.equal(withPort('me@box:2222', '2222'), 'me@box:2222');
  assert.equal(withPort('fe80::1', '2200'), '[fe80::1]:2200');
  for (const [d, p] of [
    ['me@box:2222', '23'],
    ['me@box', '0'],
    ['me@box', '65536'],
    ['me@box', '22a'],
    ['@', '22'],
  ])
    assert.equal(withPort(d, p), null, `${d} ${p}`);
});

test('an identity file is read as a path on this Mac and must be a file', () => {
  assert.equal(chosenIdentity(undefined), '');
  assert.equal(chosenIdentity('  '), '');
  assert.equal(chosenIdentity(key), key);
  assert.equal(chosenIdentity('~/id_work', home), key);
  fs.writeFileSync(path.join(home, 'k%h'), 'k');
  for (const bad of ['id_work', '~/nothing', home, '/a\nb', path.join(home, 'k%h'), '/x/${HOME}'])
    assert.throws(() => chosenIdentity(bad, home), { code: 'bad_identity' }, bad);
});

test('the add IPC passes a checked identity file and the password, and refuses a missing file before anything runs', async () => {
  const handlers: Record<string, (...a: unknown[]) => unknown> = {};
  const added: unknown[][] = [];
  registerHostAdd({
    handle: (c: string, fn: (...a: unknown[]) => unknown) => (handlers[c] = fn),
    service: () => ({ add: async (...a: unknown[]) => void added.push(a) }),
    prompts: { during: (_d: string, add: () => unknown) => add() },
  });
  await handlers['host:add']('me@box', { identity: key, daemonPassword: 'pw' });
  await handlers['host:add']('me@box', {});
  await handlers['host:add']('me@box', { identity: ' ' });
  assert.deepEqual(added.splice(2), [['me@box', { identity: '' }]]);
  assert.deepEqual(added, [
    ['me@box', { daemonPassword: 'pw', identity: key }],
    ['me@box', {}],
  ]);
  assert.throws(() => handlers['host:add']('me@box', { identity: '/nowhere/key' }), /That identity file isn’t on this Mac\./);
  // what the card makes of it, after the window has made the error readable
  assert.equal(
    explainFailure({ step: '', output: userError(new Error(NO_IDENTITY_FILE)), target: 'me@box', destination: 'me@box' }).title,
    'Identity file not found',
  );
  assert.equal(added.length, 2);
});

test('a chosen file alone is tried for unattended sign-in; nothing is added to the machine', async () => {
  const tried: string[][] = [];
  const never = async () => assert.fail('nothing is made, asked or run');
  const ask = (code: number) =>
    keySignIn({
      run: never,
      ensure: never,
      consent: never,
      chosen: key,
      probe: async (args: string[]) => (tried.push(args), { code, stdout: '', stderr: 'Permission denied' }),
    });
  assert.deepEqual(await ask(0), { ok: true, identity: key, output: 'Signs in with the identity file you chose.' });
  const refused = await ask(255);
  assert.equal(refused.ok, false);
  assert.match(refused.output, /can't sign in with .*id_work on its own.*ssh-add.*\nPermission denied/s);
  assert.deepEqual(tried, [identityArgs(key), identityArgs(key)]);
});

test('every command of an add with a chosen file signs in with it, and the machine record keeps it', async () => {
  const m = machine({ status: { stdout: JSON.stringify(status) } });
  const controls: any[] = [];
  const records: any[] = [];
  const installer = createInstaller({
    channel: (d: string, c: string, i: Buffer, ctl: any) => (controls.push(ctl), m.channel(d, c, i)),
    bundle,
    registry: { add: (r: unknown) => records.push(r) },
    keyAccess: {
      probe: async () => ({ code: 0, stdout: '', stderr: '' }),
      ensure: async () => assert.fail('no key'),
      consent: async () => true,
    },
  });
  const out = await installer.install('me@box', () => undefined, { identity: key });
  assert.equal(out.ok, true, out.error);
  assert.ok(controls.length > 3);
  for (const ctl of controls) assert.deepEqual(ctl.sshArgs, identityArgs(key));
  assert.equal(records[0].identity, key);
});

test('a command given its own options uses them instead of the machine’s', async (t) => {
  const spawned: string[][] = [];
  useFakeProc(t, {
    spawn: (_bin: string, args: string[]) => {
      spawned.push(args);
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
      setImmediate(() => child.emit('close', 0));
      return child;
    },
  });
  const ssh = createSshChannel({ argsFor: () => ['-i', '/own'] });
  await ssh('me@box:2222', 'true');
  await ssh('me@box:2222', 'true', undefined, { sshArgs: ['-i', key] });
  assert.match(spawned[0].join(' '), /-p 2222 -i \/own -- me@box true$/);
  assert.ok(spawned[1].join(' ').endsWith(`-p 2222 -i ${key} -- me@box true`));
});

test('removing a machine takes only MoPilot’s own key off it', async () => {
  const ran: string[] = [];
  const run = async (c: string) => (ran.push(c), { code: 0, stdout: 'removed\n', stderr: '' });
  assert.equal(await revokeKey({ identity: key, run }), true);
  assert.deepEqual(ran, []);
  const namesake = path.join(home, 'mopilot_ed25519');
  assert.equal(await revokeKey({ identity: namesake, run, home }), true);
  assert.deepEqual(ran, [], 'a file of the same name elsewhere is the person’s own');
  const own = path.join(home, '.ssh', 'mopilot_ed25519');
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.writeFileSync(`${own}.pub`, 'ssh-ed25519 AAAA mopilot');
  assert.equal(await revokeKey({ identity: own, run, home }), true);
  assert.equal(ran.length, 1);
});

test('a machine added again with nothing named keeps its chosen file; one that had MoPilot’s key does not', async () => {
  const add = async (recorded: string, identity?: string) => {
    const m = machine({ status: { stdout: JSON.stringify(status) } });
    const controls: any[] = [];
    const records: any[] = [];
    await createInstaller({
      channel: (d: string, c: string, i: Buffer, ctl: any) => (controls.push(ctl), m.channel(d, c, i)),
      bundle,
      registry: { add: (r: unknown) => records.push(r), list: () => [{ id: 'ssh:me@box', identity: recorded }] },
    }).install('me@box', () => undefined, identity === undefined ? {} : { identity });
    return { args: controls[0]?.sshArgs, recorded: records[0]?.identity };
  };
  assert.deepEqual(await add(key), { args: identityArgs(key), recorded: key });
  const own = path.join(os.homedir(), '.ssh', 'mopilot_ed25519');
  assert.equal((await add(own)).args, undefined);
  assert.equal((await add(undefined as never)).args, undefined, 'a record that names no key file');
  assert.equal((await add(path.join(home, 'moved'))).args, undefined, 'a recorded file that is gone');
  assert.deepEqual(await add(key, ''), { args: [], recorded: '' }, 'emptied on purpose: neither the record’s file nor its options');
});

test('a machine that takes keys only is refused with the chosen file’s public key to authorize, else none', async () => {
  const keyOnly = { 'uname -sm': { code: 255, stderr: 'me@box: Permission denied (publickey).' } };
  const refused = async (identity: string) =>
    createInstaller({
      channel: machine(keyOnly as any).channel,
      bundle,
      keyAccess: {
        probe: async () => ({ code: 1, stdout: '', stderr: '' }),
        ensure: async () => assert.fail('not MoPilot’s'),
        consent: async () => true,
      },
    }).install('me@box', () => undefined, { identity });
  assert.equal((await refused(key)).publicKey, undefined, 'no public half');
  fs.writeFileSync(`${key}.pub`, 'junk');
  assert.equal((await refused(key)).publicKey, undefined, 'not a key line');
  fs.writeFileSync(`${key}.pub`, 'ssh-rsa AAAAB3 me@mac\n');
  assert.equal((await refused(key)).publicKey, 'ssh-rsa AAAAB3 me@mac');
});
