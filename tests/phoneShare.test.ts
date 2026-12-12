// The phone's share queue delivering (mobile/src/share/queue.ts): what waits goes out through the app's own requests under one send id, and a lost or refused one says so and is never sent twice.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './support/phone/register.ts';
import { deferred, ITEM, NOW, OTHER, queueRig, tick } from './support/phone/share-kit.ts';

const { ownerKey } = await import(new URL('../mobile/src/share/contract.ts', import.meta.url).href);
const { REMOVED, STORAGE } = await import(new URL('../mobile/src/share/queue.ts', import.meta.url).href);
const { STALE, UNSURE, MAX_AGE_MS } = await import(new URL('../mobile/src/outbox.ts', import.meta.url).href);
const { Cancelled, OtherComputer } = await import(new URL('../mobile/src/remote/upload.ts', import.meta.url).href);

const file = { file: 'f0', name: 'a.png', mime: 'image/png', size: 100 };

test('an item with files uploads them with progress, is sent under its own id and leaves the disk', async () => {
  const r = queueRig();
  r.add(ITEM, { files: [file, { ...file, file: 'f1', size: 300 }] }, { f0: 'AA', f1: 'BB' });
  await r.queue.drain();
  assert.deepEqual(r.sent, [{ chatId: 'claude:abc', text: 'Look at this', attachments: ['att1', 'att2'], sendId: ITEM }]);
  assert.deepEqual(r.uploads[0], { name: 'a.png', mime: 'image/png', base64: 'AA' });
  const progress = r.seen
    .flat()
    .filter((e) => e.status === 'uploading')
    .map((e) => e.progress);
  assert.ok(progress.includes(0.125) && progress.includes(0.625), String(progress));
  assert.equal(r.folders.size, 0);
  assert.deepEqual(r.queue.entries(), []);
});

test('an item waits while its computer is away, and goes once it is back; a half-written one is left alone', async () => {
  const r = queueRig();
  r.account.online = 'pair-2';
  r.add(ITEM);
  r.folders.set(OTHER, { item: null, state: null, files: {} });
  await r.queue.drain();
  assert.deepEqual(
    r.queue.entries().map((e) => [e.id, e.status]),
    [[ITEM, 'waiting']],
  );
  assert.equal(r.sent.length, 0);
  r.account.online = 'pair-1';
  await r.queue.drain();
  assert.equal(r.sent.length, 1);
  assert.deepEqual([...r.folders.keys()], [OTHER]);
});

test('nothing is read while the account is unknown; another account’s item and an unreadable one are removed', async () => {
  const r = queueRig();
  r.account.userId = null;
  r.add(ITEM, { owner: ownerKey('user-2') });
  await r.queue.drain();
  assert.equal(r.folders.size, 1);
  r.account.userId = 'user-1';
  r.folders.set(OTHER, { item: '{', state: null, files: {} });
  await r.queue.drain();
  assert.equal(r.folders.size, 0);
  assert.equal(r.sent.length, 0);
});

test('an item that waited over a week, or whose computer was removed, only offers Discard', async () => {
  const r = queueRig();
  r.add(ITEM, { at: (NOW - MAX_AGE_MS - 1000) / 1000 });
  r.add(OTHER, { pairId: 'gone', at: NOW / 1000 });
  await r.queue.drain();
  assert.deepEqual(
    r.queue.entries().map((e) => [e.error, e.final]),
    [
      [STALE, true],
      [REMOVED, true],
    ],
  );
  await r.queue.retry(ITEM);
  await r.queue.drain();
  assert.equal(r.sent.length, 0);
  await r.queue.discard(ITEM);
  await r.queue.discard('unknown');
  assert.deepEqual([...r.folders.keys()], [OTHER]);
});

test('a computer whose pairs are not read yet is not called removed', async () => {
  const r = queueRig();
  r.account.pairs = null;
  r.account.online = null;
  r.add(ITEM);
  await r.queue.drain();
  assert.equal(r.queue.entries()[0].status, 'waiting');
});

test('a connection that moved while the computer was asked sends nothing', async () => {
  const r = queueRig();
  r.hooks.idempotent = async () => null;
  r.add(ITEM);
  await r.queue.drain();
  assert.equal(r.sent.length, 0);
  assert.equal(r.queue.entries()[0].status, 'waiting');
});

test('a lost upload waits; a refused one says why and goes on Retry', async () => {
  const r = queueRig();
  r.add(ITEM, { files: [file] }, { f0: 'AA' });
  for (const error of [new Error('Connection closed'), new Cancelled(), new OtherComputer(), new Error('Computer is offline')]) {
    r.hooks.upload = async () => {
      throw error;
    };
    await r.queue.drain();
    assert.equal(r.queue.entries()[0].status, 'waiting', error.message);
  }
  r.hooks.upload = async () => {
    throw new Error('That file is larger than 20 MB.');
  };
  await r.queue.drain();
  assert.deepEqual(
    r.queue.entries().map((e) => [e.status, e.error, e.final]),
    [['failed', 'That file is larger than 20 MB.', false]],
  );
  // a failure that is not an Error still says something
  r.hooks.upload = async () => {
    throw 'x';
  };
  await r.queue.retry(ITEM);
  assert.equal(r.queue.entries()[0].error, 'A file could not be sent.');
  r.hooks.upload = async () => 'att';
  await r.queue.retry(ITEM);
  assert.equal(r.sent.length, 1);
});

test('a send cut off on a computer that recognises repeats goes again under the same id; on an older one it is never resent', async () => {
  const r = queueRig();
  r.add(ITEM);
  r.hooks.send = async () => {
    throw new Error('Connection closed');
  };
  await r.queue.drain();
  assert.equal(r.queue.entries()[0].status, 'waiting');
  assert.deepEqual(JSON.parse(r.folders.get(ITEM)!.state!), { attempted: true, attachments: [] });
  r.hooks.send = async () => {};
  await r.queue.drain();
  assert.equal(r.sent[0].sendId, ITEM);

  const old = queueRig();
  old.hooks.idempotent = async () => false;
  old.add(ITEM);
  old.hooks.send = async () => {
    throw new Error('Connection closed');
  };
  await old.queue.drain();
  assert.deepEqual(
    old.queue.entries().map((e) => [e.error, e.final]),
    [[UNSURE, true]],
  );
});

test('a repeat goes with the attachment ids it first had; ids the computer never took are uploaded again', async () => {
  const r = queueRig();
  r.add(ITEM, { files: [file] }, { f0: 'AA' });
  r.hooks.send = async () => {
    throw new Error('Connection closed');
  };
  await r.queue.drain();
  const ids: string[][] = [];
  r.hooks.send = async (p) => {
    ids.push(p.attachments);
    if (ids.length === 1) throw Object.assign(new Error('Attach that file again from this device.'), { code: 'forbidden' });
  };
  await r.queue.drain();
  assert.deepEqual(ids, [['att1'], ['att2']]);
  assert.equal(r.uploads.length, 2);
  assert.equal(r.folders.size, 0);
});

test('a refusal after a lost request never reads as not sent, and keeps what a safe repeat needs', async () => {
  const r = queueRig();
  r.add(ITEM, { files: [file] }, { f0: 'AA' });
  r.hooks.send = async () => {
    throw new Error('Connection closed');
  };
  await r.queue.drain();
  r.hooks.send = async () => {
    throw Object.assign(new Error('Sending is unavailable.'), { code: 'send_unavailable' });
  };
  await r.queue.drain();
  assert.match(r.queue.entries()[0].error!, /may have reached the chat/);
  assert.equal(r.queue.entries()[0].final, false);
  r.hooks.idempotent = async () => false;
  await r.queue.retry(ITEM);
  assert.deepEqual(
    r.queue.entries().map((e) => [e.error, e.final]),
    [[UNSURE, true]],
  );

  const conflict = queueRig();
  conflict.add(ITEM, {}, {}, '{"attempted":true,"attachments":[]}');
  conflict.hooks.send = async () => {
    throw Object.assign(new Error('That send id was used for a different message.'), { code: 'send_conflict' });
  };
  await conflict.queue.drain();
  assert.match(conflict.queue.entries()[0].error!, /may have reached the chat/);
  assert.equal(conflict.queue.entries()[0].final, true);
  // an old state without ids uploads again
  const old = queueRig();
  old.add(ITEM, { files: [file] }, { f0: 'AA' }, '{"attempted":true,"attachments":[1]}');
  await old.queue.drain();
  assert.equal(old.uploads.length, 1);
});

test('a cut-off upload carries its stream on', async () => {
  const r = queueRig();
  r.add(ITEM, { files: [file] }, { f0: 'AA' });
  const seen: any[] = [];
  r.hooks.upload = async (_f, _p, _s, resume) => {
    seen.push(resume);
    if (seen.length === 1) {
      resume.stream = 's1';
      throw new Error('Connection closed');
    }
    return 'att';
  };
  await r.queue.drain();
  await r.queue.drain();
  assert.equal(seen[1], seen[0]);
  assert.equal(seen[1].stream, 's1');
});

test('the phone’s own storage failing is said on the item, which Retry tries again', async () => {
  const r = queueRig();
  r.add(ITEM);
  const write = r.store.writeState;
  r.store.writeState = async () => {
    throw new Error('disk full');
  };
  await r.queue.drain();
  assert.deepEqual(
    r.queue.entries().map((e) => [e.status, e.error, e.final]),
    [['failed', STORAGE, false]],
  );
  r.store.writeState = write;
  await r.queue.retry(ITEM);
  assert.equal(r.sent.length, 1);
  // a failure that arrives after sign-out says nothing
  const w = queueRig();
  w.add(ITEM);
  const gate = deferred();
  w.store.writeState = () => gate.promise;
  const run = w.queue.drain();
  await tick();
  await w.queue.wipe();
  gate.reject(new Error('gone'));
  await run;
  assert.deepEqual(w.queue.entries(), []);
});

test('after the app was killed mid send an older computer is not asked to guess; a state that cannot be read counts as sent once', async () => {
  for (const state of ['{"attempted":true}', '{', '']) {
    const r = queueRig();
    r.hooks.idempotent = async () => false;
    r.add(ITEM, {}, {}, state);
    await r.queue.drain();
    assert.deepEqual(
      r.queue.entries().map((e) => [e.error, e.final]),
      [[UNSURE, true]],
    );
    assert.equal(r.sent.length, 0);
  }
});

test('a typed refusal keeps no doubt behind it; an unknown error is not offered again', async () => {
  const r = queueRig();
  r.add(ITEM);
  r.hooks.send = async () => {
    throw Object.assign(new Error("That chat isn't in MoPilot."), { code: 'gone' });
  };
  await r.queue.drain();
  assert.deepEqual(
    r.queue.entries().map((e) => [e.status, e.error, e.final]),
    [['failed', "That chat isn't in MoPilot.", false]],
  );
  assert.equal(r.folders.get(ITEM)!.state!.includes('attempted'), false);
  r.hooks.send = async () => {
    throw Object.assign(new Error('odd'), { code: 'who_knows' });
  };
  await r.queue.retry(ITEM);
  assert.equal(r.queue.entries()[0].final, true);
  // a failed state is read back after a restart
  const again = queueRig();
  again.add(ITEM, {}, {}, '{"error":"No.","final":true}');
  await again.queue.drain();
  assert.deepEqual(
    again.queue.entries().map((e) => [e.status, e.error, e.final]),
    [['failed', 'No.', true]],
  );
});

test('Retry of a message that may be held keeps it in doubt, with or without attachment ids', async () => {
  for (const state of ['{"attempted":true,"error":"x"}', '{"attempted":true,"attachments":[],"error":"x"}']) {
    const r = queueRig();
    r.account.online = null;
    r.add(ITEM, {}, {}, state);
    await r.queue.drain();
    await r.queue.retry(ITEM);
    assert.equal(JSON.parse(r.folders.get(ITEM)!.state!).attempted, true);
  }
});
