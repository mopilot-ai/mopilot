// The catch-up handler (the walk to a computer far ahead is shown, then the screens read again) and the inbox guard that leaves frames past its bound to the relay.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catchUpHandler } from '../mobile/src/inboxCatchUp.ts';
import { createInboxGuard, frameSize, INBOX_BYTES, INBOX_FRAMES } from '../mobile/src/inboxGuard.ts';

test('the walk handler: a start needs the chosen computer, an end always clears the flag and only a live done has the screens read again', () => {
  for (const live of [true, false]) {
    const log: string[] = [];
    const handle = catchUpHandler(
      () => live,
      (patch) => log.push(`publish ${patch.catchingUp}`),
      () => log.push('again'),
    );
    handle('start');
    handle('failed');
    handle('start');
    handle('done');
    assert.deepEqual(
      log,
      live ? ['publish true', 'publish false', 'publish true', 'publish false', 'again'] : ['publish false', 'publish false'],
      live ? 'live' : 'gone',
    );
  }
});

test('a failed walk clears the flag and does not have the screens read again', () => {
  const log: string[] = [];
  const handle = catchUpHandler(
    () => true,
    (patch) => log.push(`publish ${patch.catchingUp}`),
    () => log.push('again'),
  );
  handle('start');
  handle('failed');
  assert.deepEqual(log, ['publish true', 'publish false']);
});

test('the guard keeps frames up to the cap, then leaves this one and every later one to the relay', () => {
  const guard = createInboxGuard(3);
  assert.deepEqual(
    [0, 1, 2].map((queued) => guard.admit(queued, queued + 1, () => true)),
    ['keep', 'keep', 'keep'],
  );
  assert.equal(guard.tripped(), false);
  assert.equal(
    guard.admit(3, 4, () => true),
    'leave',
  );
  assert.equal(guard.tripped(), true);
  assert.equal(
    guard.admit(0, 5, () => true),
    'leave',
    'a later frame would skip the counter of the one left',
  );
});

test('a relay that does not keep frames until acked makes the overflow final, once', () => {
  const guard = createInboxGuard(1);
  assert.equal(
    guard.admit(0, 1, () => false),
    'keep',
  );
  assert.equal(
    guard.admit(1, 2, () => false),
    'lost',
  );
  assert.equal(
    guard.admit(1, 3, () => false),
    'leave',
  );
});

test('a pairing reply with counter zero always goes in, full or not', () => {
  const guard = createInboxGuard(1);
  guard.admit(1, 1, () => true);
  assert.equal(
    guard.admit(1, 2, () => true),
    'leave',
  );
  assert.equal(
    guard.admit(5, 0, () => true),
    'keep',
  );
});

test('the byte cap counts what is queued and frees what is taken', () => {
  const guard = createInboxGuard(100, 10);
  assert.equal(
    guard.admit(0, 1, () => true, 6),
    'keep',
  );
  assert.equal(
    guard.admit(1, 2, () => true, 5),
    'leave',
    'six and five bytes pass ten',
  );
  guard.reset();
  guard.taken(6);
  assert.equal(
    guard.admit(0, 3, () => true, 5),
    'keep',
    'what was read no longer counts',
  );
});

test('a new socket lets the relay send again while what is still queued keeps counting; clearing the queue forgets it', () => {
  const guard = createInboxGuard(100, 10);
  guard.admit(0, 1, () => true, 8);
  assert.equal(
    guard.admit(1, 2, () => true, 8),
    'leave',
  );
  guard.reset();
  assert.equal(guard.tripped(), false);
  assert.equal(
    guard.admit(1, 2, () => true, 8),
    'leave',
    'the first frame still holds its bytes',
  );
  guard.clear();
  assert.equal(guard.tripped(), false);
  assert.equal(
    guard.admit(0, 1, () => true, 8),
    'keep',
  );
});

test('the frame size is the length of its sealed box, and zero without one', () => {
  assert.equal(frameSize({ box: 'abcd' }), 4);
  assert.equal(frameSize({ box: 7 }), 0);
  assert.equal(frameSize({}), 0);
  assert.equal(INBOX_FRAMES, 5000);
  assert.equal(INBOX_BYTES, 32 * 1024 * 1024);
});
