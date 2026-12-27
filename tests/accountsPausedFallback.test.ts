// A login the user paused is skipped by the fallback order, and the order moves on to the next step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chain, step } from './support/fallback-chain-harness.ts';
import { loginKey } from '../shared/fallbackChain.mjs';

const LIMIT = { message: "You've hit your usage limit" };

test('a paused first step is skipped and the chat goes to the next one', async () => {
  const t = await chain({ steps: [step('claude'), step('acp:kimi')] });
  t.world.paused.add(loginKey(step('claude')));
  await t.send();
  await t.end(LIMIT);
  assert.equal(t.kind(), 'acp:kimi');
  t.abort.abort();
});

test('with every step paused the chat stays where it is', async () => {
  const t = await chain({ steps: [step('claude')] });
  t.world.paused.add(loginKey(step('claude')));
  await t.send();
  await t.end(LIMIT);
  assert.equal(t.kind(), 'codex');
  t.abort.abort();
});

test('a step that is not paused is taken as before', async () => {
  const t = await chain({ steps: [step('claude'), step('acp:kimi')] });
  t.world.paused.add(loginKey(step('acp:kimi')));
  await t.send();
  await t.end(LIMIT);
  assert.equal(t.kind(), 'claude');
  t.abort.abort();
});
