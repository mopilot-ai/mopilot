// Every automatic pick of a login leaves a paused one out, and a login the user named is called by that name in main's sentences: Auto's login for a key, the login that stands in for a removed one, whether a new chat is served, what Global Auto reads an agent to have left, and what a removal forgets. Data is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup, sub } from './support/electron-accounts.ts';

const require = createRequire(import.meta.url);
const { remainingCapacity } = require('../shared/remainingCapacity.mjs');
const { codexInstance, CodexDriver } = require('../electron/identity/drivers/codex.cjs');
const { claudeInstances } = require('../electron/identity/drivers/claude.cjs');
const { unfit, quotaOf } = require('../electron/session/orchestration/autoHarness.cjs');
const { shortageOf } = require('../electron/session/orchestration/headroom.cjs');
const { decideClaudeSwitch } = require('../electron/identity/contract/switch.cjs');

const key = (id: string, extra: object = {}) => ({ id, kind: 'apiKey', status: 'ok', ...extra });
const notes = (paused: string[] = [], names: Record<string, string> = {}) => ({
  paused: (h: string, id: string) => h === 'codex' && paused.includes(id),
  get: (h: string, id: string) => (h === 'codex' && names[id] ? { name: names[id] } : null),
  claim: () => false,
  forget: () => {},
});

async function onKey(t: any, accounts: any[]) {
  const r = setup(t, {
    state: { active: 'k', pool: 'spread', autoSwitch: true, accounts: [key('k'), ...accounts] },
    defaultAuth: 'none',
    homes: { k: 'key:sk-k', s1: 's1@example.com', s2: 's2@example.com' },
  });
  await r.a.startRelay();
  r.a.autoPlan = { on: () => true, threaded: () => true };
  r.a.mainRequest = async () => ({});
  return r;
}

test('Auto chats on a key take the least used login that is not paused', async (t) => {
  const { a } = await onKey(t, [sub('s1', { limits: { used: 10 } }), sub('s2', { limits: { used: 40 } })]);
  assert.equal(a.planMain()?.id, 's1');
  a.meta = notes(['s1']);
  assert.equal(a.planMain()?.id, 's2');
  a.meta = notes(['s1', 's2']);
  assert.equal(a.planMain(), null);
  assert.equal(a.mainAccount()?.id, 'k');
});

test('the login that stands in for one that is gone is never a paused one while another is left, and is one when nothing else is', async (t) => {
  const { a } = setup(t, {
    state: { active: 'b', accounts: [sub('b'), sub('c', { limits: { used: 5 } }), sub('d', { limits: { used: 60 } })] },
    defaultAuth: 'none',
    homes: { b: 'b@example.com', c: 'c@example.com', d: 'd@example.com' },
  });
  assert.equal(a.fallbackFor(a.get('b')).id, 'c');
  a.meta = notes(['c']);
  assert.equal(a.fallbackFor(a.get('b')).id, 'd');
  // a paused login that is signed in still comes before none at all
  a.meta = notes(['c', 'd']);
  assert.equal(a.fallbackFor(a.get('b')).id, 'c');
  // and a paused one is behind a lapsed one that is not paused only by the pause: it ranks last
  a.get('d').status = 'expired';
  a.meta = notes(['c']);
  assert.equal(a.fallbackFor(a.get('b')).id, 'd');
  a.meta = null;
  assert.equal(a.fallbackFor(a.get('b')).id, 'c');
});

test('a new chat is served by the pool only through a login that is not paused', async (t) => {
  const { a } = setup(t, {
    state: { active: null, pool: 'spread', autoSwitch: true, accounts: [sub('b'), sub('c')] },
    defaultAuth: 'none',
    homes: { b: 'b@example.com', c: 'c@example.com' },
  });
  await a.startRelay();
  assert.equal(a.servesNewChat(), true);
  a.meta = notes(['b']);
  assert.equal(a.servesNewChat(), true);
  a.meta = notes(['b', 'c']);
  assert.equal(a.servesNewChat(), false);
});

test('Global Auto reads an agent whose only login with usage left is paused as having nothing left, and one out of usage as out', () => {
  const plan = (account: string, over: object = {}) => ({
    account,
    status: 'ok',
    limited: false,
    billing: 'subscription',
    left: 60,
    units: 1,
    ...over,
  });
  assert.deepEqual(remainingCapacity([plan('a'), plan('b', { paused: true })], 'claude'), {
    limited: false,
    payPerUse: null,
    fraction: 0.3,
    units: 0.6,
  });
  const only = remainingCapacity([plan('a', { paused: true })], 'claude');
  assert.deepEqual([only.limited, only.fraction, only.paused], [false, 0, true]);
  // one out and the other paused: nothing left, and not at its limit
  const mixed = remainingCapacity([plan('a', { limited: true }), plan('b', { paused: true })], 'claude');
  assert.deepEqual([mixed.limited, mixed.fraction, mixed.paused], [false, 0, true]);
  // every login out: out as before, never "paused"
  assert.equal(remainingCapacity([plan('a', { limited: true })], 'claude').paused, undefined);
  // spent pay per use: the plan logins carry Auto chats only when one of them is not paused
  const spent = { account: 'k', status: 'ok', limited: true, active: true, billing: 'apiKey' };
  assert.equal(remainingCapacity([spent, plan('a', { paused: true })], 'claude').payPerUse, 'apiKey');
  assert.equal(remainingCapacity([spent, plan('a')], 'claude').payPerUse, null);
});

test('the registry says a login is paused, for Claude Code and for Codex', async (t) => {
  const { a } = setup(t, { state: { accounts: [sub('b')] }, homes: { b: 'b@example.com' } });
  a.meta = notes(['b']);
  assert.equal(codexInstance(a.get('b'), null, false, Date.now(), true).paused, true);
  assert.equal(codexInstance(a.get('b'), null).paused, undefined);
  // the driver labels and flags the pool's logins the same way, and the one a chat is on
  const driver = new CodexDriver(a);
  a.meta = notes(['b'], { b: 'Work' });
  const ofB = driver.instances().find((i: any) => i.account === 'b');
  assert.deepEqual([ofB.paused, ofB.label], [true, 'Work']);
  assert.equal(driver.instances().find((i: any) => i.account === 'default').paused, undefined);
  a.state.active = 'b';
  assert.equal(driver.chatInstance(null).label, 'Work');
  // no login in use: every instance is listed, none is the chat's
  a.state.active = null;
  assert.equal(
    driver.instances().some((i: any) => i.active),
    false,
  );
  // a chat pinned to a login is on it, whichever is in use
  a.pins.set('t', { id: 'b' });
  assert.deepEqual([driver.chatInstance('t').account, driver.chatInstance('t').active], ['b', false]);
  a.state.accounts.length = 0;
  assert.equal(driver.chatInstance('u'), null);
  const view = {
    active: 'x',
    accounts: [
      { id: 'x', email: 'x@example.test', loggedIn: true, paused: true, name: 'Work' },
      { id: 'y', loggedIn: true },
    ],
  };
  const [x, y] = claudeInstances(view, null, false);
  assert.deepEqual([x.paused, x.label, y.paused, y.label], [true, 'Work', undefined, null]);
});

test("the name the user gave a login stands in main's sentences, the email when it has none", async (t) => {
  const { a, events } = setup(t, {
    state: { active: 'b', autoSwitch: true, accounts: [sub('b'), sub('c')], chatPins: { t: 'b' } },
    homes: { b: 'b@example.com', c: 'c@example.com' },
  });
  assert.equal(a.labelOf(a.get('b')), 'b@example.com');
  assert.equal(a.labelOf(null), null);
  a.meta = notes([], { b: 'Work' });
  assert.equal(a.labelOf(a.get('b')), 'Work');
  assert.equal(a.labelOf(a.get('c')), 'c@example.com');
  // a limit note names who ran out and who took over
  a.setStatus(a.get('b'), 'expired');
  assert.ok(events.some((e: any) => e.kind === 'expired' && e.email === 'Work'));
  // the driver labels its instances the same way
  assert.equal(codexInstance({ ...a.get('b'), name: 'Work' }, null).label, 'Work');
  // Claude Code's switch note
  const view = {
    active: 'a',
    autoSwitch: true,
    accounts: [
      { id: 'a', email: 'a@example.test', name: 'Home', loggedIn: true },
      { id: 'b', email: 'b@example.test', name: 'Work', loggedIn: true },
    ],
  };
  const d = decideClaudeSwitch({ account: 'a', view, marks: new Map() });
  assert.match(d.note, /on Home\. Continued on Work/);
});

test("a removed Codex login takes its notes and readings with it; the CLI's own login only signs out and keeps them", async (t) => {
  const { a } = setup(t, { state: { accounts: [sub('b')] }, homes: { b: 'b@example.com' } });
  a.mainRequest = async () => ({});
  const gone: string[] = [];
  a.meta = { ...notes(), forget: (h: string, id: string) => gone.push(`meta ${h} ${id}`) };
  a.history = { forget: (h: string, id: string) => gone.push(`history ${h} ${id}`), recordCodex: () => {} };
  await a.remove('default');
  assert.deepEqual(gone, []);
  await a.remove('b');
  assert.deepEqual(gone, ['meta codex b', 'history codex b']);
});

test('what Codex reports of a login is kept for its history whenever the pool tells the windows', async (t) => {
  const { a } = setup(t, {
    state: { accounts: [sub('b', { limits: { at: 1, primary: { usedPercent: 4, windowDurationMins: 300, resetsAt: 9e9 } } }), key('k')] },
    homes: { b: 'b@example.com', k: 'key:sk' },
  });
  const kept: unknown[][] = [];
  a.history = { recordCodex: (...args: unknown[]) => kept.push(args), forget: () => {} };
  a.changed();
  assert.deepEqual(
    kept.map(([id]) => id),
    ['b'],
  );
});

test('Global Auto leaves out an agent whose only logins with usage left are paused, and holds no session for it', async () => {
  const login = (account: string, over: object = {}) => ({
    account,
    status: 'ok',
    limited: false,
    billing: 'subscription',
    left: 60,
    units: 1,
    ...over,
  });
  const o: any = { usable: async () => true, lacks: () => false, headroomHold: () => true, now: () => 1000 };
  o.quota = (kind: string) => quotaOf({ claude: [login('a', { paused: true })], codex: [login('b')] }[kind as 'claude'], kind);
  assert.equal(await unfit(o, 'claude', []), 'has no login free for automatic picks (its logins are paused)');
  assert.equal(await unfit(o, 'codex', []), null);
  // waiting for usage would hold a session for a login nothing will use
  assert.equal(shortageOf({ o }, 'claude'), null);
  o.quota = () => ({ limited: false, payPerUse: null, fraction: 0.01, units: 1 });
  assert.equal(shortageOf({ o }, 'claude')?.left, 1);
});
