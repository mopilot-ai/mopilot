// A message the window draws in the transcript at once is not shown again in the chat's queue once the Host has it (electron/host/remoteSendProjection.cjs); one it does not draw, and one the machine does not have yet, still are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { UUID, msg, world } from './support/host/remoteSendKit.ts';
import { withSelections } from '../shared/selections.mjs';
import { waitFor } from './support/waitFor.ts';

const withPicture = (w: ReturnType<typeof world>, text: string, id: string) => {
  const file = path.join(w.dir, 'one.png');
  fs.writeFileSync(file, Buffer.from('89504e470d0a1a0a00000000', 'hex'));
  // a Host that takes pictures
  const host: any = w.host;
  host.speaks = () => true;
  host.call = async (_method: string, p: any) => ({ result: { imageId: p.imageId, received: p.size, done: true } });
  return { ...msg(text, id), attachments: [{ kind: 'image', path: file }] };
};
const rows = (w: ReturnType<typeof world>) => (w.queues.get('c1') ?? []).map((q) => [q.id, q.waitingFor]);

test('a message the window draws is not in the queue after the Host took it, and its pictures stay readable until the turn is applied', async (t) => {
  const w = world(t);
  w.remote('c1');
  const item = withPicture(w, 'look', UUID(1));
  const reply = await w.service.send('c1', item, 1, true);
  assert.deepEqual(reply, { action: 'started', id: UUID(1) });
  assert.deepEqual(rows(w), []);
  // each picture keeps the digest its upload made, which names the machine's copy in the saved message
  assert.deepEqual(
    w.service.sent.attached('c1', UUID(1)),
    item.attachments.map((a: any) => ({ ...a, imageId: createHash('sha256').update(fs.readFileSync(a.path)).digest('hex') })),
  );
  assert.equal(w.service.sent.attached('c1', UUID(2)), undefined);
  assert.equal(w.service.sent.attached('c1'), undefined);
  assert.equal(w.service.sent.attached('other', UUID(1)), undefined);
  w.service.sent.seen('c1', 'look', UUID(1));
  assert.equal(w.service.sent.attached('c1', UUID(1)), undefined);
});

test('a message sent while a turn runs is not drawn by the window: the queue shows it as sent until the transcript has it', async (t) => {
  const w = world(t);
  w.remote('c1');
  await w.service.send('c1', msg('more', UUID(1)), 1);
  assert.deepEqual(rows(w), [[UUID(1), undefined]]);
  w.service.sent.seen('c1', 'more', UUID(1));
  assert.deepEqual(rows(w), []);
});

test('a drawn message the machine does not have yet waits in the queue as "Waiting for host", and shows no longer once it is sent', async (t) => {
  const w = world(t);
  w.remote('c1');
  w.goAway();
  const reply = await w.service.send('c1', withPicture(w, 'look', UUID(1)), 1, true);
  assert.equal(reply!.action, 'queued');
  assert.deepEqual(rows(w), [[UUID(1), 'host']]);
  await w.comeBack();
  await waitFor(() => w.sent.length === 1, 'the message to reach the machine');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(rows(w), []);
  assert.equal(w.sent.length, 1);
});

test('a message the Host takes behind its running turn stays shown, as queued on the host, until that turn starts', async (t) => {
  const w = world(t);
  w.remote('c1');
  w.host.receipt = { action: 'queued', id: UUID(1) };
  const reply = await w.service.send('c1', msg('more', UUID(1)), 1);
  assert.equal(reply!.action, 'queued');
  assert.deepEqual(rows(w), [[UUID(1), 'hostQueued']]);
  // kept in this Mac's outbox until the Host's turn start, so a restart still shows it
  assert.equal(w.outboxes[0].pending('c1')[0].state, 'sent');
  assert.equal(w.outboxes[0].pending('c1')[0].options.hostQueued, true);
  // the Host has it: this Mac cannot take it back
  assert.equal(w.service.remove('c1', UUID(1)), false);
  assert.deepEqual(rows(w), [[UUID(1), 'hostQueued']]);
  const restarted = w.make();
  try {
    await restarted.resume();
    assert.deepEqual(rows(w), [[UUID(1), 'hostQueued']]);
    // Codex names its own turn: the start carries its agent turn id and the text, not this Mac's key
    restarted.sent.seen('c1', 'more', 'agent-turn-347e', { unnamed: true });
    assert.deepEqual(rows(w), []);
    assert.deepEqual(w.outboxes[0].pending('c1'), []);
  } finally {
    restarted.dispose();
  }
  w.service.sent.seen('c1', 'more', UUID(1));
  assert.deepEqual(rows(w), []);
  assert.deepEqual(w.outboxes[0].pending('c1'), []);
});

test('selected text settles a Codex turn start after a restart by the text the Host was given', async (t) => {
  const w = world(t);
  w.remote('c1');
  const item = { ...msg('look', UUID(1)), attachments: [{ kind: 'selection', text: 'note' }] };
  w.host.receipt = { action: 'queued', id: UUID(1) };
  await w.service.send('c1', item, 1);
  assert.deepEqual(rows(w), [[UUID(1), 'hostQueued']]);
  const restarted = w.make();
  try {
    await restarted.resume();
    restarted.sent.seen('c1', withSelections('look', item.attachments as any), 'agent-turn-347e', { unnamed: true });
    assert.deepEqual(rows(w), []);
    assert.deepEqual(w.outboxes[0].pending('c1'), []);
  } finally {
    restarted.dispose();
  }
});

test('a steered event with no text does not settle an image-only queued message', async (t) => {
  const w = world(t);
  w.remote('c1');
  w.host.receipt = { action: 'queued', id: UUID(1) };
  await w.service.send('c1', msg('', UUID(1)), 1);
  assert.deepEqual(rows(w), [[UUID(1), 'hostQueued']]);
  w.service.sent.seen('c1', undefined, 'steered-other');
  assert.deepEqual(rows(w), [[UUID(1), 'hostQueued']]);
  assert.equal(w.outboxes[0].pending('c1').length, 1);
});

test('an image-only message settles a textless Codex turn start live, removing the queued row too', async (t) => {
  const w = world(t);
  w.remote('c1');
  w.host.receipt = { action: 'queued', id: UUID(1) };
  await w.service.send('c1', withPicture(w, '', UUID(1)), 1);
  assert.deepEqual(rows(w), [[UUID(1), 'hostQueued']]);
  // the Host starts it: the start carries its own turn id, the image content and no text
  w.service.sent.seen('c1', undefined, 'agent-turn-347e', { unnamed: true, empty: true });
  assert.deepEqual(rows(w), []);
  assert.deepEqual(w.outboxes[0].pending('c1'), []);
});

test('an image-only message settles a textless Codex turn start after a restart', async (t) => {
  const w = world(t);
  w.remote('c1');
  w.host.receipt = { action: 'queued', id: UUID(1) };
  await w.service.send('c1', withPicture(w, '', UUID(1)), 1);
  assert.deepEqual(rows(w), [[UUID(1), 'hostQueued']]);
  const restarted = w.make();
  try {
    await restarted.resume();
    // the Host's start has image content only: its user message carries no text and its key is the agent's own turn id
    restarted.sent.seen('c1', undefined, 'agent-turn-347e', { unnamed: true, empty: true });
    assert.deepEqual(rows(w), []);
    assert.deepEqual(w.outboxes[0].pending('c1'), []);
  } finally {
    restarted.dispose();
  }
});

test('a Host receipt through the connection wrapper names the queued action too', async (t) => {
  const w = world(t);
  w.remote('c1');
  w.host.receipt = { result: { action: 'queued', id: UUID(1) } };
  assert.equal((await w.service.send('c1', msg('wrapped', UUID(1)), 1)).action, 'queued');
  assert.deepEqual(rows(w), [[UUID(1), 'hostQueued']]);
});

test('a message sent while the chat is moving says where it is going', async (t) => {
  const w = world(t);
  w.remote('c1');
  w.service.holdMove('c1', 'box-2');
  const reply = await w.service.send('c1', msg('move me', UUID(1)), 1);
  assert.equal(reply.action, 'queued');
  assert.deepEqual(rows(w), [[UUID(1), 'hostMoving']]);
  assert.equal(w.queues.get('c1')![0].movingTo, 'box-2');
});

test('a message removed before its send goes nowhere', async (t) => {
  const w = world(t);
  w.remote('c1');
  w.config.subscribed = async () => {
    w.outboxes[0].remove('c1', UUID(1));
  };
  await w.service.send('c1', msg('gone', UUID(1)), 1);
  await new Promise((r) => setImmediate(r));
  assert.equal(w.sent.length, 0);
  assert.deepEqual(w.queues.get('c1'), []);
});

test('the first message of a chat started here names the started action from a receipt', async (t) => {
  const w = world(t);
  w.remote('c1', 'box', 0, '/srv/app');
  w.service.begin('c1', { harness: 'acp:kimi' });
  w.host.receipt = { action: 'started', id: UUID(1) };
  assert.equal((await w.service.send('c1', msg('hello', UUID(1)), 1)).action, 'started');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(
    w.started.map((s) => s.key),
    [UUID(1)],
  );
});

test('a message a phone keeps for the machine is not drawn by any window, so the queue shows it from the start', async (t) => {
  const w = world(t);
  w.remote('c1');
  assert.deepEqual(w.service.enqueue('c1', msg('from the phone', UUID(7)), null), { action: 'queued', id: UUID(7) });
  const [kept] = w.outboxes[0].pending('c1');
  assert.equal(kept.options.requiresFolderCheck, true);
  assert.equal(kept.options.shown, undefined);
});
