// The offer to pay for access once a subscription runs out (src/session/harness/billing.ts) reads which logins the user paused, so it waits until the notes are read: until then a paused login would count as one that takes over, and the offer would be missed.
import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { called, fx, reset } from './support/harness-logic-fakes.ts';

mock.module(new URL('../src/session/harness/claude.ts', import.meta.url).href, {
  namedExports: {
    recheckClaude: async () => {},
    ...Object.fromEntries(
      ['addClaudeAccount', 'pinClaudeChat', 'reloginClaudeAccount', 'removeClaudeAccount', 'switchClaudeAccount'].map((n) => [n, () => {}]),
    ),
  },
});
const billing = await import('../src/session/harness/billing.ts');
const notes = await import('../src/session/harness/accountMeta.ts');

const fire = () => fx.listeners.forEach((l) => l(fx.state, fx.state));
beforeEach(() => {
  reset();
  notes.resetAccountMeta();
});

function outOfUsage() {
  fx.state.newChatFamily = 'claude';
  fx.mopilot.signedIn = true;
  fx.state.claude.status = {
    state: 'ready',
    usage: { windows: [{ label: 'Weekly', usedPercent: 100, resetsAt: Math.floor(Date.now() / 1000) + 3600 }] },
  };
  fx.state.claudeAccounts = {
    active: 'morgan',
    autoSwitch: true,
    accounts: [
      { id: 'other', email: 'other@example.test', authMethod: 'claude.ai', loggedIn: true },
      { id: 'morgan', email: 'morgan@example.test', authMethod: 'claude.ai', loggedIn: true },
    ],
  };
}

test('no offer is weighed before the notes are read; once they say the other login is paused, it is made', async () => {
  let answer: (list: object) => void = () => undefined;
  fx.native.accountMeta = {
    list: () => new Promise((r) => (answer = r)),
    onChanged: () => () => undefined,
  };
  fx.native.claude = { apiKey: async () => ({ mode: 'subscription', set: false }) };
  outOfUsage();
  const stop = billing.startLimitWatch();
  fire();
  assert.equal(called('toast').length, 0, 'the notes are not read yet');
  answer({ '["claude","other"]': { paused: true } });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(called('toast')[0]?.[0], 'Claude Code has reached its subscription limit');
  stop();
});

test('a watch stopped before the notes arrive weighs nothing', async () => {
  let answer: (list: object) => void = () => undefined;
  fx.native.accountMeta = {
    list: () => new Promise((r) => (answer = r)),
    onChanged: () => () => undefined,
  };
  fx.native.claude = { apiKey: async () => ({ mode: 'subscription', set: false }) };
  outOfUsage();
  billing.startLimitWatch()();
  answer({ '["claude","other"]': { paused: true } });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(called('toast').length, 0);
});
