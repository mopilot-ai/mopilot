// A paused login keeps serving what is on it and is never picked by an automatic switch: the switching contract, Claude Code's
// policy and Codex's pool (pickFor, candidates). Data is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { setup, sub } from './support/electron-accounts.ts';
import { claudeAccountsWorld } from './support/claude-accounts-kit.ts';

const require = createRequire(import.meta.url);
const shared = require('../shared/switch.mjs');
const { decideClaudeSwitch, claudeLoginFor, autoPlanLogin } = require('../electron/identity/contract/switch.cjs');

const lane = (id: string, over: object = {}) => ({ id, provider: 'anthropic', billing: 'subscription', status: 'ok', ...over });
const login = (id: string, over: object = {}) => ({ id, email: `${id}@example.test`, authMethod: 'claude.ai', loggedIn: true, ...over });

test('an automatic switch skips a paused login and takes the next one', () => {
  const d = shared.onUnavailable({ from: lane('a', { limited: true }), candidates: [lane('b', { paused: true }), lane('c')] });
  assert.equal(d.to.id, 'c');
  assert.deepEqual(shared.onUnavailable({ from: lane('a', { limited: true }), candidates: [lane('b', { paused: true })] }), {
    action: 'none',
  });
});

test('Claude Code: a chat moves to a login that is not paused, and stays on its own paused login', () => {
  const view = { active: 'a', autoSwitch: true, accounts: [login('a'), login('b', { paused: true }), login('c')] };
  const d = decideClaudeSwitch({ account: 'a', view, marks: new Map() });
  assert.equal(d.action, 'switch');
  assert.equal(d.to, 'c');
  // a chat on the paused login keeps working on it while it can
  assert.equal(claudeLoginFor('b', view, new Map(), 1000), 'b');
  // out of usage, it is stood in for by one that is not paused
  const marks = new Map([['b', { limitedUntil: 5000 }]]);
  assert.equal(claudeLoginFor('b', view, marks, 1000), 'a');
  const onlyPaused = { ...view, accounts: [login('a', { paused: true }), login('b', { paused: true })] };
  assert.equal(claudeLoginFor('a', onlyPaused, new Map([['a', { limitedUntil: 5000 }]]), 1000), 'a');
});

test('Claude Code: an Auto chat on a key takes a subscription that is not paused, or its own paused one', () => {
  const base = { on: true, auto: true, keyPaid: true, pick: null, marks: new Map(), now: 1000 };
  const view = { active: 'a', accounts: [login('a', { paused: true }), login('b', { paused: true }), login('c')] };
  assert.equal(autoPlanLogin({ ...base, view, pick: 'b' }), 'b');
  assert.equal(autoPlanLogin({ ...base, view, pick: null }), 'a');
  const out = new Map([['a', { limitedUntil: 5000 }]]);
  assert.equal(autoPlanLogin({ ...base, view, marks: out }), 'c');
  // with every other login paused or out, nothing is taken over to
  const onlyPaused = { active: 'k', accounts: [login('k', { authMethod: 'console' }), login('a', { paused: true })] };
  assert.equal(autoPlanLogin({ ...base, view: onlyPaused }), null);
});

test('a login row of the accounts view says whether the user paused it', () => {
  const world = claudeAccountsWorld('paused-view-');
  const { m } = world.make({ active: 'default', autoSwitch: true, accounts: [{ id: 'b', email: 'b@example.test', loggedIn: true }] });
  const paused = (view: any) => Object.fromEntries(view.accounts.map((a: any) => [a.id, a.paused]));
  assert.deepEqual(paused(m.view()), { default: false, b: false });
  m.meta = { get: () => null, paused: (h: string, id: string) => h === 'claude' && id === 'b' };
  assert.deepEqual(paused(m.view()), { default: false, b: true });
  m.meta = { get: () => null, paused: (_h: string, id: string) => id === 'default' };
  assert.deepEqual(paused(m.view()), { default: true, b: false });
});

test('a login row of the accounts view carries the name the user gave it, for the CLI login and an added one', () => {
  const world = claudeAccountsWorld('named-view-');
  const { m } = world.make({ active: 'default', autoSwitch: true, accounts: [{ id: 'b', email: 'b@example.test', loggedIn: true }] });
  const names = (view: any) => Object.fromEntries(view.accounts.map((a: any) => [a.id, a.name]));
  assert.deepEqual(names(m.view()), { default: undefined, b: undefined });
  m.meta = { paused: () => false, get: (_h: string, id: string) => ({ name: `Name of ${id}` }) };
  assert.deepEqual(names(m.view()), { default: 'Name of default', b: 'Name of b' });
  // a login that reports no email is listed with none, named or not
  const { m: bare } = world.make({ active: 'default', accounts: [{ id: 'e', loggedIn: true }] });
  assert.equal(bare.view().accounts.find((a: any) => a.id === 'e').email, null);
});

const homes = { b: 'b@example.com', c: 'c@example.com' };

test('Codex: a new chat is never placed on a paused account, and a chat on one stays', (t) => {
  const { a } = setup(t, {
    state: { autoSwitch: true, pool: 'spread', accounts: [sub('b', { limits: { used: 5 } }), sub('c', { limits: { used: 50 } })] },
    homes,
  });
  a.get('default').limits = { used: 80 };
  a.meta = { get: () => null, paused: (h: string, id: string) => h === 'codex' && id === 'b' };
  // b has the most left but is paused: the next one with the most left takes the new chat
  assert.equal(a.pickFor('fresh', new Set()).id, 'c');
  // a chat already on b keeps it while it is healthy
  a.pins.set('old', { id: 'b', at: Date.now() });
  assert.equal(a.pickFor('old', new Set()).id, 'b');
  // out of usage, it moves on to the account in use, which is not paused; with that one out too, to the one with most left
  a.markLimited(a.get('b'), 9e9);
  assert.equal(a.pickFor('old', new Set()).id, 'default');
  a.markLimited(a.get('default'), 9e9);
  assert.equal(a.pickFor('old', new Set()).id, 'c');
});

test('Codex: a paused account is not a candidate to move to, an account that is not paused is', (t) => {
  const { a } = setup(t, { state: { autoSwitch: true, accounts: [sub('b'), sub('c')] }, homes });
  a.meta = { get: () => null, paused: (_h: string, id: string) => id === 'b' };
  assert.deepEqual(
    a.candidates(a.get('default')).map((x: any) => x.id),
    ['c'],
  );
  assert.equal(a.isPaused(a.get('b')), true);
  a.meta = null;
  assert.equal(a.isPaused(a.get('b')), false);
  assert.equal(a.candidates(a.get('default')).length, 2);
});
