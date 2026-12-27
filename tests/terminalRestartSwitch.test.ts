// The two account switches (src/store/accounts.ts, Claude's accounts.ts): only one that worked offers the terminal restart.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadStore, callsOf, impl, resetAll, bootImpls } from './support/store-harness.ts';

const { store: S, resetState } = await loadStore();
const { switchClaudeAccount } = await import('../src/session/harness/claude/accounts.ts');
const settled = () => new Promise((r) => setTimeout(r, 0));
const refused = () => Promise.reject(new Error('gone'));

beforeEach(() => {
  resetState();
  resetAll();
  bootImpls();
  impl['terminalChats.oldAccount'] = async () => ({ count: 0, working: 0, startOver: 0 });
});

test('a Codex and a Claude switch each ask about their terminals', async () => {
  impl['accounts.switchTo'] = async () => ({ active: 'b', accounts: [], login: null });
  impl['claude.setActiveAccount'] = async () => ({ active: 'b', accounts: [] });
  await S.switchAccount('b');
  await switchClaudeAccount('b');
  await settled();
  assert.deepEqual(callsOf('terminalChats.oldAccount'), [['codex'], ['claude']]);
});

test('a switch that failed asks nothing', async () => {
  impl['accounts.switchTo'] = refused;
  impl['claude.setActiveAccount'] = refused;
  await S.switchAccount('b');
  await switchClaudeAccount('b');
  await settled();
  assert.deepEqual(callsOf('terminalChats.oldAccount'), []);
});
