// A notification tap's search for chat and channel ids: it reaches the computer it names, reads the chat list page by page, and tries again through a connection that was replaced.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ConnectionCancelled } from '../mobile/src/linkErrors.ts';
import { channelIds, chatIds, reach } from '../mobile/src/push/tapSearch.ts';

type Call = { method: string; params: any; pair?: string };
function fake(
  opts: { phase?: string; selectedPair?: string | null; connect?: (pair: string) => Promise<void>; answer?: (call: Call) => unknown } = {},
) {
  const calls: Call[] = [];
  const connects: string[] = [];
  const runtime = {
    snapshot: () => ({ phase: opts.phase ?? 'online', selectedPair: opts.selectedPair === undefined ? 'p_first' : opts.selectedPair }),
    connect: async (pair: string) => {
      connects.push(pair);
      await opts.connect?.(pair);
    },
    request: async (method: string, params: any, pair?: string) => {
      const call = { method, params, pair };
      calls.push(call);
      return opts.answer?.(call);
    },
  };
  return { runtime: runtime as any, calls, connects };
}

test('a computer that is online and selected is not connected again', async () => {
  const { runtime, connects } = fake();
  await reach(runtime, 'p_first', () => true);
  assert.deepEqual(connects, []);
});

test('the computer on screen is waited for, and with none on screen the first asked is chosen; another one is asked as it is, so looking changes nothing on screen', async () => {
  const offline = fake({ phase: 'offline' });
  await reach(offline.runtime, 'p_first', () => true);
  assert.deepEqual(offline.connects, ['p_first']);
  const none = fake({ phase: 'ready', selectedPair: null });
  await reach(none.runtime, 'p_first', () => true);
  assert.deepEqual(none.connects, ['p_first']);
  const other = fake({ selectedPair: 'p_second', answer: () => ({ chats: [{ id: 'a' }] }) });
  assert.deepEqual(
    await chatIds(
      other.runtime,
      'p_first',
      () => true,
      () => false,
    ),
    ['a'],
  );
  assert.deepEqual([other.connects, other.calls.map((c) => c.pair)], [[], ['p_first']]);
});

test('a connection replaced by a newer one is tried again twice, then the cancellation is the answer', async () => {
  let attempts = 0;
  const { runtime, connects } = fake({
    phase: 'offline',
    connect: async () => {
      attempts++;
      if (attempts <= 2) throw new ConnectionCancelled();
    },
  });
  await reach(runtime, 'p_first', () => true);
  assert.equal(connects.length, 3);
  const always = fake({
    phase: 'offline',
    connect: async () => {
      throw new ConnectionCancelled();
    },
  });
  await assert.rejects(
    reach(always.runtime, 'p_first', () => true),
    ConnectionCancelled,
  );
  assert.equal(always.connects.length, 3);
});

test('a failure of the computer, or a tap that a newer tap replaced, is not tried again', async () => {
  const failing = fake({
    phase: 'offline',
    connect: async () => {
      throw new Error('Connection closed');
    },
  });
  await assert.rejects(
    reach(failing.runtime, 'p_first', () => true),
    /Connection closed/,
  );
  assert.equal(failing.connects.length, 1);
  const stale = fake({
    phase: 'offline',
    connect: async () => {
      throw new ConnectionCancelled();
    },
  });
  await assert.rejects(
    reach(stale.runtime, 'p_first', () => false),
    ConnectionCancelled,
  );
  assert.equal(stale.connects.length, 1);
});

test('chat ids are read page by page until the handle is found', async () => {
  const pages = [
    { chats: [{ id: 'a' }, { id: 7 }, { id: 'b' }], more: true },
    { chats: [{ id: 'b' }, { id: 'c' }], more: true },
    { chats: [{ id: 'd' }], more: false },
  ];
  const { runtime, calls } = fake({ answer: (call) => pages[call.params.offset / 50] });
  const ids = await chatIds(
    runtime,
    'p_first',
    () => true,
    (read) => read.includes('c'),
  );
  assert.deepEqual(ids, ['a', 'b', 'c']);
  assert.deepEqual(
    calls.map((c) => [c.method, c.params, c.pair]),
    [
      ['chats.recent', { limit: 50, offset: 0 }, 'p_first'],
      ['chats.recent', { limit: 50, offset: 50 }, 'p_first'],
    ],
  );
});

test('the chat list stops when the Mac has no more, repeats its page, answers nothing, or a newer tap took over', async () => {
  const end = fake({ answer: () => ({ chats: [{ id: 'a' }], more: false }) });
  assert.deepEqual(
    await chatIds(
      end.runtime,
      'p_first',
      () => true,
      () => false,
    ),
    ['a'],
  );
  assert.equal(end.calls.length, 1);
  const repeat = fake({ answer: () => ({ chats: [{ id: 'a' }], more: true }) });
  assert.deepEqual(
    await chatIds(
      repeat.runtime,
      'p_first',
      () => true,
      () => false,
    ),
    ['a'],
  );
  assert.equal(repeat.calls.length, 2, 'the same page again adds nothing, so reading ends');
  const none = fake({ answer: () => null });
  assert.deepEqual(
    await chatIds(
      none.runtime,
      'p_first',
      () => true,
      () => false,
    ),
    [],
  );
  let alive = true;
  const stale = fake({
    answer: () => {
      alive = false;
      return { chats: [{ id: 'a' }], more: true };
    },
  });
  assert.deepEqual(
    await chatIds(
      stale.runtime,
      'p_first',
      () => alive,
      () => false,
    ),
    ['a'],
  );
  assert.equal(stale.calls.length, 1);
});

test('a chat search for a tap that was replaced while connecting reads nothing', async () => {
  const { runtime, calls } = fake({ selectedPair: null });
  assert.deepEqual(
    await chatIds(
      runtime,
      'p_first',
      () => false,
      () => false,
    ),
    [],
  );
  assert.deepEqual(await channelIds(runtime, 'p_first', () => false), []);
  assert.deepEqual(calls, []);
});

test('the chat list never goes beyond ten pages', async () => {
  let page = 0;
  const { runtime, calls } = fake({ answer: () => ({ chats: [{ id: `c${page++}` }], more: true }) });
  const ids = await chatIds(
    runtime,
    'p_first',
    () => true,
    () => false,
  );
  assert.equal(ids.length, 10);
  assert.equal(calls.length, 10);
});

test('channel ids are listed only when MoMo channels are on', async () => {
  const on = fake({ answer: () => ({ enabled: true, channels: [{ id: 'ch1' }, { id: 4 }, { id: 'ch2' }] }) });
  assert.deepEqual(await channelIds(on.runtime, 'p_first', () => true), ['ch1', 'ch2']);
  assert.deepEqual(on.calls, [{ method: 'momo.channels.list', params: {}, pair: 'p_first' }]);
  const noList = fake({ answer: () => ({ enabled: true }) });
  assert.deepEqual(await channelIds(noList.runtime, 'p_first', () => true), []);
  const off = fake({ answer: () => ({ enabled: false, channels: [{ id: 'ch1' }] }) });
  assert.deepEqual(await channelIds(off.runtime, 'p_first', () => true), []);
  const missing = fake({ answer: () => null });
  assert.deepEqual(await channelIds(missing.runtime, 'p_first', () => true), []);
});
