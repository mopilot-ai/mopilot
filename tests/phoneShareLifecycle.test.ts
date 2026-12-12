// The phone's share queue as things change under it (mobile/src/share/queue.ts): account, computer, Discard, sign-out and New chat items.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './support/phone/register.ts';
import { deferred, ITEM, NOW, OTHER, queueRig, tick } from './support/phone/share-kit.ts';

const { Cancelled } = await import(new URL('../mobile/src/remote/upload.ts', import.meta.url).href);

const file = { file: 'f0', name: 'a.png', mime: 'image/png', size: 100 };

test('Discard while the folders are being read does not bring the item back', async () => {
  const r = queueRig();
  r.account.online = null;
  r.add(ITEM);
  await r.queue.drain();
  const items = r.store.items;
  const gate = deferred();
  r.store.items = async () => {
    const found = await items();
    await gate.promise;
    return found;
  };
  r.account.online = 'pair-1';
  const run = r.queue.drain();
  await tick();
  await r.queue.discard(ITEM);
  gate.resolve();
  await run;
  assert.equal(r.sent.length, 0);
  assert.deepEqual(r.queue.entries(), []);
});

test('the account or computer changing under an item stops it before anything more goes out', async () => {
  const stages = ['idempotent', 'read', 'upload', 'save'] as const;
  for (const stage of stages) {
    const r = queueRig();
    r.add(ITEM, { files: [file] }, { f0: 'AA' });
    const leave = () => void (r.account.online = null);
    if (stage === 'idempotent') r.hooks.idempotent = async () => (leave(), true);
    if (stage === 'read') {
      const read = r.store.readFile;
      r.store.readFile = async (...args) => (leave(), read(...args));
    }
    if (stage === 'upload') r.hooks.upload = async (_f, progress) => (leave(), progress(1, 1), 'att');
    if (stage === 'save') {
      const write = r.store.writeState;
      r.store.writeState = async (...args) => (leave(), write(...args));
    }
    await r.queue.drain();
    assert.equal(r.sent.length, 0, stage);
    assert.equal(r.queue.entries()[0].status, 'waiting', stage);
  }
});

test('Discard during an upload cancels it and nothing is sent', async () => {
  const r = queueRig();
  r.add(ITEM, { files: [file] }, { f0: 'AA' });
  const gate = deferred<string>();
  let signal!: AbortSignal;
  r.hooks.upload = async (_f, _p, s) => ((signal = s), gate.promise);
  const run = r.queue.drain();
  await tick();
  await r.queue.discard(ITEM);
  assert.equal(signal.aborted, true);
  gate.reject(new Cancelled());
  await run;
  assert.equal(r.sent.length, 0);
  assert.equal(r.folders.size, 0);
});

test('sign-out wipes the inbox and work begun before it publishes nothing, whether the send then works or fails', async () => {
  for (const outcome of ['resolve', 'reject'] as const) {
    const r = queueRig();
    r.add(ITEM);
    const gate = deferred();
    r.hooks.send = () => gate.promise;
    const run = r.queue.drain();
    await tick();
    await r.queue.wipe();
    if (outcome === 'resolve') gate.resolve();
    else gate.reject(new Error('late'));
    await run;
    assert.deepEqual(r.queue.entries(), []);
    assert.equal(r.folders.size, 0);
  }
});

test('a wipe during the inbox read or an upload leaves the old items unpublished', async () => {
  const r = queueRig();
  r.add(ITEM);
  const items = r.store.items;
  const gate = deferred();
  r.store.items = async () => {
    const found = await items();
    await gate.promise;
    return found;
  };
  const run = r.queue.drain();
  await tick();
  await r.queue.wipe();
  gate.resolve();
  await run;
  assert.deepEqual(r.queue.entries(), []);
  assert.equal(r.sent.length, 0);

  const u = queueRig();
  u.add(ITEM, { files: [file] }, { f0: 'AA' });
  const part = deferred<string>();
  u.hooks.upload = async () => part.promise;
  const uploading = u.queue.drain();
  await tick();
  await u.queue.wipe();
  part.resolve('att');
  await uploading;
  assert.equal(u.sent.length, 0);
});

test('a second drain during one runs once more afterwards, and a store that fails is tried at the next', async () => {
  const r = queueRig();
  r.add(ITEM);
  const gate = deferred();
  r.hooks.send = () => gate.promise;
  const first = r.queue.drain();
  await tick();
  r.add(OTHER);
  const second = r.queue.drain();
  assert.equal(first, second);
  r.hooks.send = async () => {};
  gate.resolve();
  await first;
  assert.deepEqual(
    r.sent.map((s) => s.sendId),
    [ITEM, OTHER],
  );
  r.store.items = async () => {
    throw new Error('disk');
  };
  await r.queue.drain();
});

test('items go oldest first, and one removed from the disk leaves the list', async () => {
  const r = queueRig();
  r.account.online = null;
  r.add(OTHER, { at: NOW / 1000 - 10 });
  r.add(ITEM);
  await r.queue.drain();
  assert.deepEqual(
    r.queue.entries().map((e) => e.id),
    [OTHER, ITEM],
  );
  r.folders.delete(OTHER);
  await r.queue.drain();
  assert.deepEqual(
    r.queue.entries().map((e) => e.id),
    [ITEM],
  );
});

test('a New chat item is read for the composer and stays until the chat is started; Retry keeps it one', async () => {
  const r = queueRig();
  const fresh = { pairId: undefined, chatId: undefined, files: [file] };
  r.add(ITEM, fresh, { f0: 'AA' });
  r.add(OTHER);
  r.account.online = null;
  await r.queue.drain();
  assert.equal(r.queue.entries().find((e) => e.id === ITEM)!.status, 'newChat');
  assert.equal(await r.queue.readNewChat(OTHER), null);
  assert.deepEqual(await r.queue.readNewChat(ITEM), { text: 'Look at this', files: [{ name: 'a.png', mime: 'image/png', base64: 'AA' }] });
  assert.equal(r.folders.has(ITEM), true);

  const gone = queueRig();
  gone.add(ITEM, fresh, { f0: 'AA' });
  await gone.queue.drain();
  const gate = deferred<string>();
  gone.store.readFile = () => gate.promise;
  const reading = gone.queue.readNewChat(ITEM);
  await gone.queue.discard(ITEM);
  gate.resolve('AA');
  assert.equal(await reading, null);

  const failed = queueRig();
  failed.add(ITEM, fresh, {}, '{"error":"No."}');
  await failed.queue.drain();
  await failed.queue.retry(ITEM);
  assert.equal(failed.queue.entries()[0].status, 'newChat');
  await failed.queue.retry(ITEM);
});

test('a wipe while a bad item is being removed, or between two items, stops the pass', async () => {
  const r = queueRig();
  r.folders.set(ITEM, { item: '{', state: null, files: {} });
  const remove = r.store.remove;
  const gate = deferred();
  r.store.remove = async (folder) => (await gate.promise, remove(folder));
  const run = r.queue.drain();
  await tick();
  await r.queue.wipe();
  gate.resolve();
  await run;
  assert.equal(r.sent.length, 0);

  const two = queueRig();
  two.add(ITEM);
  two.add(OTHER);
  two.hooks.send = async () => {
    two.hooks.send = async () => {};
  };
  const drop = two.store.remove;
  two.store.remove = async (folder) => {
    await drop(folder);
    await two.queue.wipe();
  };
  await two.queue.drain();
  assert.equal(two.sent.length, 1);
});
