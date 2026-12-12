// Paid-access limit offers (src/session/harness/billing.ts, src/harness/limitOfferStore.ts) survive renderer reloads
// and sibling windows via persisted offer records, and wait for Claude Code's account list before judging fallback.
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { called, fx, reset, tick } from './support/harness-logic-fakes.ts';
import {
  createLimitOfferStore,
  LIMIT_OFFERS_KEY,
  offerExpiry,
  UNKNOWN_RESET_TTL_MS,
  type LimitOfferStorage,
} from '../src/harness/limitOfferStore.ts';

mock.module(new URL('../src/session/harness/claude.ts', import.meta.url).href, {
  namedExports: {
    recheckClaude: async () => {},
    ...Object.fromEntries(
      ['addClaudeAccount', 'pinClaudeChat', 'reloginClaudeAccount', 'removeClaudeAccount', 'switchClaudeAccount'].map((n) => [n, () => {}]),
    ),
  },
});

const future = () => Math.floor(Date.now() / 1000) + 3600;
const fire = () => fx.listeners.forEach((l) => l(fx.state, fx.state));
const seg = (harness: string, nativeId: string) => ({ harness, nativeId, start: 0, count: null, model: null, handoff: null });

function makeStorage(seed: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(seed));
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  };
}

let loadSeq = 0;
async function loadBillingFresh() {
  return import(`../src/session/harness/billing.ts?reload=${++loadSeq}`);
}

const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const setGlobalStorage = (storage: Storage | undefined) => {
  if (storage === undefined) {
    Reflect.deleteProperty(globalThis, 'window');
  } else {
    Object.defineProperty(globalThis, 'window', { value: { localStorage: storage }, configurable: true, writable: true });
  }
};

let stop: (() => void) | undefined;

beforeEach(() => {
  stop?.();
  stop = undefined;
  reset();
  fx.native.claude = { apiKey: async () => ({ mode: 'subscription', set: false }) };
});

afterEach(() => {
  stop?.();
  stop = undefined;
  if (origWindow) Object.defineProperty(globalThis, 'window', origWindow);
  else Reflect.deleteProperty(globalThis, 'window');
});

test('original repro: reloading MoPilot does not re-toast an already-offered Claude Code or Codex subscription limit', async () => {
  const storage = makeStorage();
  setGlobalStorage(storage);

  const claudeReset = future() + 100;
  const codexReset = future() + 200;

  // First window run: Claude Code 5h window hits 100% and offers MoPilot credits once.
  const first = await loadBillingFresh();
  stop = first.startLimitWatch();
  await tick();
  fx.state.route = { name: 'home' };
  fx.state.newChatFamily = 'claude';
  fx.mopilot.signedIn = true;
  fx.state.claude.status = {
    state: 'ready',
    usage: { windows: [{ label: '5h', usedPercent: 100, resetsAt: claudeReset }], at: Date.now() },
  };
  fx.state.claudeAccounts = { active: 'default', autoSwitch: true, accounts: [{ id: 'default', loggedIn: true, checked: true }] };
  fire();
  assert.equal(called('toast').length, 1);
  assert.equal(called('toast')[0][0], 'Claude Code has reached its subscription limit');

  // Codex also hits 100% and offers once.
  fx.state.newChatFamily = 'codex';
  const codexLimits = { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: codexReset }, at: Date.now() };
  Object.assign(fx.state, {
    conn: 'ready',
    rateLimits: { rateLimits: codexLimits },
    account: { type: 'chatgpt' },
    accounts: {
      active: 'sub',
      autoSwitch: true,
      accounts: [
        { id: 'sub', kind: 'chatgpt', status: 'ok', limits: codexLimits },
        { id: 'credits', kind: 'apiKey', status: 'ok', mopilot: true },
      ],
    },
  });
  fire();
  assert.equal(called('toast').length, 2);
  assert.equal(called('toast')[1][0], 'Codex has reached its subscription limit');

  // Simulate renderer reload: clean up, reset store/toast history, load a fresh billing module sharing localStorage.
  stop?.();
  stop = undefined;
  reset();
  fx.native.claude = { apiKey: async () => ({ mode: 'subscription', set: false }) };

  const reloaded = await loadBillingFresh();
  stop = reloaded.startLimitWatch();
  await tick();
  fx.state.route = { name: 'home' };
  fx.state.newChatFamily = 'claude';
  fx.mopilot.signedIn = true;
  fx.state.claude.status = {
    state: 'ready',
    usage: { windows: [{ label: '5h', usedPercent: 100, resetsAt: claudeReset }], at: Date.now() },
  };
  fx.state.claudeAccounts = { active: 'default', autoSwitch: true, accounts: [{ id: 'default', loggedIn: true, checked: true }] };
  fire();

  fx.state.newChatFamily = 'codex';
  Object.assign(fx.state, {
    conn: 'ready',
    rateLimits: { rateLimits: codexLimits },
    account: { type: 'chatgpt' },
    accounts: {
      active: 'sub',
      autoSwitch: true,
      accounts: [
        { id: 'sub', kind: 'chatgpt', status: 'ok', limits: codexLimits },
        { id: 'credits', kind: 'apiKey', status: 'ok', mopilot: true },
      ],
    },
  });
  fire();

  assert.equal(called('toast').length, 0, 'already-offered windows must stay quiet across reloads');

  // A new window (later resetsAt) still fires once after reload.
  fx.state.newChatFamily = 'claude';
  fx.state.claude.status = {
    state: 'ready',
    usage: { windows: [{ label: '5h', usedPercent: 100, resetsAt: claudeReset + 18_000 }], at: Date.now() },
  };
  fire();
  assert.equal(called('toast').length, 1);
  assert.equal(called('toast')[0][0], 'Claude Code has reached its subscription limit');
});

test('I1: window ordering differences across reload do not re-trigger the same exhausted offer', async () => {
  const storage = makeStorage();
  setGlobalStorage(storage);
  const t1 = future() + 300;
  const t2 = future() + 900;

  const first = await loadBillingFresh();
  stop = first.startLimitWatch();
  await tick();
  fx.state.newChatFamily = 'claude';
  fx.mopilot.signedIn = true;
  fx.state.claudeAccounts = { active: 'default', autoSwitch: true, accounts: [{ id: 'default', loggedIn: true, checked: true }] };
  fx.state.claude.status = {
    state: 'ready',
    usage: {
      windows: [
        { label: '5h', usedPercent: 100, resetsAt: t1 },
        { label: 'Weekly', usedPercent: 100, resetsAt: t2 },
      ],
      at: Date.now(),
    },
  };
  fire();
  assert.equal(called('toast').length, 1);

  stop?.();
  stop = undefined;
  reset();
  fx.native.claude = { apiKey: async () => ({ mode: 'subscription', set: false }) };

  const reloaded = await loadBillingFresh();
  stop = reloaded.startLimitWatch();
  await tick();
  fx.state.newChatFamily = 'claude';
  fx.mopilot.signedIn = true;
  fx.state.claudeAccounts = { active: 'default', autoSwitch: true, accounts: [{ id: 'default', loggedIn: true, checked: true }] };
  fx.state.claude.status = {
    state: 'ready',
    usage: {
      windows: [
        { label: 'Weekly', usedPercent: 100, resetsAt: t2 },
        { label: '5h', usedPercent: 100, resetsAt: t1 },
      ],
      at: Date.now(),
    },
  };
  fire();
  assert.equal(called('toast').length, 0, 'reordered identical exhausted windows must not re-toast');
});

test('I2/B1: reload waits for Claude accounts list before offering paid access so another subscription is not missed', async () => {
  const storage = makeStorage();
  setGlobalStorage(storage);

  const billing = await loadBillingFresh();
  stop = billing.startLimitWatch();
  await tick();
  fx.state.newChatFamily = 'claude';
  fx.mopilot.signedIn = true;
  fx.state.claude.status = {
    state: 'ready',
    usage: { windows: [{ label: '5h', usedPercent: 100, resetsAt: future() + 500 }], at: Date.now() },
  };
  // Initial store state before native.claude.accounts() resolves on boot/reload
  fx.state.claudeAccounts = { active: 'default', autoSwitch: true, accounts: [] };
  fire();
  assert.equal(called('toast').length, 0, 'must wait for account list before judging fallback');

  // Accounts list lands with a second signed-in subscription that has quota: auto-switch covers it, so still no toast.
  fx.state.claudeAccounts = {
    active: 'default',
    autoSwitch: true,
    accounts: [
      { id: 'default', loggedIn: true, checked: true, authMethod: 'claude.ai' },
      { id: 'second', loggedIn: true, checked: true, authMethod: 'claude.ai' },
    ],
  };
  fire();
  assert.equal(called('toast').length, 0);
});

test('pinned chat limit offer is also suppressed across reloads', async () => {
  const storage = makeStorage();
  setGlobalStorage(storage);
  const resetAt = future() + 700;
  const CL = 'claude:pinned-reload';
  const setupPinned = () => {
    fx.state.route = { name: 'home' };
    fx.state.newChatFamily = 'codex';
    fx.mopilot.signedIn = true;
    fx.state.claude.status = { state: 'ready', usage: { windows: [{ label: '5h', usedPercent: 10, resetsAt: future() }] } };
    fx.state.claudeAccounts = {
      active: 'a',
      autoSwitch: false,
      accounts: [
        { id: 'a', loggedIn: true, checked: true, email: 'a@x' },
        { id: 'b', loggedIn: true, checked: true, email: 'b@x' },
      ],
    };
    fx.state.claudeUsage = { b: { windows: [{ label: '5h', usedPercent: 100, resetsAt: resetAt }], source: 'live', at: Date.now() } };
    fx.state.claudeChats = { [CL]: { id: 'b', pinned: true } };
    fx.state.runtime = { [CL]: {} };
    fx.state.segments = { [CL]: [seg('claude', CL)] };
    fx.state.prefs.limitAsk = { claude: true };
  };

  const first = await loadBillingFresh();
  stop = first.startLimitWatch();
  await tick();
  setupPinned();
  fire();
  assert.equal(called('toast').length, 1);

  stop?.();
  stop = undefined;
  reset();
  fx.native.claude = { apiKey: async () => ({ mode: 'subscription', set: false }) };

  const reloaded = await loadBillingFresh();
  stop = reloaded.startLimitWatch();
  await tick();
  setupPinned();
  fire();
  assert.equal(called('toast').length, 0);
});

test('B1/B3: offerExpiry uses the latest numeric reset when all windows report one, else bounds with fallback TTL', () => {
  const now = 1_700_000_000_000;
  assert.equal(offerExpiry([{ resetsAt: 1_700_003_600 }, { resetsAt: 1_700_007_200 }], now), 1_700_007_200_000);
  assert.equal(offerExpiry([{ resetsAt: null }], now), now + UNKNOWN_RESET_TTL_MS);
  assert.equal(offerExpiry([{ resetsAt: Number.NaN }, { resetsAt: 0 }], now), now + UNKNOWN_RESET_TTL_MS);
  assert.equal(offerExpiry([], now), now + UNKNOWN_RESET_TTL_MS);
  // mixed windows: a known reset further ahead than the fallback TTL is kept
  const farReset = Math.floor((now + UNKNOWN_RESET_TTL_MS * 2) / 1000);
  assert.equal(offerExpiry([{ resetsAt: null }, { resetsAt: farReset }], now), farReset * 1000);
});

test('W1/A6/I3: shared storage merges concurrent windows, expires at the exact reset boundary, and caps entries', () => {
  let now = 10_000;
  const storage = makeStorage();
  const winA = createLimitOfferStore({ storage: () => storage, now: () => now, maxEntries: 2 });
  const winB = createLimitOfferStore({ storage: () => storage, now: () => now, maxEntries: 2 });

  // Already-expired or non-finite timestamps are ignored
  winA.mark('expired', now);
  winA.mark('nan', Number.NaN);
  assert.equal(winA.has('expired'), false);

  // W1: Window A writes k1; Window B sees it immediately and writes k2 without losing k1
  winA.mark('k1', now + 1000);
  assert.equal(winB.has('k1'), true);
  assert.equal(winB.has('k1'), true, 'second lookup hits in-memory held cache');
  winB.mark('k2', now + 2000);
  assert.equal(winA.has('k2'), true);

  // Extending an existing key keeps the later expiry; a shorter one cannot shorten it
  winA.mark('k1', now + 500);
  winA.mark('k1', now + 1500);

  // A6: exact expiry boundary (now === expiresAt is expired)
  now = 10_000 + 1500;
  assert.equal(winA.has('k1'), false);
  assert.equal(winB.has('k1'), false);
  assert.equal(winA.has('k2'), true);

  // I3: writing past maxEntries keeps the latest-expiring entries and drops the earliest
  winA.mark('k3', now + 3000);
  winA.mark('k4', now + 4000);
  const raw = JSON.parse(storage.getItem(LIMIT_OFFERS_KEY) ?? '{}');
  assert.deepEqual(Object.keys(raw).sort(), ['k3', 'k4']);
  const reloaded = createLimitOfferStore({ storage: () => storage, now: () => now, maxEntries: 2 });
  assert.equal(reloaded.has('k2'), false);
  assert.equal(reloaded.has('k3'), true);
  assert.equal(reloaded.has('k4'), true);

  // I3: marking a shorter-lived window (e.g. 5h) at maxEntries capacity retains the new id instead of self-evicting
  const capStorage = makeStorage();
  const capped = createLimitOfferStore({ storage: () => capStorage, now: () => now, maxEntries: 2 });
  capped.mark('weekly-1', now + 7 * 86_400_000);
  capped.mark('weekly-2', now + 8 * 86_400_000);
  capped.mark('5h-1', now + 5 * 3_600_000);
  assert.equal(capped.has('5h-1'), true, 'newly marked shorter-lived window must not be self-evicted');
  assert.equal(capped.has('weekly-2'), true);
  assert.equal(capped.has('weekly-1'), false);
  const cappedReloaded = createLimitOfferStore({ storage: () => capStorage, now: () => now, maxEntries: 2 });
  assert.equal(cappedReloaded.has('5h-1'), true);
  assert.equal(cappedReloaded.has('weekly-2'), true);
  // Looking up a shorter-lived stored entry when held is already at capacity also keeps it in held
  const other = createLimitOfferStore({ storage: () => capStorage, now: () => now, maxEntries: 1 });
  other.mark('weekly-9', now + 9 * 86_400_000);
  // Seed storage directly with a shorter-lived key alongside weekly-9
  capStorage.setItem(LIMIT_OFFERS_KEY, JSON.stringify({ '5h-2': now + 1000, 'weekly-9': now + 9 * 86_400_000 }));
  assert.equal(other.has('5h-2'), true);
  assert.equal(other.has('5h-2'), true);

  // A held entry that expires before another mark is not revived into storage
  now += 3000;
  winA.mark('k5', now + 5000);
  assert.equal(winA.has('k3'), false);
  assert.equal(winA.has('k4'), true);
  assert.equal(winA.has('k5'), true);
});

test('W3: missing, throwing, and corrupt localStorage never crash and retain in-memory suppression', () => {
  let now = 20_000;

  // Missing global localStorage (Node / restricted environment)
  setGlobalStorage(undefined);
  const noStorage = createLimitOfferStore({ now: () => now });
  assert.equal(noStorage.has('a'), false);
  noStorage.mark('a', now + 5000);
  assert.equal(noStorage.has('a'), true);

  // Throwing window.localStorage getter (SecurityError)
  Object.defineProperty(globalThis, 'window', {
    value: Object.defineProperty({}, 'localStorage', {
      get() {
        throw new Error('storage blocked');
      },
      configurable: true,
    }),
    configurable: true,
    writable: true,
  });
  const blocked = createLimitOfferStore({ now: () => now });
  assert.equal(blocked.has('b'), false);
  blocked.mark('b', now + 5000);
  assert.equal(blocked.has('b'), true);

  // window present with incomplete localStorage stub (no getItem/setItem)
  Object.defineProperty(globalThis, 'window', { value: { localStorage: {} }, configurable: true, writable: true });
  const incomplete = createLimitOfferStore({ now: () => now });
  assert.equal(incomplete.has('stub'), false);
  incomplete.mark('stub', now + 5000);
  assert.equal(incomplete.has('stub'), true);

  // Corrupt JSON, non-object roots, and invalid/expired values are ignored without crashing
  for (const bad of ['{', '[]', '"text"', 'null', '42']) {
    const s = makeStorage({ [LIMIT_OFFERS_KEY]: bad });
    const store = createLimitOfferStore({ storage: () => s, now: () => now });
    assert.equal(store.has('x'), false);
  }
  const mixed = makeStorage({
    [LIMIT_OFFERS_KEY]: JSON.stringify({ live: now + 1000, past: now - 1, str: 'nope', nil: null }),
  });
  const fromMixed = createLimitOfferStore({ storage: () => mixed, now: () => now });
  assert.equal(fromMixed.has('live'), true);
  assert.equal(fromMixed.has('past'), false);
  assert.equal(fromMixed.has('str'), false);

  // Throwing getItem and setItem preserve in-memory held entries
  const broken: LimitOfferStorage = {
    getItem: () => {
      throw new Error('read failed');
    },
    setItem: () => {
      throw new Error('quota exceeded');
    },
  };
  const resilient = createLimitOfferStore({ storage: () => broken, now: () => now });
  assert.equal(resilient.has('c'), false);
  resilient.mark('c', now + 5000);
  assert.equal(resilient.has('c'), true);
});
