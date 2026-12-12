// A shared item with a file against the computer's real chat.send and send ledger: a lost answer is repeated under the same id and attachment ids, and the harness hears the message once.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { rig } from './support/remote-kit.ts';
import { fs, tempDir } from './support/remoteKit.ts';
import { ITEM, queueRig } from './support/phone/share-kit.ts';

const require = createRequire(import.meta.url);
const { SendLedger } = require('../electron/remote/sendLedger.cjs');

const file = { file: 'f0', name: 'a.txt', mime: 'text/plain', size: 2 };

function pair() {
  const mac = rig();
  (mac.link.mac as any).sendLedger = new SendLedger({ file: path.join(tempDir(), 'sends.json'), fs });
  const phone = queueRig();
  const client = mac.service.phones.get('p1').client;
  const call = (method: string, params: any) => mac.service.call(client, method, params);
  phone.hooks.upload = async () =>
    (
      (await call('chat.attach', {
        stream: `stream-${phone.uploads.length}`.padEnd(12, 'x'),
        index: 0,
        total: 1,
        data: 'aGk=',
        name: 'a.txt',
        mime: 'text/plain',
        purpose: 'file',
      })) as any
    ).id;
  let lose = true;
  phone.hooks.send = async (params) => {
    await call('chat.send', { ...params, deadline: Date.now() + 30_000 });
    if (lose) {
      lose = false;
      throw new Error('Connection closed');
    }
  };
  phone.add(ITEM, { chatId: 'c1', files: [file] }, { f0: 'aGk=' });
  return { mac, phone };
}

test('an answer lost after the computer took the message is repeated and reaches the harness once', async () => {
  const { mac, phone } = pair();
  await phone.queue.drain();
  assert.equal(phone.queue.entries()[0].status, 'waiting');
  await phone.queue.drain();
  assert.deepEqual(phone.queue.entries(), []);
  assert.equal(phone.uploads.length, 1);
  assert.equal(mac.calls.filter((c) => c[0] === 'send').length, 1);
});
