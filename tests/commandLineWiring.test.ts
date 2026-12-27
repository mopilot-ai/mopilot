// The command line in main (electron/app/commandLine.cjs, electron/app/ipc/commandLine.cjs): its endpoint listens only
// while the user has installed the command and cli.enabled is on, never on Windows, follows both in the order they flip,
// closes at quit and at Remove, and Settings' Install refuses while the flag is off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  openCommandLine,
  runFile,
  askUser,
  describePeer,
  cannotAsk,
  QUESTION_WORDS,
  ALLOW_BUTTON,
} = require('../electron/app/commandLine.cjs');
const ipc = require('../electron/app/ipc/commandLine.cjs');
const { cliChoice } = require('../electron/cli/choice.cjs');
const bridge = require('../electron/bridge/cli.cjs');
const { ALLOW_MS } = require('../electron/cli/admission.cjs');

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
const installed = (userData: string, on = true) => {
  const choice = cliChoice({ userData, safeStorage: KEYCHAIN });
  if (on) choice.set();
  else choice.clear();
};
const noSweep = async () => [];

test('the endpoint follows cli.enabled: listens when on, closes when off, and closes at quit', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wiring-'));
  let on = false;
  const made: any[] = [];
  const app = fakeApp(userData);
  // a token and an endpoint file left from before the choice are taken away: nothing is there until the user installs
  fs.mkdirSync(path.join(userData, 'cli'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'cli', 'token'), 'old');
  fs.writeFileSync(path.join(userData, 'cli', 'endpoint.json'), '{}');
  const live = { chromePanel: { service: 'svc' }, capabilities: 'reg', chats: { records: 'recs' } };
  const cl = openCommandLine({
    app,
    live,
    isFlagEnabled: (k: string) => k === 'cli.enabled' && on,
    sweep: noSweep,
    safeStorage: KEYCHAIN,
    prefs: () => ({}),
    makeServer: (o: any) => {
      const s = { o, address: null as string | null, closed: 0, listen: async () => (s.address = '/sock'), close: () => void s.closed++ };
      made.push(s);
      return s;
    },
  });
  await cl.sync();
  assert.equal(made.length, 0, 'off: nothing listens');
  assert.equal(cl.status().enabled, false);
  assert.deepEqual(fs.readdirSync(path.join(userData, 'cli')), [], 'and no token or endpoint file is there');
  await assert.rejects(async () => cl.install(), /not available/);
  on = true;
  await cl.sync();
  assert.equal(made.length, 0, 'the flag is on and the user never installed: nothing listens');
  installed(userData);
  await Promise.all([cl.sync(), cl.sync()]);
  assert.equal(made.length, 1, 'two syncs make one endpoint');
  const o = made[0].o;
  assert.equal(typeof o.approve, 'function');
  assert.equal(o.dir, path.join(userData, 'cli'));
  assert.equal(o.version, '1.0.0');
  assert.deepEqual([o.remote(), o.registry(), o.records()], ['svc', 'reg', 'recs']);
  assert.equal(cl.status().listening, true);
  on = false;
  await cl.sync();
  assert.equal(made[0].closed, 1);
  on = true;
  await cl.sync();
  app.emit('will-quit');
  assert.equal(made[1].closed, 1);
  app.emit('will-quit');
  fs.rmSync(userData, { recursive: true, force: true });
});

test('an endpoint that fails to open is closed and noted; the next sync tries again', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wiring-'));
  let fail = true;
  const made: any[] = [];
  installed(userData);
  const cl = openCommandLine({
    app: fakeApp(userData),
    live: {},
    isFlagEnabled: () => true,
    sweep: noSweep,
    safeStorage: KEYCHAIN,
    makeServer: () => {
      const s = {
        address: null,
        closed: 0,
        listen: async () => {
          if (fail) throw new Error('EADDRINUSE');
          return '/s';
        },
        close: () => void s.closed++,
      };
      made.push(s);
      return s;
    },
  });
  await cl.sync();
  assert.equal(made[0].closed, 1);
  assert.equal(cl.status().listening, false);
  fail = false;
  await cl.sync();
  assert.equal(made.length, 2);
  fs.rmSync(userData, { recursive: true, force: true });
});

test('the IPC answers from live.commandLine, and says when it is not ready', async () => {
  const handlers: Record<string, (...a: any[]) => any> = {};
  const live: any = { peerRuntime: { referenceWindow: (e: any) => e.own === true } };
  ipc.register({ handle: (ch: string, fn: any) => (handlers[ch] = fn) }, { live });
  const own = { own: true };
  assert.equal(handlers['cli:status'](own), null);
  assert.throws(() => handlers['cli:install'](own), /not ready/);
  live.commandLine = { status: () => 'S', install: () => 'I', uninstall: () => 'U' };
  assert.deepEqual([handlers['cli:status'](own), handlers['cli:install'](own), handlers['cli:uninstall'](own)], ['S', 'I', 'U']);
  // a sender that is not the app's own window (a page in the browser pane, a frame of another origin) is refused by all three
  for (const ch of ['cli:status', 'cli:install', 'cli:uninstall']) {
    assert.throws(() => handlers[ch]({ own: false }), /Unknown app window/);
    assert.throws(() => handlers[ch]({}), /Unknown app window/);
  }
  const bare: any = {};
  ipc.register({ handle: (ch: string, fn: any) => (handlers[ch] = fn) }, { live: bare });
  assert.throws(() => handlers['cli:status'](own), /Unknown app window/, 'before the runtime is up nobody is an app window');
});

test('runFile resolves with what the program printed, and rejects when it fails', async () => {
  assert.equal(await runFile(process.execPath, ['-e', 'process.stdout.write(process.env.X)'], { env: { ...process.env, X: 'ok' } }), 'ok');
  await assert.rejects(runFile(process.execPath, ['-e', 'process.exit(3)'], { env: process.env }));
});

test('window.native.cli invokes the IPC channels main registers', () => {
  assert.deepEqual(
    Object.entries<any>(bridge).map(([k, v]) => [k, v.kind, v.channel]),
    [
      ['status', 'invoke', 'cli:status'],
      ['install', 'invoke', 'cli:install'],
      ['uninstall', 'invoke', 'cli:uninstall'],
    ],
  );
});

test('the question names where the command line came from; Deny is the default, and only Allow lets it in', async () => {
  const shown: any[] = [];
  let response = 1;
  const parents: any[] = [];
  const dialog = { showMessageBox: async (w: any, o: any) => (parents.push(w), shown.push(o), { response }) };
  const win = { id: 'main' };
  const files: Record<number, string> = { 10: '/usr/bin/node', 20: '/bin/zsh', 30: '/tmp/x/Terminal' };
  const ask = askUser(
    dialog,
    () => win,
    async (pid: number) => {
      if (pid === 40) throw new Error('gone');
      return files[pid] ?? '';
    },
    async (pid: number) => (pid === 10 ? '/Users/me/project' : null),
  );
  const withdraw = new AbortController();
  assert.equal(await ask({ chain: [10, 20, 30, 40, 50, 60], signal: withdraw.signal }), true);
  assert.deepEqual(parents, [win], 'attached to the app window');
  const o = shown[0];
  assert.equal(o.message, 'Allow a command line to control MoPilot?');
  assert.match(
    o.detail,
    /^Started by: node \(10\) ← zsh \(20\) ← \/tmp\/x\/Terminal \(30, in a folder you can write to\) ← process 40 ← process 50\nIn: \/Users\/me\/project\n/,
  );
  // what Allow gives and for how long (from the server's own constant), and what Full access does
  assert.ok(o.detail.endsWith(QUESTION_WORDS));
  assert.equal(
    QUESTION_WORDS,
    'Allow only if you just ran mopilot yourself. This terminal can then use it for 15 minutes. Chats with Full access carry out its messages without asking.',
  );
  assert.deepEqual([o.buttons, o.defaultId, o.cancelId], [['Deny', 'Allow for 15 minutes'], 0, 0]);
  assert.equal(ALLOW_BUTTON, `Allow for ${ALLOW_MS / 60_000} minutes`);
  assert.ok(o.signal instanceof AbortSignal);
  // the server withdrawing the question closes the box
  withdraw.abort();
  assert.equal(o.signal.aborted, true);
  response = 0;
  assert.equal(await ask({ chain: [] }), false);
  assert.match(shown[1].detail, /^Started by: a process MoPilot can’t name\n\nAllow only/);
  // the core's executable by default: none in a checkout without a core names each by its pid
  assert.match(await describePeer([7], async () => null), /^process 7$/);
  const byCore = askUser(dialog, () => win);
  await byCore({ chain: [process.pid] });
  assert.match(shown[2].detail, /^Started by: /);
});

test('by default the question goes through Electron’s dialog, attached to the window main names', async () => {
  const made: any[] = [];
  const boxes: any[] = [];
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wiring-'));
  installed(userData);
  const cl = openCommandLine({
    sweep: noSweep,
    safeStorage: KEYCHAIN,
    app: fakeApp(userData),
    live: {},
    isFlagEnabled: () => true,
    dialog: { showMessageBox: async (w: any, o: any) => (boxes.push([w, o.message]), { response: 0 }) },
    makeServer: (o: any) => (made.push(o), { address: null, listen: async () => '/s', close: () => undefined }),
  });
  await cl.sync();
  assert.equal(await made[0].approve({ chain: [] }), false);
  assert.deepEqual(boxes, [[null, 'Allow a command line to control MoPilot?']]);
});

test('cannotAsk: Linux needs a Wayland session with the app on Wayland; nobody is asked while the app quits', () => {
  const wayland = { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' };
  assert.equal(cannotAsk({ platform: 'linux', env: wayland }), null);
  assert.equal(cannotAsk({ platform: 'linux', env: wayland, ozone: 'x11' }), 'x11', 'the app under XWayland');
  assert.equal(cannotAsk({ platform: 'linux', env: { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' } }), 'x11');
  assert.equal(cannotAsk({ platform: 'linux', env: { XDG_SESSION_TYPE: 'wayland' } }), 'x11');
  assert.equal(cannotAsk({ platform: 'darwin', env: {} }), null);
  assert.equal(cannotAsk({ platform: 'darwin', env: {}, quitting: true }), 'quitting');
  assert.equal(typeof (cannotAsk({}) ?? ''), 'string');
});

test('the app’s quit and its ozone platform reach the question', async () => {
  const made: any[] = [];
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-wiring-'));
  installed(userData);
  const app = fakeApp(userData);
  app.commandLine = { getSwitchValue: () => 'x11' };
  const cl = openCommandLine({
    sweep: noSweep,
    safeStorage: KEYCHAIN,
    app,
    live: {},
    isFlagEnabled: () => true,
    makeServer: (o: any) => (made.push(o), { address: null, listen: async () => '/s', close: () => undefined }),
  });
  await cl.sync();
  if (process.platform === 'linux') assert.equal(made[0].canAsk(), 'x11');
  app.emit('before-quit');
  assert.notEqual(made[0].canAsk(), 'quitting', 'a quit that can still be cancelled');
  app.emit('will-quit');
  assert.equal(made[0].canAsk(), 'quitting');
});

test('a question withdrawn while its processes are named shows no dialog', async () => {
  const shown: any[] = [];
  const ac = new AbortController();
  const ask = askUser(
    { showMessageBox: async (_w: any, o: any) => (shown.push(o), { response: 1 }) },
    () => null,
    async () => {
      ac.abort();
      return '/bin/zsh';
    },
  );
  assert.equal(await ask({ chain: [10], signal: ac.signal }), false);
  assert.deepEqual(shown, []);
});
