// The Mac's side of the servers a chat started (electron/app/chatServersWiring.cjs) and the Host's (host/src/methods/chatServers.mjs): whose each process is, which chats are looked at, and a printed address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { waitFor } from './support/waitFor.ts';
import hostMethods, { ASKED_MS } from '../host/src/methods/chatServers.mjs';
import methodFile from '../shared/host/methods/chatServers.mjs';
import { chatServerParsers, readChatServers } from '../shared/host/chatServers.mjs';

const require = createRequire(import.meta.url);
const { createChatServersWiring } = require('../electron/app/chatServersWiring.cjs');
const { runBounded, localReads } = require('../electron/platform/chatServersRun.cjs');
const { TerminalTabs, agentTabOf, agentTyped } = require('../electron/capabilities/tools/terminalTools.cjs');
const { watchTree, watchedRoots } = require('../electron/platform/processTree.cjs');

const START = 'Thu Dec 25 10:00:00 2026';
const rows = (...list: [number, number, number][]) =>
  new Map(list.map(([pid, ppid, pgid]) => [pid, { pid, ppid, pgid, start: START, command: `node s${pid}` }]));

function reads(table: ReturnType<typeof rows>, folders = new Map<number, string>()) {
  return {
    supported: true,
    started: async () => Date.parse(START) as number | null,
    table: async () => table,
    ports: async (pids: number[]) => new Map(pids.map((p) => [p, [p + 1000]])),
    folders: async () => folders,
  };
}
const settle = () => new Promise((r) => setImmediate(r));

test('each process tree and terminal gives its chat its servers; a printed address looks at once', async () => {
  new TerminalTabs().opened('agentchat', 7, 'tab', '/w');
  assert.equal(agentTabOf('wc7:tab').chatId, 'agentchat');
  agentTyped('wc7:other');
  assert.equal(agentTabOf('wc7:other'), null);
  const table = rows(
    [10, 1, 10],
    [11, 10, 11],
    [20, 1, 20],
    [21, 20, 21],
    [30, 1, 30],
    [31, 30, 31],
    [40, 1, 40],
    [41, 40, 41],
    [50, 1, 50],
    [51, 50, 51],
    [60, 1, 60],
    [61, 60, 61],
  );
  let observers: any;
  const ticks: (() => void)[] = [];
  const broadcasts: any[] = [];
  const probes: number[] = [];
  let listening = false;
  const live: any = {
    controller: { chatOf: (k: string) => k.replace('seg-', '') },
    sessions: { all: () => ['run', 'idle', 'shared'], get: (id: string) => ({ turn: id === 'idle' ? 'idle' : 'running' }) },
    devPreviews: {
      projectOf: async (id: string) => {
        if (id === 'run') throw new Error('gone');
        return '/w';
      },
    },
  };
  const enters = [{ at: Date.parse(START), chatId: 'typed' }];
  const tracker = createChatServersWiring({
    live,
    broadcastAll: (...a: unknown[]) => broadcasts.push(a),
    viewedBy: new Map([[3, { visible: ['shown'], primary: 'shown', focused: null }]]),
    reads: reads(table, new Map([[61, '/w']])),
    roots: () => [
      { root: 10, owner: 'seg-run', known: new Map() },
      { root: 60, known: new Map() },
      { root: 20, known: new Map() },
    ],
    pty: {
      list: () => [
        { key: 'wc1:term', pid: 20, enters },
        { key: 'wc7:tab', pid: 30, enters: [] },
        { key: 'terminal-chat:seg-cli', pid: 40, enters: [] },
        { key: 'wc1:quiet', pid: 50, enters: [] },
      ],
      observe: (o: any) => (observers = o),
    },
    probe: async (port: number) => (probes.push(port), listening),
    every: (fn: () => void) => ticks.push(fn),
    wait: async () => void (listening = true),
  });
  assert.equal(observers.shownChat(3), 'shown');
  assert.equal(observers.shownChat(4), null);
  observers.output('Local: http://localhost:5173/\n');
  observers.output('Local: http://localhost:5173/\n');
  observers.output('no address here\n');
  await waitFor(() => tracker.list('typed').length, 'the look a printed address asks for');
  assert.deepEqual(probes, [5173, 5173]);
  const of = (id: string) => tracker.list(id).map((s: any) => [s.pid, s.terminal]);
  assert.deepEqual(of('run'), [[11, false]]);
  assert.deepEqual(of('typed'), [[21, true]]);
  assert.deepEqual(of('agentchat'), [[31, false]]);
  assert.deepEqual(of('cli'), [[41, false]]);
  assert.deepEqual(of('shared'), [[61, false]]);
  assert.ok(broadcasts.some((b) => b[0] === 'previews:changed' && b[1].chatId === 'run'));
  ticks[0]();
  await settle();
});

test('with nothing wired yet there are no chats, and a look that throws is noted', async () => {
  const ticks: (() => void)[] = [];
  let observers: any;
  const tracker = createChatServersWiring({
    live: {},
    broadcastAll: () => {},
    reads: reads(rows([11, 10, 11])),
    roots: () => [{ root: 10, owner: 'a', known: new Map() }],
    pty: { list: () => [], observe: (o: any) => (observers = o) },
    probe: async () => {
      throw new Error('probe');
    },
    every: (fn: () => void) => ticks.push(fn),
  });
  await tracker.look();
  assert.equal(tracker.list('a').length, 1);
  assert.equal(observers.shownChat(1), null);
  // a terminal module that tells nothing (a test's stand-in) is left alone
  createChatServersWiring({ live: {}, broadcastAll: () => {}, reads: reads(rows()), roots: () => [], pty: {}, every: () => 0 });
  observers.output('http://localhost:4000/');
  ticks[0]();
  await settle();
});

test('a program is given its time, an empty answer from lsof is no failure, and the local reads are real', async () => {
  const exec = (error: any, stdout: string) => (_f: string, _a: string[], _o: object, done: any) => done(error, stdout);
  assert.equal(await runBounded('lsof', [], exec(null, 'x')), 'x');
  assert.equal(await runBounded('lsof', [], exec({ code: 1 }, '')), '');
  await assert.rejects(runBounded('lsof', [], exec(new Error('killed'), '')), /killed/);
  assert.equal(typeof localReads().table, 'function');
  if (process.platform !== 'win32') {
    const local = localReads();
    assert.ok((await local.table()).has(process.pid));
    assert.ok(((await local.started(process.pid)) ?? 0) > 0);
  }
});

test('the watched roots are the ones recorded now', () => {
  const watch = watchTree(999999);
  assert.equal(watchedRoots().includes(watch), process.platform !== 'win32');
  watch.stop();
});

test('the Host lists a chat’s servers for who may see it, and stops them', async () => {
  const host = new EventEmitter();
  const ticks: (() => void)[] = [];
  let now = Date.parse(START);
  const table = rows([10, 1, 10], [11, 10, 11], [20, 1, 20], [21, 20, 21]);
  const { handlers } = hostMethods(
    { runtime: { host, controller: { chatOf: (k: string) => k } }, chatVisible: (who: any) => (who?.blind ? () => false : undefined) },
    {
      reads: reads(table, new Map([[21, '/w']])),
      roots: () => [
        { root: 10, owner: 'a', known: new Map() },
        { root: 20, known: new Map() },
      ],
      now: () => now,
      every: (fn) => ticks.push(fn),
    },
  );
  host.emit('sending', { key: 'b', cwd: '/w' });
  host.emit('sending', { key: 'c' });
  host.emit('event', { kind: 'turnStart', key: 'b' });
  host.emit('event', { kind: 'other', key: 'b' });
  const list = handlers['host.chatServers'];
  const stop = handlers['host.chatServerStop'];
  assert.deepEqual(await list({ chatId: 'a' }, 'desktop', {}), {
    servers: [{ id: `scan:11:${START}`, name: 's11', port: 1011, stopping: false }],
  });
  assert.equal((await list({ chatId: 'b' }, 'desktop', {})).servers[0].port, 1021);
  assert.deepEqual(await list({ chatId: 'a' }, 'phone', { blind: true }), { servers: [] });
  assert.deepEqual(await stop({ chatId: 'a', id: 'scan:x' }, 'desktop', {}), { stopped: false });
  assert.deepEqual(await stop({ chatId: 'a', id: 'scan:x' }, 'desktop', { blind: true }), { stopped: false });
  host.emit('event', { kind: 'turnEnd', key: 'b' });
  now += ASKED_MS + 1;
  ticks[0]();
  await settle();
  // with no runtime there is nothing to listen to and nothing to tick
  const bare = hostMethods({}, { reads: reads(rows()), roots: () => [], every: () => assert.fail('no tick') });
  assert.deepEqual(await bare.handlers['host.chatServers']({ chatId: 'a' }, 'desktop', undefined), { servers: [] });
});

test('the wire methods are paired, need the feature, and take only a chat and a server', () => {
  const bad = (m: string) => new Error(m);
  const made = methodFile({ bad });
  assert.deepEqual(made.features, ['chatServers']);
  assert.equal(made.methods['host.chatServers'].access, 'paired');
  const parse = chatServerParsers(bad);
  assert.deepEqual(parse['host.chatServers']({ chatId: 'a', extra: 1 }), { chatId: 'a' });
  assert.deepEqual(parse['host.chatServerStop']({ chatId: 'a', id: 's' }), { chatId: 'a', id: 's' });
  for (const chatId of [undefined, '', 'x'.repeat(201)]) assert.throws(() => parse['host.chatServers']({ chatId }), /chat is missing/);
  assert.deepEqual(readChatServers(null), []);
  assert.deepEqual(
    readChatServers({ servers: [null, { id: 's', name: 'n', port: 0 }, { id: 's', name: 'n', port: 2, stopping: true, x: 1 }] }),
    [{ id: 's', name: 'n', url: 'http://localhost:2', port: 2, status: 'ready', live: true, stopping: true }],
  );
  assert.equal(readChatServers({ servers: [{ id: 's', name: 'n', port: 2 }] })[0].stopping, undefined);
});

test('the defaults: real timers, a real signal, chats with nothing to say and a shell that typed nothing yet', async () => {
  const table = rows([10, 1, 10], [11, 10, 11], [20, 1, 20], [21, 20, 21]);
  let observers: any;
  // the default waits and ticks are real ones
  const tracker = createChatServersWiring({
    live: {},
    broadcastAll: () => {},
    viewedBy: new Map([
      [1, {}],
      [2, { primary: 'p' }],
    ]),
    reads: reads(table),
    roots: () => [{ root: 10, owner: 'a', known: new Map() }],
    pty: { list: () => [], observe: (o: any) => (observers = o) },
    probe: async () => false,
  });
  assert.equal(observers.shownChat(1), null);
  assert.equal(observers.shownChat(2), 'p');
  observers.output('http://localhost:4321/');
  await tracker.tick();
  // the Host with its own clock and timer, and no chat controller to name a chat
  const host = new EventEmitter();
  const made = hostMethods({ runtime: { host } }, { reads: reads(table), roots: () => [{ root: 20, owner: 'h', known: new Map() }] });
  assert.equal((await made.handlers['host.chatServers']({ chatId: 'h' }, 'desktop', undefined)).servers[0].port, 1021);
});

test('a finder with its own defaults signals the group and looks again after the grace', async (t) => {
  const { createChatServers } = await import('../shared/chatServers.mjs');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sent: unknown[][] = [];
  t.mock.method(process, 'kill', (...a: unknown[]) => (sent.push(a), true));
  const table = rows([10, 1, 10], [11, 10, 11]);
  const tracker = createChatServers({
    reads: reads(table),
    roots: () => [{ pid: 10, chatId: 'a' }, { pid: 20 }],
    chats: () => [{ chatId: 'a', running: true, onScreen: true }],
  });
  await tracker.look();
  await tracker.stop('a', tracker.list('a')[0].id);
  table.delete(11);
  t.mock.timers.tick(5000);
  await settle();
  assert.deepEqual(sent, [[-11, 'SIGTERM']]);
  assert.deepEqual(tracker.list('a'), []);
});

test('a server from a shared agent with no folder rule, and a process that says nothing of its folder, are left out', async () => {
  const { createChatServers } = await import('../shared/chatServers.mjs');
  const table = rows([10, 1, 10], [11, 10, 11], [30, 1, 30], [31, 30, 31]);
  const tracker = createChatServers({
    reads: reads(table, new Map([[11, '/w']])),
    roots: () => [{ pid: 10 }, { pid: 30, chatAt: () => null }],
    chats: () => [{ chatId: 'a', running: true, onScreen: true }],
  });
  await tracker.look();
  assert.deepEqual(tracker.list('a'), []);
});

test('an address nothing ever listens on is given up; an unreadable start and a signal to a group gone are taken in stride', async () => {
  let observers: any;
  let probes = 0;
  createChatServersWiring({
    live: { devPreviews: { projectOf: async () => null }, sessions: { all: () => [], get: () => ({}) } },
    broadcastAll: () => {},
    viewedBy: new Map([[1, { visible: ['a'] }]]),
    reads: reads(rows()),
    roots: () => [],
    pty: { list: () => [], observe: (o: any) => (observers = o) },
    probe: async () => (probes++, false),
    wait: async () => {},
    every: () => 0,
  });
  observers.output('http://localhost:4999/');
  await waitFor(() => probes === 60, 'every try');
  await settle();
  assert.equal(probes, 60);
  // a shared agent's server with a folder, for a chat whose folder cannot be named
  const shared = createChatServersWiring({
    live: { devPreviews: { projectOf: async () => undefined } },
    broadcastAll: () => {},
    viewedBy: new Map([[1, { visible: ['a'] }]]),
    reads: reads(rows([10, 1, 10], [11, 10, 11]), new Map([[11, '/w']])),
    roots: () => [{ root: 10, known: new Map() }],
    pty: {},
    every: () => 0,
  });
  await shared.look();
  const { createChatServers } = await import('../shared/chatServers.mjs');
  const table = rows([10, 1, 10], [11, 10, 11]);
  const tracker = createChatServers({
    reads: { ...reads(table), started: async () => null },
    roots: () => [{ pid: 10, chatAt: (ms: number) => (ms === 2000 ? 'a' : null) }],
    chats: () => [],
    kill: () => {
      throw new Error('ESRCH');
    },
    setTimer: () => 0,
  });
  await tracker.look();
  assert.equal(await tracker.stop('a', tracker.list('a')[0].id), true);
});

test("the windows' types of these calls load on their own", async () => {
  await import('../src/lib/native/previews.ts');
  await import('../src/lib/native/host.ts');
});
