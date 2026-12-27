// A computer that restarted since a photo went up does not know it any more and refuses the message that carries it: the phone uploads the kept photo again and the message goes, without a tap.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QueuedSend } from '../mobile/src/outbox.ts';

// through a variable: a path tsc follows would bring the phone's global types into the Node project
const keptPath = '../mobile/src/keptFiles.ts';
const { createKeptFiles } = await import(keptPath);

const PHOTO = { name: 'lift.jpg', mime: 'image/jpeg', base64: 'anBlZw==' };
const FORGOTTEN = () => Object.assign(new Error('Attach that file again from this device.'), { code: 'forbidden' });
const message = (more: object = {}): QueuedSend =>
  ({
    id: 'send-1',
    pairId: 'p',
    chatId: 'c',
    text: 'look',
    attachments: ['old'],
    at: 1,
    status: 'sending',
    error: null,
    ...more,
  }) as QueuedSend;

/** A keeper over a plain table, and a computer that knows the uploads it was given since it started. */
function rig(o: { key?: Promise<Uint8Array> } = {}) {
  const table = new Map<string, string>();
  const known = new Set<string>();
  const sent: string[][] = [];
  let uploads = 0;
  let answer: () => void = () => undefined;
  const kept = createKeptFiles({
    crypto: {
      randomBytes: (n: number) => new Uint8Array(n),
      key: async () => o.key ?? new Uint8Array(1),
      seal: (_key: Uint8Array, _nonce: Uint8Array, plain: Uint8Array) => plain,
      open: (_key: Uint8Array, _nonce: Uint8Array, box: Uint8Array) => box,
    },
    store: {
      read: async (k: string) => table.get(k) ?? null,
      write: async (k: string, v: string) => void table.set(k, v),
      remove: async (k: string) => void table.delete(k),
      keys: async () => [...table.keys()],
    },
    upload: async () => {
      const id = `new-${++uploads}`;
      known.add(id);
      return { id };
    },
  });
  kept.uploaded('p', 'old', PHOTO);
  const send = async (ready: QueuedSend) => {
    sent.push(ready.attachments);
    if (ready.attachments.some((id) => !known.has(id))) throw FORGOTTEN();
    answer();
    return { ok: true };
  };
  return {
    kept,
    known,
    sent,
    uploads: () => uploads,
    /** What happens once the computer took a message. */
    onTaken: (fn: () => void) => void (answer = fn),
    keep: () => kept.keep('p', 'send-1', ['old'], () => true) as Promise<boolean>,
    deliver: (item: QueuedSend) => kept.deliver(item, async () => ({}), send) as Promise<unknown>,
  };
}

test('a message whose photo the computer forgot goes with the photo uploaded again', async () => {
  const r = rig();
  assert.equal(await r.keep(), true);
  assert.deepEqual(await r.deliver(message({ kept: true })), { ok: true });
  assert.deepEqual(r.sent, [['old'], ['new-1']]);
});

test('the message can be refused before its photo is written: the refusal waits for it', async () => {
  let unlock!: (key: Uint8Array) => void;
  const r = rig({ key: new Promise((resolve) => (unlock = resolve)) });
  const saving = r.keep();
  const delivered = r.deliver(message());
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(r.sent, [['old']]);
  unlock(new Uint8Array(1));
  assert.equal(await saving, true);
  assert.deepEqual(await delivered, { ok: true });
  assert.deepEqual(r.sent, [['old'], ['new-1']]);
});

test('a photo that was not kept, or another refusal, is told to the person', async () => {
  const lost = rig();
  await assert.rejects(lost.deliver(message()), /Attach that file again/);
  assert.equal(lost.uploads(), 0);
  const other = rig();
  await other.keep();
  const refusal = Object.assign(new Error('That chat is gone.'), { code: 'forbidden' });
  await assert.rejects(
    other.kept.deliver(
      message({ kept: true }),
      async () => ({}),
      async () => {
        throw refusal;
      },
    ),
    refusal,
  );
  assert.equal(other.uploads(), 0);
});

test('when the answer to the second try is lost, the message goes again with the same uploads: other ones would make it another message', async () => {
  const r = rig();
  await r.keep();
  let lost = true;
  r.onTaken(() => {
    if (lost) throw new Error('Connection closed');
  });
  await assert.rejects(r.deliver(message({ kept: true })), /Connection closed/);
  lost = false;
  assert.deepEqual(await r.deliver(message({ kept: true })), { ok: true });
  assert.deepEqual(r.sent, [['old'], ['new-1'], ['new-1']]);
  // and a computer that restarted once more gets them once more
  r.known.clear();
  assert.deepEqual(await r.deliver(message({ kept: true })), { ok: true });
  assert.deepEqual(r.sent.slice(3), [['new-1'], ['new-2']]);
});
