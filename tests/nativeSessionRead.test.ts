// Reading a native session from its machine (electron/host/nativeSessionRead.cjs, #5576 Phase 4): pages oldest first; a Claude Code session followed from its `end` (a turn going on under the same id), a Codex thread read again from the place that gave its last page with its turns replaced by turnId; a Host without `nativeRead` is never asked; one connection per machine, closed when idle; bounded pages per read, items and held sessions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useFakeClock } from './support/ports/clock.ts';
import { waitFor } from './support/waitFor.ts';

const require = createRequire(import.meta.url);
const { createNativeReader, PAGES_PER_READ, MAX_ITEMS, MAX_HELD, IDLE_MS, CALL_MS } = require('../electron/host/nativeSessionRead.cjs');
const { recentIgnored, clearIgnored } = require('../electron/ignored.cjs');

const HELLO = (features = ['nativeList', 'nativeEvents', 'nativeRead']) => ({
  protocol: { minor: 1, floor: 1 },
  features,
  capabilities: {},
  moved: [],
});
const tick = () => new Promise((r) => setImmediate(r));
const user = (turnId: string, text = turnId) => ({ t: 'user', turnId, text });
const reply = (turnId: string, text: string) => ({ t: 'assistant', turnId, text });
const CLAUDE = 'native:claude:s1';
const CODEX = 'native:codex:th1';

function rig(answer: (params: any, n: number) => any, o: { features?: string[]; failOpen?: boolean } = {}) {
  const asked: any[] = [];
  const opened: string[] = [];
  const closed: string[] = [];
  const built: any[][] = [];
  let n = 0;
  const reader = createNativeReader({
    session: async (id: string) => {
      opened.push(id);
      if (o.failOpen) throw new Error('no route');
      return {
        close: () => closed.push(id),
        call: async (method: string, params: any) => {
          if (method === 'host.hello') return HELLO(o.features);
          asked.push(params);
          return answer(params, n++);
        },
      };
    },
    turns: (items: any[]) => (built.push(items.map((i) => `${i.turnId}:${i.text}`)), items.map((i) => `${i.turnId}:${i.text}`)),
  });
  return { reader, asked, opened, closed, built };
}

test('a Claude Code session: pages to its end, then only what was written since, a turn going on under its id', async (t) => {
  useFakeClock(t, 0);
  const step = { t: 'event', family: 'acp', event: { kind: 'update', turnId: 't1', update: { sessionUpdate: 'tool_call' } }, text: 'step' };
  const pages: Record<string, any> = {
    '': { items: [user('t1'), step, reply('t1', 'a'), { t: 'event' }], next: 'p1' },
    p1: { items: [user('t2')], end: 'e1' },
    e1: { items: [reply('t2', 'b')], end: 'e2' },
    e2: { end: 'e2' },
  };
  const r = rig((p) => pages[p.cursor ?? '']);
  assert.deepEqual(
    (await r.reader.read('m', CLAUDE)).turns,
    ['t1:t1', 'undefined:step', 't1:a', 't2:t2'],
    'an item with no turn is left out',
  );
  assert.deepEqual(
    r.asked.map((p) => p.cursor),
    [undefined, 'p1'],
  );
  assert.equal(r.asked[0].limit, 200);
  assert.deepEqual((await r.reader.read('m', CLAUDE)).turns, ['t1:t1', 'undefined:step', 't1:a', 't2:t2', 't2:b'], 'from its end');
  const before = r.built.length;
  assert.deepEqual((await r.reader.read('m', CLAUDE)).turns.length, 5);
  assert.equal(r.built.length, before, 'nothing new: the turns are not made again');
  assert.deepEqual(r.opened, ['m'], 'one connection serves the reads');
});

test('a Codex thread: read again from the place that gave its last page, its turns replaced by turnId', async (t) => {
  useFakeClock(t, 0);
  let tail = [user('t2'), reply('t2', 'working')];
  const r = rig((p) => (p.cursor ? { items: tail } : { items: [user('t1'), reply('t1', 'done')], next: 'c1' }));
  assert.deepEqual((await r.reader.read('m', CODEX)).turns, ['t1:t1', 't1:done', 't2:t2', 't2:working']);
  tail = [user('t2'), reply('t2', 'finished'), user('t3')];
  assert.deepEqual((await r.reader.read('m', CODEX)).turns, ['t1:t1', 't1:done', 't2:t2', 't2:finished', 't3:t3']);
  assert.deepEqual(
    r.asked.map((p) => p.cursor),
    [undefined, 'c1', 'c1'],
  );
  const before = r.built.length;
  await r.reader.read('m', CODEX);
  assert.equal(r.built.length, before, 'the same turns again: nothing is made again');
});

test('a thread of one page is read again from its start', async (t) => {
  useFakeClock(t, 0);
  let items = [user('t1')];
  const r = rig(() => ({ items }));
  await r.reader.read('m', CODEX);
  items = [user('t1'), reply('t1', 'x')];
  assert.deepEqual((await r.reader.read('m', CODEX)).turns, ['t1:t1', 't1:x']);
  assert.deepEqual(
    r.asked.map((p) => p.cursor),
    [undefined, undefined],
  );
});

test('a read goes through a bounded number of pages and says there is more; items past the cap drop the oldest whole turns', async (t) => {
  useFakeClock(t, 0);
  const r = rig((p) => {
    const at = Number(p.cursor ?? 0);
    return { items: [user(`t${at}`), ...Array.from({ length: 300 }, (_, i) => reply(`t${at}`, `r${i}`))], next: String(at + 1) };
  });
  const first = await r.reader.read('m', CLAUDE);
  assert.equal(r.asked.length, PAGES_PER_READ);
  assert.equal(first.more, true);
  assert.equal(first.older, false);
  const second = await r.reader.read('m', CLAUDE);
  assert.equal(second.older, true);
  assert.ok(second.turns.length <= MAX_ITEMS);
  assert.match(second.turns[0], /^t(\d+):t\1$/, 'the oldest turns went whole: the first held starts with its prompt');
});

test('refusals: no nativeRead, an id that is no native row, a cursor the Host does not take, a page that does not move', async (t) => {
  useFakeClock(t, 0);
  const old = rig(() => ({ items: [] }), { features: ['nativeList'] });
  await assert.rejects(old.reader.read('m', CLAUDE), { code: 'feature_missing' });
  assert.deepEqual(old.asked, [], 'never asked');
  assert.deepEqual(old.closed, ['m']);

  const r = rig(() => ({ items: [] }));
  await assert.rejects(r.reader.read('m', 'claude:own'), { code: 'chat_unknown' });
  await assert.rejects(r.reader.read('', CLAUDE), { code: 'chat_unknown' });
  assert.deepEqual(r.opened, []);

  let refuse = false;
  const cursors = rig((p) => {
    if (refuse) throw Object.assign(new Error('bad'), { code: 'bad_cursor' });
    return p.cursor ? { items: [], end: 'e1' } : { items: [user('t1')], end: 'e1' };
  });
  await cursors.reader.read('m', CLAUDE);
  refuse = true;
  await assert.rejects(cursors.reader.read('m', CLAUDE), { code: 'bad_cursor' });
  refuse = false;
  await cursors.reader.read('m', CLAUDE);
  assert.equal(cursors.asked.at(-1).cursor, undefined, 'the session starts over');

  const stuck = rig(() => ({ items: [user('t1')], next: 'same' }));
  await assert.rejects(stuck.reader.read('m', CLAUDE), { code: 'bad_answer' });
});

test('a connection that fails or a Host that does not answer is opened again; one with no read for a while closes', async (t) => {
  const clock = useFakeClock(t, 0);
  clearIgnored();
  const down = rig(() => ({ items: [] }), { failOpen: true });
  await assert.rejects(down.reader.read('m', CLAUDE), /no route/);
  await assert.rejects(down.reader.read('m', CLAUDE), /no route/);
  assert.equal(down.opened.length, 2);

  let hang = true;
  const slow = rig(() => (hang ? new Promise(() => undefined) : { items: [], end: 'e' }));
  const waiting = slow.reader.read('m', CLAUDE);
  await waitFor(() => slow.asked.length === 1, 'the read to be asked');
  clock.advance(CALL_MS);
  await assert.rejects(waiting, { code: 'host_unreachable' });
  hang = false;
  await slow.reader.read('m', CLAUDE);
  assert.equal(slow.opened.length, 2, 'the connection that did not answer was let go');
  await tick();
  assert.deepEqual(slow.closed, ['m']);
  clock.advance(IDLE_MS);
  await tick();
  assert.deepEqual(slow.closed, ['m', 'm'], 'idle: closed');
  slow.reader.dispose();
  assert.deepEqual(recentIgnored(), []);
});

test('a refusal the Host words keeps the connection; at most a few sessions are held', async (t) => {
  useFakeClock(t, 0);
  const r = rig((p) => {
    if (p.chatId === 'native:claude:gone') throw Object.assign(new Error('gone'), { code: 'native_gone' });
    return { items: [user(p.chatId)], end: 'e' };
  });
  await assert.rejects(r.reader.read('m', 'native:claude:gone'), { code: 'native_gone' });
  for (let i = 0; i <= MAX_HELD; i++) await r.reader.read('m', `native:claude:s${i}`);
  assert.equal(r.opened.length, 1);
  const asked = r.asked.length;
  await r.reader.read('m', 'native:claude:s0');
  assert.equal(r.asked.at(-1).cursor, undefined, 'the oldest held session was let go: read from its start');
  await r.reader.read('m', `native:claude:s${MAX_HELD}`);
  assert.equal(r.asked.at(-1).cursor, 'e', 'a held one goes on');
  assert.equal(r.asked.length, asked + 2);
  r.reader.dispose();
  await tick();
  assert.deepEqual(r.closed, ['m']);
});

test('a Codex tail that grew past a page: the held tail is rebuilt from the fresh pages, each turn once and in order', async (t) => {
  useFakeClock(t, 0);
  const pages: Record<string, any> = {
    '': { items: [user('t4'), reply('t4', 'done')], next: 'c' },
    c: { items: [user('t5'), reply('t5', 'done'), user('t6'), reply('t6', 'step 1')] },
  };
  const r = rig((p) => pages[p.cursor ?? '']);
  assert.deepEqual((await r.reader.read('m', CODEX)).turns, ['t4:t4', 't4:done', 't5:t5', 't5:done', 't6:t6', 't6:step 1']);
  // t6 grew past the Host's page: the place `c` now gives t5 alone, and t6 comes on a page after it
  pages.c = { items: [user('t5'), reply('t5', 'done')], next: 'c2' };
  pages.c2 = { items: [user('t6'), reply('t6', 'step 1'), reply('t6', 'step 2')] };
  assert.deepEqual((await r.reader.read('m', CODEX)).turns, ['t4:t4', 't4:done', 't5:t5', 't5:done', 't6:t6', 't6:step 1', 't6:step 2']);
  // a later page that gives a turn again (the Host's pages moved) keeps it once, where it now stands
  pages.c2 = { items: [user('t6'), reply('t6', 'step 3')], next: 'c3' };
  pages.c3 = { items: [user('t5'), reply('t5', 'edited'), user('t7')] };
  assert.deepEqual((await r.reader.read('m', CODEX)).turns, ['t4:t4', 't4:done', 't6:t6', 't6:step 3', 't5:t5', 't5:edited', 't7:t7']);
  // plain growth goes on from the place that gave the last page
  pages.c3 = { items: [user('t5'), reply('t5', 'edited'), user('t7'), reply('t7', 'ok')] };
  assert.deepEqual((await r.reader.read('m', CODEX)).turns.slice(-2), ['t7:t7', 't7:ok']);
  assert.deepEqual(
    r.asked.map((p) => p.cursor),
    [undefined, 'c', 'c', 'c2', 'c2', 'c3', 'c3'],
  );
});

test('a Codex page that gives an older held turn again moves it to where it now stands; an empty page at that place is nothing new', async (t) => {
  useFakeClock(t, 0);
  const pages: Record<string, any> = { '': { items: [user('t1')], next: 'c' }, c: { items: [user('t2')] } };
  const r = rig((p) => pages[p.cursor ?? '']);
  await r.reader.read('m', CODEX);
  pages.c = { items: [reply('t1', 'late'), user('t2')] };
  assert.deepEqual((await r.reader.read('m', CODEX)).turns, ['t1:late', 't2:t2']);
  const before = r.built.length;
  pages.c = { items: [] };
  assert.deepEqual((await r.reader.read('m', CODEX)).turns, ['t1:late', 't2:t2'], 'an empty page with no next: the held tail stays');
  assert.equal(r.built.length, before, 'nothing new: the turns are not made again');
  pages.c = { items: [reply('t2', 'more')] };
  assert.deepEqual((await r.reader.read('m', CODEX)).turns, ['t2:more'], 'the place is still the one it held: rebuilt from what it gives');
  assert.deepEqual(
    r.asked.map((p) => p.cursor),
    [undefined, 'c', 'c', 'c', 'c'],
  );
});

test('a Codex thread past the item cap keeps its place: the next read rebuilds only the page it read again', async (t) => {
  useFakeClock(t, 0);
  const big = (turn: string, n: number) => [user(turn), ...Array.from({ length: n }, (_, i) => reply(turn, `r${i}`))];
  const pages: Record<string, any> = { '': { items: big('t0', MAX_ITEMS), next: 'c' }, c: { items: big('t1', 10) } };
  const r = rig((p) => pages[p.cursor ?? '']);
  const first = await r.reader.read('m', CODEX);
  assert.equal(first.older, true);
  assert.deepEqual(first.turns.length, 11, 't0 went whole');
  pages.c = { items: big('t1', 11) };
  assert.deepEqual((await r.reader.read('m', CODEX)).turns.at(-1), 't1:r10');
  assert.equal((await r.reader.read('m', CODEX)).turns.length, 12);
});

test('a read that takes longer than the idle time keeps its connection; it closes only once no read has come for a while', async (t) => {
  const clock = useFakeClock(t, 0);
  let answer: (v: any) => void = () => undefined;
  const r = rig(() => new Promise((res) => (answer = res)));
  const reading = r.reader.read('m', CLAUDE);
  await waitFor(() => r.asked.length === 1, 'the first page');
  clock.advance(IDLE_MS - 1);
  answer({ items: [user('t1')], next: 'p1' });
  await waitFor(() => r.asked.length === 2, 'the second page');
  clock.advance(IDLE_MS - 1);
  await tick();
  assert.deepEqual(r.closed, [], 'not closed under a read');
  answer({ items: [reply('t1', 'a')], end: 'e' });
  assert.deepEqual((await reading).turns, ['t1:t1', 't1:a']);
  clock.advance(IDLE_MS - 1);
  await tick();
  assert.deepEqual(r.closed, []);
  clock.advance(1);
  await tick();
  assert.deepEqual(r.closed, ['m'], 'idle after the read: closed');
});

test("a connection that failed to open leaves no timer that later drops the machine's newer connection", async (t) => {
  const clock = useFakeClock(t, 0);
  clearIgnored();
  let opens = 0;
  const closed: number[] = [];
  let answer: (v: any) => void = () => undefined;
  const reader = createNativeReader({
    session: async () => {
      const n = ++opens;
      if (n === 1) throw new Error('no route');
      return {
        close: () => closed.push(n),
        call: async (method: string) => (method === 'host.hello' ? HELLO() : new Promise((res) => (answer = res))),
      };
    },
    turns: (items: any[]) => items.map((i) => `${i.turnId}:${i.text}`),
  });
  await assert.rejects(reader.read('m', CLAUDE), /no route/);
  clock.advance(IDLE_MS / 2);
  const reading = reader.read('m', CLAUDE);
  await waitFor(() => opens === 2, 'the second connection');
  await tick();
  clock.advance(IDLE_MS / 2);
  await tick();
  assert.deepEqual(closed, [], 'the failed connection’s timer did not close the newer one');
  answer({ items: [user('t1')], end: 'e' });
  assert.deepEqual((await reading).turns, ['t1:t1']);
  reader.dispose();
  await tick();
  assert.deepEqual(closed, [2]);
  assert.deepEqual(recentIgnored(), []);
});

test('a Codex place the Host no longer takes (a compacted thread) is read again from its start in the same read, once', async (t) => {
  useFakeClock(t, 0);
  let refuse = (_p: any) => false;
  const pages: Record<string, any> = { '': { items: [user('t1')], next: 'c' }, c: { items: [user('t2')] } };
  const r = rig((p) => {
    if (refuse(p)) throw Object.assign(new Error('bad'), { code: 'bad_cursor' });
    return pages[p.cursor ?? ''];
  });
  await r.reader.read('m', CODEX);
  // compacted: `c` is gone and the thread now starts with a summary turn
  refuse = (p) => p.cursor === 'c';
  pages[''] = { items: [user('s0', 'summary')], next: 'd' };
  pages.d = { items: [user('t2'), reply('t2', 'ok')] };
  assert.deepEqual((await r.reader.read('m', CODEX)).turns, ['s0:summary', 't2:t2', 't2:ok']);
  assert.deepEqual(
    r.asked.map((p) => p.cursor),
    [undefined, 'c', 'c', undefined, 'd'],
  );
  // a start the Host refuses too is said, without a second try
  refuse = () => true;
  await assert.rejects(r.reader.read('m', CODEX), { code: 'bad_cursor' });
  assert.deepEqual(
    r.asked.slice(5).map((p) => p.cursor),
    ['d', undefined],
    'the held place, then the start once',
  );
});

test('a connection held from before the machine restarted is opened again within the read, once, so the Host answers it', async (t) => {
  useFakeClock(t, 0);
  const opened: number[] = [];
  let restarted = false;
  const reader = createNativeReader({
    session: async () => {
      const n = opened.length + 1;
      opened.push(n);
      return {
        close: () => undefined,
        call: async (method: string) => {
          if (method === 'host.hello') return HELLO();
          // the first connection dies with the machine: what it is asked now fails with no code
          if (n === 1 && restarted) throw new Error('The connection to the machine is closed.');
          if (!restarted) return { items: [user('t1')], end: 'e1' };
          throw Object.assign(new Error('This session is no longer on the machine.'), { code: 'native_gone' });
        },
      };
    },
    turns: (items: any[]) => items,
  });
  await reader.read('m', CLAUDE);
  restarted = true;
  await assert.rejects(reader.read('m', CLAUDE), { code: 'native_gone' }, "the Host's own answer, not the dead connection's");
  assert.deepEqual(opened, [1, 2]);
  // a fresh connection that fails with no code is not opened again within the read
  const fresh: number[] = [];
  const once = createNativeReader({
    session: async () => {
      fresh.push(1);
      return {
        close: () => undefined,
        call: async (method: string) => {
          if (method === 'host.hello') return HELLO();
          throw new Error('The machine closed the connection.');
        },
      };
    },
    turns: (items: any[]) => items,
  });
  await assert.rejects(once.read('m', CLAUDE), /closed the connection/);
  assert.equal(fresh.length, 1);
  reader.dispose();
  once.dispose();
});

test('a read the reader is let go under ends there: no connection is opened again after dispose', async (t) => {
  useFakeClock(t, 0);
  const opened: number[] = [];
  let fail: ((e: Error) => void) | undefined;
  let hang = false;
  const reader = createNativeReader({
    session: async () => {
      opened.push(opened.length + 1);
      return {
        close: () => fail?.(new Error('The connection to the machine is closed.')),
        call: async (method: string) => {
          if (method === 'host.hello') return HELLO();
          if (!hang) return { items: [user('t1')], end: 'e1' };
          return new Promise((_, reject) => {
            fail = reject;
          });
        },
      };
    },
    turns: (items: any[]) => items,
  });
  await reader.read('m', CLAUDE);
  hang = true;
  const pending = reader.read('m', CLAUDE);
  await new Promise((r) => setImmediate(r));
  reader.dispose();
  await assert.rejects(pending, /is closed/);
  assert.deepEqual(opened, [1], 'the disposed reader opens nothing');
});
