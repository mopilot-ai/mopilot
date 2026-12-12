// The fallback order's state machine (session/fallbackMoves.cjs with session/limitContinue.cjs) on the real controller and a fake clock: every reason on Codex, Claude Code and ACP, skipped and failed steps, messages that did not start, and what retires a move.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chain, step, CHAT } from './support/fallback-chain-harness.ts';
import { clock } from './support/limit-continuation-harness.ts';
import { codex } from './support/controller/fixture.ts';
import { accessHeldSay } from '../shared/switchAccess.mjs';

const MINUTE = 60_000;
const OVERLOAD = { signal: 'serverOverloaded', message: 'busy' };

for (const [reason, failure] of [
  ['usage-limit', { message: "You've hit your usage limit" }],
  ['overload', { message: '529 overloaded_error' }],
  ['signed-out', { message: 'Authentication required' }],
  ['model-gone', { message: 'model x not found' }],
] as const)
  test(`a turn that failed for ${reason} goes on at the first step, on every harness`, async () => {
    for (const kind of ['codex', 'claude', 'acp:kimi']) {
      const first = kind === 'claude' ? 'codex' : 'claude';
      const t = await chain({ kind, steps: [step(first)] });
      await t.send();
      await t.end(failure);
      assert.equal(t.kind(), first, `${kind} → ${first}`);
      assert.deepEqual(t.started.at(-1), { harness: first, account: null, text: 'Continue' });
      assert.equal(t.switches[0].fallback, undefined, 'a move that is sent at once is an ordinary switch');
      assert.equal(t.switches[0].billing, 'subscription');
      assert.equal(t.record().reason, reason);
      assert.deepEqual([t.record().home.harness, t.record().on.harness], [kind, first]);
      assert.equal(t.resting(step(kind)), reason === 'model-gone' ? null : reason);
      assert.ok(t.changes.length);
      t.abort.abort();
    }
  });

test('Codex, Claude Code and ACP report their failures through the controller', async () => {
  const onCodex = await chain();
  await onCodex.send();
  await onCodex.codexError('serverOverloaded');
  assert.equal(onCodex.kind(), 'claude');

  const onClaude = await chain({ kind: 'claude', steps: [step('codex')] });
  await onClaude.send();
  const claude = (msg: object) => onClaude.c.onClaudeEvent({ kind: 'message', key: 'claude:native-claude', msg });
  claude({ type: 'assistant', error: 'authentication_failed', message: { content: [{ type: 'text', text: 'Please run /login' }] } });
  claude({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['x'] });
  await onClaude.flush();
  clock.advance(10_000);
  await onClaude.flush();
  assert.equal(onClaude.kind(), 'codex');
  assert.equal(onClaude.record().reason, 'signed-out');

  const worded = await chain({ kind: 'claude', steps: [step('codex')] });
  await worded.send();
  worded.c.onClaudeEvent({
    kind: 'message',
    key: 'claude:native-claude',
    msg: { type: 'result', subtype: 'error', is_error: true, result: '529 overloaded_error' },
  });
  await worded.flush();
  clock.advance(10_000);
  await worded.flush();
  assert.equal(worded.record().reason, 'overload');

  const onAcp = await chain({ kind: 'acp:kimi', steps: [step('codex')] });
  await onAcp.send();
  const key = 'acp:kimi:native-acp';
  const turnId = onAcp.state().activeTurn.id;
  onAcp.c.onAcpEvent({ kind: 'turnStart', key, turnId });
  onAcp.c.onAcpEvent({ kind: 'turnEnd', key, turnId, stopReason: 'error', error: 'Too Many Requests' });
  await onAcp.flush();
  clock.advance(10_000);
  await onAcp.flush();
  assert.equal(onAcp.record().reason, 'overload', 'a short rate limit is a pause, not a used-up quota');
  assert.equal(onAcp.kind(), 'codex');
});

test('a stopped turn, an unclassified failure and a chat the order does not move stay put', async () => {
  const t = await chain();
  await t.send();
  await t.end({ message: 'the tool broke' });
  assert.equal(t.kind(), 'codex');
  assert.equal(t.record(), null);
  t.world.eligible = false;
  await t.send();
  await t.end(OVERLOAD);
  assert.equal(t.kind(), 'codex');
  t.world.eligible = true;
  t.world.on = [];
  await t.send();
  await t.end(OVERLOAD);
  assert.equal(t.kind(), 'codex');
  assert.equal(t.resting(step('codex')), null, 'off, nothing is recorded');
  t.world.on = [step('claude')];
  await t.send();
  t.c.codexStopped(CHAT, t.state().activeTurn.id);
  await t.flush();
  assert.equal(t.kind(), 'codex');
});

test('resting, unfit and failing steps are passed over; with none left the turn stays failed', async () => {
  const t = await chain({ steps: [step('claude'), step('acp:kimi'), step('acp:goose')] });
  t.rests.record(JSON.stringify(['claude', null]), 'overload');
  t.world.unfit.add('acp:kimi');
  await t.send();
  await t.end(OVERLOAD);
  assert.equal(t.kind(), 'acp:goose');

  const broken = await chain({ steps: [step('claude'), step('acp:kimi')] });
  broken.world.noSwitch.claude = "Couldn't start Claude Code: spawn claude ENOENT";
  await broken.send();
  await broken.end(OVERLOAD);
  assert.equal(broken.kind(), 'acp:kimi', 'the step that would not start is passed');
  assert.equal(broken.resting(step('claude')), 'will-not-start');
  assert.equal(broken.state().queue.length, 0, 'the Continue of a failed step is not kept');

  const odd = await chain({ steps: [step('claude')] });
  odd.world.noSwitch.claude = 'The chat could not save its new session.';
  await odd.send();
  await odd.end(OVERLOAD);
  assert.equal(odd.kind(), 'codex');
  assert.equal(odd.state().pendingSwitch, null, 'a move that failed is not left chosen');
  assert.equal(odd.record(), null);
});

// #6336 A1 review, should-fix 6: a step an auto switch held (no safe row, never widened) is not rested as if the agent
// itself failed; the chain moves on to the next one instead.
test('a step an auto switch held for access is skipped and never rested; the chain goes on to the next one', async () => {
  const t = await chain({ steps: [step('claude'), step('acp:kimi')] });
  t.world.noSwitch.claude = accessHeldSay('Claude Code', 'it has no mode as safe as Full access.');
  await t.send();
  await t.end(OVERLOAD);
  assert.equal(t.kind(), 'acp:kimi', 'claude was held, not taken: the chain tried the next step');
  assert.equal(t.resting(step('claude')), null, 'a healthy target is never rested for an access refusal');
});

test('with no step left a used-up quota waits for its reset', async () => {
  const t = await chain({ steps: [step('claude')] });
  t.world.unfit.add('claude');
  t.world.resetAt = clock.now() + 10 * MINUTE;
  await t.send();
  await t.end({ signal: 'usageLimitExceeded' });
  assert.equal(t.started.length, 1);
  assert.equal(t.rests.active(JSON.stringify(['codex', null])).until, t.world.resetAt);
  t.world.resetAt = null;
  clock.advance(11 * MINUTE);
  await t.flush();
  assert.equal(t.started.at(-1)?.text, 'Continue');
  assert.equal(t.kind(), 'codex');
});

test('the account pool moves a used-up login first', async () => {
  const t = await chain();
  t.world.exhausted = false;
  t.world.resume = false;
  await t.send();
  await t.end({ signal: 'usageLimitExceeded' });
  assert.equal(t.kind(), 'codex');
  assert.equal(t.started.length, 1);
});

test('the fallback order takes over when Claude ruled out account failover despite pooled capacity', async () => {
  const t = await chain({ kind: 'claude', steps: [step('codex')] });
  t.world.exhausted = false;
  t.world.resume = false;
  await t.send();
  t.c.onLimit(CHAT, { noAccountFallback: true });
  await t.end({ signal: 'rate_limit', message: "You've hit your weekly limit" });
  assert.equal(t.kind(), 'codex');
  assert.deepEqual(
    t.started.map(({ harness, text }) => [harness, text]),
    [
      ['claude', 'work'],
      ['codex', 'Continue'],
    ],
  );
});

test('a step can be another login of the same harness, put back if it does not take the message', async () => {
  const accounts = { codex: ['main', 'work', 'spare'] };
  const t = await chain({ accounts, steps: [step('codex', 'work'), step('codex', 'spare')] });
  t.world.broken['codex/work'] = 'Not signed in';
  await t.send();
  await t.end(OVERLOAD);
  assert.deepEqual(t.pins, ['codex/work', 'codex/null', 'codex/spare'], 'the chat had no login of its own to put back');
  assert.equal(t.switches.length, 0);
  assert.equal(t.record().on.account, 'spare');
  assert.equal(t.resting(step('codex', 'work')), 'signed-out');
});

test('a login on another harness is picked with the switch', async () => {
  const t = await chain({ accounts: { claude: ['a', 'b'] }, steps: [step('claude', 'b')] });
  await t.send();
  await t.end(OVERLOAD);
  assert.equal(t.switches[0].account, 'b');
  assert.equal(t.started.at(-1)?.account, 'b');
});

test('the order is walked once: a second failure goes to the next step, never back to a tried one', async () => {
  const t = await chain();
  await t.send();
  await t.end({ message: 'model gone: model x not found' });
  assert.equal(t.kind(), 'claude');
  await t.end({ message: 'model x not found' });
  assert.equal(t.kind(), 'acp:kimi');
  await t.end({ message: 'model x not found' });
  assert.equal(t.kind(), 'acp:kimi', 'nothing left');
  assert.equal(t.record().home.harness, 'codex');
});

test('a message that cannot start moves along the order and is sent there, once', async () => {
  const t = await chain();
  t.world.broken.codex = 'spawn codex ENOENT';
  t.world.broken.claude = 'Authentication required';
  await t.send('hello');
  assert.deepEqual(t.started, [{ harness: 'acp:kimi', account: null, text: 'hello' }]);
  assert.equal(t.state().queue.length, 0);
  assert.equal(t.resting(step('codex')), 'will-not-start');
  assert.equal(t.resting(step('claude')), 'signed-out');
  assert.deepEqual([t.record().home.harness, t.record().on.harness], ['codex', 'acp:kimi']);
});

test('a message no step can start stays queued with its error', async () => {
  const t = await chain({ steps: [step('claude')] });
  t.world.broken.codex = 'spawn codex ENOENT';
  t.world.noSwitch.claude = "Couldn't start Claude Code";
  await t.send('hello');
  assert.deepEqual(t.started, []);
  assert.equal(t.state().queue.length, 1);
  assert.equal(t.state().pendingSwitch, null);
  assert.equal(t.record(), null);

  const dispatched = await chain({ steps: [step('claude')] });
  dispatched.world.broken.codex = 'spawn codex ENOENT';
  dispatched.world.broken.claude = 'spawn claude ENOENT';
  await dispatched.send('hello');
  assert.equal(dispatched.state().queue.length, 1);
  assert.equal(dispatched.record().on.harness, 'claude', 'the switch settled, so the record says where the chat is');
});

test('a message that cannot start on another login moves to the next one', async () => {
  const t = await chain({ accounts: { codex: ['main', 'work'] }, steps: [step('codex', 'work')] });
  t.world.broken['codex/main'] = 'Authentication required';
  await t.send('hello');
  assert.deepEqual(t.started, [{ harness: 'codex', account: 'work', text: 'hello' }]);
});

test('a failed start is left alone for a switch the user chose, another reason, or input no person wrote', async () => {
  const t = await chain();
  t.world.broken.codex = 'Voice conversation is still active';
  await t.send();
  assert.equal(t.state().queue.length, 1);
  assert.deepEqual(t.switches, []);

  const chosen = await chain();
  chosen.world.noSwitch.claude = "Couldn't start Claude Code: spawn ENOENT";
  chosen.patch({ pendingSwitch: { harness: 'claude', mode: 'auto' } });
  await chosen.send();
  assert.equal(chosen.state().pendingSwitch.harness, 'claude', 'the user’s choice stays');
  assert.equal(chosen.switches.length, 1);

  const peer = await chain();
  peer.world.broken.codex = 'spawn codex ENOENT';
  await peer.moves.startFailed({ chatId: CHAT, item: { id: 'p', opts: { human: false } }, error: 'spawn ENOENT' });
  await peer.moves.startFailed({ chatId: CHAT, item: { id: 'p', peer: {}, opts: { human: true } }, error: 'spawn ENOENT' });
  assert.deepEqual(peer.switches, []);
});

test('a Stop or a newer message while a step is checked keeps the old one unsent', async () => {
  for (const act of ['stop', 'newer'] as const) {
    const t = await chain({ steps: [step('claude')] });
    t.world.broken.codex = 'spawn codex ENOENT';
    t.world.fitting = async () => {
      t.world.fitting = undefined;
      if (act === 'stop') t.c.noteStop(CHAT);
      else t.patch({ turn: 'running', activeTurn: { id: 'newer' } });
    };
    await t.send('hello');
    assert.deepEqual(t.switches, [], act);
    assert.equal(t.state().queue.length, 1);
  }
});

test('input, a Stop or a newer turn during the settle retires the move', async () => {
  const t = await chain();
  await t.send();
  t.c.onFailure(CHAT, OVERLOAD);
  t.c.end(CHAT, { outcome: 'failed' });
  await t.send('newer');
  clock.advance(10_000);
  await t.flush();
  assert.equal(t.kind(), 'codex');

  const during = await chain({ steps: [step('claude')] });
  during.world.fitting = async () => during.limit.retire(CHAT);
  await during.send();
  await during.end(OVERLOAD);
  assert.deepEqual(during.switches, []);

  const failing = await chain();
  failing.world.noSwitch.claude = 'nope';
  const perform = failing.c.switcher.perform;
  failing.c.switcher.perform = async (...a: any[]) => {
    failing.limit.retire(CHAT);
    return perform(...a);
  };
  await failing.send();
  await failing.end(OVERLOAD);
  assert.equal(failing.switches.length, 1, 'a retired move tries no further step');

  const gone = await chain();
  gone.abort.abort();
  gone.limit.failed(CHAT, OVERLOAD);
  assert.equal(gone.limit.failures.size, 0);
});

test('a Codex turn that failed with no error reports nothing', async () => {
  const t = await chain();
  await t.send();
  t.c.onCodexMessage(codex('turn/completed', { threadId: 'native-thread', turn: { id: t.state().activeTurn.id, status: 'failed' } }));
  assert.equal(t.limit.failures.size, 0);
});
