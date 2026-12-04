// The queue's own controls in main (electron/session/controllerQueue.cjs): moving a queued message, pausing the queue so
// nothing goes on its own, and resuming it. Data is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, tick, codex } from './support/controller/fixture';

const ACP = 'acp:qwen:session-1';
const ids = (s: any, chat: string) => s(chat).queue.map((q: any) => q.id);

/** A chat with a running turn and messages a, b, c waiting behind it. */
async function waiting(chat = ACP) {
  const f = setup({ auto: false });
  f.c.send(chat, { text: 'first', opts: {} }, 1);
  f.execs[0].done({ started: true, turnId: 'turn-1' });
  await tick();
  for (const id of ['a', 'b', 'c']) f.c.send(chat, { id, text: id, opts: {} }, 1);
  assert.deepEqual(ids(f.s, chat), ['a', 'b', 'c']);
  return f;
}

test('a queued message moves before another or to the end; a move that names nothing changes nothing', async () => {
  const { c, s } = await waiting();
  assert.equal(c.moveQueued(ACP, 'c', 'a'), true);
  assert.deepEqual(ids(s, ACP), ['c', 'a', 'b']);
  assert.equal(c.moveQueued(ACP, 'c', null), true);
  assert.deepEqual(ids(s, ACP), ['a', 'b', 'c']);
  assert.equal(c.moveQueued(ACP, 'gone', 'a'), false);
  assert.equal(c.moveQueued(ACP, 'a', 'gone'), false);
  assert.equal(c.moveQueued(ACP, 'a', 'a'), false);
  assert.deepEqual(ids(s, ACP), ['a', 'b', 'c']);
});

test('a paused queue stays when the turn ends; resume sends the first of it', async () => {
  const { c, s, execs } = await waiting();
  assert.equal(c.setQueuePaused(ACP, true), true);
  c.end(ACP);
  await tick();
  assert.equal(execs.length, 1, 'nothing went on its own');
  assert.deepEqual(ids(s, ACP), ['a', 'b', 'c']);
  assert.equal(c.setQueuePaused(ACP, false), true);
  await tick();
  assert.equal(execs[1].item.id, 'a');
  assert.equal(s(ACP).queuePaused, false);
});

test('Send now still sends one of a paused queue; an emptied queue forgets the pause', async () => {
  const { c, s, execs } = await waiting();
  c.setQueuePaused(ACP, true);
  c.end(ACP);
  await tick();
  c.sendNow(ACP, 'b', 1);
  assert.equal(execs[1].item.id, 'b');
  assert.equal(s(ACP).queuePaused, true, 'the rest stay held');
  c.removeQueued(ACP, 'a');
  c.removeQueued(ACP, 'c');
  assert.equal(s(ACP).queuePaused, false);
  assert.equal(c.setQueuePaused(ACP, true), false, 'nothing to pause');
});

test('where the agent takes nothing mid-turn, Send now puts the message next and the rest stay held', async () => {
  const { c, s, execs } = await waiting();
  c.setQueuePaused(ACP, true);
  c.sendNow(ACP, 'c', 1);
  assert.deepEqual(ids(s, ACP), ['c', 'a', 'b']);
  assert.equal(s(ACP).queuePaused, true);
  c.end(ACP);
  await tick();
  assert.equal(execs[1].item.id, 'c');
  execs[1].done({ started: true, turnId: 'turn-2' });
  await tick();
  c.end(ACP);
  await tick();
  assert.equal(execs.length, 2, 'a and b were not asked for');
  assert.deepEqual(ids(s, ACP), ['a', 'b']);
});

test('pausing again holds what was let through', async () => {
  const { c, s, execs } = await waiting();
  c.setQueuePaused(ACP, true);
  c.sendNow(ACP, 'b', 1);
  c.setQueuePaused(ACP, true);
  c.end(ACP);
  await tick();
  assert.equal(execs.length, 1);
  assert.deepEqual(ids(s, ACP), ['b', 'a', 'c']);
});

test('what a sender without a window types goes next; automatic input waits with the rest', async () => {
  const { c, s, execs } = await waiting();
  c.setQueuePaused(ACP, true);
  c.send(ACP, { id: 'auto', text: 'auto', opts: {} }, null);
  c.send(ACP, { id: 'window', text: 'window', opts: { human: true } }, 1);
  c.send(ACP, { id: 'phone', text: 'phone', opts: { human: true } }, null);
  assert.deepEqual(ids(s, ACP), ['phone', 'a', 'b', 'c', 'auto', 'window']);
  c.end(ACP);
  await tick();
  assert.equal(execs[1].item.id, 'phone');
});

test("a machine's queue is the Host's: it is neither moved nor paused here", async () => {
  const { c, s } = await waiting();
  c.remote.owns = () => true;
  assert.equal(c.moveQueued(ACP, 'c', 'a'), false);
  assert.equal(c.setQueuePaused(ACP, true), false);
  assert.equal(s(ACP).queuePaused, false);
});

/** A Codex turn compacting, with one steer held until it finishes, and the queue paused. */
async function compacting() {
  const f = setup({ auto: false });
  const { c, execs } = f;
  c.send('t1', { text: 'first', opts: { human: true } }, 1);
  execs[0].done({ started: true, turnId: 'turn-1' });
  await tick();
  const compaction = (method: string) =>
    c.onCodexMessage(codex(method, { threadId: 't1', turnId: 'turn-1', item: { type: 'contextCompaction', id: 'k' } }));
  compaction('item/started');
  c.send('t1', { id: 'held', text: 'later', opts: { human: true }, followUp: 'steer' }, 1);
  c.setQueuePaused('t1', true);
  compaction('item/completed');
  await tick();
  assert.equal(execs.length, 1, 'not steered while paused');
  return f;
}

test('messages a compaction holds wait out a pause and are steered on resume', async () => {
  const { c, execs } = await compacting();
  c.setQueuePaused('t1', false);
  await tick();
  assert.deepEqual([execs[1]?.kind, execs[1]?.item.id], ['steer', 'held']);
});

test('Send now during a compaction sends that message from a paused queue, and only that one', async () => {
  const { c, s, execs } = await compacting();
  c.send('t1', { id: 'second', text: 'then', opts: { human: true } }, 1);
  c.onCodexMessage(codex('turn/completed', { threadId: 't1', turn: { id: 'turn-1', status: 'completed' } }));
  await tick();
  c.sendNow('t1', 'second', 1);
  await tick();
  assert.deepEqual([execs[1]?.item.id, s('t1').queue.map((q: any) => q.id)], ['second', ['held']]);
});

test('a message let through while compacting is steered when the compaction ends', async () => {
  const { c, s, execs } = setup({ auto: false });
  c.send('t1', { text: 'first', opts: { human: true } }, 1);
  execs[0].done({ started: true, turnId: 'turn-1' });
  await tick();
  const compaction = (method: string) =>
    c.onCodexMessage(codex(method, { threadId: 't1', turnId: 'turn-1', item: { type: 'contextCompaction', id: 'k' } }));
  compaction('item/started');
  for (const id of ['one', 'two']) c.send('t1', { id, text: id, opts: { human: true }, followUp: 'steer' }, 1);
  c.setQueuePaused('t1', true);
  c.sendNow('t1', 'two', 1);
  compaction('item/completed');
  await tick();
  assert.deepEqual([execs[1]?.kind, execs[1]?.item.id], ['steer', 'two']);
  execs[1].done({ started: true });
  await tick();
  assert.equal(execs.length, 2);
  assert.deepEqual(
    s('t1').queue.map((q: any) => q.id),
    ['one'],
  );
});

test('a turn that ends while paused keeps what the compaction held; resume sends it as the next turn', async () => {
  const { c, s, execs } = await compacting();
  c.onCodexMessage(codex('turn/completed', { threadId: 't1', turn: { id: 'turn-1', status: 'completed' } }));
  await tick();
  assert.equal(execs.length, 1);
  c.setQueuePaused('t1', false);
  await tick();
  assert.deepEqual([execs[1]?.kind, execs[1]?.item.id], ['turn', 'held']);
  assert.equal(s('t1').queue.length, 0);
});
