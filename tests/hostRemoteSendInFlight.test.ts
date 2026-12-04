// A message the window draws in the transcript is not flashed into the chat's queue while it is on its way to its machine (electron/host/remoteSendProjection.cjs): a heartbeat mid-send leaves the queue empty, and only a message that really waits shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UUID, code, msg, world } from './support/host/remoteSendKit.ts';

/** The Host takes `chat.send` / `chat.start` only once `release` is called (each call after that goes at once), so the test can act while the first message is on its way. */
function slowHost(w: ReturnType<typeof world>, method: 'send' | 'start' = 'send') {
  const original = w.host[method];
  let reached!: () => void;
  let open!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  w.host[method] = async (...a: any[]) => {
    reached();
    await opened;
    return (original as any)(...a);
  };
  return { reached: new Promise<void>((r) => (reached = r)), release: () => open() };
}
const ids = (q: any[] | undefined) => (q ?? []).map((x) => x.id);
const everQueued = (w: ReturnType<typeof world>, chatId: string, id: string) =>
  w.patches.some(([c, q]: [string, any[]]) => c === chatId && ids(q).includes(id));

test('a drawn message sent to an idle machine chat never shows in the queue, even when a heartbeat comes while it is on its way', async (t) => {
  const w = world(t);
  w.remote('c1');
  const host = slowHost(w);
  const reply = w.service.send('c1', msg('hi', UUID(1)), 1, true);
  await host.reached;
  // the registry's heartbeat re-projects every chat with kept messages
  await w.rowUp();
  assert.deepEqual(ids(w.queues.get('c1')), []);
  host.release();
  assert.deepEqual(await reply, { action: 'started', id: UUID(1) });
  assert.equal(w.sent.length, 1);
  assert.equal(everQueued(w, 'c1', UUID(1)), false, 'the message was never in the queue');
});

test('a message sent while a turn runs (not drawn) still shows in the queue while it is on its way', async (t) => {
  const w = world(t);
  w.remote('c1');
  const host = slowHost(w);
  const reply = w.service.send('c1', msg('more', UUID(1)), 1);
  await host.reached;
  await w.rowUp();
  assert.deepEqual(ids(w.queues.get('c1')), [UUID(1)]);
  host.release();
  await reply;
  // shown as sent until the transcript has it (hostRemoteSendShown.test.ts)
  assert.deepEqual(ids(w.queues.get('c1')), [UUID(1)]);
});

test('a drawn message the queue already shows as waiting for its machine stays there while it is sent, then goes', async (t) => {
  const w = world(t);
  w.remote('c1');
  w.goAway();
  assert.equal((await w.service.send('c1', msg('later', UUID(1)), 1, true)).action, 'queued');
  assert.deepEqual(
    (w.queues.get('c1') ?? []).map((q) => [q.id, q.waitingFor]),
    [[UUID(1), 'host']],
  );
  const host = slowHost(w);
  void w.comeBack();
  await host.reached;
  await w.rowUp();
  assert.deepEqual(ids(w.queues.get('c1')), [UUID(1)], 'a row already in the queue does not vanish mid-send');
  host.release();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(ids(w.queues.get('c1')), []);
});

test('a drawn message sent while an earlier one is on its way does not flash into the queue behind it', async (t) => {
  const w = world(t);
  w.remote('c1');
  w.goAway();
  await w.service.send('c1', msg('kept', UUID(1)), 1, true);
  const host = slowHost(w);
  void w.comeBack();
  await host.reached;
  // the chat looks idle to the window (no turn runs), so the next message is drawn in the transcript too
  const reply = w.service.send('c1', msg('next', UUID(2)), 1, true);
  await w.rowUp();
  assert.deepEqual(ids(w.queues.get('c1')), [UUID(1)]);
  host.release();
  assert.equal((await reply).action, 'started');
  assert.deepEqual(
    w.sent.map((s) => s.key),
    [UUID(1), UUID(2)],
  );
  assert.deepEqual(ids(w.queues.get('c1')), []);
  assert.equal(everQueued(w, 'c1', UUID(2)), false, 'the second message was never in the queue');
});

// a projection can land between two sends of one drain (a stream event's ack in the same tick as the first reply), at any microtask
for (let depth = 0; depth <= 8; depth++) {
  test(`a projection ${depth} microtasks after the first of two drawn sends shows neither in the queue`, async (t) => {
    const w = world(t);
    w.remote('c1');
    const original = w.host.send;
    const first = slowHost(w);
    const firstSend = w.host.send;
    let reachedSecond!: () => void;
    const atSecond = new Promise<void>((r) => (reachedSecond = r));
    let openSecond!: () => void;
    const secondOpen = new Promise<void>((r) => (openSecond = r));
    let calls = 0;
    w.host.send = async (...a: any[]) => {
      if (++calls === 1) {
        const reply = await (firstSend as any)(...a);
        let at: () => void = () => void w.service.ack('c1', []);
        for (let i = 0; i < depth; i++) {
          const next = at;
          at = () => queueMicrotask(next);
        }
        at();
        return reply;
      }
      reachedSecond();
      await secondOpen;
      return (original as any)(...a);
    };
    const one = w.service.send('c1', msg('one', UUID(1)), 1, true);
    await first.reached;
    const two = w.service.send('c1', msg('two', UUID(2)), 1, true);
    first.release();
    await atSecond;
    assert.deepEqual(ids(w.queues.get('c1')), [], 'nothing waits while the second message is on its way');
    openSecond();
    await Promise.all([one, two]);
    assert.equal(everQueued(w, 'c1', UUID(1)) || everQueued(w, 'c1', UUID(2)), false);
  });
}

test('a drawn message whose send fails shows in the queue once the send settles', async (t) => {
  const w = world(t);
  w.remote('c1');
  const host = slowHost(w);
  const reply = w.service.send('c1', msg('hi', UUID(1)), 1, true);
  await host.reached;
  await w.rowUp();
  assert.deepEqual(ids(w.queues.get('c1')), []);
  w.host.failWith = code('Connection dropped before sending', 'host_unreachable');
  host.release();
  assert.equal((await reply).action, 'queued');
  assert.deepEqual(ids(w.queues.get('c1')), [UUID(1)]);
});

test("a drawn side chat's first message still shows as unconfirmed while its start is on its way", async (t) => {
  const w = world(t);
  w.remote('parent', 'box', 0, '/srv/app');
  w.remote('side', 'box', 0, '/srv/app');
  w.service.begin('side', { harness: 'codex', sideChat: { sourceId: 'parent', epoch: 0 } });
  const host = slowHost(w, 'start');
  const reply = w.service.send('side', msg('first', UUID(1)), 1, true);
  await host.reached;
  assert.deepEqual(
    (w.queues.get('side') ?? []).map((q) => [q.id, q.pendingStart]),
    [[UUID(1), true]],
  );
  host.release();
  assert.equal((await reply).action, 'started');
});
