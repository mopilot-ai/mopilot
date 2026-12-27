// Defects a review found in "the servers this chat started": one socket held by several processes, printed addresses, lsof's locale, paths with spaces, a slow machine, a person typing in an agent's tab.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { waitFor } from './support/waitFor.ts';
import { createChatServers, holders } from '../shared/chatServers.mjs';
import { isMcp, shortName, words } from '../shared/chatServersRead.mjs';
import { installNative } from '../src/lib/native.ts';
import { fakeNative } from './support/ports/native.ts';

const require = createRequire(import.meta.url);
const { createChatServersWiring } = require('../electron/app/chatServersWiring.cjs');
const { runBounded, localReads } = require('../electron/platform/chatServersRun.cjs');
const { TerminalTabs, agentTyped } = require('../electron/capabilities/tools/terminalTools.cjs');

const START = 'Thu Dec 25 10:00:00 2026';
const proc = (pid: number, ppid: number, pgid: number, command: string) => ({ pid, ppid, pgid, start: START, command });
const table = (...rows: ReturnType<typeof proc>[]) => new Map(rows.map((r) => [r.pid, r]));
const settle = () => new Promise((r) => setImmediate(r));

test('processes that share a listening socket are one row, the one above the others', async () => {
  const rows = table(proc(10, 1, 10, 'agent'), proc(12, 10, 12, 'uvicorn app:app'), proc(11, 12, 12, 'spawn_main'));
  assert.deepEqual(
    [
      ...holders(
        rows,
        new Map([
          [11, 8000],
          [12, 8000],
        ]),
      ),
    ],
    [12],
  );
  // workers whose master does not listen: the first; another group on the same port is another server
  const workers = table(proc(21, 5, 20, 'w'), proc(22, 5, 20, 'w'), proc(30, 1, 30, 'other'));
  assert.deepEqual(
    [
      ...holders(
        workers,
        new Map([
          [22, 80],
          [21, 80],
          [30, 80],
        ]),
      ),
    ].sort(),
    [21, 30],
  );
  // a parent chain that loops (a reused pid) ends
  assert.deepEqual(
    [
      ...holders(
        table(proc(41, 42, 40, 'a'), proc(42, 41, 40, 'b'), proc(43, 41, 40, 'c')),
        new Map([
          [41, 1],
          [43, 1],
        ]),
      ),
    ],
    [41],
  );

  const ports = new Map([[11, [8000]]]);
  const timers: (() => Promise<void>)[] = [];
  const tracker = createChatServers({
    reads: {
      supported: true,
      table: async () => new Map(rows),
      ports: async () => new Map(ports),
      folders: async () => new Map(),
      started: async () => 0,
    },
    roots: () => [{ pid: 10, chatId: 'a' }],
    chats: () => [],
    kill: () => {},
    setTimer: (fn) => timers.push(fn as () => Promise<void>),
  });
  const shown = () => tracker.list('a').map((s) => [s.pid, s.stopping]);
  await tracker.look();
  assert.deepEqual(shown(), [[11, false]]);
  assert.equal(tracker.listed(8000), true);
  assert.equal(tracker.listed(8001), false);
  ports.set(12, [8000]);
  await tracker.look();
  assert.deepEqual(shown(), [[12, false]]);
  // the parent ends first: what still holds the socket says it is stopping too, until the grace is over
  assert.equal(await tracker.stop('a', tracker.list('a')[0].id), true);
  rows.delete(12);
  rows.set(11, proc(11, 10, 12, 'spawn_main'));
  ports.delete(12);
  await tracker.look();
  assert.deepEqual(shown(), [[11, true]]);
  await timers[0]();
  assert.deepEqual(shown(), [[11, false]]);
});

test('a server that logs its address is looked for once, and an address that is nobody’s waits a minute', async () => {
  let observers: any;
  let looks = 0;
  let time = 0;
  let probes = 0;
  const tracker = createChatServersWiring({
    live: {},
    broadcastAll: () => {},
    reads: {
      supported: true,
      table: async () => (looks++, table(proc(10, 1, 10, 'agent'), proc(11, 10, 11, 'vite'))),
      ports: async () => new Map([[11, [5173]]]),
      folders: async () => new Map(),
      started: async () => 0,
    },
    roots: () => [{ root: 10, owner: 'a', known: new Map() }],
    pty: { list: () => [], observe: (o: any) => (observers = o) },
    probe: async () => (probes++, true),
    every: () => 0,
    now: () => time,
  });
  const print = async (port: number) => {
    observers.output(`GET http://localhost:${port}/api\n`);
    for (let i = 0; i < 5; i++) await settle();
  };
  await print(5173);
  await waitFor(() => tracker.listed(5173), 'the row');
  await print(5173);
  assert.deepEqual([probes, looks], [1, 1]);
  await print(3999);
  await print(3999);
  assert.deepEqual([probes, looks], [2, 2]);
  time += 60_000;
  await print(3999);
  assert.deepEqual([probes, looks], [3, 3]);
});

test('a look asked for while one runs is followed by one more, not two', async () => {
  let reads = 0;
  let release = () => {};
  const tracker = createChatServers({
    reads: {
      supported: true,
      table: async () => {
        if (!reads++) await new Promise<void>((r) => (release = r));
        return new Map();
      },
      ports: async () => new Map(),
      folders: async () => new Map(),
      started: async () => 0,
    },
    roots: () => [{ pid: 10, chatId: 'a' }],
    chats: () => [],
  });
  const first = tracker.look();
  await settle();
  const after = Promise.all([tracker.lookAfresh(), tracker.lookAfresh()]);
  release();
  await Promise.all([first, after]);
  assert.equal(reads, 2);
});

test('a path with spaces is one word, so the name is right and a folder called mcp hides nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'servers-'));
  const file = (rel: string) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, '');
    return full;
  };
  const { isFile } = localReads();
  assert.equal(isFile(path.join(dir, 'gone')), false);
  assert.equal(isFile(dir), false);
  const vite = file('My Projects/app/node_modules/.bin/vite');
  const app = file('my mcp tools/app/server.js');
  assert.equal(shortName(`node ${vite} --port 3000`, isFile), 'vite');
  assert.equal(shortName(`node ${app}`, isFile), 'server');
  assert.equal(isMcp(`node ${app}`, isFile), false);
  assert.equal(isMcp(`node ${file('my tools/files-mcp.js')}`, isFile), true);
  assert.deepEqual(words(`node  /gone/a b`, isFile), ['node', '/gone/a', 'b']);
  assert.deepEqual(
    words(`${dir}/My Projects serve`, () => false),
    [`${dir}/My`, 'Projects', 'serve'],
  );
  assert.equal(shortName(`node ${vite}`), 'My');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('lsof is asked in UTF-8', async () => {
  let env: any;
  await runBounded('lsof', [], (_f: string, _a: string[], o: any, done: any) => ((env = o.env), done(null, '')));
  assert.equal(env.LC_ALL, 'en_US.UTF-8');
});

test('for real: a server below a shared agent is found by its folder with a Chinese name and a space', {
  skip: !['darwin', 'linux'].includes(process.platform),
}, async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'servers-')));
  const folder = path.join(dir, '\u9879\u76ee a');
  fs.mkdirSync(folder);
  const script = path.join(folder, 'web server.js');
  fs.writeFileSync(
    script,
    "require('node:net').createServer().listen(0, '127.0.0.1', () => process.send?.(0));setInterval(() => {}, 1000);",
  );
  // the agent: a process of its own whose command runs in a group of its own
  const agent = spawn(
    process.execPath,
    [
      '-e',
      `const c=require('node:child_process').spawn(process.execPath,[${JSON.stringify(script)}],{detached:true,stdio:['ignore','ignore','ignore','ipc']});c.on('message',()=>process.stdout.write(String(c.pid)));setInterval(()=>{},1000)`,
    ],
    { cwd: folder, stdio: ['ignore', 'pipe', 'ignore'] },
  );
  let server = 0;
  t.after(() => {
    if (server) process.kill(server, 'SIGKILL');
    agent.kill('SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  server = Number(await new Promise((r) => agent.stdout!.once('data', r)));
  const tracker = createChatServers({
    reads: localReads(),
    roots: () => [{ pid: agent.pid! }],
    chats: () => [{ chatId: 'codex', cwd: folder, running: true, onScreen: true }],
  });
  await tracker.look();
  assert.deepEqual(
    tracker.list('codex').map((s) => [s.pid, s.name]),
    [[server, 'web server']],
  );
});

test('a slow machine is asked once at a time, and its answer reaches whoever asked meanwhile', async () => {
  const waiting: ((v: unknown) => void)[] = [];
  let stopped = 0;
  installNative(
    fakeNative({
      host: {
        chatServers: () => new Promise((r) => waiting.push(r)),
        stopChatServer: async () => void stopped++,
      },
    }),
  );
  const { serverSource } = await import('../src/components/panels/serverSource.ts');
  const source = serverSource('ssh:box', 'c');
  const first = source.list();
  assert.equal(source.list(), first);
  assert.equal(waiting.length, 1);
  await source.stop('s');
  const after = source.list();
  assert.equal(waiting.length, 2);
  waiting[0]([]);
  await first;
  // the older answer ending does not let a third call overlap the newer one
  assert.equal(source.list(), after);
  waiting[1](['row']);
  assert.deepEqual(await after, ['row']);
  source.list();
  assert.equal(waiting.length, 3);
  assert.equal(stopped, 1);
});

test("a command a person types in the agent's tab is theirs: it asks before Stop, under the chat they typed from", async () => {
  new TerminalTabs().opened('agentchat', 8, 'tab', '/w');
  const at = Date.parse(START);
  agentTyped('wc8:tab', at - 10_000);
  agentTyped('wc8:none', at);
  const enters: { at: number; chatId: string }[] = [];
  const started = new Map([
    [11, at - 9000],
    [12, at],
    [13, at + 30_000],
    [14, at - 15_000],
  ]);
  const rows = table(proc(10, 1, 10, 'zsh'), proc(11, 10, 11, 'a'), proc(12, 10, 12, 'b'), proc(13, 10, 13, 'c'), proc(14, 10, 14, 'd'));
  const tracker = createChatServersWiring({
    live: {},
    broadcastAll: () => {},
    reads: {
      supported: true,
      table: async () => rows,
      ports: async () =>
        new Map([
          [11, [1]],
          [12, [2]],
          [13, [3]],
          [14, [4]],
        ]),
      folders: async () => new Map(),
      started: async (pid: number) => started.get(pid),
    },
    roots: () => [],
    pty: { list: () => [{ key: 'wc8:tab', pid: 10, enters }] },
    every: () => 0,
  });
  enters.push({ at: at - 20_000, chatId: 'early' }, { at: at - 1000, chatId: 'typed' });
  // the agent types again after the person
  agentTyped('wc8:tab', at + 20_000);
  await tracker.look();
  const of = (id: string) =>
    tracker
      .list(id)
      .map((s: any) => [s.pid, s.terminal])
      .sort();
  assert.deepEqual(of('agentchat'), [
    [11, false],
    [13, false],
  ]);
  assert.deepEqual(of('typed'), [[12, true]]);
  assert.deepEqual(of('early'), [[14, true]]);
});
