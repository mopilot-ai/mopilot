// Which agent a new chat on a machine starts on (src/harness/hostAgent.ts): this Mac's rule (shared/harnessStart.mjs) over the machine's own readiness, and a row that reports none keeps the asked-for agent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentIdOf, chooseHostAgent } from '../src/harness/hostAgent.ts';
import type { MachineAgent } from '../src/lib/hostMachines.ts';

const agent = (id: string, state: MachineAgent['state'], reason = ''): MachineAgent => ({ id, label: id.toUpperCase(), state, reason });

test('a pick that is ready on the machine is used, and the ready ones are offered', () => {
  const c = chooseHostAgent(
    'claude',
    [agent('codex', 'signin', 'Sign in on box'), agent('claude', 'ready'), agent('kimi', 'ready')],
    'box',
  );
  assert.deepEqual(c, { harness: 'claude', offered: [agent('claude', 'ready'), agent('kimi', 'ready')], blocked: null, note: null });
});

test("a pick that can't run on the machine gives way by this Mac's rule, and says why in this Mac's words", () => {
  const c = chooseHostAgent('claude', [agent('claude', 'signin', 'Sign in on box'), agent('kimi', 'ready')], 'box');
  assert.equal(c!.harness, 'kimi');
  assert.equal(c!.blocked!.id, 'claude');
  assert.equal(c!.note, 'Claude Code isn’t signed in on box; new chats start in Kimi Code');
  // Codex and Claude Code stand in for each other before a basic agent, whatever order the machine lists them in
  const other = chooseHostAgent('codex', [agent('kimi', 'ready'), agent('claude', 'ready'), agent('codex', 'signin')], 'box')!;
  assert.equal(other.harness, 'claude');
  assert.equal(other.note, 'Codex isn’t signed in on box; new chats start in Claude Code');
  // a basic agent that can't run gives way to Codex first, as this Mac's basic default does
  const basic = chooseHostAgent('kimi', [agent('claude', 'ready'), agent('codex', 'ready'), agent('kimi', 'signin')], 'box')!;
  assert.equal(basic.harness, 'codex');
  assert.equal(basic.note, 'Kimi Code isn’t signed in on box; new chats start in Codex');
});

test('a pick the machine does not list is missing there', () => {
  const missing = chooseHostAgent('claude', [agent('kimi', 'ready')], 'box')!;
  assert.deepEqual(missing.blocked, { id: 'claude', label: 'Claude Code', state: 'missing', reason: 'Not installed on box' });
  assert.equal(missing.note, 'Claude Code isn’t installed on box; new chats start in Kimi Code');
  const basic = chooseHostAgent('gemini', [agent('codex', 'ready')], 'box')!;
  assert.equal(basic.harness, 'codex');
  assert.match(basic.note!, /isn’t installed on box; new chats start in Codex$/);
});

test('an agent the machine is still checking may yet come up: it is kept while nothing else is ready, else the ready one stands in', () => {
  const checking = { ...agent('claude', 'signin', 'Checking on box…'), checking: true };
  const alone = chooseHostAgent('claude', [checking], 'box')!;
  assert.equal(alone.harness, 'claude');
  assert.equal(alone.blocked, null);
  assert.equal(alone.note, null);
  const stand = chooseHostAgent('claude', [checking, agent('codex', 'ready')], 'box')!;
  assert.equal(stand.harness, 'codex');
  assert.equal(stand.note, 'Claude Code is being checked on box; new chats start in Codex');
});

test('with no agent ready nothing is chosen and the note says so', () => {
  const c = chooseHostAgent('claude', [agent('claude', 'signin', 'Sign in on box')], 'box')!;
  assert.equal(c.harness, null);
  assert.deepEqual(c.offered, []);
  assert.equal(c.blocked!.id, 'claude');
  assert.equal(c.note, 'Claude Code isn’t signed in on box; no agent is ready there');
  const basic = chooseHostAgent('kimi', [agent('kimi', 'missing'), agent('codex', 'signin')], 'box')!;
  assert.equal(basic.harness, null);
  assert.equal(basic.note, 'Kimi Code isn’t installed on box; no agent is ready there');
});

test('a row that reports no readiness is unknown, so the caller keeps its own rule', () => {
  assert.equal(chooseHostAgent('claude', [], 'box'), null);
  assert.equal(chooseHostAgent('claude', [agent('claude', null)], 'box'), null);
});

test('a saved kind names its agent id', () => {
  assert.equal(agentIdOf('acp:kimi'), 'kimi');
  assert.equal(agentIdOf('claude'), 'claude');
});
