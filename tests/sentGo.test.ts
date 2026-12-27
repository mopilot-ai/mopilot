// "Send and go on" (src/session/sentGo.ts): which chat comes next once a composer's message went out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { SENT_GO, nextAttention, onSentGo, sentGoFor } from '../src/session/sentGo.ts';

const state = { unread: { b: true } as Record<string, boolean>, pending: [{ threadId: 'c' }] } as never;

test('the next chat is the first in sidebar order that is unread or waits on the user, never the one just sent from', () => {
  assert.equal(nextAttention(['a', 'b', 'c'], state), 'b');
  assert.equal(nextAttention(['a', 'b', 'c'], state, 'b'), 'c');
  assert.equal(nextAttention(['a', 'c'], state, 'c'), undefined);
});

test('a send that went out opens the next chat, a new chat, or says nothing needs attention; the listener goes with its owner', () => {
  const log: string[] = [];
  const off = onSentGo(
    () => ['a', 'b', 'c'],
    () => state,
    {
      open: (id) => log.push(`open ${id}`),
      startNew: () => log.push('new'),
      say: (text) => log.push(text),
    },
  );
  const go = (from: string | null, to: 'next' | 'new') => window.dispatchEvent(new CustomEvent(SENT_GO, { detail: { from, to } }));
  go('a', 'next');
  go('b', 'next');
  go(null, 'new');
  assert.deepEqual(log, ['open b', 'open c', 'new']);
  log.length = 0;
  const none = onSentGo(
    () => ['a'],
    () => state,
    { open: () => {}, startNew: () => {}, say: (t) => log.push(t) },
  );
  go('a', 'next');
  assert.ok(log.includes('No other chat needs attention.'));
  off();
  none();
  log.length = 0;
  go('a', 'next');
  assert.deepEqual(log, [], 'nothing listens after cleanup');
});

test('the window opens the next chat as a thread view, starts a new chat, and says when none needs attention', () => {
  const log: string[] = [];
  const off = sentGoFor(
    () => ['a', 'b'],
    () => state,
    (to) => log.push(`${to.name} ${to.id}`),
    () => log.push('new'),
    (text) => log.push(text),
  );
  const go = (from: string | null, to: 'next' | 'new') => window.dispatchEvent(new CustomEvent(SENT_GO, { detail: { from, to } }));
  go('a', 'next');
  go(null, 'new');
  go('b', 'next');
  off();
  assert.deepEqual(log, ['thread b', 'new', 'No other chat needs attention.']);
});
