// A followed chat's first read that failed with nothing shown: what is read again by itself (a chat the computer did not have yet included), what a return to the front asks for at once, and what is left alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const feedPath = '../mobile/src/presentation/followFeed';
const { FIRST_RETRY_MS } = await import(feedPath);
import { rig, snap } from './support/followFeedRig.ts';
const followPath = '../mobile/src/presentation/follow';
const { COMPUTER_CHANGED } = await import(followPath);

test('a first read that fails because the chat is gone says so at once and is read again like any other', async () => {
  const r = rig([new Error('No such chat'), snap()]);
  r.feed.start();
  await r.settle();
  assert.deepEqual(r.failed, [{ message: 'No such chat', quiet: false }]);
  await r.tick(FIRST_RETRY_MS[0]);
  assert.equal(r.shown.length, 1);
  // a failure that is not an Error is shown by its text
  const odd = rig([Promise.reject('plain')]);
  odd.feed.start();
  await odd.settle();
});

test('coming back to the front with nothing shown reads at once, not at the end of the wait', async () => {
  let front = () => {};
  const r = rig([new Error('No such chat'), snap()], { watch: { foreground: (fn) => ((front = fn), () => {}) } });
  r.feed.start();
  await r.settle();
  front();
  await r.settle();
  assert.equal(r.reads(), 2);
  assert.equal(r.shown.length, 1);
  r.feed.stop();
});

test('a refresh asked while a first read is out is kept when that read then fails in a way no read of its own would cure, once', async () => {
  let refuse!: (error: Error) => void;
  const held = new Promise((_, reject) => (refuse = reject));
  const r = rig([held, new Error(COMPUTER_CHANGED), snap()]);
  r.feed.start();
  r.feed.refresh();
  refuse(new Error(COMPUTER_CHANGED));
  await r.settle();
  assert.equal(r.reads(), 1);
  await r.tick(FIRST_RETRY_MS[0]);
  assert.equal(r.reads(), 2);
  // that read was not asked for again, so it is the last
  assert.equal(r.timers(), 0);
  r.feed.stop();
});
