// How a chat's account is worded (src/harness/chatAccountLabel.ts): the name the user gave it first, else its email, else its plan; an email not yet verified is never shown; an account not in the list shows its id.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatAccountLabel } from '../src/harness/chatAccountLabel.ts';
import { accountName } from '../src/harness/accounts.ts';

const acct = (id: string, over: object = {}) =>
  ({ id, harness: 'claude', email: `${id}@example.test`, plan: 'Max', kind: 'subscription', status: 'ok', ...over }) as any;
const on = (id: string, serving = id) => ({ id, pinned: id !== serving, serving });

test('an account is named by what the user called it, else its email, else its plan', () => {
  const list = [acct('a', { name: 'Work' }), acct('b'), acct('c', { email: null }), acct('d', { unverified: true, name: 'Side' })];
  assert.equal(chatAccountLabel(on('a'), list), 'Work');
  assert.equal(chatAccountLabel(on('b'), list), 'b@example.test');
  assert.equal(chatAccountLabel(on('c'), list), 'Max');
  // a name is the user's own, so it shows even while the email is unverified
  assert.equal(chatAccountLabel(on('d'), list), 'Side');
  assert.equal(chatAccountLabel(on('d'), [acct('d', { unverified: true })]), 'Max');
  // nothing to call it by: as every surface words an account with nothing to show
  const bare = acct('e', { email: null, plan: null });
  assert.equal(chatAccountLabel(on('e'), [bare]), accountName(bare));
  assert.equal(chatAccountLabel(on('gone'), list), 'gone');
  assert.equal(chatAccountLabel(null, list), null);
});

test('a pinned account that cannot serve is named with the one serving, both by name', () => {
  const list = [acct('a', { name: 'Work' }), acct('b', { name: 'Home' })];
  assert.equal(chatAccountLabel({ id: 'a', pinned: true, serving: 'b' }, list), 'Pinned to Work · now on Home');
});
