// Opting in to the command line in main (electron/app/commandLine.cjs): Install starts it and Remove ends it at once, a choice that
// can't be kept is taken back, Windows is never offered it, a launcher from before the choice counts as installed, stale socket
// folders are swept at start, and a new chat's access and a pull request's repository are checked in main.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { openCommandLine, gitRemotes } = require('../electron/app/commandLine.cjs');
const { cliChoice } = require('../electron/cli/choice.cjs');

function fakeApp(userData: string) {
  const app: any = new EventEmitter();
  app.getPath = () => userData;
  app.getVersion = () => '1.0.0';
  app.getAppPath = () => path.join(import.meta.dirname, '..');
  app.commandLine = { getSwitchValue: () => '' };
  return app;
}

/** The user pressed Install: main's own record of it, as Install writes it. */
const KEYCHAIN: any = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'keychain',
  encryptString: (t: string) => Buffer.from([...t].reverse().join('')),
  decryptString: (b: Buffer) => [...b.toString()].reverse().join(''),
};
const installed = (userData: string) => cliChoice({ userData, safeStorage: KEYCHAIN }).set();
const noSweep = async () => [];

test('Install puts the command on the PATH and starts listening; Remove closes the endpoint at once and takes everything away', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wiring-'));
  const userData = path.join(home, 'data');
  const made: any[] = [];
  const cl = openCommandLine({
    app: fakeApp(userData),
    live: {},
    isFlagEnabled: () => true,
    sweep: noSweep,
    safeStorage: KEYCHAIN,
    platform: 'darwin',
    shellEnv: { which: () => '/opt/node', childEnv: () => ({ PATH: '/usr/bin', HOME: home }) },
    makeServer: (o: any) => {
      const s = {
        o,
        address: null as string | null,
        closed: 0,
        listen: async () => {
          fs.mkdirSync(o.dir, { recursive: true });
          fs.writeFileSync(path.join(o.dir, 'token'), 't');
          fs.writeFileSync(path.join(o.dir, 'endpoint.json'), '{}');
          return (s.address = '/s');
        },
        close: () => void s.closed++,
      };
      made.push(s);
      return s;
    },
  });
  // the installer writes under the user's home: a temporary one here
  const saved = process.env.HOME;
  process.env.HOME = home;
  try {
    const before = cl.status();
    assert.equal(before.node, '/opt/node');
    assert.equal(before.onPath, false);
    assert.deepEqual([before.enabled, before.listening, before.installed], [true, false, false]);
    assert.equal(made.length, 0, 'nothing listens before Install');
    const s = await cl.install();
    assert.deepEqual([s.installed, s.listening, s.enabled], [true, true, true]);
    assert.ok(fs.existsSync(path.join(home, '.local', 'bin', 'mopilot')));
    assert.equal(fs.existsSync(path.join(userData, 'cli-installed.json')), true);
    assert.equal(made.length, 1);
    // the command's file replaced by hand: the choice is still kept and the app listens, so Remove is still offered
    const launcher = path.join(home, '.local', 'bin', 'mopilot');
    fs.writeFileSync(launcher, 'mine now\n');
    const replaced = cl.status();
    assert.deepEqual([replaced.installed, replaced.kept, replaced.listening, replaced.conflict], [false, true, true, true]);
    const gone = await cl.uninstall();
    assert.deepEqual([gone.installed, gone.kept, gone.listening], [false, false, false]);
    assert.equal(fs.readFileSync(launcher, 'utf8'), 'mine now\n', 'a file that is not ours is never deleted');
    assert.equal(made[0].closed, 1, 'the endpoint closed at once');
    assert.deepEqual(fs.readdirSync(path.join(userData, 'cli')), [], 'the token and the endpoint file are gone');
    assert.equal(fs.existsSync(path.join(userData, 'cli-installed.json')), false, 'Remove takes the choice away');
    // and the next start does not bring it back
    const restarted = openCommandLine({
      app: fakeApp(userData),
      live: {},
      isFlagEnabled: () => true,
      sweep: noSweep,
      safeStorage: KEYCHAIN,
      platform: 'darwin',
      makeServer: (o: any) => (made.push(o), { address: null, listen: async () => '/s', close: () => undefined }),
    });
    await restarted.sync();
    assert.equal(made.length, 1);
  } finally {
    process.env.HOME = saved;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('an install that cannot keep the choice is taken back', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wiring-'));
  // the data folder is a file: the installer's copy can't be made, so nothing is kept or listening
  const userData = path.join(home, 'data');
  fs.writeFileSync(userData, 'in the way');
  const cl = openCommandLine({
    app: fakeApp(userData),
    live: {},
    isFlagEnabled: () => true,
    sweep: noSweep,
    safeStorage: KEYCHAIN,
    platform: 'darwin',
    shellEnv: { childEnv: () => ({ PATH: '/usr/bin', HOME: home }) },
  });
  await assert.rejects(cl.install());
  assert.equal(fs.existsSync(path.join(home, '.local', 'bin', 'mopilot')), false);
  fs.rmSync(home, { recursive: true, force: true });
});

test('a choice that cannot be written removes the launcher it just put there', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wiring-'));
  const userData = path.join(home, 'data');
  fs.mkdirSync(userData, { recursive: true });
  // a folder where the choice file goes: reading it is no choice, and writing it fails
  fs.mkdirSync(path.join(userData, 'cli-installed.json'));
  const cl = openCommandLine({
    app: fakeApp(userData),
    live: {},
    isFlagEnabled: () => true,
    sweep: noSweep,
    safeStorage: KEYCHAIN,
    platform: 'darwin',
    shellEnv: { childEnv: () => ({ PATH: '/usr/bin', HOME: home }) },
  });
  const saved = process.env.HOME;
  process.env.HOME = home;
  try {
    await assert.rejects(cl.install());
    assert.equal(fs.existsSync(path.join(home, '.local', 'bin', 'mopilot')), false, 'the launcher went again');
  } finally {
    process.env.HOME = saved;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Windows: no row, no install, and nothing listens even if a choice file is there', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wiring-'));
  installed(userData);
  const made: any[] = [];
  let swept = 0;
  const cl = openCommandLine({
    app: fakeApp(userData),
    live: {},
    isFlagEnabled: () => true,
    platform: 'win32',
    sweep: async () => (swept++, []),
    makeServer: (o: any) => (made.push(o), { address: null, listen: async () => '/s', close: () => undefined }),
  });
  await cl.sync();
  assert.equal(made.length, 0);
  assert.equal(swept, 0);
  assert.equal(cl.status().enabled, false);
  await assert.rejects(async () => cl.install(), /not available on Windows/);
  // Remove still takes what an earlier build left of the launcher; the choice file is never touched there
  assert.equal((await cl.uninstall()).installed, false);
  assert.equal(fs.existsSync(path.join(userData, 'cli-installed.json')), true, 'Windows never writes the choice');
  fs.rmSync(userData, { recursive: true, force: true });
});

test('a launcher in place is not the choice: nothing listens until Install, which works over our own launcher; a removed choice stays removed', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wiring-'));
  const userData = path.join(home, 'data');
  const { cliInstaller } = require('../electron/cli/install.cjs');
  const env = { PATH: '/usr/bin' };
  const root = path.join(import.meta.dirname, '..');
  await cliInstaller({ platform: 'linux', home, env, appRoot: root, userData }).install();
  const saved = process.env.HOME;
  process.env.HOME = home;
  const made: any[] = [];
  const open = (extra: any = {}) =>
    openCommandLine({
      app: fakeApp(userData),
      live: {},
      isFlagEnabled: () => true,
      sweep: noSweep,
      safeStorage: KEYCHAIN,
      platform: 'linux',
      shellEnv: { childEnv: () => env },
      makeServer: (o: any) => (made.push(o), { address: null, listen: async () => '/s', close: () => undefined }),
      ...extra,
    });
  try {
    const cl = open();
    await cl.sync();
    assert.equal(made.length, 0, 'the launcher alone makes nothing listen');
    assert.equal(cl.status().installed, false);
    // a planted choice file, in plain text, does not either
    fs.writeFileSync(path.join(userData, 'cli-installed.json'), '{"installed":true}\n');
    await cl.sync();
    assert.equal(made.length, 0);
    assert.equal((await cl.install()).installed, true, 'Install over our own launcher works');
    assert.equal(made.length, 1);
    await cl.uninstall();
    await open().sync();
    assert.equal(made.length, 1, 'removed stays removed');
    // with the flag off nothing listens and the row is not offered, also for someone who installed before
    await cl.install();
    const off = open({ isFlagEnabled: () => false });
    await off.sync();
    assert.equal(made.length, 2);
    assert.deepEqual([off.status().enabled, off.status().listening], [false, false]);
    await assert.rejects(off.install(), /not available in this build/);
    // no real keychain: the row says so, nothing listens and Install is refused
    const bare = open({ safeStorage: null });
    await bare.sync();
    assert.equal(made.length, 2);
    assert.equal(bare.status().needsKeychain, true);
    assert.equal(bare.status().installed, false);
    await assert.rejects(bare.install(), /needs the system keychain/);
    // two windows pressing Install and Remove take turns
    const order: string[] = [];
    const turn = open();
    await Promise.all([turn.install().then(() => order.push('install')), turn.uninstall().then(() => order.push('remove'))]);
    assert.deepEqual(order, ['install', 'remove']);
    assert.equal(turn.status().installed, false);
    // a failed one does not block the next
    const failing = open({ platform: 'darwin' });
    await assert.rejects(
      failing.install().then(() => Promise.reject(new Error('x'))),
      /x/,
    );
    await failing.uninstall();
  } finally {
    process.env.HOME = saved;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('the sockets an earlier run left are swept at start, and a sweep that fails is noted', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wiring-'));
  let swept = 0;
  openCommandLine({ app: fakeApp(userData), live: {}, isFlagEnabled: () => true, platform: 'darwin', sweep: async () => (swept++, []) });
  assert.equal(swept, 1);
  openCommandLine({
    app: fakeApp(userData),
    live: {},
    isFlagEnabled: () => true,
    platform: 'darwin',
    sweep: () => Promise.reject(new Error('no tmp')),
  });
  await new Promise((r) => setTimeout(r, 10));
  // the default sweep is the real one
  openCommandLine({ app: fakeApp(userData), live: {}, isFlagEnabled: () => true, platform: 'darwin' });
  fs.rmSync(userData, { recursive: true, force: true });
});

test('a new chat starts through main’s capped start, and a pull request is checked against the chat’s folder', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wiring-'));
  installed(userData);
  const made: any[] = [];
  const patched: any[] = [];
  const started: any[] = [];
  const deleted: string[] = [];
  const forgotten: string[] = [];
  let remotesAsked: any[] = [];
  const live: any = {
    patchPrefs: (set: any) => patched.push(set),
    chromePanel: {
      service: {
        policy: { permissionCeiling: () => 'default' },
        ops: {
          usable: async () => true,
          start: async (p: any) => {
            started.push(p);
            p.cap.created('cNew');
            if (p.text === 'boom') throw new Error('boom');
            return 'cNew';
          },
        },
      },
    },
    chatDeletion: { isDeleted: (id: string) => id === 'gone', delete: async (id: string) => void deleted.push(id) },
    chats: { forgetDeleted: (id: string) => void forgotten.push(id) },
    peerRuntime: { projectOf: async (id: string) => (id === 'nofolder' ? null : '/work/repo') },
  };
  const cl = openCommandLine({
    app: fakeApp(userData),
    live,
    isFlagEnabled: () => true,
    sweep: noSweep,
    safeStorage: KEYCHAIN,
    prefs: () => ({ permission: 'full-access' }),
    shellEnv: { childEnv: () => ({ PATH: '/x' }) },
    remotes: async (folder: string, env: any) => (remotesAsked.push([folder, env]), 'origin\thttps://github.com/org/repo.git (fetch)\n'),
    makeServer: (o: any) => (made.push(o), { address: null, listen: async () => '/s', close: () => undefined }),
  });
  await cl.sync();
  const o = made[0];
  assert.deepEqual(await o.start({ harness: 'claude', text: 'x', worktree: true }), { chatId: 'cNew', access: 'Ask for approval' });
  assert.equal(started[0].cap.permission, 'default', 'the Mac’s ceiling for a phone is the chat’s too');
  assert.deepEqual(patched, [], 'the user’s defaults are not touched');
  // a start that fails takes its chat away (one already deleted is only forgotten)
  await assert.rejects(o.start({ harness: 'claude', text: 'boom' }), /boom/);
  assert.deepEqual([deleted, forgotten], [['cNew'], ['cNew']]);
  live.chatDeletion.isDeleted = () => true;
  await assert.rejects(o.start({ harness: 'claude', text: 'boom' }), /boom/);
  assert.deepEqual(deleted, ['cNew']);
  live.chatDeletion = null;
  await assert.rejects(o.start({ harness: 'claude', text: 'boom' }), /boom/);
  assert.equal(await o.prRepo('c1', 'https://github.com/org/repo/pull/2'), null);
  assert.match(String(await o.prRepo('c1', 'https://github.com/org/zzz/pull/2')), /isn't in one of this folder's git remotes/);
  assert.match(String(await o.prRepo('nofolder', 'https://github.com/org/repo/pull/2')), /no folder/);
  assert.deepEqual(remotesAsked[0], ['/work/repo', { PATH: '/x' }]);
  fs.rmSync(userData, { recursive: true, force: true });
});

test('git remotes are read from the chat’s folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wiring-'));
  const { execFileSync } = require('node:child_process');
  execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://github.com/org/repo.git']);
  assert.match(String(await gitRemotes(dir, process.env)), /github\.com\/org\/repo/);
  await assert.rejects(gitRemotes(path.join(dir, 'nope'), process.env));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('with no prefs reader and no policy the start still caps: default row, the Mac’s own ceiling', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wiring-'));
  installed(userData);
  const made: any[] = [];
  const seen: any[] = [];
  const live: any = {
    chromePanel: { service: { ops: { usable: async () => true, start: async (p: any) => (seen.push(p.cap.permission), 'c1') } } },
  };
  const cl = openCommandLine({
    app: fakeApp(userData),
    live,
    isFlagEnabled: () => true,
    sweep: noSweep,
    safeStorage: KEYCHAIN,
    makeServer: (o: any) => (made.push(o), { address: null, listen: async () => '/s', close: () => undefined }),
  });
  await cl.sync();
  assert.deepEqual(await made[0].start({ harness: 'codex', text: 'x' }), { chatId: 'c1', access: 'Ask for approval' });
  assert.deepEqual(seen, ['default']);
  // main's saved state is where the default is read from: read-only there is read-only for the script's chat
  const reading = openCommandLine({
    app: fakeApp(userData),
    live,
    isFlagEnabled: () => true,
    sweep: noSweep,
    safeStorage: KEYCHAIN,
    readState: () => ({ prefs: { permission: 'read-only' } }),
    makeServer: (o: any) => (made.push(o), { address: null, listen: async () => '/s', close: () => undefined }),
  });
  await reading.sync();
  assert.equal((await made[1].start({ harness: 'codex', text: 'x' })).access, 'Read-only');
  fs.rmSync(userData, { recursive: true, force: true });
});
