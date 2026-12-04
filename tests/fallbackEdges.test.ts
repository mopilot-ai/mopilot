// Edges of the fallback order: a reset time a limit names, a beforeStart another service already holds, a switch readied with its model and login, a Stop before a failed start is taken up, and a failed result's words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chain, step, CHAT } from './support/fallback-chain-harness.ts';
import { rig, clock } from './support/limit-continuation-harness.ts';
import { claudeResultText } from '../shared/claudeResult.mjs';
import { switchDivider } from '../shared/handoff.mjs';

const require = createRequire(import.meta.url);
const { LimitContinuation, SETTLE_MS } = require('../electron/session/limitContinue.cjs');
const { assertInputCurrent } = require('../electron/session/contract/inputGuard.cjs');

const record = (home: object, on: object) => ({ home, on, reason: 'overload', tried: [], at: 1 });
const codexHome = { harness: 'codex', account: 'main', label: 'Codex', pinned: false };
const claudeOn = { harness: 'claude', account: 'b', label: 'Claude Code' };

test('a limit’s own reset time rests the login until then, whatever its words add', async () => {
  const t = await chain({ steps: [step('claude')] });
  await t.send();
  const at = clock.now() + 3_600_000;
  t.c.onLimit(CHAT, { resetsAt: at });
  t.c.onFailure(CHAT, { message: 'usage limit reached' });
  await t.end();
  assert.equal(t.rests.active(JSON.stringify(['codex', null])).until, at);
  await t.end();
  t.c.onLimit(CHAT, {});
});

test('the order leaves Auto’s beforeStart alone and adds no step to a start while it is off', async () => {
  const t = await rig();
  t.abort.abort();
  const held = async () => undefined;
  t.c.beforeStart = held;
  const limit = new LimitContinuation({
    controller: t.c,
    resumeEnabled: () => false,
    switchEnabled: () => false,
    exhausted: () => true,
    choose: async () => null,
    resetAt: () => null,
    send: async () => undefined,
    chain: {
      active: () => false,
      beforeStart: () => {
        throw new Error('broken');
      },
      startFailed: async () => undefined,
    },
  });
  assert.equal(t.c.beforeStart, held);
  assert.equal(t.c.onStarting({ chatId: CHAT, item: {} }), undefined, 'nothing to wait for, and a failure stays here');
  limit.hit(CHAT, { resetsAt: 5 });
  assert.equal(limit.failures.size, 0);
});

test('a Continue the order made is no longer current once the order is switched off', async () => {
  const t = await chain({ steps: [step('claude')] });
  const sent: any[] = [];
  t.limit.send = async (_chat: string, item: any) => (sent.push(item), assertInputCurrent(item), { action: 'queued' });
  await t.send();
  await t.end({ message: '529 overloaded_error' });
  assert.equal(sent.length, 1);
  t.world.on = [];
  assert.throws(() => assertInputCurrent(sent[0]));
  clock.advance(SETTLE_MS);
});

test('a switch readied for a step carries the model it had and the login it named, never one the chat only was on', async () => {
  const t = await chain();
  t.chats.patchMeta(CHAT, { config: { model: 'gpt-6.1-sol' } });
  assert.equal(t.moves.here(CHAT).model, 'gpt-6.1-sol');
  t.moves.ready(CHAT, { ...codexHome, model: 'gpt-6.1-sol' }, 'return');
  assert.equal(t.state().pendingSwitch.account, undefined);
  assert.equal(t.state().pendingSwitch.model, 'gpt-6.1-sol');
  assert.ok(t.state().pendingSwitch.modelLabel);
  t.moves.ready(CHAT, claudeOn, 'move');
  assert.equal(t.state().pendingSwitch.account, 'b');
  t.moves.write(CHAT, null);
  t.moves.write(CHAT, record(codexHome, claudeOn));
  t.moves.write(CHAT, null);
  assert.equal(t.record(), null);
});

test('with the order off an answer changes nothing, and a Stop before a failed start is taken up keeps the message', async () => {
  const t = await chain();
  t.world.on = [];
  await t.moves.succeeded(CHAT);
  assert.equal(t.record(), null);
  t.world.on = [step('claude')];
  const item = { id: 'kept', text: 'hello', opts: { human: true } };
  t.patch({ queue: [item] });
  const stopped = () => {
    throw new Error('stopped');
  };
  await t.moves.startFailed({ chatId: CHAT, item, error: 'spawn codex ENOENT', unstopped: stopped });
  assert.equal(t.resting(step('codex')), null);
  await t.moves.startFailed({ chatId: CHAT, item, error: 'turn_changed' });
  assert.equal(t.resting(step('codex')), null);
  await t.moves.startFailed({ chatId: CHAT, item, error: 'spawn codex ENOENT' });
  assert.equal(t.resting(step('codex')), 'will-not-start', 'with no count given, it is taken from now');
});

test('the divider names why a chat moved, and a usage limit when only the billing is given', () => {
  assert.equal(
    switchDivider('Codex', 'Claude Code', '', 'subscription', false, 'Codex is overloaded'),
    'Codex is overloaded. Continued on Claude Code (subscription)',
  );
  assert.equal(
    switchDivider('Codex', 'Claude Code', 'Opus', undefined, false, 'Codex is signed out'),
    'Codex is signed out. Continued on Claude Code · Opus',
  );
  assert.equal(
    switchDivider('Codex', 'Claude Code', '', 'subscription', false),
    'Usage limit reached. Continued on Claude Code (subscription)',
  );
  assert.equal(switchDivider('Codex', 'Claude Code', '', '', false), 'Codex → Claude Code');
});

test('a failed result’s words are its errors, else its text', () => {
  assert.equal(claudeResultText({ errors: ['a', 'b'], result: 'c' }), 'a\nb');
  assert.equal(claudeResultText({ result: 'c' }), 'c');
  assert.equal(claudeResultText({}), '');
});

test('a Codex completion that carries no turn reports nothing', async () => {
  const t = await chain();
  await t.send();
  t.c.codexTurnReported(CHAT, undefined);
  assert.equal(t.limit.failures.size, 0);
});
