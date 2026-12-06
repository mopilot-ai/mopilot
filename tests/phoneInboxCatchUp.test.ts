// The catch-up that follows an inbox overflow: immediate the first time, spaced after that, silent unless the reconnect itself fails.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATCH_UP_GAP_MS, catchUpHandler, createCatchUp } from '../mobile/src/inboxCatchUp.ts';

const rig = (delay: number | undefined, reopen: (owner: number) => Promise<unknown> = async () => {}) => {
  const log: string[] = [];
  const catchUp = createCatchUp(
    { delayMs: () => delay },
    async (owner) => {
      log.push(`reopen ${owner}`);
      return reopen(owner);
    },
    (error) => log.push(`lost ${error}`),
    () => 1,
    async (ms) => {
      log.push(`sleep ${ms}`);
    },
  );
  return { log, catchUp };
};

test('the first catch-up reopens at once and a repeat waits the gap first', async () => {
  const first = rig(0);
  await first.catchUp(1);
  assert.deepEqual(first.log, ['reopen 1']);
  const repeat = rig(undefined);
  await repeat.catchUp(1);
  assert.deepEqual(repeat.log, [`sleep ${CATCH_UP_GAP_MS}`, 'reopen 1']);
});

test('a connection that was replaced meanwhile is left alone', async () => {
  const { log, catchUp } = rig(0);
  await catchUp(2);
  assert.deepEqual(log, []);
});

test('a connection replaced before the queued recovery microtask never opens a socket', async () => {
  let generation = 1;
  const recover = createCatchUp(
    { delayMs: () => 0 },
    async () => assert.fail('opened the retired socket'),
    assert.fail,
    () => generation,
  );
  const work = recover(1);
  generation++;
  await work;
});

test('overlapping recovery triggers use one socket replacement, even before the quiet gap elapses', async () => {
  let done!: () => void;
  const gate = new Promise<void>((resolve) => (done = resolve));
  const { log, catchUp } = rig(undefined, () => gate);
  const a = catchUp(1);
  const b = catchUp(1);
  done();
  await Promise.all([a, b]);
  assert.deepEqual(log, [`sleep ${CATCH_UP_GAP_MS}`, 'reopen 1']);
});

test('an overflow from a replacement socket delivered within its open gets its own paced recovery', async () => {
  let tripped = false;
  let opens = 0;
  const delays: number[] = [];
  const recover = createCatchUp(
    { delayMs: () => (opens === 0 ? 0 : undefined), retryOverflow: () => tripped },
    async () => {
      tripped = ++opens === 1;
      if (tripped) void recover(1);
    },
    assert.fail,
    () => 1,
    async (ms) => void delays.push(ms),
  );
  await recover(1);
  assert.equal(opens, 2);
  assert.deepEqual(delays, [CATCH_UP_GAP_MS]);
});

test('only a failed reopen of the current connection is reported, with its message or a fallback', async () => {
  const named = rig(0, async () => {
    throw new Error('relay down');
  });
  await named.catchUp(1);
  assert.deepEqual(named.log, ['reopen 1', 'lost relay down']);
  const bare = rig(0, async () => Promise.reject('nope'));
  await bare.catchUp(1);
  assert.deepEqual(bare.log, ['reopen 1', 'lost Connection lost. Reconnecting…']);
});

test('a reopen that fails after the connection was replaced stays silent', async () => {
  let current = 1;
  const log: string[] = [];
  const catchUp = createCatchUp(
    { delayMs: () => 0 },
    async () => {
      current = 2;
      throw new Error('late');
    },
    (error) => log.push(error),
    () => current,
  );
  await catchUp(1);
  assert.deepEqual(log, []);
});

test('the walk handler: a start needs the live connection, an end always clears the flag and only a live done reconnects', () => {
  for (const live of [true, false]) {
    const log: string[] = [];
    const handle = catchUpHandler(
      () => live,
      (patch) => log.push(`publish ${patch.catchingUp}`),
      (line, delay) => log.push(`lost ${line} ${delay}`),
    );
    handle('start');
    handle('failed');
    handle('start');
    handle('done');
    const lost = 'lost Catching up with your computer… 0';
    assert.deepEqual(
      log,
      live ? ['publish true', 'publish false', 'publish true', 'publish false', lost] : ['publish false', 'publish false'],
      live ? 'live' : 'gone',
    );
  }
});
