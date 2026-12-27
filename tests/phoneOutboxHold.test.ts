// A waiting message whose words are being changed stays on the phone, with all that follows it in its chat, until the new words are saved or given up: a connection that comes back meanwhile must not send the old ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOutbox, type QueuedSend } from '../mobile/src/outbox.ts';

function rig(online = false) {
  const state = { online, gate: null as Promise<boolean> | null };
  const sent: string[] = [];
  const answers: (() => void)[] = [];
  let items: QueuedSend[] = [];
  let n = 0;
  const box = createOutbox({
    online: () => state.online,
    send: (item) => (sent.push(item.text), new Promise((resolve) => answers.push(() => resolve({})))),
    lost: () => false,
    idempotent: () => true,
    ready: () => state.gate ?? Promise.resolve(true),
    newId: () => `id-${++n}`,
    now: () => n,
    onChange: (next) => void (items = next),
  });
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  const add = (text: string, chatId = 'c') => box.add({ pairId: 'p', chatId, text, attachments: [] });
  const back = async () => {
    state.online = true;
    void box.flush('p');
    await tick();
  };
  /** The computer takes everything it is sent. */
  const take = async () => {
    for (let i = 0; i < 6; i++) {
      for (const answer of answers.splice(0)) answer();
      await tick();
    }
  };
  return { box, state, sent, add, back, take, tick, items: () => items };
}

test('the connection comes back while a message is being changed: the new words go out once they are saved, then what waited behind', async () => {
  const r = rig();
  const id = r.add('old words');
  r.add('second');
  r.add('another chat', 'd');
  assert.equal(r.box.hold(id, true), true);
  await r.back();
  await r.take();
  assert.deepEqual(r.sent, ['another chat'], 'neither the old words nor the message behind them');
  assert.equal(r.box.edit(id, 'new words'), true);
  assert.equal(r.box.hold(id, false), true);
  await r.take();
  assert.deepEqual(r.sent, ['another chat', 'new words', 'second']);
  assert.deepEqual(r.items(), []);
});

test('given up, the message goes as it was; taken back, what waited behind it goes', async () => {
  const kept = rig();
  const first = kept.add('as it was');
  kept.box.hold(first, true);
  await kept.back();
  kept.box.hold(first, false);
  await kept.take();
  assert.deepEqual(kept.sent, ['as it was']);

  const gone = rig();
  const id = gone.add('never');
  gone.add('behind');
  gone.box.hold(id, true);
  await gone.back();
  assert.equal(gone.box.cancel(id), true);
  await gone.take();
  assert.deepEqual(gone.sent, ['behind']);
  assert.equal(gone.box.hold(id, false), false, 'nothing is left to let go');

  // its computer was removed while the words were being changed
  const removed = rig();
  const last = removed.add('words');
  removed.box.hold(last, true);
  removed.box.drop('p');
  assert.equal(removed.box.hold(last, false), true);
  assert.deepEqual(removed.sent, []);
});

test('a change that begins while the computer is still being asked what it can do holds the message; one on its way or gone cannot be held', async () => {
  const r = rig(true);
  let answer!: (ready: boolean) => void;
  r.state.gate = new Promise((resolve) => (answer = resolve));
  const id = r.add('old');
  await r.tick();
  assert.equal(r.box.hold(id, true), true);
  answer(true);
  await r.take();
  assert.deepEqual(r.sent, []);
  r.box.edit(id, 'new');
  r.box.hold(id, false);
  await r.tick();
  assert.deepEqual(r.sent, ['new']);
  assert.equal(r.box.hold(id, true), false, 'it is on its way');
  await r.take();
  assert.equal(r.box.hold(id, true), false, 'the computer has it');
});
