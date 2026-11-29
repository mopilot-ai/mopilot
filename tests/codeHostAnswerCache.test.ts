// The code hosts' answer cache (electron/platform/codeHost/answerCache.cjs): an answer is kept for its time, the oldest goes when it is full, and a failure is never kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { useFakeClock } from './support/ports/clock.ts';

const require = createRequire(import.meta.url);
const { createAnswerCache } = require('../electron/platform/codeHost/answerCache.cjs');

test('an answer is kept for its time and the oldest goes when the cache is full', async (t) => {
  const clock = useFakeClock(t);
  const cache = createAnswerCache({ max: 2, ttl: 1000 });
  let asked = 0;
  const ask = (v: string) => () => (asked++, Promise.resolve(v));
  assert.equal(await cache.get('a', ask('A')), 'A');
  assert.equal(await cache.get('a', ask('A2')), 'A');
  assert.equal(asked, 1);
  clock.advance(1000);
  assert.equal(await cache.get('a', ask('A3')), 'A3');
  await cache.get('b', ask('B'));
  await cache.get('c', ask('C'));
  // 'a' was the oldest: it went
  assert.equal(await cache.get('a', ask('A4')), 'A4');
  cache.clear();
  assert.equal(await cache.get('c', ask('C2')), 'C2');
});

test('a failed answer is not kept, and a newer answer is not dropped by an older failure', async () => {
  const cache = createAnswerCache();
  await assert.rejects(
    cache.get('k', () => Promise.reject(new Error('down'))),
    { message: 'down' },
  );
  assert.equal(await cache.get('k', async () => 'up'), 'up');
  assert.equal(await cache.get('k', async () => 'again'), 'up');
  let fail = (_: Error) => {};
  const slow = cache.get('x', () => new Promise((_, reject) => (fail = reject)));
  cache.clear();
  assert.equal(await cache.get('x', async () => 'fresh'), 'fresh');
  fail(new Error('late'));
  await assert.rejects(slow, { message: 'late' });
  assert.equal(await cache.get('x', async () => 'other'), 'fresh');
});
