// Why New chat cannot start yet (mobile/src/presentation/newChatWaiting.ts): the cause the waiting page says, from the app's own state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const path = '../mobile/src/presentation/newChatWaiting';
const { newChatWaiting } = await import(path);

const base = {
  phase: 'offline',
  user: { id: 'u' },
  pairs: [{ pairId: 'p', name: ' Studio Mac ' }],
  selectedPair: 'p',
  error: null,
  reconnect: null,
};

test('the first connection attempt, loading and pairing are "connecting": the page waits', () => {
  assert.equal(newChatWaiting({ ...base, reconnect: { attempt: 0, nextAt: null } }).kind, 'connecting');
  assert.equal(
    newChatWaiting({ ...base, phase: 'loading', pairs: [], selectedPair: null }).kind,
    'connecting',
    'before the pairs are read',
  );
  assert.equal(newChatWaiting({ ...base, phase: 'pairing' }).kind, 'connecting');
});

test('each failure names its cause: no computer, not connected, away, error, and a phone that cannot start chats', () => {
  assert.deepEqual(newChatWaiting({ ...base, pairs: [], selectedPair: null }).kind, 'unpaired');
  const idle = newChatWaiting({ ...base, phase: 'ready' });
  assert.deepEqual([idle.kind, idle.pairId, idle.line], ['idle', 'p', 'Studio Mac is paired but not connected.']);
  const off = newChatWaiting({ ...base, reconnect: { attempt: 3, nextAt: 5 } });
  assert.deepEqual([off.kind, off.line], ['offline', 'Studio Mac is offline. Chats start once it is back.']);
  assert.equal(newChatWaiting({ ...base, selectedPair: null }).pairId, 'p', 'the first paired computer when none is selected');
  assert.equal(newChatWaiting({ ...base, phase: 'error', error: ' The relay refused. ' }).line, 'The relay refused.');
  assert.equal(newChatWaiting({ ...base, phase: 'error' }).line, 'Could not reach Studio Mac.');
  assert.equal(
    newChatWaiting({ ...base, phase: 'error', pairs: [{ pairId: 'p' }] }).line,
    'Could not reach your computer.',
    'a computer with no name',
  );
  assert.equal(newChatWaiting({ ...base, phase: 'online' }).kind, 'unavailable');
});

test('a paired computer the app is about to connect by itself is connecting; one nothing is connecting shows its cause at once', () => {
  assert.equal(newChatWaiting({ ...base, phase: 'ready', resuming: true }).kind, 'connecting');
  assert.equal(newChatWaiting({ ...base, phase: 'ready', resuming: false }).kind, 'idle');
});
