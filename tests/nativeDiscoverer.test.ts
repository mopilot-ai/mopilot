// The native-session discoverer (#5576, Phase 4, slice 2) over a fake adapter: scans on demand, bounded, applied whole or as a partial scan, with what it could not do told to the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNativeDiscoverer, TITLE_BATCH, FRESH_MS } from '../host/src/native/discoverer.mjs';
import { createNativeIndex } from '../host/src/nativeIndex.mjs';
import { chatScopeOf } from '../host/src/chatScope.mjs';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// ---- the discoverer, with a fake capability ----

const fakeCap = (over: Record<string, any> = {}) => {
  const calls = { list: [] as any[], titles: [] as string[][], live: 0 };
  const cap = {
    family: 'claude' as const,
    sessions: [] as any[],
    truncated: false,
    found: new Map<string, any>(),
    liveMap: new Map<string, any>(),
    async list(o: any) {
      calls.list.push(o);
      return { sessions: cap.sessions, truncated: cap.truncated };
    },
    async titles(ids: string[]) {
      calls.titles.push(ids);
      return new Map(ids.map((i) => [i, cap.found.get(i) ?? {}]));
    },
    async live() {
      calls.live++;
      return cap.liveMap;
    },
    ...over,
  };
  return { cap, calls };
};
const row = (n: number, updatedAt = n * 10, over: object = {}) => ({ id: id(n), createdAt: 1, updatedAt, size: 1, ...over });
const scope = chatScopeOf(undefined)({ principal: () => ({ kind: 'desktop', fingerprint: 'f' }) });
const listedIn = (index: any) => index.page({ limit: 100 }, scope).chats;

test('a scan fills the index with titles and live state, keeps what it found while a session is unchanged, and forgets what left the machine', async () => {
  const { cap, calls } = fakeCap();
  cap.sessions = [row(1), row(2)];
  cap.found.set(id(1), { title: 'one', folder: '/w/a' });
  cap.liveMap.set(id(2), { app: 'terminal', busy: true });
  const index = createNativeIndex({});
  const d = createNativeDiscoverer({ cap, index });
  assert.equal(await d.scan(), true);
  assert.deepEqual(
    listedIn(index).map((c: any) => [c.title, c.state, c.app ?? null, c.folder ?? null]),
    [
      ['Session 000000', 'running', 'terminal', null],
      ['one', 'idle', null, '/w/a'],
    ],
  );
  await d.scan();
  assert.equal(calls.titles.length, 1, 'a session whose last write did not change is not read again');
  cap.sessions = [row(1, 99), row(3)];
  cap.liveMap.clear();
  await d.scan();
  assert.deepEqual(calls.titles.at(-1)!.sort(), [id(1), id(3)], 'a changed session and a new one are');
  assert.deepEqual(
    listedIn(index).map((c: any) => c.chatId.slice(-3)),
    ['001', '003'],
    'the session that left is gone',
  );
  cap.sessions = [];
  await d.scan();
  assert.equal(listedIn(index).length, 0);
});

test('every session that may be shown is titled in one scan, newest first, in batches; one that cannot be inside the shared folders is never read', async () => {
  const { cap, calls } = fakeCap();
  cap.sessions = [
    ...Array.from({ length: TITLE_BATCH + 5 }, (_, i) => row(1000 - i, 1000 - i)),
    row(1, 1, { mayBeIn: false }),
    row(2, 2, { mayBeIn: true, dir: '/shared' }),
  ];
  const d = createNativeDiscoverer({ cap, index: createNativeIndex({}) });
  await d.scan();
  assert.deepEqual(
    calls.titles.map((t) => t.length),
    [TITLE_BATCH, 6],
  );
  assert.ok(!calls.titles.flat().includes(id(1)), 'a session that cannot be inside is not read');
  await d.scan();
  assert.equal(calls.titles.length, 2, 'then nothing is stale');
  // the budget bounds the reading: what it did not reach waits for the next scan
  const { cap: slow, calls: slowCalls } = fakeCap();
  slow.sessions = Array.from({ length: TITLE_BATCH * 3 }, (_, i) => row(i + 1));
  let clock = 0;
  const bounded = createNativeDiscoverer({ cap: slow, index: createNativeIndex({}), budgetMs: 10, now: () => (clock += 6) });
  await bounded.scan();
  assert.ok(slowCalls.titles.length < 3);
});

test('a scan that fails is not applied and is said once; a failing title read keeps the list and is tried again; what runs unreadable makes every row unknown', async () => {
  const said: string[] = [];
  let fail = true;
  const { cap } = fakeCap({
    async list() {
      if (fail) throw new Error('disk gone');
      return { sessions: [row(1)], truncated: false };
    },
  });
  const index = createNativeIndex({});
  index.upsert({ family: 'claude', id: id(1), title: 'kept', createdAt: 1, updatedAt: 1 });
  const d = createNativeDiscoverer({ cap, index, report: (m) => void said.push(m) });
  assert.equal(await d.scan(), false);
  assert.equal(await d.scan(), false);
  assert.equal(said.length, 1, 'the same failure is reported once');
  assert.match(said[0]!, /could not be scanned: disk gone/);
  assert.equal(listedIn(index).length, 1, 'the rows stay as they were');
  fail = false;
  let titlesWork = false;
  cap.titles = async (ids: string[]) =>
    titlesWork ? new Map(ids.map((i) => [i, { title: 'now known' }])) : Promise.reject(new Error('sdk missing'));
  cap.live = async () => Promise.reject('registry unreadable');
  assert.equal(await d.scan(), true);
  assert.equal(said.length, 2, 'a failure after a good scan is said again');
  assert.deepEqual(
    listedIn(index).map((c: any) => c.state),
    ['unknown'],
    'what runs is not known: not idle',
  );
  titlesWork = true;
  await d.scan();
  assert.equal(listedIn(index)[0].title, 'now known', 'the title that failed is tried again');
  const { cap: odd } = fakeCap({ list: async () => Promise.reject('plain string') });
  assert.equal(await createNativeDiscoverer({ cap: odd, index: createNativeIndex({}) }).scan(), false, 'no reporter, no problem');
});

test('a call of the adapter that hangs is given up on and not started again beside itself; each kind of call is judged on its own', async () => {
  const said: string[] = [];
  const never = () => new Promise<never>(() => {});
  const make = (over: Record<string, any>) => {
    const { cap, calls } = fakeCap({
      list: async () => ({ sessions: [row(1)], truncated: false }),
      titles: async (ids: string[]) => new Map(ids.map((i) => [i, { title: 't', folder: '/w' }])),
      live: async () => new Map(),
      ...over,
    });
    const index = createNativeIndex({});
    return {
      cap,
      calls,
      index,
      d: createNativeDiscoverer({
        cap,
        index,
        stepMs: 20,
        report: (m) => void said.push(m),
        ...(over.inRoots ? { inRoots: over.inRoots } : {}),
      }),
    };
  };
  // listing that hangs: the scan ends, and the next scan does not start another listing (a dead mount would collect them)
  let lists = 0;
  const a = make({ list: () => (lists++, never()) });
  assert.equal(await a.d.scan(), false);
  assert.match(said.at(-1)!, /listing sessions took too long/);
  assert.equal(await a.d.scan(), false);
  assert.equal(lists, 1, 'the second scan did not call the adapter again');
  assert.match(said.join('\n'), /listing sessions took too long/);
  // what runs that hangs: the list is not lost, rows are unknown; and it is not asked again while it hangs
  let lives = 0;
  const b = make({ live: () => (lives++, never()) });
  assert.equal(await b.d.scan(), true);
  assert.deepEqual(
    listedIn(b.index).map((c: any) => c.state),
    ['unknown'],
  );
  await b.d.scan();
  assert.equal(lives, 1);
  // titles that hang: the scan ends with what it has, and the session is read again later
  let titled = 0;
  const c = make({ titles: () => (titled++, never()) });
  assert.equal(await c.d.scan(), true);
  assert.match(said.at(-1)!, /reading titles took too long/);
  assert.equal(titled, 1);
  // a folder that cannot be placed in time is not listed
  const d = make({ inRoots: () => never() });
  await d.d.scan();
  assert.equal(d.index.size, 0);
  // a call that comes back late frees its kind for the next scan
  let release: (v: any) => void = () => {};
  let slowCalls = 0;
  const e = make({ list: () => (slowCalls++, new Promise((r) => (release = r))) });
  assert.equal(await e.d.scan(), false);
  release({ sessions: [row(1)], truncated: false });
  await new Promise((r) => setImmediate(r));
  assert.equal(await e.d.scan(), false, 'the call that came back late did not apply its answer');
  assert.equal(slowCalls, 2);
});

test('a list waits only a few seconds for a scan: the rows it has are served and the scan finishes behind it', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const { cap } = fakeCap({
    async list() {
      await gate;
      return { sessions: [row(1)], truncated: false };
    },
  });
  const index = createNativeIndex({});
  const d = createNativeDiscoverer({ cap, index, waitMs: 20 });
  assert.equal(await d.demand(), false, 'the list is served before the scan is done');
  assert.equal(index.size, 0);
  release();
  assert.equal(await d.scan(), true);
  assert.equal(index.size, 1, 'the scan finished behind it');
});

test('a scan that runs past its deadline applies what it has as a partial scan and removes nothing it did not judge', async () => {
  const { cap } = fakeCap();
  cap.sessions = [row(3), row(2), row(1)];
  for (const n of [1, 2, 3]) cap.found.set(id(n), { title: `t${n}`, folder: `/share/${n}` });
  const index = createNativeIndex({});
  index.upsert({ family: 'claude', id: id(1), title: 'listed before', createdAt: 1, updatedAt: 1, folder: '/share/1' });
  let clock = 0;
  const judged: string[] = [];
  const d = createNativeDiscoverer({
    cap,
    index,
    deadlineMs: 50,
    now: () => clock,
    inRoots: async (f) => (judged.push(f), (clock += 100), true), // judging one folder takes the whole deadline
  });
  assert.equal(await d.scan(), true);
  assert.equal(judged.length, 1, 'the rest was not judged');
  assert.ok(index.has(`native:claude:${id(1)}`), 'a row the scan did not reach is not removed');
});

test('what a scan could not do goes with the list: a family that could not be read with the adapter’s own cause and fix, sessions that could not be placed with how many', async () => {
  const said: string[] = [];
  let failing = true;
  let fail: unknown = Object.assign(new Error('not running'), { reason: 'not_started', words: 'Start a chat on this machine.' });
  const { cap } = fakeCap();
  cap.sessions = [row(1), row(2), row(3)];
  cap.list = async () => {
    if (failing) throw fail;
    return { sessions: cap.sessions, truncated: false };
  };
  cap.found.set(id(1), { title: 'in', folder: '/share/a' });
  cap.found.set(id(2), { format: 'unknown' });
  const d = createNativeDiscoverer({ cap, index: createNativeIndex({}), report: (m) => void said.push(m), inRoots: async () => true });
  assert.equal(await d.scan(), false);
  assert.deepEqual(d.notes(), [{ family: 'claude', reason: 'not_started', words: 'Start a chat on this machine.' }]);
  fail = new Error('boom');
  await d.scan();
  assert.deepEqual(d.notes(), [{ family: 'claude', reason: 'failed', words: 'Claude Code sessions on this machine could not be read.' }]);
  fail = undefined;
  await d.scan();
  assert.equal(d.notes()[0]!.reason, 'failed', 'a failure that says nothing is still one');
  failing = false;
  assert.equal(await d.scan(), true);
  assert.deepEqual(
    d.notes().map((n) => [n.reason, n.words]),
    [['no_folder', '2 Claude Code sessions have no known folder, so they are not listed.']],
  );
  assert.equal(said.filter((m) => /no known folder/.test(m)).length, 1, 'said to the Host’s log once');
  await d.scan();
  assert.equal(said.filter((m) => /no known folder/.test(m)).length, 1);
  cap.found.set(id(2), { title: 'two', folder: '/share/b' });
  cap.sessions = [row(1), row(2, 21)];
  await d.scan();
  assert.deepEqual(d.notes(), [], 'nothing left unplaced, nothing to say');
  const one = fakeCap();
  one.cap.sessions = [row(5)];
  const single = createNativeDiscoverer({ cap: one.cap, index: createNativeIndex({}), inRoots: async () => true });
  await single.scan();
  assert.equal(single.notes()[0]!.words, '1 Claude Code session has no known folder, so it is not listed.');
  const brokenCodex = createNativeDiscoverer({
    cap: { ...one.cap, family: 'codex' as const, list: async () => Promise.reject(new Error('x')) },
    index: createNativeIndex({}),
  });
  await brokenCodex.scan();
  assert.equal(brokenCodex.notes()[0]!.words, 'Codex sessions on this machine could not be read.');
  const codex = createNativeDiscoverer({
    cap: { ...one.cap, family: 'codex' as const },
    index: createNativeIndex({}),
    inRoots: async () => true,
  });
  await codex.scan();
  assert.match(codex.notes()[0]!.words, /^1 Codex session has/);
});

test('a scan cut short by its budget adds and updates but never removes: what it did not reach is not gone', async () => {
  const { cap } = fakeCap();
  cap.sessions = [row(1), row(2), row(3)];
  const index = createNativeIndex({});
  const d = createNativeDiscoverer({ cap, index });
  await d.scan();
  cap.sessions = [row(3, 300)];
  cap.truncated = true;
  await d.scan();
  assert.equal(listedIn(index).length, 3, 'the list does not flap');
  assert.equal(listedIn(index)[0].updatedAt, 300);
  cap.truncated = false;
  await d.scan();
  assert.equal(listedIn(index).length, 1, 'a scan that reached everything removes what is gone');
});

test('a Host that shares only some folders lists only the sessions it can place there; with the folders told to the adapter and unknown formats, unread and unplaced sessions are hidden', async () => {
  const { cap, calls } = fakeCap();
  cap.sessions = [row(1), row(2), row(3), row(4), row(5)];
  cap.found.set(id(1), { title: 'in', folder: '/share/a' });
  cap.found.set(id(2), { title: 'out', folder: '/private/b' });
  cap.found.set(id(3), { title: 'unplaced' });
  cap.found.set(id(4), { title: 'throws', folder: '/boom' });
  cap.found.set(id(5), { format: 'unknown' });
  const index = createNativeIndex({});
  const asked: string[] = [];
  const inRoots = async (f: string) => {
    asked.push(f);
    if (f === '/boom') throw new Error('x');
    return f.startsWith('/share');
  };
  await createNativeDiscoverer({ cap, index, inRoots }).scan();
  assert.deepEqual(
    listedIn(index).map((c: any) => c.title),
    ['in'],
    'a session whose folder is not known is not listed under a restriction',
  );
  assert.equal(asked.length, 3, 'each folder is judged once');
  assert.equal(await calls.list[0].shares('/share/x'), true, 'the adapter is given the Host’s own rule for what is shared');
  assert.equal(await calls.list[0].shares('/other'), false);
});

test('scans do not overlap; a list asks for one only when none ran lately; watching keeps them current and resting ends the timer; stopped is final', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const { cap, calls } = fakeCap({
    async list(o: any) {
      calls.list.push(o);
      await gate;
      return { sessions: [row(1)], truncated: false };
    },
  });
  const index = createNativeIndex({});
  const ticks: (() => void)[] = [];
  const stops: unknown[] = [];
  let clock = 1000;
  const d = createNativeDiscoverer({
    cap,
    index,
    now: () => clock,
    every: (fn) => (ticks.push(fn), { unref() {} }),
    stopEvery: (t) => void stops.push(t),
  });
  const first = d.demand();
  const second = d.demand();
  release();
  await Promise.all([first, second]);
  assert.equal(calls.list.length, 1);
  assert.equal(await d.demand(), true);
  assert.equal(calls.list.length, 1, 'the scan is fresh: a second list costs nothing');
  clock += FRESH_MS + 1;
  await d.demand();
  assert.equal(calls.list.length, 2);
  d.start();
  d.start(); // already watching
  assert.equal(ticks.length, 1);
  ticks[0]!();
  await d.scan();
  d.rest();
  d.rest();
  assert.equal(stops.length, 1);
  d.start(); // watched again after a rest
  assert.equal(ticks.length, 2);
  d.stop();
  assert.equal(stops.length, 2);
  index.replace('claude', []);
  await d.scan();
  assert.equal(listedIn(index).length, 0, 'a stopped discoverer changes nothing');
  d.start();
  assert.equal(ticks.length, 2, 'and does not start again');
  // timers with no unref (a fake) and the real ones work too
  const plain = createNativeDiscoverer({ cap: fakeCap().cap, index: createNativeIndex({}), every: () => ({}) });
  plain.start();
  plain.stop();
  const real = createNativeDiscoverer({ cap: fakeCap().cap, index: createNativeIndex({}), rescanMs: 60_000 });
  real.start();
  real.stop();
});

test('a folder that could not be judged is skipped and the scan is partial: nothing it did not judge is removed, whatever the hang does to the folders after it', async () => {
  const { cap } = fakeCap();
  cap.sessions = [row(1), row(2), row(3)];
  for (const n of [1, 2, 3]) cap.found.set(id(n), { title: `t${n}`, folder: `/share/${n}` });
  const index = createNativeIndex({});
  for (const n of [1, 2, 3])
    index.upsert({ family: 'claude', id: id(n), title: `listed ${n}`, createdAt: 1, updatedAt: n * 10, folder: `/share/${n}` });
  // the first folder hangs on a dead mount: that call times out and stays out, so the others are refused at once
  const d = createNativeDiscoverer({ cap, index, stepMs: 20, inRoots: () => new Promise<boolean>(() => {}) });
  assert.equal(await d.scan(), true);
  assert.equal(index.size, 3, 'rows never judged are not removed');
  // and a folder that fails to be judged is not "outside" either
  const failing = createNativeDiscoverer({
    cap,
    index,
    inRoots: async (f) => (f.endsWith('/2') ? Promise.reject(new Error('EIO')) : f.endsWith('/1')),
  });
  await failing.scan();
  assert.ok(index.has(`native:claude:${id(2)}`), 'not judged, so not removed');
  assert.ok(index.has(`native:claude:${id(1)}`));
  assert.equal(index.size, 3, 'a partial scan removes nothing, not even what it judged outside');
  // a judged outside is outside, and leaves
  const outside = createNativeDiscoverer({ cap, index, inRoots: async (f) => f.endsWith('/1') });
  await outside.scan();
  assert.deepEqual(
    listedIn(index).map((c: any) => c.chatId.slice(-1)),
    ['1'],
  );
});

test('the notes of the last scan stay until the next one ends, an adapter’s action travels with its words, and sessions whose folder could not be found at all are counted', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => (release = r));
  let slow = false;
  let failing = true;
  const { cap } = fakeCap();
  cap.sessions = [row(1)];
  cap.list = async () => {
    if (slow) await gate;
    if (failing) throw Object.assign(new Error('x'), { reason: 'not_started', words: 'Start it.', action: 'start_chat' });
    return { sessions: cap.sessions, truncated: false, unplaced: 3 };
  };
  const d = createNativeDiscoverer({ cap, index: createNativeIndex({}), inRoots: async () => true });
  await d.scan();
  assert.deepEqual(d.notes(), [{ family: 'claude', reason: 'not_started', words: 'Start it.', action: 'start_chat' }]);
  failing = false;
  slow = true;
  const scanning = d.scan();
  assert.equal(d.notes().length, 1, 'a list during a scan still sees the last scan’s notes');
  release();
  await scanning;
  assert.deepEqual(
    d.notes().map((n) => [n.reason, n.words]),
    [['no_folder', '4 Claude Code sessions have no known folder, so they are not listed.']],
    'one unread and three that could not be found',
  );
});

test('sessions the adapter did not reach (a scan out of folder listings) are said to be not reached, not unplaced, and the shared folders go to the adapter', async () => {
  const one = fakeCap();
  one.cap.list = async (o: any) => (one.calls.list.push(o), { sessions: [], truncated: true, unreached: 1 });
  const roots = async () => ['/share'];
  const single = createNativeDiscoverer({ cap: one.cap, index: createNativeIndex({}), inRoots: async () => true, roots });
  await single.scan();
  assert.deepEqual(single.notes(), [
    { family: 'claude', reason: 'not_reached', words: '1 Claude Code session was not reached in this scan, so it is not listed yet.' },
  ]);
  assert.equal(one.calls.list[0].roots, roots, 'the adapter is told the folders the Host shares');
});

test('titles have their own time budget after a slow list, and sessions left untitled for time are said to be not reached, not to have no folder', async () => {
  let clock = 0;
  const { cap, calls } = fakeCap();
  cap.sessions = Array.from({ length: TITLE_BATCH + 3 }, (_, i) => row(100 - i, 100 - i));
  cap.list = async () => {
    clock += 60;
    return { sessions: cap.sessions, truncated: true, unreached: 2 };
  };
  cap.titles = async (ids: string[]) => {
    calls.titles.push(ids);
    clock += 60;
    return new Map(ids.map((i) => [i, { title: 't', folder: '/share/a' }]));
  };
  const index = createNativeIndex({});
  const d = createNativeDiscoverer({ cap, index, inRoots: async () => true, budgetMs: 50, now: () => clock });
  await d.scan();
  assert.equal(calls.titles.length, 1, 'a list that spent the budget leaves the titles their own');
  assert.equal(listedIn(index).length, TITLE_BATCH);
  assert.deepEqual(
    d.notes().map((n) => [n.reason, n.words]),
    [['not_reached', '5 Claude Code sessions were not reached in this scan, so they are not listed yet.']],
    'three left untitled for time and two the adapter did not reach',
  );
});

test('a list its time budget cut short with nothing counted as not reached still says some sessions may not be reached', async () => {
  const { cap } = fakeCap();
  cap.sessions = [row(1)];
  cap.list = async () => ({ sessions: cap.sessions, truncated: true });
  cap.titles = async (ids: string[]) => new Map(ids.map((i) => [i, { title: 't', folder: '/share/a' }]));
  const d = createNativeDiscoverer({ cap, index: createNativeIndex({}), inRoots: async () => true });
  await d.scan();
  assert.deepEqual(d.notes(), [
    {
      family: 'claude',
      reason: 'not_reached',
      words: 'Some Claude Code sessions may not have been reached in this scan, so they may not be listed yet.',
    },
  ]);
  // a whole list says nothing of the kind
  cap.list = async () => ({ sessions: cap.sessions, truncated: false });
  await d.scan();
  assert.deepEqual(d.notes(), []);
});
