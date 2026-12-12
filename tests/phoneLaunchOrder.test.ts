// Launch, open and resume (#6332 P7): the first frame does not wait on the keychain delete, the account's reads run side by side, work that can wait does so until a screen has slid in, one chats.recent serves two readers, and later foreground readers are held back.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';

const flagPath = '../mobile/src/ui/flag';
const transitionPath = '../mobile/src/transition';
const sharePath = '../mobile/src/recentShare';
const stepsPath = '../mobile/src/startSteps';
const { createPhoneUiFlag } = await import(flagPath);
const { afterTransition, beginTransition, endTransition, enableTransitionDeferral, TRANSITION_MAX_MS } = await import(transitionPath);
const { askRecent, sharedRecent, SHARE_MS } = await import(sharePath);
const { marked, restoreAccount } = await import(stepsPath);

afterEach(() => {
  enableTransitionDeferral(false);
  mock.timers.reset();
});

test('A: a store build loads without waiting for the keychain delete', async () => {
  let wrote = false;
  const flag = createPhoneUiFlag({ read: async () => null, write: () => ((wrote = true), new Promise(() => undefined)) }, null, false);
  await flag.load();
  assert.equal(wrote, true);
});

test('B: the token, the hosts and the pairs are asked side by side, after the account', async () => {
  const log: string[] = [];
  let release = () => {};
  const slow = new Promise<void>((resolve) => (release = resolve));
  const done = restoreAccount({
    auth: {
      restore: async () => (log.push('restore'), { user: 1 }),
      relayToken: () => (log.push('token'), Promise.reject(new Error('away'))),
    },
    direct: { restore: () => (log.push('direct'), slow) },
    updatePairs: async () => log.push('pairs'),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(log, ['restore', 'token', 'direct', 'pairs'], 'none waits for the one before');
  release();
  assert.deepEqual(await done, { user: 1 });
  log.length = 0;
  const none = await restoreAccount({
    auth: { restore: async () => null, relayToken: async () => log.push('token') },
    direct: { restore: async () => log.push('direct') },
    updatePairs: async () => log.push('pairs'),
  });
  assert.equal(none, null);
  assert.deepEqual(log, ['pairs'], 'signed out: no token and no hosts');
  assert.equal(marked('x')(5), 5);
});

test('W: work waits for the screen to appear, or for the bound, and can be taken back', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const ran: string[] = [];
  beginTransition();
  afterTransition(() => ran.push('off: runs at once'));
  enableTransitionDeferral();
  endTransition();
  beginTransition();
  beginTransition();
  afterTransition(() => ran.push('first'));
  afterTransition(() => ran.push('dropped'))();
  assert.deepEqual(ran, ['off: runs at once']);
  endTransition();
  assert.deepEqual(ran, ['off: runs at once', 'first']);
  beginTransition();
  afterTransition(() => ran.push('bound'));
  mock.timers.tick(TRANSITION_MAX_MS);
  assert.equal(ran.at(-1), 'bound');
  afterTransition(() => ran.push('after'))();
  assert.equal(ran.at(-1), 'after');
});

test('A: the counts take the request the list just made, on the same connection only', async () => {
  mock.timers.enable({ apis: ['Date'] });
  let asked = 0;
  let generation = 1;
  let fail = false;
  const runtime = {
    snapshot: () => ({ generation }),
    request: async () => {
      asked += 1;
      if (fail) throw new Error('away');
      return asked;
    },
  };
  const list = askRecent(runtime, { limit: 50 });
  assert.equal(sharedRecent(runtime, { limit: 50 }), list);
  assert.equal(await sharedRecent(runtime, { limit: 10 }), 2, 'another page');
  generation = 2;
  assert.equal(await sharedRecent(runtime, { limit: 10 }), 3, 'another connection');
  mock.timers.tick(SHARE_MS);
  assert.equal(await sharedRecent(runtime, { limit: 10 }), 4, 'too old');
  fail = true;
  await assert.rejects(askRecent(runtime, { limit: 50 }));
  fail = false;
  assert.equal(await sharedRecent(runtime, { limit: 50 }), 6, 'a failed request answers nobody else');
});
