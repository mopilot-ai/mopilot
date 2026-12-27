// An idle chat left on screen (shared/chatServers.mjs): the process table is read less often while nothing changes, and every 5 s again as soon as something may.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { waitFor } from './support/waitFor.ts';
import { createChatServers, ON_SCREEN_MS, QUIET_LOOKS, QUIET_MS } from '../shared/chatServers.mjs';

const proc = (pid: number, ppid: number, pgid: number, command: string) => ({ pid, ppid, pgid, start: 's', command });

function world(onChange: () => void = () => {}) {
  const w = {
    clock: 0,
    tables: 0,
    rows: [proc(100, 1, 100, 'claude')],
    watched: [{ chatId: 'a', onScreen: true, running: false }],
    port: 0,
    tracker: null as unknown as ReturnType<typeof createChatServers>,
    /** The one-second ticks of `seconds`, and the table reads they made. */
    async run(seconds: number) {
      const before = w.tables;
      const end = w.clock + seconds * 1000;
      while (w.clock < end) {
        w.clock += 1000;
        await w.tracker.tick();
      }
      return w.tables - before;
    },
  };
  w.tracker = createChatServers({
    now: () => w.clock,
    roots: () => [{ pid: 100, chatId: 'a' }],
    chats: () => w.watched.map((c) => ({ ...c })),
    reads: {
      supported: true,
      isFile: () => false,
      table: async () => (w.tables++, new Map(w.rows.map((r) => [r.pid, r]))),
      ports: async () => new Map(w.port ? [[102, [w.port]]] : []),
      folders: async () => new Map(),
      started: async () => 0,
    } as never,
    setTimer: () => 0,
    onChange,
    kill: () => undefined,
  });
  return w;
}
const fast = 60_000 / ON_SCREEN_MS;
const slow = 60_000 / QUIET_MS;

test('an hour of an idle chat on screen', async () => {
  const w = world();
  const reads = await w.run(3600);
  console.log(`# process table reads in an hour for one idle chat: ${reads}`);
  assert.ok(reads <= QUIET_LOOKS + 3600_000 / QUIET_MS, String(reads));
});

test('a running chat, a printed address, an asked list, a stop and a newly shown chat are looked at every 5 s again', async () => {
  const w = world();
  await w.run(120);
  assert.equal(await w.run(60), slow);
  w.watched[0].running = true;
  assert.equal(await w.run(60), fast);
  w.watched[0].running = false;
  await w.run(120);
  w.tracker.list('a');
  assert.equal(await w.run(QUIET_LOOKS * 5), QUIET_LOOKS);
  await w.run(120);
  await w.tracker.lookAfresh();
  assert.equal(await w.run(10), 2);
  await w.run(120);
  w.watched = [{ chatId: 'b', onScreen: true, running: false }];
  await w.run(1);
  assert.equal(await w.run(10), 2);
  await w.run(120);
  // back on screen after another: short again
  w.watched = [{ chatId: 'a', onScreen: true, running: false }];
  assert.equal(await w.run(10), 2);
  // one that only runs keeps its own wait
  w.watched = [{ chatId: 'a', onScreen: false, running: true }];
  assert.equal(await w.run(60), 4);
});

test('a server that appears, moves or ends keeps the short wait, and stopping one asks for it', async () => {
  let heard = 0;
  const w2 = world(() => heard++);
  /** Ticks until a change is told: the look that found it has just run. */
  const found = async () => {
    const before = heard;
    await waitFor(() => heard > before, 'a change told', { step: () => w2.run(1) });
    assert.equal(await w2.run(10), 2, 'looked at closely');
  };
  await w2.run(120);
  w2.rows.push(proc(102, 100, 102, 'node vite'));
  w2.port = 5173;
  await found();
  await w2.run(120);
  w2.port = 5174;
  await found();
  await w2.run(120);
  assert.equal(await w2.tracker.stop('a', 'scan:102:s'), true);
  assert.ok((await w2.run(10)) >= 2);
  await w2.run(120);
  w2.rows.pop();
  await found();
});

test('a server started again in a terminal prints the address its row has: the look is every 5 s again', async () => {
  const { createChatServersWiring } = createRequire(import.meta.url)('../electron/app/chatServersWiring.cjs');
  let clock = 0;
  let tables = 0;
  let observer: { output(data: string): void };
  let tick = () => {};
  const table = new Map([proc(100, 1, 100, 'claude'), proc(102, 100, 102, 'node vite')].map((r) => [r.pid, r]));
  const tracker = createChatServersWiring({
    live: {},
    broadcastAll: () => {},
    viewedBy: new Map([[1, { visible: ['a'], primary: 'a', focused: null }]]),
    now: () => clock,
    roots: () => [{ root: 100, owner: 'a', known: new Map() }],
    reads: {
      supported: true,
      table: async () => (tables++, table),
      ports: async () => new Map([[102, [5173]]]),
      folders: async () => new Map(),
      started: async () => 0,
    },
    pty: { list: () => [], observe: (o: { output(data: string): void }) => (observer = o) },
    every: (fn: () => void) => (tick = fn),
  });
  const run = async (seconds: number) => {
    const before = tables;
    for (let i = 0; i < seconds; i++) {
      clock += 1000;
      tick();
      await new Promise((r) => setImmediate(r));
    }
    return tables - before;
  };
  await tracker.look();
  await run(120);
  assert.equal(await run(60), slow);
  observer!.output('Local: http://localhost:5173/');
  assert.equal(await run(10), 2);
});

test('a clock set back does not hold the looks off until it has caught up', async () => {
  const w = world();
  w.clock = 100_000_000;
  await w.run(10);
  w.clock = 0;
  assert.ok((await w.run(10)) >= 1);
});
