// A silent turn (main's own compaction of an idle chat) tells no note, watch or finished hook, but what waited for the chat to be free goes on (orchestration/service.cjs freed, wired to the controller's onFreed in app/orchestration.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { tick } from './support/async-scenarios.ts';
import { cappedOrchestration as capped } from './support/orchestration-capped.ts';

const require = createRequire(import.meta.url);

test('a queued child goes on once a silent compaction of the chat that held its slot is over', async (t) => {
  const h = capped(t, 1);
  const a = await h.start('A');
  const b = await h.start('B');
  assert.equal(b.status, 'waiting');
  // A's turn was a silent compaction: no `finished`, only `freed`
  h.idle(a.chat_id);
  h.orch.freed(a.chat_id);
  h.flush();
  await tick();
  assert.equal(h.log.filter((l: any) => l[0] === 'send' && l[1] !== a.chat_id).length, 1);
  // and nothing was noted to anyone: a silent turn is no report
  assert.equal(h.journal.child(a.chat_id).lastReport ?? null, null);
});

test('a stop in progress ends with the silent turn it stopped, so the next real turn reads as its own', async (t) => {
  const h = capped(t, 2);
  const a = await h.start('A');
  h.orch.stopping.add(a.chat_id);
  h.idle(a.chat_id);
  h.orch.freed(a.chat_id);
  h.flush();
  assert.equal(h.orch.stopping.has(a.chat_id), false);
});

test('a parent waiting to wake is looked at again, and the queue pumped, once the chat is free', async (t) => {
  const h = capped(t, 2);
  const seen: string[] = [];
  h.orch.pump = () => void seen.push('pump');
  h.orch.maybeWake = (id: string) => void seen.push(`wake:${id}`);
  h.orch.freed('top');
  // deferred, as the end of any turn defers them
  assert.deepEqual(seen, []);
  h.flush();
  assert.deepEqual(seen, ['pump', 'wake:top']);
});

test('an orchestration that is not available does nothing for a freed chat', async (t) => {
  const h = capped(t, 2);
  const seen: string[] = [];
  h.orch.pump = () => void seen.push('pump');
  h.orch.maybeWake = () => void seen.push('wake');
  h.orch.stopping.add('top');
  Object.defineProperty(h.orch, 'unavailable', { value: true });
  h.orch.freed('top');
  h.flush();
  assert.deepEqual(seen, []);
  // the stop it ended is still ended
  assert.equal(h.orch.stopping.has('top'), false);
});

test('the controller is wired so a silent turn ends in freed and an ordinary one in finished', () => {
  const { addHook } = require('../electron/session/hookChain.cjs');
  const { finishTurn } = require('../electron/session/userTurn.cjs');
  const told: string[] = [];
  const hooks: any = { onFinished: () => told.push('finished') };
  addHook(hooks, 'onFreed', (id: string) => told.push(`freed:${id}`));
  finishTurn(hooks, { chatId: 'c', silent: true });
  finishTurn(hooks, { chatId: 'c' });
  assert.deepEqual(told, ['freed:c', 'finished']);
});
