// Whether the Codex pool signs a new chat's requests while the main app-server holds no login (Accounts.servesNewChat,
// electron/identity/accounts/routing.cjs): the check harness pickers (Global Auto, start_session "auto", scheduled runs)
// use so they never move a chat onto a Codex that would answer 401. Codex and the relay are faked; data is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sub } from './support/electron-accounts.ts';

const homes = { b: 'b@example.com', c: 'c@example.com' };
/** A running relay, as far as routing asks (the pool stops it when the test ends). */
const relay = () => ({ stop: () => {}, dropSession: () => {} });
const expire = (a: any, id: string) => a.setStatus(a.get(id), 'expired', 'Your sign-in expired.');

test('the active account signed in serves a new chat; a key it is set to reaches threads through its provider', (t) => {
  const { a } = setup(t, { state: { accounts: [sub('b')] }, homes });
  assert.equal(a.servesNewChat(), true);
  a.state.accounts.push({ id: 'k', kind: 'apiKey', email: null, status: 'ok', addedAt: 1 });
  a.state.active = 'k';
  assert.equal(a.servesNewChat(), true);
});

test('the reported repro: an expired ChatGPT login and an added key the pool is not set to serve nothing', (t) => {
  const { a } = setup(t, { state: { accounts: [{ id: 'k', kind: 'apiKey', email: null, status: 'ok', addedAt: 1 }] } });
  a.relay = relay();
  expire(a, 'default');
  assert.equal(a.active().id, 'default');
  assert.equal(a.servesNewChat(), false);
});

test('an expired active login: another healthy ChatGPT login serves only when the relay would place the chat there', (t) => {
  const { a } = setup(t, { state: { pool: 'single', autoSwitch: true, accounts: [sub('b')] }, homes });
  expire(a, 'default');
  // no relay: requests go out with the app-server's missing sign-in
  a.relay = null;
  assert.equal(a.servesNewChat(), false);
  a.relay = relay();
  assert.equal(a.servesNewChat(), true, 'auto-switch moves the chat to b');
  // "Stop" in a single pool keeps a new chat on the expired active login
  a.state.autoSwitch = false;
  assert.equal(a.servesNewChat(), false);
  // a spread pool still places a new chat on the healthy login
  a.state.pool = 'spread';
  assert.equal(a.servesNewChat(), true);
  // that login out of usage is not healthy
  a.markLimited(a.get('b'), 9e9);
  assert.equal(a.servesNewChat(), false);
});

test('one ChatGPT login is a pass-through: with it expired there is nothing to route to', (t) => {
  const { a } = setup(t, { state: { autoSwitch: true } });
  a.relay = relay();
  expire(a, 'default');
  assert.equal(a.servesNewChat(), false);
});
