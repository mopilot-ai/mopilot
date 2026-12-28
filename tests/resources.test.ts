// Settings > Resources, main side and its words: one process read summed per tree, ending an agent or terminal, and the leftover folders.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { resourceRows, totalBytes, usageText } from '../src/lib/resources.ts';
import { BrowserDuplication } from '../src/lib/browserDuplicate.ts';

const require = createRequire(import.meta.url);
const { createSampler, treeUsage } = require('../electron/platform/resourceUsage.cjs');
const { resourceAgents, kindsOf } = require('../electron/harness/resourceAgents.cjs');
const { codexProcesses, claudeProcesses, acpProcesses } = require('../electron/harness/routeProcesses.cjs');
const resources = require('../electron/app/ipc/resources.cjs');
const pty = require('../electron/platform/pty.cjs');
const bridge = require('../electron/bridge/resources.cjs');

const ROWS = [
  [10, 1, 10, 102400, 1.5],
  [11, 10, 11, 51200, 2],
  [12, 11, 11, 25600, 0],
  [20, 1, 20, 10240, 0],
  [30, 1, 30, 0, 0],
];

import { fakeAppServer } from './support/control-matrix-kit.ts';
import { waitFor } from './support/waitFor.ts';
const { CodexAdapter } = require('../electron/harness/codex.cjs');
const { SessionStore } = require('../electron/session/state.cjs');

test('one core read gives every process, CPU is what was used since the last, and a tree is summed once', async () => {
  const calls: string[] = [];
  let reads = 0;
  let time = 1000;
  const sample = createSampler({
    call: async (route: string) => {
      calls.push(route);
      reads++;
      return [[10, 1, 10, 4096, reads * 50], ...(reads > 1 ? [[11, 10, 11, 4096, 500]] : [])];
    },
    now: () => time,
  });
  assert.equal((await sample())[0][4], 0);
  time = 2000;
  // 50 ms of CPU in a second; a process not seen before has no share yet
  assert.deepEqual(
    (await sample()).map((r: number[]) => r[4]),
    [5, 0],
  );
  assert.deepEqual(calls, ['proc.usage', 'proc.usage']);
  // the child's child counts, a root named twice counts once
  assert.deepEqual(treeUsage(ROWS, [10, 11, undefined]), { bytes: 175 * 1024, cpu: 3.5, processes: 3 });
  assert.equal(treeUsage(ROWS, [999]), null);
  // a process whose memory can't be read is not counted
  assert.equal(treeUsage(ROWS, [30]), null);
  assert.equal(treeUsage(ROWS, [null]), null);
});

test('a read that fails is no figures', async () => {
  const sample = createSampler({
    call: async () => {
      throw new Error('no such route');
    },
  });
  assert.deepEqual(await sample(), []);
});

test('each adapter lists its processes and ends one without ending the chat', async () => {
  const retired: string[] = [];
  const claude = claudeProcesses({
    sessions: () =>
      new Map([
        ['k1', { chatId: 'c1', tree: { root: 10 }, busy: true }],
        ['k2', { chatId: 'c2' }],
      ]),
    started: new Map(),
    retire: async (key: string) => retired.push(key),
    keepAlive: () => false,
  });
  const [one, two] = await claude.agents();
  assert.deepEqual([one.id, one.chats, one.pids, one.turn, one.background], ['claude:k1', ['c1'], [10], true, false]);
  assert.deepEqual(two.pids, [undefined]);
  await one.end();
  assert.deepEqual(retired, ['k1']);

  let stopped = 0;
  const server = { proc: {}, pids: () => [20], stop: () => stopped++ };
  assert.deepEqual(await codexProcesses({ server: () => null, codex: () => null, background: async () => 0 }).agents(), []);
  const [bare] = await codexProcesses({ server: () => server, codex: () => null, background: async () => 0 }).agents();
  assert.deepEqual([bare.pids, bare.chats], [[20], []]);
  await bare.end();
  assert.equal(stopped, 1);
  // End stops the app-server and starts nothing: the next message does
  let slept = 0;
  const codex = {
    running: new Set(),
    stopServer: () => slept++,
    hasTemporaryChats: () => false,
    realtime: new Set(),
    remoteControl: { holds: () => false },
    connect: async () => assert.fail('started again at once'),
  };
  const [shared] = await codexProcesses({ server: () => server, codex: () => codex, background: async () => 0 }).agents();
  assert.deepEqual([shared.turn, shared.background], [false, false]);
  await shared.end();
  assert.deepEqual([stopped, slept], [1, 1]);
  const [serving] = await codexProcesses({ server: () => server, codex: () => codex, background: async () => 2 }).agents();
  assert.deepEqual([serving.turn, serving.background], [false, true]);

  const closed: string[] = [];
  let killed = 0;
  const agent = { proc: { pid: 30 }, kill: () => killed++ };
  const entry = Promise.resolve(agent);
  const host = {
    agents: new Map([['gemini', entry]]),
    codingAgents: new Map(),
    chats: new Map([['key', { agent, chatId: 'c3', prompting: null, sessionId: 's' }]]),
    close: (key: string) => closed.push(key),
  };
  const [acp] = await acpProcesses({ host: () => host, harness: 'gemini' }).agents();
  assert.deepEqual(
    [acp.id, acp.harness, acp.pids, acp.chats, acp.turn, acp.background],
    ['acp:gemini', 'acp:gemini', [30], ['c3'], false, false],
  );
  acp.end();
  assert.deepEqual([closed, killed, host.agents.size], [['key'], 1, 0]);
});

test('End asks about what goes on without a turn, on every harness', async () => {
  const [side, waiting, paged] = await claudeProcesses({
    sessions: () =>
      new Map<string, any>([
        ['side', { chatId: 'c1', keep: true, tasks: 'run' }],
        ['wait', { chatId: 'c2', perms: new Map([['p', 1]]), unpersisted: true }],
        ['page', { chatId: 'c3', chrome: { holdsPages: () => true } }],
      ]),
    started: new Map(),
    retire: async () => undefined,
    keepAlive: (tasks: string) => tasks === 'run',
  }).agents();
  assert.deepEqual([side.turn, side.background, side.temporary], [false, true, true]);
  assert.deepEqual([waiting.turn, waiting.background, waiting.temporary], [true, false, true]);
  assert.deepEqual([paged.turn, paged.background, paged.temporary], [false, true, false]);

  // a native server lists its own shells and child sessions, and says its pid itself
  const native = async (list: () => Promise<any>) => {
    const entry = Promise.resolve({ pid: 40, backgroundTasks: list });
    const host = { agents: new Map([['opencode', entry]]), codingAgents: new Map(), chats: new Map() };
    const [found] = await acpProcesses({ host: () => host, harness: 'opencode' }).agents();
    return [found.pids, found.background];
  };
  assert.deepEqual(await native(async () => ({ shells: [{ id: 's' }], agents: [] })), [[40], true]);
  assert.deepEqual(await native(async () => ({ shells: [], agents: [] })), [[40], false]);
  assert.deepEqual(await native(async () => Promise.reject(new Error('gone'))), [[40], true]);
});

test('every harness with a process is listed, and an id that is gone ends nothing', async () => {
  assert.deepEqual(kindsOf(null), ['codex', 'claude']);
  const host = { agents: new Map([['gemini', 1]]), codingAgents: new Map([['chat:opencode', 1]]) };
  assert.deepEqual(kindsOf(host), ['codex', 'claude', 'acp:gemini', 'acp:opencode']);
  let ended = 0;
  const claude = { agents: async () => [{ id: 'claude:k', harness: 'claude', end: () => ended++ }] };
  const all = resourceAgents({
    server: () => null,
    codex: () => null,
    accounts: () => null,
    acpHost: () => null,
    claude,
    background: async () => 0,
  });
  assert.equal((await all.list()).length, 1);
  assert.equal(await all.end('claude:k'), true);
  assert.equal(await all.end('claude:other'), false);
  assert.equal(ended, 1);
});

function ipc(deps: Record<string, unknown>, o: Record<string, unknown>) {
  const handlers = new Map<string, (...a: unknown[]) => any>();
  resources.register({ handle: (c: string, fn: any) => handlers.set(c, fn) }, deps, o);
  return (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args);
}

test('a sample holds agents, terminals and tabs; leftovers are the app folders only', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resources-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'update-download'));
  fs.mkdirSync(path.join(dir, 'logs'));
  fs.writeFileSync(path.join(dir, 'update-download', 'old.zip'), 'x'.repeat(7));
  const wc = (id: number, type: string, pid: number, title = '') => ({
    id,
    isDestroyed: () => false,
    getType: () => type,
    getOSProcessId: () => pid,
    getTitle: () => title,
    getURL: () => 'https://example.test/',
  });
  const pane = wc(3, 'browserView', 99);
  const opened: string[] = [];
  let openError = '';
  const ended: string[] = [];
  const call = ipc(
    {
      app: {
        getPath: (name: string) => (name === 'logs' ? path.join(dir, 'logs') : dir),
        getAppMetrics: () => [{ pid: 40, memory: { workingSetSize: 2 }, cpu: { percentCPUUsage: 3 } }],
      },
      webContents: { getAllWebContents: () => [wc(1, 'window', 1), wc(2, 'webview', 40, 'Docs'), pane] },
      live: { paneViews: { entryOf: (w: unknown) => (w === pane ? {} : null) } },
      shell: { openPath: async (p: string) => (opened.push(p), openError) },
      pressure: { level: () => 'critical' },
    },
    {
      agents: { list: async () => [{ id: 'a', pids: [10], end: () => 0, chats: [] }], end: async (id: string) => id === 'a' },
      sample: async () => ROWS,
      ptys: {
        list: () => [
          { key: 'wc1:term-1', pid: 20, running: true, cwd: '/w/app', command: 'node' },
          { key: 'odd', pid: 0, running: false },
        ],
        terminate: (key: string) => (ended.push(key), true),
      },
    },
  );
  const s = await call('resources:sample');
  assert.equal(s.agents[0].usage.processes, 3);
  assert.equal('end' in s.agents[0], false);
  assert.deepEqual(
    s.terminals.map((x: any) => [x.id, x.usage?.bytes ?? null]),
    [
      ['term-1', 10240],
      ['odd', null],
    ],
  );
  assert.deepEqual(s.tabs, [
    { pageId: 2, title: 'Docs', usage: { bytes: 2048, cpu: 3, processes: 1 } },
    { pageId: 3, title: 'https://example.test/', usage: null },
  ]);
  assert.equal(await call('resources:endAgent', 'a'), true);
  assert.equal(await call('resources:endTerminal', 'wc1:term-1', true), true);
  assert.deepEqual(ended, ['wc1:term-1']);
  assert.deepEqual(await call('resources:leftovers'), { downloads: 7, logs: 0 });
  assert.equal(await call('resources:reveal', 'logs'), true);
  // the download folder is there only while an update downloads: nothing is opened for a folder that is not
  fs.rmSync(path.join(dir, 'update-download'), { recursive: true });
  assert.equal(await call('resources:reveal', 'downloads'), false);
  openError = 'no application to open it';
  await assert.rejects(call('resources:reveal', 'logs'), /no application to open it/);
  openError = '';
  opened.pop();
  // a path the window names is never opened
  assert.equal(await call('resources:reveal', '/etc'), false);
  assert.equal(opened.length, 1);
  const health = await call('resources:health');
  assert.equal(health.memoryCritical, true);
  assert.equal(typeof health.freeDisk, 'number');
  assert.equal(resources.registeredBy, 'routes');
  assert.equal(Object.keys(bridge).length, 6);
});

test('a disk that cannot be read says nothing about the disk', async () => {
  const h = await resources.health({
    app: { getPath: () => '/x' },
    statfs: async () => {
      throw new Error('gone');
    },
    pressure: async () => null,
  });
  assert.deepEqual(h, { freeDisk: null, memoryCritical: false });
});

const posix = { skip: process.platform === 'win32' };
test('a terminal is listed and ends from outside its view, and one that is gone does not', posix, async () => {
  assert.deepEqual(pty.list(), []);
  assert.equal(pty.terminate('nope'), false);
  let exit: (e: { killed: boolean }) => void = () => {};
  const gone = new Promise<{ killed: boolean }>((resolve) => {
    exit = resolve;
  });
  const { pid } = pty.spawn('t1', { command: 'sleep 30', cols: 80, rows: 24 }, { onExit: (e: { killed: boolean }) => exit(e) });
  // which program is in front is still changing this early (the helper that starts it, then the shell)
  assert.deepEqual(
    pty.list().map((p: any) => [p.key, p.pid, !!p.cwd]),
    [['t1', pid, true]],
  );
  assert.equal(pty.terminate('t1'), true);
  // the view hears it as the shell's own exit
  assert.equal((await gone).killed, false);
});

test('the list is one, the largest first, with what cannot be read last', () => {
  const usage = (bytes: number) => ({ bytes, cpu: 3.6, processes: 2 });
  const rows = resourceRows({
    agents: [{ id: 'a', harness: 'claude', chats: [], turn: false, background: false, usage: usage(10) }],
    terminals: [{ key: 'k', id: 'i', running: false, cwd: '/w', command: '', usage: null }],
    tabs: [{ pageId: 1, title: 't', usage: usage(30) }],
  });
  assert.deepEqual(
    rows.map((r) => r.key),
    ['tab:1', 'agent:a', 'terminal:k'],
  );
  assert.equal(totalBytes(rows), 40);
  assert.equal(usageText(usage(2000)), '2 KB · 4% CPU · 2 processes');
  assert.equal(usageText({ bytes: 1, cpu: 0, processes: 1 }), '1 byte · 0% CPU');
  assert.equal(usageText(null), 'Memory not available');
});

test('the pane tab of a page is found by its webContents id', () => {
  const d = new BrowserDuplication({ set: () => {}, get: () => ({ paneTabs: [] }), api: { bindPane: async () => true } } as never);
  d.bind('p1', 7, 'persist:x', null);
  assert.equal(d.paneOf(7), 'p1');
  assert.equal(d.paneOf(8), null);
});

test('without a pressure of its own main reads the shared one', async () => {
  const call = ipc({ app: { getPath: () => os.tmpdir() }, webContents: {}, live: {}, shell: {} }, { agents: {} });
  assert.equal(typeof (await call('resources:health')).memoryCritical, 'boolean');
});

test('a stopped Codex app-server starts again with the next request, as the first of the run', async () => {
  const server = fakeAppServer({ initialize: () => ({ userAgent: 'codex/1.0.0' }) }) as any;
  let firstStarts = 0;
  let stops = 0;
  server.stop = () => {
    stops++;
    server.emit({ kind: 'stopped' });
  };
  const codex = new CodexAdapter({
    server,
    state: new SessionStore(),
    nativeOf: (id: string) => ({ kind: 'codex', id, key: id }),
    chatOf: (id: string) => id,
    prefs: () => ({ model: null, effort: null, permission: 'default', serviceTier: null }),
    emit: () => {},
    onFirstStart: () => firstStarts++,
    probe: null,
  } as never);
  await codex.request('thread/list', {});
  codex.stopServer();
  assert.deepEqual([stops, firstStarts, server.methods().filter((m: string) => m === 'initialize').length], [1, 1, 1]);
  await codex.request('thread/list', {});
  assert.deepEqual([firstStarts, server.methods().filter((m: string) => m === 'initialize').length], [2, 2]);
});

test('Codex End asks first while a side chat with something said lives only in the app-server', async () => {
  let started = 0;
  const server = fakeAppServer({
    initialize: () => ({ userAgent: 'codex/1.0.0' }),
    'thread/start': (params: any) => ({ thread: { id: `t${++started}`, ephemeral: !!params.ephemeral } }),
  }) as any;
  const state = new SessionStore();
  const codex = new CodexAdapter({
    server,
    state,
    nativeOf: (id: string) => ({ kind: 'codex', id, key: id }),
    chatOf: (id: string) => id,
    prefs: () => ({ model: null, effort: null, permission: 'default', serviceTier: null }),
    emit: () => {},
    onFirstStart: () => {},
    probe: null,
  } as never);
  const running = { proc: {}, pids: () => [20], stop: () => {} };
  const temporary = async () => {
    const [agent] = await codexProcesses({ server: () => running, codex: () => codex, background: async () => 0 }).agents();
    return agent.temporary;
  };
  // a saved chat, then a side chat nothing was said in
  await codex.startThread({ cwd: os.tmpdir() });
  state.patch('t1', { permission: 'default' });
  await codex.startThread({ cwd: os.tmpdir(), ephemeral: true });
  assert.equal(await temporary(), false);
  // a send puts the chat into main's session state (codexTurns.cjs)
  state.patch('t2', { permission: 'default' });
  assert.equal(await temporary(), true);
});

test('a terminal names the command running in it, and the sampler has its own clock', async (t) => {
  if (process.platform === 'win32') return t.skip('a POSIX shell runs here');
  const pty = require('../electron/platform/pty.cjs');
  let exit: (e: unknown) => void;
  const gone = new Promise((resolve) => (exit = resolve));
  pty.spawn('busy', { cols: 80, rows: 24 }, { onExit: (e: unknown) => exit(e) });
  const entry = () => pty.list().find((p: any) => p.key === 'busy');
  pty.write('busy', 'sleep 30\r');
  // the shell's own startup runs programs too, so wait for the typed one by name
  await waitFor(() => entry().command === 'sleep', 'the sleep command', { timeoutMs: 60_000 });
  assert.equal(entry().running, true);
  pty.terminate('busy');
  await gone;
  assert.deepEqual(await createSampler({ call: async () => [[1, 0, 1, 10, 0]] })(), [[1, 0, 1, 10, 0]]);
});
