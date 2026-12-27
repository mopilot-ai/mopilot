// Mobile Remote end to end: the computer restarts (an update) after a photo went up to it. The message that carries the photo is taken once, and nobody has to attach it again.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { startRelay, startMac, startPhone, until } from './support/mobileStack.ts';
import { fakeSafe } from './support/remoteKit.ts';

// through a variable: a path tsc follows would bring the phone's global types into the Node project
const keptPath = '../mobile/src/keptFiles.ts';
const { createKeptFiles, provideKeptFiles } = await import(keptPath);
after(() => provideKeptFiles(null));

const reached = (mac: any) => mac.calls.filter((c: any[]) => c[0] === 'send').map((c: any[]) => `${c[1].chatId}:${c[1].text}`);
const PHOTO = { name: 'lift.jpg', mime: 'image/jpeg', base64: Buffer.from('jpeg bytes').toString('base64') };

async function photoUp() {
  const relay = await startRelay();
  const safe = fakeSafe();
  const mac = await startMac(relay, { safe });
  const phone = await startPhone(relay);
  await phone.pair(await mac.qr());
  await until(() => phone.snap().pairs.length === 1 && phone.snap().safetyNumber === null, 'the pair to commit');
  const pairId = phone.snap().pairs[0].pairId;
  await phone.runtime.connect(pairId);
  mac.known.add('c1');
  let streams = 0;
  /** One small file as the composer uploads it: a single part of a stream of its own. */
  const attach = (request: (method: string, params: Record<string, unknown>) => Promise<any>, file: typeof PHOTO) => {
    const stream = `stream-${++streams}`.padEnd(16, '0');
    return request('chat.attach', { stream, index: 0, total: 1, data: file.base64, name: file.name, mime: file.mime, purpose: 'file' });
  };
  const table = new Map<string, string>();
  const kept = createKeptFiles({
    crypto: {
      randomBytes: (n: number) => new Uint8Array(n),
      key: async () => new Uint8Array(1),
      seal: (_key: Uint8Array, _nonce: Uint8Array, plain: Uint8Array) => plain,
      open: (_key: Uint8Array, _nonce: Uint8Array, box: Uint8Array) => box,
    },
    store: {
      read: async (k: string) => table.get(k) ?? null,
      write: async (k: string, v: string) => void table.set(k, v),
      remove: async (k: string) => void table.delete(k),
      keys: async () => [...table.keys()],
    },
    upload: attach,
  });
  provideKeptFiles(kept);
  const reply = await attach((method, params) => phone.ask(method, params), PHOTO);
  assert.equal(reply.done, true);
  kept.uploaded(pairId, reply.id, PHOTO);
  /** The computer goes away and another process of it comes up, which holds nothing of what its predecessor was given. */
  const restart = async (between?: () => void) => {
    mac.stop();
    await until(() => phone.snap().reconnect?.pairId === pairId, 'the phone to wait for the computer');
    between?.();
    const next = await startMac(relay, { userData: mac.userData, safe });
    next.known.add('c1');
    next.calls.length = 0;
    await until(() => phone.snap().phase === 'online', 'the computer to be back');
    return next;
  };
  return { phone, id: reply.id as string, restart, uploads: () => streams };
}

test('a message typed while the computer restarts arrives with its photo', async () => {
  const { phone, id, restart, uploads } = await photoUp();
  const mac = await restart(() => void phone.runtime.send('c1', 'typed in the lift', [id]));
  await until(() => phone.snap().outbox.length === 0 || phone.snap().outbox[0].status === 'failed', 'an outcome');
  assert.deepEqual(phone.snap().outbox, []);
  assert.deepEqual(reached(mac), ['c1:typed in the lift']);
  assert.equal(uploads(), 2);
});

test('so does one sent after the restart with a photo that was attached before it', async () => {
  const { phone, id, restart } = await photoUp();
  const mac = await restart();
  phone.runtime.send('c1', 'sent once it was back', [id]);
  await until(() => phone.snap().outbox.length === 0 || phone.snap().outbox[0].status === 'failed', 'an outcome');
  assert.deepEqual(phone.snap().outbox, []);
  assert.deepEqual(reached(mac), ['c1:sent once it was back']);
});
