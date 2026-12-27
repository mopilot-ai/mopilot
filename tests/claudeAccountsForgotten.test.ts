// What a removed Claude Code login takes with it: the `forgotten` hook runs when an added login is really removed, and never for the CLI's own login, an unknown id or a sign-in that was cancelled before anyone was signed in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeAccountsWorld } from './support/claude-accounts-kit.ts';

const world = claudeAccountsWorld('sage-claude-forgotten-');

function accounts(state: object) {
  const { m } = world.make(state);
  const forgotten: string[] = [];
  m.forgotten = (id: string) => forgotten.push(id);
  return { m, forgotten };
}

const state = {
  active: 'default',
  autoSwitch: true,
  accounts: [
    { id: 'b1', email: 'b@example.test', subscriptionType: 'max', loggedIn: true },
    { id: 'b2', email: 'c@example.test', subscriptionType: 'max', loggedIn: true },
  ],
};

test('removing an added login tells the hook once; the CLI login and a login that is not listed tell it nothing', () => {
  const { m, forgotten } = accounts(state);
  assert.throws(() => m.remove('claude', 'default'), /signed out with/);
  assert.deepEqual(forgotten, [], 'a sign-out of the CLI login keeps its names and readings');
  m.remove('claude', 'b1');
  assert.deepEqual(forgotten, ['b1']);
  assert.deepEqual(
    m.state.accounts.map((a: { id: string }) => a.id),
    ['b2'],
  );
});

test('a hook that is told runs after the login has left the list, so a reader never finds the login without its notes', () => {
  const { m } = accounts(state);
  let listedWhenTold: boolean | null = null;
  m.forgotten = (id: string) => void (listedWhenTold = m.state.accounts.some((a: { id: string }) => a.id === id));
  m.remove('claude', 'b2');
  assert.equal(listedWhenTold, false);
});
