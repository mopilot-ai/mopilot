// A queued picture message is sent or refused by what the computer's hello says at the moment it goes out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rig } from './support/phone/runtime-rig.ts';

for (const supportsPictures of [true, false])
  test(`a queued picture message ${supportsPictures ? 'goes out' : 'is refused with the update line'} by what the computer's hello says when it is sent`, async () => {
    rig.reset();
    const runtime = await rig.online();
    // the first hello says pictures are understood, so the message may be kept
    const first = runtime.request('machine.hello', {});
    await rig.settle();
    rig.answer({ capabilities: { messageIdentity: 1, sendId: true } });
    await first;
    runtime.send('c1', '', [], [], undefined, ['file:///one.jpg']);
    await rig.settle(10);
    assert.equal(rig.sent().at(-1).method, 'machine.hello', 'the hello is read again just before the message goes out');
    // that hello is what decides
    rig.answer({ capabilities: { sendId: true, ...(supportsPictures ? { messageIdentity: 1 } : {}) } });
    await rig.settle(10);
    const sent = rig.sent().filter((m: any) => m.method === 'chat.send');
    if (supportsPictures) {
      assert.equal(sent.length, 1);
      assert.equal(sent[0].params.images, undefined, 'a picture count never travels as a request field');
    } else {
      assert.equal(sent.length, 0);
      const [queued] = runtime.snapshot().outbox;
      assert.equal(queued.status, 'failed');
      assert.match(String(queued.error), /Update MoPilot on this computer to send pictures/);
    }
    runtime.disconnect();
  });
