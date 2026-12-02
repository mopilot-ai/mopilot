// A chat's last settled sidebar PR outlives a reload: kept per chat in local storage, bounded, and shown only until the window's own read settles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PR_MEMORY_PREFIX,
  REFRESH_MS,
  parseRemembered,
  pullRequestMemory,
  rememberedReader,
  type RememberedPullRequest,
} from '../src/lib/pullRequestMemory.ts';
import { createPullRequestReader } from '../src/lib/threadPullRequest.ts';

class FakeStorage {
  items = new Map<string, string>();
  writes = 0;
  failing = false;
  get length() {
    return this.items.size;
  }
  key(i: number) {
    return [...this.items.keys()][i] ?? null;
  }
  getItem(key: string) {
    if (this.failing) throw new Error('storage unavailable');
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.failing) throw new Error('quota exceeded');
    this.writes++;
    this.items.set(key, value);
  }
  removeItem(key: string) {
    this.items.delete(key);
  }
}
const asStorage = (s: FakeStorage) => s as unknown as Storage;
const link = (n: number) => `https://github.com/org/repo/pull/${n}`;
const entry = (n: number, at = 1, extra: Partial<RememberedPullRequest> = {}): RememberedPullRequest => ({
  cwd: '/work',
  version: 'v1',
  pr: { url: link(n), number: n, state: 'open' },
  at,
  ...extra,
});

test('a remembered PR is read back as written, and forgotten when a read finds none', () => {
  const store = new FakeStorage();
  const memory = pullRequestMemory(() => asStorage(store));
  assert.equal(memory.get('chat'), undefined);
  const withEntries = entry(1, 5, {
    pr: { url: link(1), number: 1, state: 'open', entries: [{ url: link(2), number: 2, state: 'merged' }] },
  });
  memory.put('chat', withEntries);
  assert.deepEqual(memory.get('chat'), withEntries);
  // another window (a fresh memory) reads what this one wrote
  assert.deepEqual(pullRequestMemory(() => asStorage(store)).get('chat'), withEntries);
  memory.put('chat', null);
  assert.equal(memory.get('chat'), undefined);
  assert.equal(store.items.size, 0);
});

test('a render reads the stored entry again only when its text changed', () => {
  const store = new FakeStorage();
  const memory = pullRequestMemory(() => asStorage(store));
  memory.put('chat', entry(1));
  const first = memory.get('chat');
  assert.equal(memory.get('chat'), first, 'the same object, not parsed again');
  // another window wrote the chat since
  store.items.set(PR_MEMORY_PREFIX + 'chat', JSON.stringify(entry(2)));
  assert.equal(memory.get('chat')?.pr.number, 2);
});

test('past the limit, the chats read longest ago go when a window first uses the memory', () => {
  const store = new FakeStorage();
  for (const [id, at] of [
    ['old', 1],
    ['mid', 2],
    ['new', 3],
  ] as const)
    store.items.set(PR_MEMORY_PREFIX + id, JSON.stringify(entry(at, at)));
  store.items.set(PR_MEMORY_PREFIX + 'garbled', '{');
  store.items.set('unrelated', 'kept');
  const memory = pullRequestMemory(() => asStorage(store), 2);
  assert.equal(memory.get('new')?.pr.number, 3);
  assert.deepEqual([...store.items.keys()].sort(), [PR_MEMORY_PREFIX + 'mid', PR_MEMORY_PREFIX + 'new', 'unrelated']);
  // pruned once per window: later writes past the limit stay until the next one
  memory.put('another', entry(4, 4));
  assert.equal(store.items.size, 4);
});

test('pruning also drops what this window had parsed for a pruned chat', () => {
  const store = new FakeStorage();
  store.items.set(PR_MEMORY_PREFIX + 'old', JSON.stringify(entry(1, 1)));
  store.items.set(PR_MEMORY_PREFIX + 'new', JSON.stringify(entry(2, 2)));
  const memory = pullRequestMemory(() => asStorage(store), 1);
  memory.put('new', entry(2, 3));
  assert.equal(memory.get('old'), undefined);
});

test('stored values that are not a remembered PR are ignored', () => {
  for (const text of [
    null,
    '{',
    'null',
    '7',
    JSON.stringify({ ...entry(1), cwd: 3 }),
    JSON.stringify({ ...entry(1), version: 3 }),
    JSON.stringify({ ...entry(1), at: 'x' }),
    JSON.stringify({ ...entry(1), pr: null }),
    JSON.stringify({ ...entry(1), pr: [] }),
    JSON.stringify({ ...entry(1), pr: { url: link(1), number: 1, state: 'weird' } }),
    // the badge opens the link on click, and its hover card renders every field it shows
    JSON.stringify({ ...entry(1), pr: { url: 'https://example.com/evil', number: 1, state: 'open' } }),
    JSON.stringify({ ...entry(1), pr: { url: link(1), number: 1.5, state: 'open' } }),
    JSON.stringify({ ...entry(1), pr: { url: link(1), number: 1, state: 'open', title: {} } }),
    JSON.stringify({ ...entry(1), pr: { url: link(1), number: 1, state: 'open', source: 'other' } }),
    JSON.stringify({ ...entry(1), pr: { url: link(1), number: 1, state: 'open', additions: {}, deletions: 1 } }),
    JSON.stringify({ ...entry(1), pr: { url: link(1), number: 1, state: 'open', additions: 1, deletions: -1 } }),
    JSON.stringify({ ...entry(1), pr: { url: link(1), number: 1, state: 'merged', mergedAt: 'x' } }),
    JSON.stringify({ ...entry(1), pr: { url: link(1), number: 1, state: 'open', details: [] } }),
    JSON.stringify({
      ...entry(1),
      pr: { url: link(1), number: 1, state: 'open', details: { checks: 'odd', mergeable: 'MERGEABLE', mergeState: 'CLEAN' } },
    }),
    JSON.stringify({
      ...entry(1),
      pr: { url: link(1), number: 1, state: 'open', details: { checks: 'passing', mergeable: 1, mergeState: 'CLEAN' } },
    }),
    JSON.stringify({
      ...entry(1),
      pr: { url: link(1), number: 1, state: 'open', details: { checks: 'passing', mergeable: 'MERGEABLE', mergeState: 2 } },
    }),
    JSON.stringify({ ...entry(1), pr: { url: 1, number: 1, state: 'open' } }),
    JSON.stringify({ ...entry(1), pr: { url: link(1), number: '1', state: 'open' } }),
    JSON.stringify({ ...entry(1), pr: { url: link(1), number: 1, state: 'open', entries: 'x' } }),
    JSON.stringify({ ...entry(1), pr: { url: link(1), number: 1, state: 'open', entries: [{ url: link(2) }] } }),
    // entries nest one level only
    JSON.stringify({
      ...entry(1),
      pr: { url: link(1), number: 1, state: 'open', entries: [{ url: link(2), number: 2, state: 'open', entries: [] }] },
    }),
  ])
    assert.equal(parseRemembered(text), undefined, String(text));
  const full = entry(1, 1, {
    pr: {
      url: link(1),
      number: 1,
      state: 'open',
      title: 'Fix it',
      source: 'response',
      additions: 3,
      deletions: 0,
      details: { checks: 'passing', mergeable: 'MERGEABLE', mergeState: 'CLEAN', held: true },
      entries: [{ url: 'https://gitlab.com/org/repo/-/merge_requests/2', number: 2, state: 'merged', mergedAt: 5 }],
    },
  });
  assert.deepEqual(parseRemembered(JSON.stringify(full)), full);
  const unversioned = { cwd: '', pr: { url: link(1), number: 1, state: 'closed' }, at: 1 };
  assert.deepEqual(parseRemembered(JSON.stringify(unversioned)), { ...unversioned, version: undefined });
});

test('a memory that cannot be reached or written costs only the placeholder', () => {
  assert.equal(pullRequestMemory(() => null).get('chat'), undefined);
  pullRequestMemory(() => null).put('chat', entry(1));
  const store = new FakeStorage();
  store.failing = true;
  const memory = pullRequestMemory(() => asStorage(store));
  assert.equal(memory.get('chat'), undefined);
  memory.put('chat', entry(1));
  assert.equal(store.items.size, 0);
  // the default reaches the global local storage, which tests do not have
  assert.equal(pullRequestMemory().get('chat'), undefined);
  pullRequestMemory().put('chat', entry(1));
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('denied');
    },
  });
  try {
    assert.equal(pullRequestMemory().get('chat'), undefined);
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

const reader = (
  memory: ReturnType<typeof pullRequestMemory>,
  pr: number | null,
  { state = 'OPEN', complete }: { state?: string; complete?: () => boolean } = {},
) =>
  rememberedReader(
    createPullRequestReader({
      attachments: async () => ({ data: [], nextCursor: null }),
      legacy: async () => null,
      head: async () => 'topic',
      gh: async () => ({ ok: true, stdout: JSON.stringify(pr === null ? null : { url: link(pr), state }) }),
    }),
    memory,
    complete,
  );

test("a reloaded window knows each chat's last PR before its first read, and never reuses it in place of one", async () => {
  const store = new FakeStorage();
  // the window before the reload settles the chat's read
  const before = reader(
    pullRequestMemory(() => asStorage(store)),
    7,
  );
  assert.equal((await before('chat', '/work', true, 'v1'))?.number, 7);
  // the reloaded window: nothing read yet, the remembered PR is known for the same chat, folder and version only
  const after = reader(
    pullRequestMemory(() => asStorage(store)),
    8,
  );
  assert.equal(after.known('chat', '/work', 'v1')?.number, 7);
  assert.equal(after.known('chat', '/work', 'v2'), undefined);
  assert.equal(after.known('chat', '/other', 'v1'), undefined);
  assert.equal(after.known('chat', '/work', 'v1', 60_000), undefined, "a remount's reuse check reads GitHub instead");
  // its own read replaces it, in memory and in storage
  assert.equal((await after('chat', '/work', true, 'v1'))?.number, 8);
  assert.equal(after.known('chat', '/work', 'v1')?.number, 8);
  assert.equal(pullRequestMemory(() => asStorage(store)).get('chat')?.pr.number, 8);
  // a read that finds no PR forgets it, so the next window shows none
  const none = reader(
    pullRequestMemory(() => asStorage(store)),
    null,
  );
  assert.equal(await none('chat', '/work', true, 'v1'), null);
  assert.equal(none.known('chat', '/work', 'v1'), null);
  assert.equal(pullRequestMemory(() => asStorage(store)).get('chat'), undefined);
});

test('an unchanged PR is not written again until its time is an hour old', () => {
  const store = new FakeStorage();
  const memory = pullRequestMemory(() => asStorage(store));
  memory.put('chat', entry(1, 0));
  memory.put('chat', entry(1, 60_000));
  assert.equal(store.writes, 1, "a minute's poll that found the same PR writes nothing");
  assert.equal(memory.get('chat')?.at, 0);
  memory.put('chat', entry(2, 120_000));
  assert.equal(store.writes, 2, 'a changed PR is written');
  memory.put('chat', entry(2, 120_000 + REFRESH_MS));
  assert.equal(store.writes, 3, 'an hour on, its time moves for pruning');
  assert.equal(memory.get('chat')?.at, 120_000 + REFRESH_MS);
});

test('a read that started before the window could see every source is shown but not remembered', async () => {
  const store = new FakeStorage();
  pullRequestMemory(() => asStorage(store)).put('chat', entry(42));
  let ready = false;
  const read = reader(
    pullRequestMemory(() => asStorage(store)),
    17,
    { complete: () => ready },
  );
  assert.equal((await read('chat', '/work', true, 'v1'))?.number, 17);
  assert.equal(read.known('chat', '/work', 'v1')?.number, 17);
  assert.equal(pullRequestMemory(() => asStorage(store)).get('chat')?.pr.number, 42, 'the better-informed PR stays saved');
  ready = true;
  await read('chat', '/work', true, 'v1');
  assert.equal(pullRequestMemory(() => asStorage(store)).get('chat')?.pr.number, 17);
});

test("a read GitHub couldn't answer keeps the status remembered for the same PR", async () => {
  const store = new FakeStorage();
  const saved = entry(7, 1, { pr: { url: link(7), number: 7, state: 'merged' } });
  pullRequestMemory(() => asStorage(store)).put('chat', saved);
  const offline = reader(
    pullRequestMemory(() => asStorage(store)),
    7,
    { state: 'WEIRD' },
  );
  assert.equal((await offline('chat', '/work', true, 'v1'))?.state, 'unknown');
  assert.equal(pullRequestMemory(() => asStorage(store)).get('chat')?.pr.state, 'merged');
  // an unknown status for another PR is the chat's PR now, and is remembered
  const other = reader(
    pullRequestMemory(() => asStorage(store)),
    8,
    { state: 'WEIRD' },
  );
  await other('chat', '/work', true, 'v1');
  assert.deepEqual(pullRequestMemory(() => asStorage(store)).get('chat')?.pr, { url: link(8), number: 8, state: 'unknown' });
});

test('a read that settles after a newer one is not remembered, and the wrapped reader keeps status and listed', async () => {
  const store = new FakeStorage();
  const memory = pullRequestMemory(() => asStorage(store));
  const pending: ((n: number) => void)[] = [];
  const base = createPullRequestReader({
    attachments: async () => ({ data: [], nextCursor: null }),
    legacy: async () => null,
    head: async () => 'topic',
    gh: () => new Promise((resolve) => pending.push((n) => resolve({ ok: true, stdout: JSON.stringify({ url: link(n), state: 'OPEN' }) }))),
  });
  const read = rememberedReader(base, memory, undefined, () => 9);
  assert.equal(read.status, base.status);
  assert.equal(read.listed, base.listed);
  // a chat moved folders: the reads don't share GitHub work, so they can cross
  const older = read('chat', '/old', true, 'v1');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const newer = read('chat', '/new', true, 'v2');
  await new Promise((resolve) => setTimeout(resolve, 0));
  pending[1](2);
  await newer;
  pending[0](1);
  await older;
  assert.deepEqual(memory.get('chat'), { cwd: '/new', version: 'v2', pr: { url: link(2), number: 2, state: 'open' }, at: 9 });
  // once this window has read the chat, its own answer rules, even where memory would match
  assert.equal(read.known('chat', '/old', 'v1'), undefined);
});
