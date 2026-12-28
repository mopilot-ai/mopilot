// MoMo follow and unfollow run in order, and a request queued for a computer that has since changed is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { momoRuntime } from './support/phone/momo-kit';
// the phone sources load by variable path so the node typecheck does not pull the phone's React types in
const followPath = '../mobile/src/momo/follow';
const apiPath = '../mobile/src/momo/api';
const { momoFollow } = await import(followPath);
const { messageOf } = await import(apiPath);

/** A computer whose answers wait until they are let go, one after the other; `refuse` lets the next one go as a refusal. */
function slow() {
  const out: { answer: (value?: unknown) => void; refuse: (e: Error) => void }[] = [];
  const wait = () => new Promise((answer, refuse) => out.push({ answer: (value = {}) => answer(value), refuse }));
  const m = momoRuntime({ 'momo.chat.follow': wait, 'momo.chat.unfollow': wait });
  return { m, next: () => out.shift()!, asked: () => m.calls.map(([method, params]) => [method.replace('momo.chat.', ''), params]) };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('requests keep their order, a refused one does not stop the next, and each carries its own params', async () => {
  const { m, next, asked } = slow();
  const first = momoFollow(m.runtime, 'momo.chat.follow');
  const second = momoFollow(m.runtime, 'momo.chat.unfollow');
  assert.deepEqual(asked(), [['follow', { items: 50 }]], 'the end waits for the answer of the follow');
  next().answer();
  await first;
  await tick();
  const third = momoFollow(m.runtime, 'momo.chat.follow');
  assert.deepEqual(asked().at(-1), ['unfollow', {}], 'the next follow waits for the end');
  next().refuse(new Error('gone'));
  await assert.rejects(second, /gone/);
  await tick();
  next().answer();
  await third;
  assert.deepEqual(asked(), [
    ['follow', { items: 50 }],
    ['unfollow', {}],
    ['follow', { items: 50 }],
  ]);
});

test('a request queued for another computer is refused rather than sent to the new one', async () => {
  const { m, next } = slow();
  const first = momoFollow(m.runtime, 'momo.chat.follow');
  const stale = momoFollow(m.runtime, 'momo.chat.unfollow');
  m.set({ generation: 2 });
  next().answer();
  await first;
  await assert.rejects(stale, /computer changed/);
  assert.equal(m.calls.length, 1);
  void momoFollow(m.runtime, 'momo.chat.unfollow');
  const other = momoFollow(m.runtime, 'momo.chat.follow');
  m.set({ selectedPair: 'q' });
  next().answer();
  await assert.rejects(other, /computer changed/);
  assert.equal(m.calls.length, 2);
});

test('a chat of MoMo opened again while it is read waits for that answer, and one that hangs holds up no other', async () => {
  const { m, next, asked } = slow();
  const main = momoFollow(m.runtime, 'momo.chat.follow');
  void momoFollow(m.runtime, 'momo.chat.unfollow');
  const again = momoFollow(m.runtime, 'momo.chat.follow');
  const channel = momoFollow(m.runtime, 'momo.chat.follow', 'ch1');
  assert.deepEqual(asked(), [
    ['follow', { items: 50 }],
    ['follow', { items: 50, channelId: 'ch1' }],
  ]);
  next().answer({ chatId: 'main' });
  next().answer({ chatId: 'c1' });
  assert.deepEqual(await Promise.all([main, again, channel]), [{ chatId: 'main' }, { chatId: 'main' }, { chatId: 'c1' }]);
  await tick();
  assert.equal(m.calls.length, 2, 'the end that had not left is not sent: the chat is on screen');
});

test('MoMo’s chat opened again is asked for again when something came of a chat meanwhile', async () => {
  const { m, next } = slow();
  const first = momoFollow(m.runtime, 'momo.chat.follow');
  void momoFollow(m.runtime, 'momo.chat.unfollow');
  m.emit({ ev: 'chats.changed' });
  m.emit({ ev: 'session.patch', chatId: 'main' });
  const again = momoFollow(m.runtime, 'momo.chat.follow');
  assert.equal(m.calls.length, 1);
  next().answer('old');
  assert.equal(await first, 'old');
  await tick();
  next().answer('new');
  assert.equal(await again, 'new');
});

test('letting go after another computer was chosen tells the one it was followed on', async () => {
  const m = momoRuntime({ 'momo.chat.unfollow': () => ({}) });
  const asked: unknown[] = [];
  const { request } = m.runtime;
  m.runtime.request = (method: string, params: object, pair?: string) => (asked.push([method, params, pair]), request(method, params));
  const pair = m.runtime.snapshot().selectedPair;
  m.set({ selectedPair: 'q', generation: 2 });
  await momoFollow(m.runtime, 'momo.chat.unfollow', 'ch1', pair);
  assert.deepEqual(asked, [['momo.chat.unfollow', { channelId: 'ch1' }, pair]]);
});

test('a failure is shown by its message, else as text', () => {
  assert.equal(messageOf(new Error('boom')), 'boom');
  assert.equal(messageOf('plain'), 'plain');
});
