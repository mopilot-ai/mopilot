// Small paths of the phone runtime that the other runtime files leave out: an announced large message, a failed save that is written again, the id of a message by the chosen computer, a last computer that cannot be chosen at start.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const S = rig.state;

test('a large message the relay announces is waited for before a silent socket is given up', async (t) => {
  rig.reset();
  const time = rig.timers(t);
  S.ping = 'lose';
  const plain = await rig.online();
  await time.advance(13_000, 500);
  assert.equal(S.sockets, 2, 'a socket that does not answer is replaced soon');
  plain.disconnect();
  rig.reset();
  S.ping = 'lose';
  const waiting = await rig.online();
  await time.advance(10_100, 100);
  S.relayOptions.onIncoming(300_000);
  await time.advance(5000, 500);
  assert.equal(S.sockets, 1, 'the bytes of the message are still on their way');
  await time.advance(20_000, 500);
  assert.equal(S.sockets, 2);
  assert.equal(waiting.snapshot().phase, 'online');
  waiting.disconnect();
});

test('a message the device could not keep is written again when the computer is reached again', async () => {
  rig.reset();
  let writes = 0;
  let fail = true;
  S.vaultOver = {
    setOutbox: async () => {
      writes++;
      if (fail) throw new Error('disk full');
    },
  };
  const runtime = await rig.online();
  runtime.send('c1', 'hi');
  await rig.settle(10);
  assert.equal(writes, 1);
  fail = false;
  rig.presence('p_first', 'sleeping');
  rig.presence('p_first', 'online');
  await rig.settle(30);
  assert.equal(writes, 2, 'the message that was not kept is written at the next arrival');
  runtime.disconnect();
});

test('a computer that is there and answers nothing is told as such; its next word ends that, and the message nobody could confirm is asked for once more', async (t) => {
  rig.reset();
  S.distinctIds = true;
  const time = rig.timers(t);
  const answers = (m: any) => (m.method === 'machine.hello' ? { capabilities: { sendId: true } } : {});
  S.autoAnswer = answers;
  const runtime = await rig.online();
  t.after(() => runtime.disconnect());
  runtime.send('c1', 'first');
  await time.advance(100);
  assert.deepEqual(runtime.snapshot().outbox, [], 'the computer answers, and says that it knows a message by its id');
  S.autoAnswer = false;
  const id = runtime.send('c1', 'second');
  await time.advance(12_000, 1000);
  assert.equal(runtime.snapshot().calm?.line?.kind, 'macNotAnswering');
  await time.advance(90_000, 1000);
  assert.deepEqual(
    runtime.snapshot().outbox.map((item: any) => [item.id, item.status]),
    [[id, 'failed']],
  );
  S.autoAnswer = answers;
  rig.frame({ pair: 'p_first', ctr: 1 });
  await time.advance(2000);
  assert.deepEqual(runtime.snapshot().outbox, []);
  assert.equal(runtime.snapshot().calm?.line ?? null, null);
  assert.ok(
    rig
      .sent()
      .filter((m: any) => m.method === 'chat.send')
      .at(-1).params.sendId === id,
    'under the id it had',
  );
});

test('the id of a message is made for the chosen computer once its hello said so', async () => {
  rig.reset();
  const runtime = await rig.online();
  assert.equal(runtime.messageIdentity('chat.send', 'c1', 'one'), undefined);
  const hello = runtime.request('machine.hello', {});
  await rig.settle();
  rig.answer({ capabilities: { messageIdentity: 1, sendId: true } });
  await hello;
  assert.equal(typeof runtime.messageIdentity('chat.send', 'c1', 'one'), 'string');
  runtime.disconnect();
});

test('a last computer that cannot be chosen at start is left alone: no error, nothing chosen, still remembered', async () => {
  rig.reset();
  S.lastPair = 'p_first';
  S.vaultOver = { getPair: async () => null };
  const runtime = await rig.ready();
  await rig.settle(20);
  assert.equal(runtime.snapshot().error, null);
  assert.equal(runtime.snapshot().selectedPair, null);
  assert.equal(runtime.snapshot().phase, 'ready');
  assert.equal(S.lastPair, 'p_first');
  runtime.disconnect();
});

test('a link asked for while the sign-out is still telling the account service leaves the phone signed out, not stuck on an error', async () => {
  rig.reset();
  const runtime = await rig.online();
  let revoked!: () => void;
  // as phoneAuth does it: the account is gone from the phone at once, and the call ends when the service has answered
  S.authOver.signOut = () => {
    S.authOver.relayToken = async () => {
      throw new Error('sign in required');
    };
    return new Promise<void>((resolve) => (revoked = resolve));
  };
  const out = runtime.signOut();
  await rig.settle();
  // a screen that is still up asks for its computer: there is no sign-in left to make a link with
  await runtime.connect('p_first').catch(() => undefined);
  await rig.settle();
  revoked();
  await out;
  await rig.settle();
  assert.deepEqual([runtime.snapshot().phase, runtime.snapshot().user, runtime.snapshot().error], ['signedOut', null, null]);
});

test('a sign-in pressed while the sign-out is still telling the account service is not signed out by its answer', async () => {
  rig.reset();
  const runtime = await rig.online();
  let revoked!: () => void;
  S.authOver.signOut = () => new Promise<void>((resolve) => (revoked = resolve));
  const out = runtime.signOut();
  await rig.settle();
  await runtime.signIn().catch(() => undefined);
  const after = runtime.snapshot().phase;
  revoked();
  await out;
  await rig.settle();
  assert.equal(runtime.snapshot().phase, after);
  assert.notEqual(after, 'signedOut');
});
