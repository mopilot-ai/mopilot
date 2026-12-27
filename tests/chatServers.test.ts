// The servers a chat started (shared/chatServers.mjs, shared/chatServersRead.mjs): what counts as one, whose it is, how often it is looked for and how it is stopped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChatServers, candidates, chatByFolder, ON_SCREEN_MS, RUNNING_MS, STOP_GRACE_MS } from '../shared/chatServers.mjs';
import { isMcp, parseLsof, parseProcNet, procTable, serverPort, shortName, systemReads } from '../shared/chatServersRead.mjs';

const START = 'Thu Dec 25 10:00:00 2026';
const proc = (pid: number, ppid: number, pgid: number, command: string, start = START) => ({ pid, ppid, pgid, start, command });
const table = (...rows: ReturnType<typeof proc>[]) => new Map(rows.map((r) => [r.pid, r]));

test('core rows, lsof and /proc/net rows are read', () => {
  const table = procTable(
    [
      [10, 1, 10, 'b1'],
      [11, 10, 10, 'b2'],
    ],
    [[10, 1, 'node /a/vite', '/usr/bin/node']],
  );
  assert.deepEqual([...table.values()], [proc(10, 1, 10, 'node /a/vite', 'b1'), proc(11, 10, 10, '', 'b2')]);
  assert.deepEqual(
    [...parseLsof('p10\nn*:5173\nn[::1]:80\np11\nfcwd\nn/work\n')],
    [
      [10, ['*:5173', '[::1]:80']],
      [11, ['/work']],
    ],
  );
  const net = 'sl local rem st\n 0: 0100007F:1435 00000000:0000 0A 0 0 0 0 0 777\n 1: 0100007F:1435 0100007F:0001 01 0 0 0 0 0 778\n';
  assert.deepEqual([...parseProcNet(net)], [['777', 5173]]);
});

test('names, MCP servers and debug ports', () => {
  assert.equal(shortName('node /x/node_modules/.bin/vite --host'), 'vite');
  assert.equal(shortName('python3.12 -m http.server 8000'), 'http.server');
  assert.equal(shortName('node server.mjs'), 'server');
  assert.equal(shortName('python -m'), 'python');
  assert.equal(shortName('node --watch'), 'node');
  assert.equal(shortName('/usr/bin/cargo run'), 'cargo');
  assert.equal(shortName(''), '');
  assert.ok(isMcp('node /x/mcp-server.js'));
  assert.ok(isMcp('npx -y @modelcontextprotocol/server-everything'));
  assert.ok(!isMcp('node /work/mcp/app/vite.js'));
  assert.equal(serverPort([9229, 5173, 24678], 'node vite'), 5173);
  assert.equal(serverPort([4000], 'node --inspect-brk=127.0.0.1:4000 a.js'), 0);
  assert.equal(serverPort([5000, 3000], 'node --inspect=3000 a.js'), 5000);
  assert.equal(serverPort([3000], 'chrome --remote-debugging-port=3000'), 0);
});

test('a server is below a root, in a group of its own, and no MCP server', () => {
  const rows = table(
    proc(1, 0, 1, 'launchd'),
    proc(100, 1, 100, 'claude'),
    proc(101, 100, 100, 'node helper'),
    proc(102, 100, 102, 'zsh -c npm run dev'),
    proc(103, 102, 102, 'node vite'),
    proc(104, 100, 104, 'node mcp-server'),
    proc(105, 104, 104, 'node child'),
    proc(106, 1, 106, 'node orphan'),
    proc(107, 1, 107, 'node unrelated'),
    proc(108, 100, 108, 'MoPilot'),
  );
  const root = {
    pid: 100,
    known: new Map([
      [106, 106],
      [107, 999],
      [555, 555],
    ]),
  };
  assert.deepEqual([...candidates(rows, [root], 108).keys()].sort(), [102, 103, 106]);
  // a root that is gone still owns what was recorded of it
  assert.deepEqual([...candidates(rows, [{ pid: 900, known: new Map([[106, 106]]) }], 1).keys()], [106]);
});

test('a shared agent process is matched by folder, and left out when it could be two chats', () => {
  const chat = (chatId: string, cwd: string | null, running = false) => ({ chatId, cwd, running, onScreen: true });
  const none = () => false;
  assert.equal(chatByFolder('/w/a/x', [chat('a', '/w'), chat('b', '/w/a')], none), 'b');
  assert.equal(chatByFolder('/w', [chat('a', '/w'), chat('b', '/w', true)], none), 'b');
  assert.equal(
    chatByFolder('/w', [chat('a', '/w'), chat('b', '/w')], (id) => id === 'a'),
    'a',
  );
  assert.equal(chatByFolder('/w', [chat('a', '/w'), chat('b', '/w')], none), null);
  assert.equal(chatByFolder('/ww', [chat('a', '/w'), chat('b', null)], none), null);
  assert.equal(chatByFolder('/x', [chat('a', '/')], none), 'a');
});

function world() {
  let time = Date.parse(START) + 5000;
  const rows = table(
    proc(100, 1, 100, 'claude'),
    proc(103, 100, 103, 'node vite'),
    proc(200, 1, 200, 'codex'),
    proc(201, 200, 201, 'node api'),
  );
  const ports = new Map([
    [103, [5173]],
    [201, [3000]],
  ]);
  const changes: string[] = [];
  const kills: [number, string][] = [];
  const timers: [() => Promise<void>, number][] = [];
  const ignored: string[] = [];
  const state = { reads: 0, supported: true, killFails: false, tableFails: false };
  const reads = {
    get supported() {
      return state.supported;
    },
    table: async () => {
      state.reads++;
      if (state.tableFails) throw new Error('slow');
      return new Map(rows);
    },
    ports: async () => new Map(ports),
    folders: async () => new Map([[201, '/w/b']]),
    started: async (pid: number) => (pid === 201 ? null : Date.parse(START)),
  };
  const roots: any[] = [
    { pid: 100, chatId: 'a' },
    { pid: 200, chatId: null },
  ];
  const watched = [
    { chatId: 'a', running: false, onScreen: true },
    { chatId: 'b', running: true, onScreen: false },
  ];
  const tracker = createChatServers({
    reads,
    roots: () => roots,
    chats: () => watched,
    folderOf: (id) => (id === 'b' ? '/w/b' : null),
    onChange: (id) => changes.push(id),
    kill: (pid, sig) => {
      if (state.killFails) throw new Error('ESRCH');
      kills.push([pid, sig]);
    },
    self: 9,
    now: () => time,
    setTimer: (fn, ms) => timers.push([fn as () => Promise<void>, ms]),
    ignored: (what) => ignored.push(what),
  });
  const pass = (ms: number) => (time += ms);
  return { tracker, rows, ports, roots, watched, changes, kills, timers, ignored, state, pass };
}

test('finds each chat its own servers, follows their ports, and drops the ones that are gone', async () => {
  const w = world();
  await Promise.all([w.tracker.look(), w.tracker.look()]);
  assert.equal(w.state.reads, 1);
  assert.deepEqual(
    w.tracker.list('a').map((s) => [s.name, s.port, s.terminal]),
    [['vite', 5173, false]],
  );
  assert.deepEqual(
    w.tracker.list('b').map((s) => [s.name, s.port]),
    [['api', 3000]],
  );
  w.ports.set(103, [5174]);
  w.ports.delete(201);
  await w.tracker.look();
  assert.equal(w.tracker.list('a')[0].port, 5174);
  assert.deepEqual(w.tracker.list('b'), []);
  // the pid belongs to another process now
  w.rows.set(103, proc(103, 1, 103, 'other', 'Thu Dec 25 11:00:00 2026'));
  w.ports.clear();
  await w.tracker.look();
  assert.deepEqual(w.tracker.list('a'), []);
});

test('a socket the child only inherited from MoPilot or the agent is not its server', async () => {
  const w = world();
  w.ports.set(9, [1000]);
  w.rows.set(9, proc(9, 1, 9, 'MoPilot'));
  w.ports.set(100, [1001]);
  w.ports.set(103, [1000, 1001, 5173]);
  await w.tracker.look();
  assert.equal(w.tracker.list('a')[0].port, 5173);
});

test('a terminal gives the chat of the command typed before it, and none is nobody’s', async () => {
  const w = world();
  w.roots.splice(0, 2, { pid: 100, chatAt: () => 't' }, { pid: 200, chatAt: () => null });
  await w.tracker.look();
  assert.equal(w.tracker.list('t')[0].terminal, true);
  assert.equal(w.changes.length, 1);
});

test('looks every 5s for a chat on screen, 15s for one that only runs, and not at all with nothing started', async () => {
  const w = world();
  await w.tracker.tick();
  await w.tracker.tick();
  assert.equal(w.state.reads, 1);
  w.pass(ON_SCREEN_MS);
  await w.tracker.tick();
  assert.equal(w.state.reads, 2);
  w.watched.shift();
  w.pass(ON_SCREEN_MS);
  await w.tracker.tick();
  assert.equal(w.state.reads, 2);
  w.pass(RUNNING_MS);
  await w.tracker.tick();
  assert.equal(w.state.reads, 3);
  const empty = world();
  empty.roots.length = 0;
  await empty.tracker.tick();
  await empty.tracker.look();
  assert.equal(empty.state.reads, 0);
});

test('a failed or unsupported read keeps what it had', async () => {
  const w = world();
  await w.tracker.look();
  w.state.tableFails = true;
  await w.tracker.look();
  assert.equal(w.tracker.list('a').length, 1);
  assert.equal(w.ignored.length, 1);
  w.state.tableFails = false;
  w.rows.clear();
  await w.tracker.look();
  assert.equal(w.tracker.list('a').length, 1);
  w.state.supported = false;
  const reads = w.state.reads;
  await w.tracker.look();
  assert.equal(w.state.reads, reads);
});

test('Stop asks the group to end, kills what is left after 5s, and only its own chat’s', async () => {
  const w = world();
  await w.tracker.look();
  const [{ id }] = w.tracker.list('a');
  assert.equal(await w.tracker.stop('b', id), false);
  assert.equal(await w.tracker.stop('a', 'scan:none'), false);
  assert.equal(await w.tracker.stop('a', id), true);
  assert.equal(await w.tracker.stop('a', id), true);
  assert.equal(w.tracker.list('a')[0].stopping, true);
  assert.deepEqual(w.kills, [[-103, 'SIGTERM']]);
  assert.equal(w.timers[0][1], STOP_GRACE_MS);
  await w.timers[0][0]();
  assert.deepEqual(w.kills.at(-1), [-103, 'SIGKILL']);
  assert.equal(w.tracker.list('a')[0].stopping, false);
  // one that ends at once gets no SIGKILL; a signal that finds nothing is noted
  w.state.killFails = true;
  await w.tracker.stop('a', id);
  w.rows.delete(103);
  await w.timers[1][0]();
  assert.equal(w.kills.length, 2);
  assert.deepEqual(w.tracker.list('a'), []);
  assert.ok(w.ignored.includes('stop a server a chat started'));
});

test('Stop refuses a reused pid, and a failed read afterwards frees the row', async () => {
  const w = world();
  await w.tracker.look();
  const [{ id }] = w.tracker.list('a');
  const was = w.rows.get(103)!;
  w.rows.set(103, { ...was, start: 'later' });
  assert.equal(await w.tracker.stop('a', id), false);
  w.rows.set(103, { ...was, pgid: 7 });
  assert.equal(await w.tracker.stop('a', id), false);
  w.rows.set(103, was);
  w.rows.set(9, proc(9, 1, 103, 'MoPilot'));
  assert.equal(await w.tracker.stop('a', id), false);
  w.rows.delete(9);
  await w.tracker.stop('a', id);
  w.state.tableFails = true;
  await w.timers[0][0]();
  assert.ok(w.ignored.includes('see whether a stopped server ended'));
  assert.equal(w.tracker.list('a')[0].stopping, false);
});

test('the reads ask lsof on a Mac and /proc on Linux; Windows is left out', async () => {
  const calls: string[][] = [];
  const files = {
    readFile: async (f: string) => {
      if (f.endsWith('6')) throw Object.assign(new Error('no v6'), { code: 'ENOENT' });
      return ' 0: 00000000:0BB8 00000000:0000 0A 0 0 0 0 0 55\n';
    },
    readdir: async (d: string) => {
      if (d.includes('/2/')) throw Object.assign(new Error('gone'), { code: 'ENOENT' });
      return ['1', '2', '3'];
    },
    readlink: async (f: string) => {
      if (f === '/proc/1/cwd') return '/w';
      if (f.endsWith('/cwd')) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      if (f.endsWith('/1')) return 'socket:[55]';
      if (f.endsWith('/2')) return 'pipe:[1]';
      return 'socket:[99]';
    },
  };
  const core = { identities: async () => [[1, 0, 1, 'b']], commands: async () => [[1, 0, 'a', '']], started: async () => 5 };
  const run = async (file: string, args: string[]) => {
    calls.push([file, ...args]);
    return args.includes('cwd') ? 'p1\nn/w\n' : 'p1\nn*:3000\n';
  };
  const mac = systemReads({ platform: 'darwin', ...core, run, files });
  assert.equal((await mac.table()).size, 1);
  assert.deepEqual([...(await mac.ports([1]))], [[1, [3000]]]);
  assert.deepEqual([...(await mac.folders([1]))], [[1, '/w']]);
  assert.equal(calls[0][0], '/usr/sbin/lsof');
  assert.equal(await mac.started(1), 5);
  const linux = systemReads({ platform: 'linux', ...core, run, files });
  assert.deepEqual([...(await linux.ports([1, 2]))], [[1, [3000]]]);
  assert.deepEqual([...(await linux.folders([1, 3]))], [[1, '/w']]);
  assert.equal(linux.supported, true);
  assert.equal(systemReads({ platform: 'win32', ...core, run, files }).supported, false);
  const broken = systemReads({
    platform: 'linux',
    ...core,
    run,
    files: { ...files, readFile: async () => Promise.reject(Object.assign(new Error('io'), { code: 'EIO' })) },
  });
  await assert.rejects(broken.ports([1]), /io/);
});

test('an address with no port in it is no port', async () => {
  const reads = systemReads({
    platform: 'darwin',
    identities: async () => [],
    commands: async () => [],
    started: async () => null,
    run: async () => 'p1\nnpipe\n',
    files: {} as any,
  });
  assert.deepEqual([...(await reads.ports([1]))], [[1, []]]);
});

test("a shared agent's server whose folder cannot be read is nobody's", async () => {
  const table = new Map([10, 11].map((pid) => [pid, proc(pid, pid === 11 ? 10 : 1, pid, 'node api')]));
  const tracker = createChatServers({
    reads: {
      supported: true,
      table: async () => table,
      ports: async () => new Map([[11, [3000]]]),
      folders: async () => new Map(),
      started: async () => null,
    },
    roots: () => [{ pid: 10 }],
    chats: () => [{ chatId: 'a', running: true, onScreen: true }],
  });
  await tracker.look();
  assert.deepEqual(tracker.list('a'), []);
});
