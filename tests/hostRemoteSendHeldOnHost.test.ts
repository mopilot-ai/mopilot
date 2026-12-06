// A message the Host holds behind its running turn is settled only by its own turn start, and one held by a machine the chat has since left waits for the person (electron/host/remoteSendProjection.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { UUID, msg, world } from './support/host/remoteSendKit.ts';

const rows = (w: ReturnType<typeof world>) => (w.queues.get('c1') ?? []).map((q) => [q.id, q.waitingFor]);
const named = { unnamed: false };

/** This Mac's message, taken by the Host behind its running turn. */
async function heldBy(t: any, item = msg('more', UUID(1))) {
  const w = world(t);
  w.remote('c1');
  w.host.receipt = { action: 'queued', id: UUID(1) };
  assert.equal((await w.service.send('c1', item, 1)).action, 'queued');
  assert.deepEqual(rows(w), [[UUID(1), 'hostQueued']]);
  assert.equal(w.outboxes[0].pending('c1')[0].options.queuedOn, 'box');
  return w;
}

test("another client's start that names its own message never settles this Mac's held one, whatever its text", async (t) => {
  const w = await heldBy(t);
  // a phone's message with the same text starts first: its start names the phone's key
  w.service.sent.seen('c1', 'more', 'phone-key', { ...named, empty: false });
  assert.deepEqual(rows(w), [[UUID(1), 'hostQueued']]);
  assert.equal(w.outboxes[0].pending('c1').length, 1);
  // its own start settles it
  w.service.sent.seen('c1', 'more', UUID(1), { ...named, empty: false });
  assert.deepEqual(rows(w), []);
  assert.deepEqual(w.outboxes[0].pending('c1'), []);
});

test("another client's image-only start never settles this Mac's held image-only one", async (t) => {
  const w = world(t);
  const file = path.join(w.dir, 'one.png');
  fs.writeFileSync(file, Buffer.from('89504e470d0a1a0a00000000', 'hex'));
  const host: any = w.host;
  host.speaks = () => true;
  host.call = async (_method: string, p: any) => ({ result: { imageId: p.imageId, received: p.size, done: true } });
  w.remote('c1');
  w.host.receipt = { action: 'queued', id: UUID(1) };
  await w.service.send('c1', { ...msg('', UUID(1)), attachments: [{ kind: 'image', path: file }] }, 1);
  assert.deepEqual(rows(w), [[UUID(1), 'hostQueued']]);
  w.service.sent.seen('c1', undefined, 'phone-key', { ...named, empty: true });
  assert.deepEqual(rows(w), [[UUID(1), 'hostQueued']]);
  // a start that names no message (Codex's own turn id) with only an image is this one's
  w.service.sent.seen('c1', undefined, 'agent-turn-1', { unnamed: true, empty: true });
  assert.deepEqual(rows(w), []);
});

test('a held message the chat moved away from waits for the person: it can be removed, and no fallback settles it', async (t) => {
  const w = await heldBy(t);
  // the chat was continued on another machine: the old one drops what it held
  w.remote('c1', 'box2', 2);
  await w.service.rebase('c1');
  assert.deepEqual(rows(w), [[UUID(1), 'hostMoved']]);
  assert.equal(w.sent.length, 1, 'the continue dialog does not send it again on its own');
  w.service.sent.seen('c1', 'more', 'agent-turn-1', { unnamed: true, empty: false });
  assert.deepEqual(rows(w), [[UUID(1), 'hostMoved']]);
  assert.equal(w.service.remove('c1', UUID(1)), true);
  assert.deepEqual(rows(w), []);
  assert.deepEqual(w.outboxes[0].pending('c1'), []);
});

test("Send now sends a held message the chat moved away from to the chat's owner now", async (t) => {
  const w = await heldBy(t);
  assert.equal(await w.service.sendNow('c1', UUID(1)), null, 'the machine that owns the chat holds it: nothing to send now');
  w.remote('c1', 'box2', 2);
  w.host.receipt = { action: 'started', id: UUID(1) };
  assert.deepEqual(await w.service.sendNow('c1', UUID(1)), { status: 'sent' });
  assert.equal(w.sent.length, 2);
  assert.equal(w.sent[1].key, UUID(1));
  assert.deepEqual(w.outboxes[0].pending('c1'), []);
});

test('after a restart, a held message the chat moved away from can still be removed', async (t) => {
  const w = await heldBy(t);
  w.remote('c1', 'box2', 2);
  const restarted = w.make();
  try {
    await restarted.resume();
    assert.deepEqual(rows(w), [[UUID(1), 'hostMoved']]);
    assert.equal(restarted.remove('c1', UUID(1)), true);
    assert.deepEqual(w.outboxes[0].pending('c1'), []);
  } finally {
    restarted.dispose();
  }
});

test('Send now of a held message the chat brought back to this Mac goes to its controller and leaves no row behind', async (t) => {
  const w = await heldBy(t);
  w.service.holdMove('c1', 'mac');
  w.owners.set('c1', { hostId: 'local', epoch: 2 });
  await w.service.endMove('c1');
  assert.deepEqual(rows(w), [[UUID(1), 'hostMoved']]);
  assert.deepEqual(await w.service.sendNow('c1', UUID(1)), { status: 'sent' });
  assert.deepEqual(
    w.local.sent.map((s: any) => s[1].id),
    [UUID(1)],
  );
  assert.deepEqual(rows(w), []);
  assert.deepEqual(w.outboxes[0].pending('c1'), []);
});

test('after a restart, Send now still sends a held message the chat moved away from to its owner now', async (t) => {
  const w = await heldBy(t);
  w.remote('c1', 'box2', 2);
  w.host.receipt = { action: 'started', id: UUID(1) };
  const restarted = w.make();
  try {
    assert.deepEqual(await restarted.sendNow('c1', UUID(1)), { status: 'sent' });
    assert.equal(w.sent.at(-1)?.key, UUID(1));
    assert.deepEqual(w.outboxes[0].pending('c1'), []);
  } finally {
    restarted.dispose();
  }
});
