// The inbox queue gives frames back in order without shifting the backlog behind them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInboxQueue } from '../mobile/src/inboxQueue.ts';

test('items come back in the order they went in, and an empty queue says so', () => {
  const q = createInboxQueue<number>();
  assert.equal(q.length, 0);
  assert.equal(q.shift(), undefined);
  q.push(1);
  q.push(2);
  assert.equal(q.length, 2);
  assert.equal(q.shift(), 1);
  q.push(3);
  assert.deepEqual([q.shift(), q.shift(), q.shift()], [2, 3, undefined]);
  assert.equal(q.length, 0);
});

test('a long backlog drains in order, releases its taken slots, and keeps counting right', () => {
  const q = createInboxQueue<number>();
  for (let i = 0; i < 5000; i++) q.push(i);
  for (let i = 0; i < 3000; i++) assert.equal(q.shift(), i);
  assert.equal(q.length, 2000);
  q.push(5000);
  for (let i = 3000; i <= 5000; i++) assert.equal(q.shift(), i);
  assert.equal(q.length, 0);
  q.push(7);
  assert.equal(q.shift(), 7);
});

test('clear drops everything', () => {
  const q = createInboxQueue<string>();
  q.push('a');
  q.push('b');
  q.clear();
  assert.equal(q.length, 0);
  assert.equal(q.shift(), undefined);
  q.push('c');
  assert.equal(q.shift(), 'c');
});
