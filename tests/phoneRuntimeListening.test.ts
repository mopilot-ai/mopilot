// With no computer on screen, a message that waits for one keeps the phone connected: it goes when its computer returns. Nothing else does, and a sign-in that is over is the person's to mend.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const S = rig.state;

/** A phone with a message that waits for p_first, which is away; p_second is on screen. */
async function waitingBehind(t: any) {
  rig.reset();
  S.distinctIds = true;
  S.pairingOver = () => ({ status: () => 'idle' });
  S.autoAnswer = () => ({});
  rig.listing({ p_first: 'gone', p_second: 'online' });
  const time = rig.timers(t);
  const runtime = await rig.ready();
  await assert.rejects(runtime.connect('p_first'), /offline/);
  const id = runtime.send('c1', 'for the first');
  await runtime.connect('p_second');
  await time.advance(100);
  assert.equal(runtime.snapshot().outbox.length, 1);
  t.after(() => runtime.disconnect());
  return { runtime, time, id };
}

test('the computer on screen is removed while another has a message waiting: the phone goes on listening, and the message goes when that one returns', async (t) => {
  const { runtime, time } = await waitingBehind(t);
  await runtime.unpair('p_second');
  await time.advance(1500);
  assert.equal(runtime.snapshot().selectedPair, null);
  assert.equal(S.socketOpen, true);
  rig.presence('p_first', 'online');
  await time.advance(100);
  assert.deepEqual(runtime.snapshot().outbox, []);
  assert.equal(rig.sent('p_first').at(-1).method, 'chat.send');
  await time.advance(1500);
  assert.equal(S.socketOpen, false, 'nothing waits any more, so nothing keeps the socket');
});

test('a message that is taken back is no reason to stay connected, and neither is one that the person has to decide about', async (t) => {
  const { runtime, time, id } = await waitingBehind(t);
  await runtime.unpair('p_second');
  await time.advance(1500);
  assert.equal(S.socketOpen, true);
  runtime.cancelSend(id);
  await time.advance(100);
  assert.equal(S.socketOpen, false);
});

test('the relay does not list the computer on screen any more: the phone goes on listening for the one a message waits for', async (t) => {
  const { runtime, time } = await waitingBehind(t);
  rig.joined('p_second', false);
  rig.close();
  await time.advance(1500);
  assert.equal(runtime.snapshot().selectedPair, null);
  await time.advance(1500);
  assert.equal(S.socketOpen, true);
  rig.presence('p_first', 'online');
  await time.advance(100);
  assert.deepEqual(runtime.snapshot().outbox, []);
});

test('a sign-in that is over is not asked for again for the sake of a waiting message', async (t) => {
  const { runtime, time } = await waitingBehind(t);
  let asked = 0;
  S.authOver.relayToken = async () => {
    asked++;
    throw new Error('sign in required');
  };
  rig.close();
  await time.advance(1500);
  assert.equal(runtime.snapshot().phase, 'error');
  assert.equal(asked, 1);
  await time.advance(30_000);
  assert.equal(asked, 1, 'the person signs in, the phone does not try on');
  assert.equal(runtime.snapshot().outbox.length, 1, 'the message is kept');
});

test('keys that cannot be read now are read at the next change', async (t) => {
  const { runtime, time, id } = await waitingBehind(t);
  let locked = true;
  S.vaultOver.pairs = async () => {
    if (locked) throw new Error('User interaction is not allowed.');
    return S.pairs;
  };
  await runtime.unpair('p_second').catch(() => undefined);
  await time.advance(1500);
  assert.equal(S.socketOpen, false);
  locked = false;
  assert.equal(runtime.editSend(id, 'for the first, again'), true);
  await time.advance(1500);
  assert.equal(S.socketOpen, true);
});

test('a message read back at the start goes to its computer though none was used last', async (t) => {
  rig.reset();
  S.distinctIds = true;
  S.autoAnswer = (m) => (m.method === 'machine.hello' ? { capabilities: { methods: [], sendIds: true } } : {});
  rig.listing({ p_first: 'gone', p_second: 'online' });
  S.vaultOver.getOutbox = async () => ({
    user: 'user',
    items: [{ id: 'saved-message', chatId: 'c1', pairId: 'p_first', text: 'typed yesterday', at: Date.now(), status: 'queued' }],
  });
  const time = rig.timers(t);
  const runtime = await rig.ready();
  t.after(() => runtime.disconnect());
  await time.advance(1500);
  assert.equal(runtime.snapshot().selectedPair, null);
  assert.equal(runtime.snapshot().outbox.length, 1);
  assert.equal(S.socketOpen, true);
});
