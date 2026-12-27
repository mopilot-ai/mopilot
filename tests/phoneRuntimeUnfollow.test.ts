// A chat that is closed while its computer cannot hear it: the computer is told when it is back, or it would go on sending what nobody looks at; a chat opened again meanwhile stays followed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

const S = rig.state;
const methods = (pair: string) => rig.sent(pair).map((m) => [m.method, m.params.chatId ?? m.params.channelId ?? null]);
const follows = (pair: string) => methods(pair).filter(([method]) => /follow/.test(method));

async function online(t: any) {
  rig.reset();
  S.distinctIds = true;
  rig.listing({ p_first: 'online', p_second: 'gone' });
  const time = rig.timers(t);
  const runtime = await rig.online('p_first');
  await time.advance(100);
  t.after(() => runtime.disconnect());
  return { runtime, time };
}

test('the end of a follow is kept for a computer that is away and goes first when it is back; nobody waits for it', async (t) => {
  const { runtime, time } = await online(t);
  assert.deepEqual(await runtime.request('chat.unfollow', { chatId: 'c1' }, 'p_second'), {});
  assert.deepEqual(await runtime.request('momo.chat.unfollow', { channelId: 'g1' }, 'p_second'), {});
  assert.deepEqual(await runtime.request('momo.chat.unfollow', {}, 'p_second'), {});
  await assert.rejects(runtime.request('chat.read', { chatId: 'c1' }, 'p_second'), /Connect to a computer first/);
  assert.deepEqual(follows('p_second'), []);
  rig.presence('p_second', 'online');
  await time.advance(100);
  assert.deepEqual(follows('p_second'), [
    ['chat.unfollow', 'c1'],
    ['momo.chat.unfollow', 'g1'],
    ['momo.chat.unfollow', null],
  ]);
  rig.presence('p_second', 'gone');
  await time.advance(100);
  rig.presence('p_second', 'online');
  await time.advance(100);
  assert.equal(follows('p_second').length, 3, 'told once');
});

test('with no computer chosen there is nobody to tell', async (t) => {
  const { runtime } = await online(t);
  runtime.disconnect();
  await assert.rejects(runtime.request('chat.unfollow', { chatId: 'c1' }), /Connect to a computer first/);
  await assert.rejects(runtime.request('chat.unfollow', { chatId: 'c1' }, 'p_second'), /Connect to a computer first/);
});

test('an end of a follow that got no answer before the person was told the computer is away is told again at its return', async (t) => {
  const { runtime, time } = await online(t);
  let ended: unknown = null;
  void runtime.request('chat.unfollow', { chatId: 'c1' }).then((v: unknown) => (ended = v));
  await time.advance(100);
  assert.equal(ended, null);
  rig.presence('p_first', 'gone');
  await time.advance(3500);
  assert.equal(runtime.snapshot().phase, 'offline');
  assert.deepEqual(ended, {});
  rig.presence('p_first', 'online');
  await time.advance(100);
  assert.deepEqual(follows('p_first'), [
    ['chat.unfollow', 'c1'],
    ['chat.unfollow', 'c1'],
  ]);
});

test('a chat that is opened again is followed: an end of its follow that has no answer yet, or was kept, is not said after it', async (t) => {
  const { runtime, time } = await online(t);
  let ended: unknown = null;
  void runtime.request('chat.unfollow', { chatId: 'c1' }).then((v: unknown) => (ended = v));
  void runtime.request('chat.unfollow', { chatId: 'c2' }).catch(() => undefined);
  void runtime.request('chat.follow', { chatId: 'c1' }).catch(() => undefined);
  await time.advance(10);
  assert.deepEqual(ended, {}, 'the follow answers for it');
  // the socket is lost with both on their way: what is asked again is the follow, and the end of the other chat’s
  rig.close();
  await time.advance(1000);
  await time.advance(4000);
  const again = follows('p_first').slice(3);
  assert.deepEqual(again.sort(), [
    ['chat.follow', 'c1'],
    ['chat.unfollow', 'c2'],
  ]);

  // kept while the person is told that the computer is away (later than usual: the phone's own socket was lost just before)
  rig.presence('p_first', 'gone');
  await time.advance(13_000);
  assert.equal(runtime.snapshot().phase, 'offline');
  await runtime.request('chat.unfollow', { chatId: 'c3' });
  await runtime.request('chat.unfollow', { chatId: 'c4' });
  S.autoAnswer = () => ({});
  const before = follows('p_first').length;
  rig.presence('p_first', 'online');
  await time.advance(100);
  assert.deepEqual(follows('p_first').slice(before), [
    ['chat.unfollow', 'c2'],
    ['chat.unfollow', 'c3'],
    ['chat.unfollow', 'c4'],
  ]);
});

test('an end the computer never answered is not told again once the chat is open again', async (t) => {
  const { runtime, time } = await online(t);
  let ended: unknown = null;
  void runtime.request('chat.unfollow', { chatId: 'c1' }).then((v: unknown) => (ended = v));
  void runtime.request('chat.unfollow', { chatId: 'c2' });
  await time.advance(61_000);
  assert.deepEqual(ended, {}, 'nobody is told that it timed out');
  void runtime.request('chat.follow', { chatId: 'c1' }).catch(() => undefined);
  await time.advance(10);
  const before = follows('p_first').length;
  rig.presence('p_first', 'gone');
  await time.advance(100);
  rig.presence('p_first', 'online');
  await time.advance(100);
  assert.deepEqual(
    follows('p_first')
      .slice(before)
      .filter(([method]) => method === 'chat.unfollow'),
    [['chat.unfollow', 'c2']],
  );
});

test('an end that cannot be sent at the return is let go of in silence', async (t) => {
  const { runtime, time } = await online(t);
  await runtime.request('chat.unfollow', { chatId: 'c1' }, 'p_second');
  S.failSend = true;
  rig.presence('p_second', 'online');
  await time.advance(100);
  S.failSend = false;
  rig.presence('p_second', 'gone');
  await time.advance(100);
  rig.presence('p_second', 'online');
  await time.advance(100);
  assert.deepEqual(follows('p_second'), [['chat.unfollow', 'c1']], 'tried once');
});

test('an end that has no answer when another computer is chosen is told again at the next return of its own', async (t) => {
  const { runtime, time } = await online(t);
  void runtime.request('chat.unfollow', { chatId: 'c1' });
  void runtime.connect('p_second').catch(() => undefined);
  await time.advance(100);
  assert.equal(follows('p_first').length, 1);
  rig.presence('p_first', 'gone');
  await time.advance(100);
  rig.presence('p_first', 'online');
  await time.advance(100);
  assert.deepEqual(follows('p_first').slice(1), [['chat.unfollow', 'c1']]);
});

test('what is kept for a computer goes with the sign-in', async (t) => {
  const { runtime, time } = await online(t);
  assert.deepEqual(await runtime.request('chat.unfollow', { chatId: 'c5' }, 'p_second'), {});
  await runtime.signOut();
  rig.listing({ p_first: 'online', p_second: 'online' });
  void runtime.signIn();
  await time.advance(100);
  void runtime.connect('p_second').catch(() => undefined);
  await time.advance(2000);
  assert.equal(runtime.snapshot().selectedPair, 'p_second');
  assert.equal(runtime.snapshot().phase, 'online');
  assert.deepEqual(follows('p_second'), []);
});
