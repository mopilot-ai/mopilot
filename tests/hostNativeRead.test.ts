// `host.native.read` on the Host (#5576, Phase 4, slice 5): who may read (a desktop, the CLI or a controller; a phone, MoMo's home and an unknown kind are refused by kind, and a client the scope does not let see native rows is told the chat is unknown), only a session the index lists now and whose folder is still shared, a scan for one not yet indexed, the wire's params and feature, a bounded time, and a worded refusal for each failure.
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { parseParams, requireFeatures, helloParams } from '../shared/host/schema.mjs';
import { refusalWords } from '../shared/host/refusalWords.mjs';
import { NATIVE_READ_MAX } from '../shared/host/methods/chats.mjs';
import { refuseByKind } from '../host/src/controllerRefusals.mjs';
import { offeredFeatures } from '../host/src/offeredFeatures.mjs';
import { createNativeRead } from '../host/src/nativeRead.mjs';
import { nativeSessionsFor } from '../host/src/nativeWiring.mjs';
import { HostRefusal } from '../host/src/hostFs.mjs';
import { UUID, who, session, host } from './support/host/nativeKit.ts';

const chatId = (n: number, family = 'claude') => `native:${family}:${UUID(n)}`;

test('the wire: a native id, an optional cursor, 1 to 200 items (100 by default), and its own feature', () => {
  assert.deepEqual(parseParams('host.native.read', { chatId: chatId(1) }), { chatId: chatId(1), limit: 100 });
  assert.deepEqual(parseParams('host.native.read', { chatId: chatId(1, 'codex'), limit: NATIVE_READ_MAX, cursor: 'o5' }), {
    chatId: chatId(1, 'codex'),
    limit: 200,
    cursor: 'o5',
  });
  for (const chat of [`claude:${UUID(1)}`, 'native:gemini:abc', 'native:claude:../x', undefined])
    assert.throws(() => parseParams('host.native.read', { chatId: chat }), /outside MoPilot/, String(chat));
  for (const limit of [0, 201, 1.5, '5']) assert.throws(() => parseParams('host.native.read', { chatId: chatId(1), limit }), /1 to 200/);
  for (const cursor of ['', 5, 'x'.repeat(1001)])
    assert.throws(() => parseParams('host.native.read', { chatId: chatId(1), cursor }), /place/);
  const agreed = { minor: 1, features: ['chatList', 'nativeList', 'nativeEvents'] };
  assert.throws(
    () => requireFeatures('host.native.read', agreed, {}),
    (e: any) => e.code === 'feature_missing' && /nativeRead/.test(e.message),
  );
  requireFeatures('host.native.read', { ...agreed, features: [...agreed.features, 'nativeRead'] }, {});
  const all = helloParams({ switching: false, continueFamilies: false }).features;
  assert.ok(all.includes('nativeRead'));
  assert.equal(offeredFeatures(all, { dataDir: '/d' }).includes('nativeRead'), false, 'only a Host built with the option offers it');
  assert.equal(offeredFeatures(all, { nativeSessions: {} }).includes('nativeRead'), false, 'nor one with no data directory');
  assert.ok(offeredFeatures(all, { dataDir: '/d', nativeSessions: {} }).includes('nativeRead'));
});

test('a phone, MoMo’s home and an unknown kind are refused by kind; a desktop, the CLI and a controller may ask', () => {
  for (const kind of ['phone', 'home', 'unknown', 'kind-from-the-future'])
    assert.throws(
      () => refuseByKind({ kind }, 'host.native.read'),
      (e: any) => e.code === 'forbidden' || e.code === 'home_not_allowed',
      kind,
    );
  for (const kind of ['desktop', 'cli', 'controller']) assert.doesNotThrow(() => refuseByKind({ kind }, 'host.native.read'), kind);
});

test('each refusal of a read is worded: gone, Codex not running (with the fix), unreadable, and the shared ones', () => {
  const c = { machine: 'Studio' };
  assert.deepEqual(refusalWords('native_gone', c), { line: 'This session is no longer on Studio.', action: null, retry: false });
  assert.deepEqual(refusalWords('native_not_started', c), {
    line: "Codex isn't running on Studio. Start a Codex chat there to read its threads.",
    action: 'newChat',
    retry: false,
  });
  assert.equal(refusalWords('native_unreadable', c)?.retry, false, 'a read sends no message to retry');
  for (const code of ['chat_unknown', 'read_timed_out']) assert.ok(refusalWords(code, c), code);
});

/** A consumer whose read says what it was asked. */
const consumer = (over: Record<string, any> = {}) => {
  const asked: any[] = [];
  const demands: number[] = [];
  return {
    asked,
    demands,
    demand: async () => void demands.push(1),
    watching: () => () => undefined,
    read: async (row: any, p: any) => (asked.push([row.id, p]), { items: [{ t: 'user', text: 'hi' }] }),
    ...over,
  };
};
const read = (h: any, p: object, kind: string | null) => h.made.handlers['host.native.read']({ limit: 100, ...p }, 'x', who(kind));

test('only a client that may see native rows reads, and only a session the index lists now; anything else is a chat this machine does not have', async () => {
  const c = consumer();
  const h = host([{ chatId: `claude:${UUID(3)}`, updatedAt: 1 }], { consumer: c });
  await h.log.index.ready();
  h.native.upsert(session(1));
  h.native.upsert(session(2, { archived: true }));
  h.native.upsert(session(3));
  for (const kind of ['desktop', 'cli', 'controller'])
    assert.deepEqual(await read(h, { chatId: chatId(1), cursor: 'o9' }, kind), { items: [{ t: 'user', text: 'hi' }] }, kind);
  assert.deepEqual(c.asked[0], [UUID(1), { limit: 100, cursor: 'o9' }]);
  for (const kind of ['phone', 'home', 'unknown', null])
    await assert.rejects(read(h, { chatId: chatId(1) }, kind), { code: 'chat_unknown' }, String(kind));
  // archived, run by this Host, or never listed: not one it lists
  for (const id of [chatId(2), chatId(3)]) await assert.rejects(read(h, { chatId: id }, 'desktop'), { code: 'chat_unknown' }, id);
  assert.equal(c.demands.length, 0, 'a row the index holds needs no scan, listed or not');
  await assert.rejects(read(h, { chatId: chatId(9) }, 'desktop'), { code: 'chat_unknown' });
  assert.equal(c.demands.length, 1, 'one the index does not hold is looked for once by a scan');
  // found by that scan
  const late = consumer({ demand: async () => void h2.native.upsert(session(5)) });
  const h2 = host([], { consumer: late });
  assert.equal((await read(h2, { chatId: chatId(5) }, 'cli')).items.length, 1);
  h.native.close();
  h2.native.close();
});

test('a Host without native sessions, or whose consumer cannot read, does not serve the method', async () => {
  const plain = host([], null);
  await assert.rejects(read(plain, { chatId: chatId(1) }, 'desktop'), /does not read native sessions/);
  const noRead = host([], { consumer: { ...consumer(), read: undefined } });
  await assert.rejects(read(noRead, { chatId: chatId(1) }, 'desktop'), /does not read native sessions/);
  const features = host([], { consumer: consumer() }).made.features;
  assert.equal(features.nativeRead({ kind: 'controller' }), true);
  assert.equal(features.nativeRead({ kind: 'phone' }), false);
});

test('a read asks the family’s capability with the page caps, again checks the folder is shared, and is bounded in time', async () => {
  const asked: any[] = [];
  const cap = { family: 'claude', read: async (id: string, o: any) => (asked.push([id, o]), { items: [], next: 'o1' }) };
  const shared = new Set(['/work/app']);
  const reader = createNativeRead({ caps: [cap], inRoots: async (f) => shared.has(f), maxBytes: 1234 });
  const row = { family: 'claude', id: UUID(1), folder: '/work/app' };
  const first = await reader(row, { limit: 7 });
  assert.match(first.next, /^[0-9a-f]{8}\.o1$/, 'the reader’s place, bound to the session');
  const [askedId, { signal, ...caps }] = asked[0];
  assert.deepEqual([askedId, caps], [UUID(1), { limit: 7, maxBytes: 1234 }]);
  assert.ok(signal instanceof AbortSignal && !signal.aborted, 'the read is told when to stop');
  await reader(row, { limit: 7, cursor: first.next });
  assert.equal(asked[1][1].cursor, 'o1', 'the reader is given its own place');
  // a folder no longer shared, a row with no folder, a folder rule that fails: not read
  shared.clear();
  await assert.rejects(reader(row, { limit: 1 }), { code: 'chat_unknown' });
  await assert.rejects(reader({ family: 'claude', id: 'x' }, { limit: 1 }), { code: 'chat_unknown' });
  const broken = createNativeRead({ caps: [cap], inRoots: async () => Promise.reject(new Error('hung')) });
  await assert.rejects(broken(row, { limit: 1 }), { code: 'chat_unknown' });
  assert.equal(asked.length, 2, 'nothing read for those');
  // without a folder rule (an embedder that shares everything) it reads
  assert.ok(await createNativeRead({ caps: [cap] })({ family: 'claude', id: 'x' }, { limit: 1 }));
  // a family with no reader
  await assert.rejects(createNativeRead({ caps: [{ family: 'codex' }] })({ family: 'codex', id: 'x' }, { limit: 1 }), {
    code: 'native_unreadable',
  });
  await assert.rejects(createNativeRead({ caps: [] })({ family: 'codex', id: 'x' }, { limit: 1 }), { code: 'native_unreadable' });
  const slow = createNativeRead({ caps: [{ family: 'claude', read: () => new Promise(() => undefined) }], readMs: 5 });
  await assert.rejects(slow({ family: 'claude', id: 'x' }, { limit: 1 }), { code: 'read_timed_out' });
});

test('each failure of a reader is the refusal a client is told, and an unexpected one is reported', async () => {
  const reports: string[] = [];
  const failing = (error: unknown) =>
    createNativeRead({ caps: [{ family: 'codex', read: async () => Promise.reject(error) }], report: (m) => void reports.push(m) })(
      { family: 'codex', id: 'x' },
      { limit: 1 },
    );
  await assert.rejects(failing(Object.assign(new Error('x'), { code: 'bad_cursor' })), { code: 'bad_cursor' });
  await assert.rejects(failing(Object.assign(new Error('x'), { reason: 'gone' })), { code: 'native_gone' });
  await assert.rejects(
    failing(Object.assign(new Error('x'), { reason: 'not_started', words: 'Start it.', action: 'start_codex_chat' })),
    (e: any) => {
      assert.equal(e.code, 'native_not_started');
      assert.equal(e.message, 'Start it.');
      assert.deepEqual(e.details, { action: 'start_codex_chat' });
      return true;
    },
  );
  await assert.rejects(
    failing(Object.assign(new Error('plain'), { reason: 'not_started' })),
    (e: any) => e.message === 'plain' && !e.details,
  );
  await assert.rejects(failing(new HostRefusal('outside_roots', 'no')), { code: 'outside_roots' });
  assert.equal(reports.length, 0);
  await assert.rejects(failing(new Error('disk on fire')), { code: 'native_unreadable' });
  await assert.rejects(failing('a string'), { code: 'native_unreadable' });
  assert.deepEqual(reports, [
    'A native codex session could not be read: disk on fire',
    'A native codex session could not be read: a string',
  ]);
});

test('the wiring hands the protocol a read over the families’ capabilities and the Host’s folder rule', async () => {
  const cap = {
    family: 'claude' as const,
    list: async () => ({ sessions: [], truncated: false }),
    titles: async () => new Map(),
    live: async () => new Map(),
    read: async () => ({ items: [{ t: 'user', text: 'x' }] }),
  };
  const folders: string[] = [];
  const wired = nativeSessionsFor({
    env: { MOPILOT_HOST_NATIVE_SESSIONS: '1' },
    caps: [cap],
    hostFs: { shares: async (f) => (folders.push(f), true), roots: async () => [] },
    readTune: { readMs: 50 },
  });
  const consumer = wired.option!.attach({ replace: () => undefined });
  assert.deepEqual(await consumer.read({ family: 'claude', id: 'a', folder: '/w' }, { limit: 1 }), { items: [{ t: 'user', text: 'x' }] });
  assert.deepEqual(folders, ['/w']);
  wired.close();
});

test('a read whose time is up is told to stop, and one read of a session is out at a time: the same page shares it, another waits for it', async () => {
  const row = { family: 'claude', id: UUID(1) };
  // a place this session gave: the binding the Host puts before the reader's own place
  const at = (place: string) =>
    `${createHash('sha256')
      .update(`claude:${UUID(1)}`)
      .digest('hex')
      .slice(0, 8)}.${place}`;
  const asked: { cursor?: string; signal: AbortSignal; settle: (v: unknown) => void }[] = [];
  const reports: string[] = [];
  const pending = (o: any) =>
    new Promise((settle, fail) => {
      asked.push({ cursor: o.cursor, signal: o.signal, settle });
      // a reader that honours the signal ends with it; one on a hung mount never does (the signal is still aborted)
      if (o.cursor === 'honours') o.signal.addEventListener('abort', () => fail(o.signal.reason));
    });
  const reader = createNativeRead({
    caps: [{ family: 'claude', read: async (_id, o) => (await pending(o)) as any }],
    readMs: 30,
    report: (m) => void reports.push(m),
  });
  // a hung read: the request times out and the read is told to stop; the same page asked again shares it, another page waits for it: no second read
  const first = reader(row, { limit: 5, cursor: at('hung') });
  const again = reader(row, { limit: 5, cursor: at('hung') });
  const other = reader(row, { limit: 5, cursor: at('other') });
  for (const p of [first, again, other]) await assert.rejects(p, { code: 'read_timed_out' });
  assert.equal(asked.length, 1, 'one read out for the session');
  assert.equal(asked[0].signal.aborted, true, 'told to stop');
  // the hung read comes back after the waiting request's time was up: that request's read is never started
  asked[0].settle({ items: [] });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(asked.length, 1);
  // with nothing out, another page waits for the read before it, then reads
  const a = reader(row, { limit: 5, cursor: at('a') });
  const b = reader(row, { limit: 5, cursor: at('b') });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(
    asked.map((x) => x.cursor),
    ['hung', 'a'],
  );
  asked[1].settle({ items: [{ t: 'user', text: 'a' }] });
  assert.deepEqual(await a, { items: [{ t: 'user', text: 'a' }] });
  await new Promise((r) => setImmediate(r));
  assert.equal(asked[2].cursor, 'b');
  asked[2].settle({ items: [] });
  assert.deepEqual(await b, { items: [] });
  // a request sharing a read that is stopped when the first request's time is up is told the time was up, not that the session is unreadable
  const owner = reader(row, { limit: 5, cursor: at('honours') });
  await new Promise((r) => setTimeout(r, 15));
  const sharer = reader(row, { limit: 5, cursor: at('honours') });
  await assert.rejects(owner, { code: 'read_timed_out' });
  await assert.rejects(sharer, { code: 'read_timed_out' });
  assert.equal(asked.length, 4);
  assert.deepEqual(reports, []);
  // a read done is not kept: the same page asked again is read again
  const fresh = reader(row, { limit: 5, cursor: at('a') });
  await new Promise((r) => setImmediate(r));
  asked[4].settle({ items: [] });
  await fresh;
  assert.equal(asked.length, 5);
});

/** A reader over a row of session 1 whose reads are held until settled: one that honours the signal ends as stopped once told to; the read of `a` is on a hung mount and never does. */
function heldReader() {
  const asked: { cursor?: string; signal: AbortSignal; settle: (v: unknown) => void }[] = [];
  const reader = createNativeRead({
    caps: [
      {
        family: 'claude',
        read: (_id, o: any) =>
          new Promise((settle, fail) => {
            asked.push({ cursor: o.cursor, signal: o.signal, settle });
            if (o.cursor !== 'a') o.signal.addEventListener('abort', () => fail(o.signal.reason));
          }) as any,
      },
    ],
    readMs: 40,
  });
  const row = { family: 'claude', id: UUID(1) };
  const binding = createHash('sha256')
    .update(`claude:${UUID(1)}`)
    .digest('hex')
    .slice(0, 8);
  return { asked, read: (place: string) => reader(row, { limit: 5, cursor: `${binding}.${place}` }) };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('a read told to stop is never shared: a request for its page waits for a read of its own, bounded by its own time', async () => {
  const { asked, read } = heldReader();
  // A's read hangs; B's page waits for it and B runs out of time, so B's read is told to stop before it starts
  const a = read('a').catch((e) => e.code);
  await wait(10);
  assert.equal(await read('p').catch((e) => e.code), 'read_timed_out');
  assert.equal(await a, 'read_timed_out');
  // C asks for B's page: B's stopped read is not shared, so once A's read comes back C reads on its own and gets the page
  const c = read('p');
  asked[0].settle({ items: [] });
  await wait(5);
  assert.deepEqual(
    asked.map((x) => x.cursor),
    ['a', 'p'],
    'a read of its own, after the read out before it',
  );
  asked[1].settle({ items: [{ t: 'user', text: 'p' }] });
  assert.deepEqual(await c, { items: [{ t: 'user', text: 'p' }] });
});

test('a request sharing a read keeps it going past the time of the request that started it, and gets the page within its own time', async () => {
  const { asked, read } = heldReader();
  const owner = read('q').catch((e) => e.code);
  await wait(25);
  const sharer = read('q');
  assert.equal(await owner, 'read_timed_out');
  assert.equal(asked[0].signal.aborted, false, 'still wanted by the sharer');
  asked[0].settle({ items: [] });
  assert.deepEqual(await sharer, { items: [] });
  assert.equal(asked.length, 1, 'one read');
});

test('a cursor is bound to its session: a place another session gave, or one with no binding, is bad_cursor and nothing is read', async () => {
  let reads = 0;
  const reader = createNativeRead({
    caps: [{ family: 'claude', read: async () => (reads++, { items: [], next: 'o9', end: 'o12' }) }],
  });
  const a = { family: 'claude', id: UUID(1) };
  const b = { family: 'claude', id: UUID(2) };
  const page = await reader(a, { limit: 1 });
  const [binding] = page.next.split('.');
  assert.deepEqual(page, { items: [], next: `${binding}.o9`, end: `${binding}.o12` }, 'the last place is bound too');
  assert.ok(await reader(a, { limit: 1, cursor: page.end }));
  for (const cursor of [page.next, 'o9', `${binding}o9`, ''])
    await assert.rejects(reader(b, { limit: 1, cursor }), { code: 'bad_cursor' }, cursor);
  await assert.rejects(reader({ family: 'codex', id: UUID(1) }, { limit: 1, cursor: page.next }), { code: 'native_unreadable' });
  assert.equal(reads, 2);
});
