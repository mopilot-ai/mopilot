// Codex's own threads on a Host's machine (#5576, Phase 4, slice 3): asked of the Host's app-server, never of Codex's SQLite file or its rollouts. A fake app-server answers; nothing here touches a real ~/.codex.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createNativeDiscoverer } from '../host/src/native/discoverer.mjs';
import { createNativeIndex } from '../host/src/nativeIndex.mjs';
import { chatScopeOf } from '../host/src/chatScope.mjs';

const require = createRequire(import.meta.url);
const { createCodexNativeSessions, appOfOriginator, msOf, SOURCES } = require('../electron/harness/codexNativeSessions.cjs');

const uuid = (n: number) => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const thread = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(n),
  name: null,
  preview: `first words ${n}`,
  cwd: `/work/p${n}`,
  createdAt: 1_700_000_000 + n,
  updatedAt: 1_700_001_000 + n,
  originator: 'Codex Desktop',
  source: 'vscode',
  ...over,
});
/** A fake app-server holding `all` threads, paged by `pageSize`. */
function server(all: any[], pageSize = 100) {
  const calls: any[] = [];
  return {
    calls,
    request: async (method: string, p: any) => {
      calls.push({ method, ...p });
      const from = p.cursor ? Number(p.cursor) : 0;
      const take = Math.min(p.limit, pageSize);
      const data = all.slice(from, from + take);
      return { data, nextCursor: from + take < all.length ? String(from + take) : null };
    },
  };
}
const scope = chatScopeOf(undefined)({ principal: () => ({ kind: 'desktop', fingerprint: 'f' }) });

test('it asks the app-server for interactive threads from the state database, newest first, and never for archived or sub-agent ones', async () => {
  const s = server([thread(2), thread(1), thread(3, { updatedAt: 1_700_001_001 })]);
  const { sessions, truncated } = await createCodexNativeSessions({ request: s.request }).list();
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].method, 'thread/list');
  assert.deepEqual(s.calls[0].sourceKinds, SOURCES);
  assert.ok(!SOURCES.some((k: string) => k.startsWith('subAgent')));
  assert.equal(s.calls[0].archived, false);
  assert.equal(s.calls[0].useStateDbOnly, true);
  assert.equal(s.calls[0].sortKey, 'updated_at');
  assert.deepEqual(
    sessions.map((x: any) => x.id),
    [uuid(2), uuid(1), uuid(3)],
    'equal last writes are in id order',
  );
  assert.equal(sessions[0].updatedAt, (1_700_001_000 + 2) * 1000, 'seconds become milliseconds');
  assert.equal(truncated, false);
});

test('threads are paged to the limit and the time budget, this Host’s own, duplicates and malformed ids are left out', async () => {
  const many = Array.from({ length: 250 }, (_, i) => thread(i + 1, { updatedAt: 1_700_000_000 + i }));
  const s = server(many, 100);
  const cut = await createCodexNativeSessions({ request: s.request }).list({ limit: 150 });
  assert.equal(cut.sessions.length, 150);
  assert.equal(cut.truncated, false, 'a list cut to the newest is a complete window: only the time budget makes a scan partial');
  assert.deepEqual(
    s.calls.map((c) => c.limit),
    [100, 50],
  );
  assert.equal(s.calls[1].cursor, '100');
  let clock = 0;
  const slow = await createCodexNativeSessions({ request: server(many, 100).request }).list({ budgetMs: 5, now: () => (clock += 3) });
  assert.equal(slow.truncated, true);
  const odd = server([
    thread(1),
    thread(1), // twice
    thread(2, { originator: 'mopilot_host' }), // this Host's own chat
    thread(3, { id: '../etc/passwd' }),
    thread(4, { id: 7 }),
    null,
    'x',
    thread(5, { originator: 'mopilot-code' }), // the Mac app's own
    thread(7, { originator: 'sage_codex_desktop' }),
    thread(6, { originator: 'codex_cli_rs' }),
  ]);
  const { sessions } = await createCodexNativeSessions({ request: odd.request }).list();
  assert.deepEqual(
    sessions.map((x: any) => x.id).sort(),
    [uuid(1), uuid(6)],
    'this Host’s own threads and MoPilot’s own apps’ are chats, not native ones',
  );
  // a response with no data is an empty list, not an error
  assert.deepEqual(await createCodexNativeSessions({ request: async () => ({}) }).list(), { sessions: [], truncated: false });
  assert.deepEqual(await createCodexNativeSessions({ request: async () => null }).list(), { sessions: [], truncated: false });
});

test('titles, folders and the app come from what the list said: a name, else the preview; a folder that is not absolute is not believed; drifted times mark the format', async () => {
  const s = server([
    thread(1, { name: ' Named ', preview: 'p' }),
    thread(2, { name: '  ', preview: 'a preview' }),
    thread(3, { name: null, preview: '', cwd: 'relative' }),
    thread(4, { updatedAt: 'yesterday', createdAt: null, originator: 'codex_exec' }),
    thread(8, { updatedAt: 'yesterday', createdAt: 1_700_000_500 }), // one time is good: the other follows it
    thread(5, { originator: 'codex-tui', cwd: null }),
    thread(6, { originator: 'something-new' }),
    thread(7, { originator: null }),
  ]);
  const cap = createCodexNativeSessions({ request: s.request });
  const { sessions } = await cap.list({ now: () => 42 });
  const again = await cap.list({ now: () => 999 });
  assert.deepEqual(again.sessions, sessions, 'a thread with a drifted time keeps the same value at every scan');
  const got = await cap.titles([1, 2, 3, 4, 5, 6, 7, 99].map(uuid));
  assert.deepEqual(got.get(uuid(1)), { title: 'Named', folder: '/work/p1', app: 'desktop' });
  assert.deepEqual(got.get(uuid(2)), { title: 'a preview', folder: '/work/p2', app: 'desktop' });
  assert.deepEqual(got.get(uuid(3)), { app: 'desktop' });
  assert.deepEqual(got.get(uuid(4)), { title: 'first words 4', folder: '/work/p4', format: 'unknown', app: 'terminal' });
  assert.deepEqual(got.get(uuid(5)), { title: 'first words 5', app: 'terminal' });
  assert.deepEqual(got.get(uuid(6)), { title: 'first words 6', folder: '/work/p6' });
  assert.deepEqual(got.get(uuid(7)), { title: 'first words 7', folder: '/work/p7' });
  assert.equal(got.has(uuid(99)), false, 'a thread the list did not name has nothing');
  assert.deepEqual(
    sessions.find((x: any) => x.id === uuid(4)),
    { id: uuid(4), createdAt: 0, updatedAt: 0 },
  );
  assert.equal(sessions.find((x: any) => x.id === uuid(8))!.updatedAt, 1_700_000_500_000);
  assert.equal(await cap.live(), null, 'what runs now cannot be said, which is not idle');
  assert.equal(appOfOriginator(undefined), null);
  assert.equal(msOf(0), null);
  assert.equal(msOf(1_700_000_000_000), 1_700_000_000_000);
  assert.equal(msOf(NaN), null);
});

test('Codex not installed or not signed in is the app-server’s refusal: nothing is listed, it is said once, and the next scan that works lists', async () => {
  const said: string[] = [];
  let ok = false;
  const real = server([thread(1)]);
  const cap = createCodexNativeSessions({
    request: async (m: string, p: any) => {
      if (!ok) throw new Error("Codex isn't signed in on this Host.");
      return real.request(m, p);
    },
  });
  const index = createNativeIndex({});
  const d = createNativeDiscoverer({ cap, index, report: (m) => void said.push(m) });
  assert.equal(await d.scan(), false);
  assert.equal(await d.scan(), false);
  assert.deepEqual(said, ["Native codex sessions could not be scanned: Codex isn't signed in on this Host."]);
  assert.equal(index.size, 0);
  ok = true;
  assert.equal(await d.scan(), true);
  const rows = index.page({ limit: 10 }, scope).chats;
  assert.deepEqual(
    rows.map((c: any) => [c.chatId, c.title, c.harness, c.app, c.folder]),
    [[`native:codex:${uuid(1)}`, 'first words 1', 'codex', 'desktop', '/work/p1']],
  );
});

test('a thread this Host runs is not a native row even when its originator is not marked, and a restricted Host lists only threads inside its folders', async () => {
  const s = server([thread(1), thread(2, { cwd: '/private/x' })]);
  const index = createNativeIndex({ owned: (id) => id === uuid(1) });
  const d = createNativeDiscoverer({
    cap: createCodexNativeSessions({ request: s.request }),
    index,
    inRoots: async (f) => f.startsWith('/work'),
  });
  await d.scan();
  assert.equal(index.page({ limit: 10 }, scope).chats.length, 0, 'the Host’s own thread and the one outside the roots');
});

test('a Codex row is never idle: what runs cannot be said, so its state is unknown', async () => {
  const s = server([thread(1)]);
  const index = createNativeIndex({});
  await createNativeDiscoverer({ cap: createCodexNativeSessions({ request: s.request }), index }).scan();
  assert.deepEqual(
    index.page({ limit: 5 }, scope).chats.map((c: any) => c.state),
    ['unknown'],
  );
});

test('Codex not started is a typed reason with its fix, and it reaches the list as a note', async () => {
  const cap = createCodexNativeSessions({
    request: async () => {
      throw Object.assign(new Error("Codex isn't running on this Host."), {
        reason: 'not_started',
        words: 'Start a Codex chat on this machine.',
      });
    },
  });
  const d = createNativeDiscoverer({ cap, index: createNativeIndex({}) });
  assert.equal(await d.scan(), false);
  assert.deepEqual(d.notes(), [{ family: 'codex', reason: 'not_started', words: 'Start a Codex chat on this machine.' }]);
});

/** An app-server whose pages take `costs[i]` ms on a fake clock: a page slower than the request's timeout fails at that timeout, as the adapter's request does. */
function slowServer(all: any[], costs: number[]) {
  let clock = 0;
  const timeouts: number[] = [];
  const s = server(all, 1);
  return {
    timeouts,
    now: () => clock,
    request: async (m: string, p: any, o: { timeoutMs: number }) => {
      timeouts.push(o.timeoutMs);
      const cost = costs[timeouts.length - 1] ?? 0;
      if (cost > o.timeoutMs) {
        clock += o.timeoutMs;
        throw new Error('thread/list timed out');
      }
      clock += cost;
      return s.request(m, p);
    },
  };
}

test('each page gets only what is left of the budget, so slow pages end inside it as a partial list instead of a rejected scan', async () => {
  // page 1 answers at 4.9 s, page 2 would take 9.9 s: it is given the 0.1 s left and the list keeps page 1
  const s = slowServer([thread(1), thread(2), thread(3)], [4900, 9900]);
  const out = await createCodexNativeSessions({ request: s.request }).list({ budgetMs: 5000, now: s.now });
  assert.deepEqual(s.timeouts, [5000, 100]);
  assert.deepEqual(
    out.sessions.map((x: any) => x.id),
    [uuid(1)],
  );
  assert.equal(out.truncated, true);
  assert.ok(s.now() <= 5000, 'the whole list stays inside its budget');
  // a budget spent exactly by the pages read stops before asking again
  const spent = slowServer([thread(1), thread(2)], [5000]);
  const cut = await createCodexNativeSessions({ request: spent.request }).list({ budgetMs: 5000, now: spent.now });
  assert.deepEqual([spent.timeouts, cut.sessions.length, cut.truncated], [[5000], 1, true]);
});

test('an error on a later page keeps the pages already read as a partial list; an error on the first page is still the answer', async () => {
  const real = server([thread(1), thread(2), thread(3)], 1);
  let asked = 0;
  const cap = createCodexNativeSessions({
    request: async (m: string, p: any) => {
      if (++asked === 2) throw new Error('app-server went away');
      return real.request(m, p);
    },
  });
  const out = await cap.list();
  assert.deepEqual([out.sessions.map((x: any) => x.id), out.truncated], [[uuid(1)], true]);
  assert.deepEqual(await cap.titles([uuid(1)]), new Map([[uuid(1), { title: 'first words 1', folder: '/work/p1', app: 'desktop' }]]));
  // through the discoverer the read page is listed, with no "could not be read" note
  const index = createNativeIndex({});
  asked = 0;
  const d = createNativeDiscoverer({ cap, index });
  assert.equal(await d.scan(), true);
  assert.deepEqual(d.notes(), []);
  assert.deepEqual(
    index.page({ limit: 10 }, scope).chats.map((c: any) => c.chatId),
    [`native:codex:${uuid(1)}`],
  );
  const refused = createCodexNativeSessions({
    request: async () => {
      throw new Error("Codex isn't signed in on this Host.");
    },
  });
  await assert.rejects(refused.list(), /isn't signed in/);
});
