// A chat that the computer is slow to read, or does not read at all: a page with nothing to show says so, gives the reason at the first failure and a Retry that is seen to work, and the computer is not asked for it without end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';
import { live, rig, snap } from './support/followFeedRig.ts';

const threadPath = '../mobile/src/screens/Thread';
const statusPath = '../mobile/src/components/ChatTopStatus';
const feedPath = '../mobile/src/presentation/followFeed';
const requestPath = '../mobile/src/runtimeRequest';
const { Thread } = await import(threadPath);
const { LONG_OPEN_MS } = await import(statusPath);
const { FIRST_RETRY_MS, QUIET_FAILURE, RESYNC_SLOW_MS, UNANSWERED_RETRY_MS } = await import(feedPath);
const { createRequests, ANSWER_S, OPEN_S } = await import(requestPath);

/** The chat's page over a computer that holds each read until the test answers or refuses it. */
async function open() {
  const reads: { answer: (value: unknown) => void; refuse: (error: Error) => void }[] = [];
  const runtime: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    onEvent: () => () => {},
    request: (method: string) =>
      method === 'chat.follow' ? new Promise((answer, refuse) => reads.push({ answer, refuse })) : Promise.resolve({}),
  };
  withOutbox(runtime);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const drafts = fakeDraft('');
  await act(async () => root.render(createElement(Thread, { runtime, chatId: 'c', back: () => {}, drafts, offline: false })));
  await flush();
  const settled = async (run: () => void) => {
    await act(async () => run());
    await flush();
  };
  return {
    reads,
    text: () => host.textContent!,
    spins: () => !!host.querySelector('[aria-label="Loading chat"]'),
    refuse: (message: string) => settled(() => reads.at(-1)!.refuse(new Error(message))),
    answer: (value: unknown) => settled(() => reads.at(-1)!.answer(value)),
    settled,
    close: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

test('a chat without an answer says after ten seconds that it takes long, then at the first failure why, and Retry shows that it reads again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = await open();
  const pass = (ms: number) => page.settled(() => t.mock.timers.tick(ms));
  assert.ok(page.spins());
  await pass(LONG_OPEN_MS - 1);
  assert.doesNotMatch(page.text(), /longer than usual/);
  await pass(1);
  assert.match(page.text(), /Taking longer than usual…/);
  assert.ok(page.spins(), 'it still waits');

  await page.refuse('Request timed out');
  assert.match(page.text(), /Your computer didn't answer\. Try again\./);
  assert.match(page.text(), /Could not load this chat/);
  assert.equal(page.spins(), false);
  assert.doesNotMatch(page.text(), /longer than usual/);

  await click('Retry');
  assert.equal(page.reads.length, 2, 'read at once');
  assert.ok(page.spins(), 'the tap is seen');
  assert.doesNotMatch(page.text(), /didn't answer|Could not load/);
  await page.refuse('Reading this chat took too long. Try again.');
  assert.match(page.text(), /Reading this chat took too long\. Try again\./, 'the computer says it in its own words');

  await click('Retry');
  await page.answer({
    rev: 1,
    feedSeq: 0,
    session: { turn: 'idle', cards: [] },
    itemsShape: 'rows',
    items: [{ role: 'assistant', text: 'All clean.' }],
  });
  assert.match(page.text(), /All clean\./);
  assert.doesNotMatch(page.text(), /Could not load|longer than usual/);
  await page.close();
});

test('a first read that nobody answered in its whole time is asked again at the slowest pace, any other failure soon', async () => {
  for (const [message, wait] of [
    ['Request timed out', UNANSWERED_RETRY_MS],
    ['Reading this chat took too long. Try again.', UNANSWERED_RETRY_MS],
    ['The Host did not answer.', UNANSWERED_RETRY_MS],
    ['The Host is not connected.', FIRST_RETRY_MS[0]],
    ['Connection closed', FIRST_RETRY_MS[0]],
    ['This chat is no longer open. Try opening it again.', FIRST_RETRY_MS[0]],
  ] as const) {
    const r = rig([new Error(message), snap()]);
    r.feed.start();
    await r.settle();
    assert.deepEqual(r.failed, [{ message, quiet: false }]);
    await r.tick(wait - 1);
    assert.equal(r.reads(), 1, message);
    await r.tick(1);
    assert.equal(r.reads(), 2);
    assert.equal(r.shown.length, 1);
    r.feed.stop();
  }
});

test('a read again under rows on screen that nobody answered is told at its first failure and goes on being tried; the rows stay', async () => {
  const none = new Error('Request timed out');
  const r = rig([snap(), none, none, snap({ rev: 2 })]);
  r.feed.start();
  await r.settle();
  r.feed.refresh();
  await r.settle();
  assert.deepEqual(r.failed, [{ message: QUIET_FAILURE, quiet: true }]);
  assert.equal(r.shown.length, 1);
  await r.tick(UNANSWERED_RETRY_MS);
  assert.equal(r.reads(), 3);
  await r.tick(UNANSWERED_RETRY_MS);
  assert.equal(r.shown.length, 2, 'the one that is answered is shown');
  assert.equal(r.failed.length, 2);
  assert.equal(r.timers(), 0);
  // it is not tried without end: the net under the live events looks after a chat that is worked on
  const never = rig([snap(), ...Array.from({ length: 9 }, () => none)]);
  never.feed.start();
  await never.settle();
  never.feed.refresh();
  await never.settle();
  for (let i = 0; i < 6; i++) await never.tick(UNANSWERED_RETRY_MS);
  assert.equal(never.reads(), 5);
  assert.equal(never.failed.length, 4);
  never.feed.stop();
});

test('a chat its computer has no memory to read is not asked for again by itself: each try costs it gigabytes', async () => {
  const large = new Error('This chat is too large to read');
  const first = rig([large, snap()]);
  first.feed.start();
  await first.settle();
  assert.deepEqual(first.failed, [{ message: large.message, quiet: false }]);
  assert.equal(first.timers(), 0);
  first.feed.refresh();
  await first.settle();
  assert.equal(first.shown.length, 1, 'the person’s own Retry reads it');
  first.feed.stop();
  // under rows on screen the reason is told once, and an event it cannot take asks for no other read (the net under the live events: phoneLiveWatchHeartbeat)
  const under = rig([snap(), large, snap({ rev: 2 }), snap({ rev: 3 })]);
  under.feed.start();
  await under.settle();
  under.feed.refresh();
  await under.settle();
  assert.deepEqual(under.failed, [{ message: large.message, quiet: true }]);
  under.event(live(1, { live: false }));
  await under.tick(RESYNC_SLOW_MS);
  assert.deepEqual([under.reads(), under.timers()], [2, 0]);
  under.feed.refresh();
  await under.settle();
  assert.equal(under.shown.at(-1)!.thread.rev, 2, 'Retry reads it');
  under.event(live(2, { live: false }));
  await under.tick(RESYNC_SLOW_MS);
  assert.equal(under.reads(), 4, 'from then on it is kept as any other');
  under.feed.stop();
});

test('opening a chat has longer than the 30 seconds a computer reads it for, so what the computer says of it arrives', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const frames: { id: string }[] = [];
  let ids = 0;
  const requests = createRequests(
    {
      session: { send: async (frame: { id: string }) => void frames.push(frame) },
      state: { phase: 'online', selectedPair: 'p' },
      channels: new Map(),
      now: () => 0,
      connection: { there: () => true, look: () => {}, silent: () => {} },
      prim: { randomBytes: (length: number) => new Uint8Array(length).fill(++ids) },
    } as any,
    () => {},
  );
  const ended: Record<string, string> = {};
  for (const method of ['chat.follow', 'momo.chat.follow', 'chat.read'])
    requests.request(method, { chatId: 'c' }).catch((error: Error) => (ended[method] = error.message));
  const pass = async (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      requests.heard();
      t.mock.timers.tick(1000);
    }
    await new Promise((resolve) => setImmediate(resolve));
  };
  await pass(ANSWER_S);
  assert.deepEqual(ended, { 'chat.read': 'Request timed out' });
  requests.answered({ inReplyTo: frames[0]!.id, ok: false, error: { message: 'Reading this chat took too long. Try again.' } }, 'p');
  await pass(OPEN_S - ANSWER_S - 1);
  assert.equal(ended['chat.follow'], 'Reading this chat took too long. Try again.');
  assert.equal(ended['momo.chat.follow'], undefined);
  await pass(1);
  assert.equal(ended['momo.chat.follow'], 'Request timed out');
});
