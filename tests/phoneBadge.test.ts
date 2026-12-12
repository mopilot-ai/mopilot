// The opt-in app icon badge: off by default and asking nothing; on, it counts each waiting chat once across the computers the phone knows (Macs it listed, machines' cards), keeps that across a restart, and forgets on sign-out or a removed computer.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { checkSecureKey, checkSecureValue } from './support/phone/secure-store-rules.ts';

const require = createRequire(new URL('../mobile/package.json', import.meta.url));
const native: any = { asked: [], counts: [], secure: new Map<string, string>(), answer: { granted: true, ios: { allowsBadge: true } } };
mock.module(require.resolve('expo-notifications'), {
  namedExports: {
    requestPermissionsAsync: async (o: unknown) => (native.asked.push(o), native.answer),
    setBadgeCountAsync: async (n: number) => void native.counts.push(n),
  },
});
mock.module(require.resolve('expo-secure-store'), {
  namedExports: {
    getItemAsync: async (k: string) => (checkSecureKey(k), native.secure.get(k) ?? null),
    setItemAsync: async (k: string, v: string) => (checkSecureKey(k), checkSecureValue(v), void native.secure.set(k, v)),
  },
});

const { createCardStore, cardId } = await import('../mobile/src/remote/hostCards.ts');
const badgePath = '../mobile/src/badge.ts';
const platformPath = '../mobile/src/platform/badge.ts';
const settingPath = '../mobile/src/components/BadgeSetting';
const { createBadge, markOf, MAX_WAITING, provideBadge, reportHostBadges, useBadgeReport } = await import(badgePath);
const { createProductionBadge } = await import(platformPath);
const { BadgeSetting, BADGE_REFUSED } = await import(settingPath);
const tick = () => new Promise((r) => setImmediate(r));

function fake(saved: string | null = null, allowed: boolean | Error = true) {
  const calls: any = { asked: 0, counts: [] as number[], value: saved };
  const badge = createBadge({
    port: {
      request: async () => {
        calls.asked++;
        if (allowed instanceof Error) throw allowed;
        return allowed;
      },
      set: async (n: number) => void calls.counts.push(n),
    },
    store: { read: async () => calls.value, write: async (v: string) => void (calls.value = v) },
  });
  return { badge, calls };
}

test('off by default: nothing is asked, saved ids are never kept, and the icon is not numbered', async () => {
  const { badge, calls } = fake();
  await badge.load();
  badge.mac('p', ['a']);
  badge.host('home', ['b']);
  await tick();
  assert.deepEqual([badge.on(), calls.asked, calls.counts, calls.value], [false, 0, [], null]);
});

test('on, a chat two sources name counts once, over every computer, and a repeated report sets nothing', async () => {
  const { badge, calls } = fake();
  badge.mac('p', ['a', 'b', 'a']);
  assert.equal(await badge.enable(), true);
  badge.mac('q', ['c']);
  badge.host('home', ['b', 'd']);
  await tick();
  const set = calls.counts.length;
  badge.host('home', ['d', 'b']);
  assert.equal(calls.counts.length, set);
  assert.deepEqual([badge.total(), calls.counts.at(-1), calls.asked], [4, 4, 1]);
  badge.mac('p', []);
  assert.equal(badge.total(), 3, 'b is still waiting on a machine');
  await tick();
  assert.ok(!calls.value.includes('"b"'), 'no chat id is saved');
  badge.disable();
  await tick();
  assert.deepEqual([badge.on(), calls.counts.at(-1)], [false, 0]);
});

test('a slow icon write cannot leave a prior account’s badge after a clear', async () => {
  const counts: number[] = [];
  let finish!: () => void;
  const hold = new Promise<void>((resolve) => (finish = resolve));
  const badge = createBadge({
    port: {
      request: async () => true,
      set: async (n: number) => {
        if (n) await hold;
        counts.push(n);
      },
    },
    store: { read: async () => null, write: async () => {} },
  });
  badge.mac('p', ['pending']);
  await badge.enable();
  badge.clear();
  await tick();
  assert.deepEqual(counts, [], 'the clear has not rushed past the older OS write');
  finish();
  await tick();
  assert.deepEqual(counts, [1, 0]);
});

test('a system that refuses, or fails to answer, leaves the badge off', async () => {
  for (const answer of [false, new Error('no')]) {
    const { badge, calls } = fake(null, answer);
    assert.equal(await badge.enable(), false);
    assert.deepEqual([badge.on(), calls.counts], [false, []]);
  }
});

test('the choice and what was counted come back after a restart; a newer report wins over a saved one', async () => {
  const saved = JSON.stringify({ on: true, seen: { 'mac:p': [markOf('a')], 'mac:q': [markOf('c'), 4], bad: 'x' } });
  const { badge, calls } = fake(saved);
  badge.mac('p', ['x', 'y']);
  await badge.load();
  assert.deepEqual([badge.on(), badge.total(), calls.counts.at(-1)], [true, 3, 3]);
  for (const broken of ['{', 'null', null]) {
    const other = fake(broken);
    await other.badge.load();
    assert.equal(other.badge.on(), false);
  }
  const unreadable = createBadge({
    port: { request: async () => true, set: async () => Promise.reject(new Error('x')) },
    store: { read: async () => Promise.reject(new Error('locked')), write: async () => Promise.reject(new Error('full')) },
  });
  await unreadable.load();
  assert.equal(await unreadable.enable(), true);
  await tick();
});

test('a sign-out never touches the OS badge while the setting is off, and clears it while on', async () => {
  const runtime = (id: string | undefined) => {
    let user = id;
    const fns = new Set<() => void>();
    return {
      snapshot: () => ({ user: user ? { id: user } : undefined, pairs: [] }) as any,
      subscribe: (fn: () => void) => (fns.add(fn), () => void fns.delete(fn)),
      signOut: () => ((user = undefined), fns.forEach((fn) => fn())),
    };
  };
  const off = fake();
  await off.badge.load();
  const a = runtime('u1');
  off.badge.follow(a);
  a.signOut();
  await tick();
  assert.deepEqual(off.calls.counts, [], 'a user who never opted in keeps whatever badge the OS shows');
  const onBadge = fake();
  assert.equal(await onBadge.badge.enable(), true);
  onBadge.badge.mac('p', ['x']);
  const b = runtime('u1');
  onBadge.badge.follow(b);
  b.signOut();
  await tick();
  assert.equal(onBadge.calls.counts.at(-1), 0);
});

test('a choice or a clear made while the saved state is read is not undone by it', async () => {
  const { badge } = fake(JSON.stringify({ on: true, seen: { 'mac:p': ['x'] } }));
  const loading = badge.load();
  badge.disable();
  badge.clear();
  await loading;
  assert.deepEqual([badge.on(), badge.total()], [false, 0]);
});

test('an empty live report and a removed pair beat any counts still being read from storage', async () => {
  const { badge, calls } = fake(
    JSON.stringify({
      on: true,
      seen: {
        'mac:p': [markOf('old wait')],
        'mac:q': [markOf('retired computer')],
        'mac:r': [markOf('still waiting')],
      },
    }),
  );
  const loading = badge.load();
  badge.mac('p', []);
  badge.keep(['p', 'r']);
  await loading;
  assert.equal(badge.total(), 1);
  assert.deepEqual(calls.counts, [1]);
});

test('a grant after Disable or account replacement cannot turn the badge on', async () => {
  let allow!: (value: boolean) => void;
  const counts: number[] = [];
  const badge = createBadge({
    port: { request: () => new Promise((resolve) => (allow = resolve)), set: async (n) => void counts.push(n) },
    store: { read: async () => null, write: async () => {} },
  });
  const replaced = badge.enable();
  badge.disable();
  allow(true);
  assert.equal(await replaced, false);
  assert.equal(badge.on(), false);
  let state: any = { user: { id: 'previous' }, pairs: [{ pairId: 'p' }] };
  let changed = () => {};
  badge.follow({ snapshot: () => state, subscribe: (fn) => ((changed = fn), () => {}) });
  badge.mac('p', ['prior account']);
  const again = badge.enable();
  state = { user: { id: 'replacement' }, pairs: [{ pairId: 'p' }] };
  changed();
  allow(true);
  assert.equal(await again, false);
  assert.equal(badge.total(), 0);
  assert.deepEqual(counts, [0], 'Disable reset the icon once; the later account replacement leaves it alone');
});

test('what is kept stays small', async () => {
  const { badge, calls } = fake();
  await badge.enable();
  const many = Array.from({ length: 100 }, (_, i) => `chat-${i}`);
  badge.mac('p', many);
  badge.mac(
    'q',
    many.map((id) => `q-${id}`),
  );
  badge.host(
    'home',
    many.map((id) => `h-${id}`),
  );
  await tick();
  assert.equal(badge.total(), 3 * MAX_WAITING);
  assert.ok(calls.value.length < 2048, String(calls.value.length));
  for (let i = 0; i < 20; i++)
    badge.host(
      `computer-${i}`,
      many.map((id) => `h-${i}-${id}`),
    );
  await tick();
  assert.ok(Buffer.byteLength(calls.value) <= 2048);
  assert.equal(JSON.parse(calls.value).seen['host:computer-19'].length, MAX_WAITING);
});

test('signing out forgets everything; a removed computer takes its count with it', async () => {
  const { badge } = fake();
  await badge.enable();
  let snap: any = { user: { id: 'u' }, pairs: [{ pairId: 'p' }, { pairId: 'q' }] };
  let heard: () => void = () => {};
  badge.follow({ snapshot: () => snap, subscribe: (fn: () => void) => ((heard = fn), () => {}) });
  badge.mac('p', ['a']);
  badge.mac('q', ['b']);
  badge.host('home', ['c']);
  snap = { user: { id: 'u' }, pairs: [{ pairId: 'p' }] };
  heard();
  assert.equal(badge.total(), 2);
  heard();
  badge.keep(['p']);
  assert.equal(badge.total(), 2);
  snap = { user: null, pairs: [] };
  heard();
  assert.equal(badge.total(), 0);
  const early = fake();
  let launch: any = { user: null, pairs: [] };
  early.badge.mac('p', ['a']);
  early.badge.follow({ snapshot: () => launch, subscribe: (fn: () => void) => ((heard = fn), () => {}) });
  launch = { user: { id: 'u' }, pairs: [{ pairId: 'p' }] };
  heard();
  assert.equal(early.badge.total(), 1, 'a launch that is still restoring forgets nothing');
  early.badge.keep([]);
  assert.equal(early.badge.total(), 0);
});

test('the phone asks for the badge permission only when it is turned on, and keeps the choice in the keychain', async () => {
  const badge = createProductionBadge();
  await badge.load();
  assert.deepEqual(native.asked, []);
  assert.equal(await badge.enable(), true);
  assert.deepEqual(native.asked, [{ ios: { allowAlert: false, allowSound: false, allowBadge: true } }]);
  badge.mac('p', ['a']);
  await tick();
  assert.equal(native.counts.at(-1), 1);
  assert.equal(JSON.parse(native.secure.get('appBadge')).on, true);
  for (const answer of [{ granted: false }, { granted: true }, { granted: true, ios: { allowsBadge: false } }]) {
    native.answer = answer;
    assert.equal(await createProductionBadge().enable(), false);
  }
});

async function mount(element: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  await flush();
  return {
    host,
    render: async (next: any) => act(async () => root.render(next)),
    done: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const hostCard = (chatId: string) => ({
  chatId,
  epoch: 1,
  requestId: chatId,
  cardKind: 'permission' as const,
  at: 1,
  summary: { tool: 'fixture', line: 'Fixture approval' },
  options: [],
});

test('only the Host that answered an explicit pending-list request can change its last count', async () => {
  const { badge } = fake(JSON.stringify({ on: true, seen: { 'host:offline': [markOf('persisted')] } }));
  const cards = createCardStore();
  const ids = ['online', 'offline', 'unpaired'];
  const direct = {
    cards,
    phones: { records: () => ids.map((machineId) => ({ machineId })), hostKeyOf: (id: string) => (id === 'unpaired' ? null : id) },
  } as Parameters<typeof reportHostBadges>[1];
  cards.addMac('offline', hostCard('cached Mac notice'));
  cards.setPending('online', [hostCard('a'), hostCard('b'), hostCard('c')]);
  cards.settle(cardId('online', 'b', 'b'), { kind: 'unreachable', optionId: 'allow' });
  cards.close(cardId('online', 'c', 'c'), { kind: 'closed', line: 'Answered' });
  reportHostBadges(badge, direct);
  await badge.load();
  assert.equal(badge.total(), 3, 'a live card, an unreachable card, and the prior offline count');
  cards.setPending('offline', []);
  reportHostBadges(badge, direct);
  assert.equal(badge.total(), 2, 'an explicit empty result clears only its own count');
  ids.splice(0, 1);
  reportHostBadges(badge, direct);
  assert.equal(badge.total(), 0, 'an unenrolled Host no longer contributes');
});

test('Settings shows the switch only where a badge exists, and says a refusal under it', async (t) => {
  t.after(() => provideBadge(null));
  provideBadge(null);
  const none = await mount(createElement(BadgeSetting));
  assert.equal(none.host.textContent, '');
  await none.done();
  for (const allowed of [false, true]) {
    const { badge } = fake(null, allowed);
    provideBadge(badge);
    const v = await mount(createElement(BadgeSetting));
    assert.match(v.host.textContent!, /Badge app iconCounts chats waiting on you/);
    const flip = () => v.host.querySelector('[aria-label="Badge app icon"]') as HTMLElement;
    await act(async () => flip().click());
    await flush();
    assert.equal(badge.on(), allowed);
    assert.equal(v.host.textContent!.includes(BADGE_REFUSED), !allowed);
    if (allowed) {
      await act(async () => flip().click());
      assert.equal(badge.on(), false);
    }
    await v.done();
  }
});

test('the home reports the live list of the selected Mac and the machines’ cards, never a list that is not live', async (t) => {
  t.after(() => provideBadge(null));
  const { badge } = fake();
  provideBadge(badge);
  const Probe = (p: any) => (useBadgeReport(p), null);
  const chats = [
    { id: 'a', state: 'waiting' },
    { id: 'b', state: 'idle' },
  ];
  const cards = createCardStore();
  cards.setPending('m1', [hostCard('c'), hostCard('acp:kimi:k')]);
  const direct = { cards, subscribe: cards.subscribe, phones: { records: () => [{ machineId: 'm1' }], hostKeyOf: () => 'm1' } };
  const base = { pairId: 'p', chats, live: false, direct: null };
  const v = await mount(createElement(Probe, base));
  assert.equal(badge.total(), 0);
  await v.render(createElement(Probe, { ...base, live: true }));
  assert.equal(badge.total(), 1);
  await v.render(createElement(Probe, { ...base, live: true, direct }));
  assert.equal(badge.total(), 3);
  for (const missing of [{ chats: null }, { pairId: null }]) await v.render(createElement(Probe, { ...base, live: true, ...missing }));
  assert.equal(badge.total(), 3);
  provideBadge(null);
  await v.render(createElement(Probe, { ...base, live: true, direct, chats: [] }));
  assert.equal(badge.total(), 3);
  await v.done();
});
