// Files of a message waiting on the phone survive an app restart (EXPO_PUBLIC_MOPILOT_KEEP_FILES): kept sealed under their send id, uploaded again before the message goes, once per send unless the computer refuses it, and removed when it no longer waits. Without a keeper a restart loses them, as before. The same for every agent: it is the phone's outbox.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mock, test } from 'node:test';
import type { QueuedSend } from '../mobile/src/outbox.ts';
import './support/phone/register.ts';
import { checkSecureKey, checkSecureValue } from './support/phone/secure-store-rules.ts';

const require = createRequire(new URL('../mobile/package.json', import.meta.url));
const table = new Map<string, string>();
const secure = new Map<string, string>();
let openFails = false;
let writeGate: Promise<void> | undefined;
mock.module(require.resolve('expo-secure-store'), {
  namedExports: {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 3,
    getItemAsync: async (k: string) => (checkSecureKey(k), secure.get(k) ?? null),
    deleteItemAsync: async (k: string) => void secure.delete(k),
    setItemAsync: async (k: string, v: string) => (checkSecureKey(k), checkSecureValue(v), void secure.set(k, v)),
  },
});
mock.module(require.resolve('expo-sqlite'), {
  namedExports: {
    openDatabaseAsync: async () => {
      if (openFails) throw new Error('disk full');
      return {
        execAsync: async () => {},
        getFirstAsync: async (_sql: string, k: string) => (table.has(k) ? { value: table.get(k) } : null),
        getAllAsync: async () => [...table.keys()].map((key) => ({ key })),
        runAsync: async (sql: string, k?: string, v?: string) => {
          if (sql.startsWith('INSERT')) {
            await writeGate;
            table.set(k!, v!);
          } else if (k !== undefined) table.delete(k);
          else table.clear();
        },
      };
    },
  },
});
const cryptoPath = '../mobile/src/platform/crypto.ts';
mock.module(new URL(cryptoPath, import.meta.url).href, {
  namedExports: {
    phonePrimitives: () => ({
      randomBytes: (n: number) => new Uint8Array(n).fill(7),
      // the box carries what it was bound to: opened under another send id it does not open
      aeadSeal: (_k: Uint8Array, _n: Uint8Array, plain: Uint8Array, aad: Uint8Array) =>
        new Uint8Array([aad.length, ...aad, ...plain.map((b) => b ^ 0x5a)]),
      aeadOpen: (_k: Uint8Array, _n: Uint8Array, box: Uint8Array, aad: Uint8Array) =>
        Buffer.from(box.slice(1, 1 + box[0])).equals(Buffer.from(aad)) ? box.slice(1 + box[0]).map((b) => b ^ 0x5a) : null,
    }),
  },
});
// the upload names its stream with the phone's random ids, which read Expo
const randomPath = '../mobile/src/platform/randomId.ts';
mock.module(new URL(randomPath, import.meta.url).href, { namedExports: { randomId: () => 'stream-1', randomUuid: () => 'uuid-1' } });
const platformPath = '../mobile/src/platform/keptFiles.ts';
const keptPath = '../mobile/src/keptFiles.ts';
const { createProductionKeptFiles, keepFilesOn } = await import(platformPath);
const { createKeptFiles, keptFiles, MAX_KEPT_CHARS, provideKeptFiles, queuedRequest } = await import(keptPath);
// loaded after the registration that stands Expo in
const outboxPath = '../mobile/src/outbox.ts';
const storePath = '../mobile/src/outboxStore.ts';
const deliveryPath = '../mobile/src/queuedDelivery.ts';
const { createOutbox, FILES_LOST, restoreItems, sendLost } = await import(outboxPath);
const { createOutboxStore } = await import(storePath);
const { dropQueuedPair, keepQueuedFiles, queuedDelivery } = await import(deliveryPath);

const PHOTO = { name: 'a.png', mime: 'image/png', base64: Buffer.from('secret picture').toString('base64') };
const tick = () => new Promise((r) => setImmediate(r));
const SEND = 'send-id-1';

test('a build keeps files unless it says that it keeps none', () => {
  const was = process.env.EXPO_PUBLIC_MOPILOT_KEEP_FILES;
  delete process.env.EXPO_PUBLIC_MOPILOT_KEEP_FILES;
  assert.equal(keepFilesOn(), true);
  process.env.EXPO_PUBLIC_MOPILOT_KEEP_FILES = '0';
  assert.equal(keepFilesOn(), false);
  if (was === undefined) delete process.env.EXPO_PUBLIC_MOPILOT_KEEP_FILES;
  else process.env.EXPO_PUBLIC_MOPILOT_KEEP_FILES = was;
});

test('files are kept sealed under their send id, only when every one of a message is known and they fit', async () => {
  const kept = createProductionKeptFiles();
  assert.equal(await kept.keep('p', SEND, ['u1'], () => true), false, 'an upload this run did not see');
  kept.uploaded('p', 'u1', PHOTO);
  assert.equal(await kept.keep('p', SEND, [], () => true), false);
  assert.equal(await kept.keep('p', SEND, ['u1', 'u2'], () => true), false);
  kept.uploaded('p', 'big', { ...PHOTO, base64: 'x'.repeat(MAX_KEPT_CHARS + 1) });
  assert.equal(await kept.keep('p', SEND, ['big'], () => true), false);
  kept.uploaded('p', 'u1', PHOTO);
  const other = { ...PHOTO, base64: 'b25seSBvbiB0aGUgb3RoZXIgY29tcHV0ZXI=' };
  kept.uploaded('other', 'u1', other);
  assert.equal(await kept.keep('p', SEND, ['u1'], () => true), true);
  assert.deepEqual(await kept.load(SEND), [PHOTO], 'another computer returning the same upload id cannot replace these bytes');
  assert.ok(!table.get(SEND)!.includes(PHOTO.base64), 'nothing readable is written');
  assert.deepEqual(await kept.load(SEND), [PHOTO]);
  table.set('other-send', table.get(SEND)!);
  assert.equal(await kept.load('other-send'), null, 'a box moved to another send does not open');
  table.set('broken', '{');
  assert.equal(await kept.load('broken'), null);
  assert.equal(await kept.load('absent'), null);
  await kept.prune((id) => id === SEND);
  assert.deepEqual([...table.keys()], [SEND]);
  kept.uploaded('p', 'u1', PHOTO);
  for (let i = 0; i < 50; i++) kept.uploaded('p', `n${i}`, PHOTO);
  assert.equal(await kept.keep('p', SEND, ['u1'], () => true), false, 'only the newest uploads are remembered');
  table.clear();
});

test('a store that will not open keeps nothing, and works once it does', async () => {
  const kept = createProductionKeptFiles();
  kept.uploaded('p', 'u1', PHOTO);
  openFails = true;
  assert.equal(await kept.keep('p', SEND, ['u1'], () => true), false);
  await kept.prune(() => false);
  openFails = false;
  kept.uploaded('p', 'u1', PHOTO);
  assert.equal(await kept.keep('p', SEND, ['u1'], () => true), true);
  table.clear();
});

test('the transient budget covers both staged and sealing bytes and consumes the upload after use', async () => {
  let unblock!: () => void;
  const key = new Promise<Uint8Array>((resolve) => (unblock = () => resolve(new Uint8Array(1))));
  const kept = createKeptFiles({
    cacheChars: 12,
    crypto: { randomBytes: (n: number) => new Uint8Array(n), key: () => key, seal: () => new Uint8Array(1), open: () => null },
    store: { read: async () => null, write: async () => {}, remove: async () => {}, keys: async () => [] },
    upload: async () => ({ id: 'unused' }),
  });
  const file = { ...PHOTO, base64: 'aaaaaaaa' };
  kept.uploaded('p', 'old', file);
  kept.uploaded('p', 'new', file);
  assert.equal(await kept.keep('p', SEND, ['old'], () => true), false, 'evicts old bytes even below the entry limit');
  const sealing = kept.keep('p', SEND, ['new'], () => true);
  kept.uploaded('p', 'busy', file);
  assert.equal(await kept.keep('p', SEND, ['busy'], () => true), false, 'the pending write still owns its bytes');
  unblock();
  assert.equal(await sealing, true);
  assert.equal(await kept.keep('p', SEND, ['new'], () => true), false, 'consumed bytes no longer remain cached');
  kept.uploaded('p', 'fit', file);
  assert.equal(await kept.keep('p', SEND, ['fit'], () => true), true, 'sealing returns the budget');
});

const saved = (more: object = {}) => ({
  id: SEND,
  pairId: 'p',
  chatId: 'c',
  text: 'look',
  attachments: ['old-1'],
  at: 1000,
  status: 'queued',
  error: null,
  kept: true,
  ...more,
});
const back = (items: object[]) => restoreItems(items, { now: 2000, pairs: new Set(['p']) });

test('after a restart a kept message waits with its files; one whose files were not kept says so', () => {
  const [queued, sending, lost, odd] = back([
    saved(),
    saved({ id: 'send-id-2', status: 'sending' }),
    saved({ id: 'send-id-3', kept: undefined }),
    saved({ id: 'send-id-4', attachments: [4] }),
  ]);
  assert.deepEqual([queued.status, queued.attachments, queued.kept], ['queued', ['old-1'], true]);
  assert.deepEqual([sending.status, sending.uncertain, sending.final, sending.attachments], ['failed', true, true, ['old-1']]);
  assert.deepEqual([lost.error, lost.attachments], [FILES_LOST, []]);
  assert.deepEqual([odd.error, odd.attachments], [FILES_LOST, []]);
});

function box(kept: any, answers: (method: string, params: any) => unknown) {
  const asked: [string, any][] = [];
  let uploads = 0;
  const request = async (method: string, params: any) => {
    asked.push([method, params]);
    const own = answers(method, params);
    if (own !== undefined) return own;
    return method === 'chat.attach' ? { done: true, id: `new-${++uploads}` } : {};
  };
  let items: QueuedSend[] = [];
  const outbox = createOutbox({
    online: () => true,
    ready: async () => true,
    idempotent: () => true,
    send: (item) => kept.deliver(item, request, (ready: QueuedSend) => request('chat.send', { attachments: ready.attachments })),
    lost: sendLost,
    newId: () => 'send-id-9',
    now: () => 2000,
    onChange: (next) => (items = next),
  });
  const sends = () => asked.filter(([m]) => m === 'chat.send').map(([, p]) => p.attachments);
  return { outbox, asked, sends, items: () => items };
}
const settle = async () => {
  for (let i = 0; i < 10; i++) await tick();
};

test('an already-attempted kept send never replays under new attachment ids after restart', async () => {
  const kept = await keeper();
  for (const input of [saved({ status: 'sending' }), saved({ uncertain: true }), saved({ attempted: true })]) {
    const b = box(kept, () => undefined);
    b.outbox.restore(back([input]));
    await b.outbox.flush('p');
    assert.equal(b.items()[0].uncertain, true);
    assert.equal(b.outbox.retry(SEND), false);
    assert.deepEqual(b.asked, []);
  }
  table.clear();
});

test('an attachment write finishing after sign-out is removed and retired upload bytes cannot be kept again', async (t) => {
  const kept = createProductionKeptFiles();
  provideKeptFiles(kept);
  t.after(() => {
    provideKeptFiles(null);
    writeGate = undefined;
    table.clear();
  });
  let live = true;
  let release!: () => void;
  writeGate = new Promise<void>((resolve) => (release = resolve));
  kept.uploaded('p', 'old-1', PHOTO);
  const keep = keepQueuedFiles(
    'p',
    SEND,
    ['old-1'],
    () => live,
    () => assert.fail('retired send'),
    () => assert.fail('no late mark'),
  );
  await settle();
  live = false;
  kept.forgetUploads('p');
  await kept.prune(() => false);
  release();
  await keep;
  assert.equal(await kept.load(SEND), null);
  assert.equal(await kept.keep('p', SEND, ['old-1'], () => true), false);
});

test('queue dispatch waits for the durable in-flight mark and refuses before touching the network if storage fails', async (t) => {
  provideKeptFiles(createProductionKeptFiles());
  t.after(() => provideKeptFiles(null));
  let finish!: (ok: boolean) => void;
  const asked: string[] = [];
  const deliver = queuedDelivery({
    generation: () => 1,
    request: async (method: string, _params: unknown, pair: string) => void asked.push(`${method} ${pair}`),
    supportsImages: () => true,
    sendIds: new Map([['p', true]]),
    readyToSend: () => new Promise<boolean>((resolve) => (finish = resolve)),
  });
  const item = { ...back([saved()])[0], restored: false };
  const refused = deliver(item);
  await tick();
  assert.deepEqual(asked, []);
  finish(false);
  await assert.rejects(refused, { code: 'failed', message: 'Could not save this send on the phone. Try again.' });
  assert.deepEqual(asked, []);
  const accepted = deliver(item);
  finish(true);
  await accepted;
  assert.deepEqual(asked, ['chat.send p'], 'to its own computer, whichever is on screen');
});

test('dropping a pair leaves the other pair’s cached file, but retirement before sealing never writes it', async (t) => {
  const kept = createProductionKeptFiles();
  provideKeptFiles(kept);
  t.after(() => {
    provideKeptFiles(null);
    table.clear();
  });
  kept.uploaded('p', 'same', PHOTO);
  kept.uploaded('q', 'same', PHOTO);
  const dropped: string[] = [];
  dropQueuedPair({ drop: (pair) => void dropped.push(pair) }, 'p');
  assert.deepEqual(dropped, ['p']);
  assert.equal(await kept.keep('p', SEND, ['same'], () => true), false);
  assert.equal(await kept.keep('q', SEND, ['same'], () => false), false);
  assert.equal(await kept.load(SEND), null);
  kept.uploaded('q', 'new', PHOTO);
  assert.equal(await kept.keep('q', SEND, ['new'], () => true), true);
  const item = restoreItems([saved({ pairId: 'q' })], { now: 2000, pairs: new Set(['q']) })[0];
  const chunks: string[] = [];
  const upload = async (method: string) => {
    chunks.push(method);
    return { done: true, id: 'new' };
  };
  await kept.deliver(item, upload, async () => undefined);
  await kept.prune(() => true);
  await kept.deliver(item, upload, async () => undefined);
  assert.deepEqual(chunks, ['chat.attach'], 'a pending send keeps the same renewed id');
  await kept.prune(() => false);
  await assert.rejects(
    kept.deliver(item, upload, async () => assert.fail('the discarded send must not leave')),
    { message: FILES_LOST },
  );
});

test('file retention detaches cleanly, and a concurrently removed row is pruned instead of resurrected', async (t) => {
  const kept = await keeper();
  provideKeptFiles(kept);
  t.after(() => {
    provideKeptFiles(null);
    table.clear();
  });
  const noMark = () => assert.fail('no bytes were saved');
  await keepQueuedFiles('p', SEND, [], () => true, noMark, noMark);
  await keepQueuedFiles('p', SEND, ['unknown'], () => true, noMark, noMark);
  kept.uploaded('p', 'old-1', PHOTO);
  const action: string[] = [];
  const current = () => true;
  const missingRow = () => (action.push('mark refused'), false);
  await keepQueuedFiles('p', SEND, ['old-1'], current, missingRow, () => action.push('retire'));
  assert.deepEqual(action, ['mark refused', 'retire']);
  kept.uploaded('p', 'other', PHOTO);
  await keepQueuedFiles('p', SEND, ['other'], current, current, noMark);
  await kept.prune(() => false);
  assert.equal(await kept.load(SEND), null);
});

async function keeper() {
  const kept = createProductionKeptFiles();
  kept.uploaded('p', 'old-1', PHOTO);
  assert.equal(await kept.keep('p', SEND, ['old-1'], () => true), true);
  return kept;
}

test('switching computers during a restored upload never sends the payload to the replacement', async () => {
  const kept = await keeper();
  let live = true;
  const asked: string[] = [];
  const request = queuedRequest(
    () => live,
    async (method) => {
      asked.push(method);
      live = false;
      return { done: true, id: 'new-1' };
    },
  );
  await assert.rejects(
    kept.deliver(back([saved()])[0], request, (ready) => request('chat.send', { attachments: ready.attachments })),
    { code: 'failed', message: 'The connected computer changed. Retry from the original computer.' },
  );
  assert.deepEqual(asked, ['chat.attach']);
  let didSend = false;
  const retry = queuedRequest(
    () => true,
    async (method) => {
      if (method === 'chat.send') didSend = true;
      return { done: true, id: 'original-2' };
    },
  );
  await kept.deliver(back([saved()])[0], retry, (ready) => {
    assert.deepEqual(ready.attachments, ['original-2']);
    return retry('chat.send', { attachments: ready.attachments });
  });
  assert.equal(didSend, true);
  table.clear();
});

test('a restored message uploads its files again and is sent with the new ids; a lost connection asks again with the same ones', async () => {
  const kept = await keeper();
  let drop = true;
  const b = box(kept, (method) => {
    if (method !== 'chat.send' || !drop) return undefined;
    drop = false;
    throw new Error('Connection closed');
  });
  b.outbox.restore(back([saved()]));
  await b.outbox.flush('p');
  await settle();
  await b.outbox.flush('p');
  await settle();
  assert.deepEqual(b.sends(), [['new-1'], ['new-1']]);
  assert.equal(b.asked.filter(([m]) => m === 'chat.attach').length, 1);
  assert.equal(b.items().length, 0);
});

test('a refusal from the computer uploads again on Retry', async () => {
  const kept = await keeper();
  let refuse = true;
  const b = box(kept, (method) => {
    if (method !== 'chat.send' || !refuse) return undefined;
    refuse = false;
    throw Object.assign(new Error('The chat is busy.'), { code: 'failed' });
  });
  b.outbox.restore(back([saved()]));
  await b.outbox.flush('p');
  await settle();
  assert.equal(b.items()[0].status, 'failed');
  b.outbox.retry(SEND);
  await settle();
  assert.deepEqual(b.sends(), [['new-1'], ['new-2']]);
});

test('files that are gone fail the message before anything is asked', async () => {
  const kept = await keeper();
  table.clear();
  const b = box(kept, () => undefined);
  b.outbox.restore(back([saved()]));
  await b.outbox.flush('p');
  await settle();
  assert.deepEqual([b.items()[0].status, b.items()[0].error, b.asked.length], ['failed', FILES_LOST, 0]);
});

test('a message of this run goes with the ids it has; marking one kept touches only a message that waits', async () => {
  const kept = createProductionKeptFiles();
  const b = box(kept, () => undefined);
  const held = createOutbox({
    online: () => false,
    ready: async () => true,
    idempotent: () => true,
    send: async () => ({}),
    lost: sendLost,
    newId: () => 'send-id-7',
    now: () => 1,
    onChange: () => {},
  });
  held.markKept('nothing');
  const seen: QueuedSend[][] = [];
  const marked = createOutbox({
    online: () => false,
    ready: async () => true,
    idempotent: () => true,
    send: async () => ({}),
    lost: sendLost,
    newId: () => 'send-id-8',
    now: () => 1,
    onChange: (items) => seen.push(items),
  });
  marked.add({ pairId: 'p', chatId: 'c', text: '', attachments: ['x'] });
  assert.equal(marked.markKept('send-id-8'), true);
  assert.equal(seen.at(-1)![0].kept, true);
  assert.equal(marked.cancel('send-id-8'), true);
  assert.equal(marked.markKept('send-id-8'), false, 'a late write must not recreate a cancelled send');
  b.outbox.add({ pairId: 'p', chatId: 'c', text: 'now', attachments: ['same-run'] });
  await settle();
  assert.deepEqual(b.sends(), [['same-run']]);
});

test('files of a message that no longer waits are removed, and never before what waited was read back', async (t) => {
  const pruned: string[][] = [];
  let fail = true;
  let live: QueuedSend[] = [];
  const cleared: string[] = [];
  const late = 'send-id-live';
  provideKeptFiles({
    forgetUploads: () => void cleared.push('uploads'),
    prune: async (keep: (id: string) => boolean) => {
      await tick();
      pruned.push([SEND, late].filter(keep));
    },
  } as never);
  t.after(() => provideKeptFiles(null));
  const store = createOutboxStore({
    vault: () => ({
      setOutbox: async () => {
        if (fail) throw new Error('disk full');
      },
      getOutbox: async () => null,
    }),
    user: () => 'u',
    pairIds: () => ['p'],
    items: () => live,
    restore: () => {},
    clear: () => void cleared.push('queue'),
    files: keptFiles,
  });
  store.persist([]);
  assert.deepEqual(pruned, []);
  store.markRestored();
  store.persist([]);
  await settle();
  assert.equal(await store.readyToSend(), false);
  assert.deepEqual(pruned, [], 'do not delete files referenced by the durable queue when saving fails');
  fail = false;
  store.persist(back([saved()]));
  await tick();
  live = back([saved({ id: late })]);
  assert.equal(await store.readyToSend(), true);
  assert.deepEqual(pruned, [[SEND, late]]);
  live = [];
  store.persist([]);
  await settle();
  assert.deepEqual(pruned, [[SEND, late], []]);
  store.forget();
  assert.deepEqual(cleared, ['uploads', 'queue']);
  provideKeptFiles(null);
  store.forget();
  assert.deepEqual(cleared, ['uploads', 'queue', 'queue']);
  assert.equal(await store.readyToSend(), true);
});
