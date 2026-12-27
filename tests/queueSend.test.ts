// Sending queued messages now (src/components/composer/queueSend.ts): what is said when a send did not simply go out, the empty
// composer's send key and Send all. Data is made up.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { stubStore } from './support/stubs.ts';
import { deferred } from './support/async-scenarios.ts';

const toasts: unknown[][] = [];
const calls: unknown[][] = [];
let sendNow: (...a: unknown[]) => Promise<unknown> = async () => ({ status: 'sent' });
let sendAll: (...a: unknown[]) => Promise<unknown> = async () => ({ status: 'sent' });
stubStore({
  toast: (...a: unknown[]) => toasts.push(a),
  sendQueuedNow: (...a: unknown[]) => (calls.push(['now', ...a]), sendNow(...a)),
  sendAllQueued: (...a: unknown[]) => (calls.push(['all', ...a]), sendAll(...a)),
});
const { reportQueuedSend, canSendNow, joinCount, sendFirstQueued, sendAllNow, pressSendQueued, queuedSendable } = await import(
  '../src/components/composer/queueSend.ts'
);

const row = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, text: id, attachments: [], opts: {}, origin: null, queuedAt: 0, ...extra }) as never;
const said = () => toasts.map((t) => t[0]);
beforeEach(() => {
  toasts.length = 0;
  calls.length = 0;
  sendNow = async () => ({ status: 'sent' });
  sendAll = async () => ({ status: 'sent' });
});

test('a send that did not simply go out says why, for one message and for several', () => {
  const r = (result: unknown, what?: 'messages') => reportQueuedSend(result as never, what);
  r({ status: 'sent' });
  assert.deepEqual(toasts, [], 'a plain send is silent');
  r({ status: 'missing' });
  r({ status: 'queued', waitingFor: 'compaction' });
  r({ status: 'queued', waitingFor: 'compactionRetry' });
  r({ status: 'queued', waitingFor: 'host' });
  r({ status: 'queued', error: 'no room' });
  r({ status: 'queued' });
  r({ status: 'failed', error: 'nope' });
  r({ status: 'failed' });
  r({ status: 'queued', waitingFor: 'host' }, 'messages');
  r({ status: 'queued', error: 'no room' }, 'messages');
  r({ status: 'queued' }, 'messages');
  r({ status: 'failed', error: 'nope' }, 'messages');
  assert.deepEqual(said(), [
    'This message is no longer in the queue.',
    'Message queued. It will send after compaction finishes.',
    'Message kept in the queue. Retry when you’re ready.',
    'The host is not reachable yet. This message will send when it is.',
    'Message kept in queue: No room.',
    'Message moved to the front of the queue. It will send after the current turn.',
    'Could not send queued message: Nope.',
    'Could not send queued message: The harness did not accept the message.',
    'The host is not reachable yet. These messages will send when it is.',
    'Messages kept in queue: No room.',
    'Messages moved to the front of the queue. They will send after the current turn.',
    'Could not send queued messages: Nope.',
  ]);
});

test('Send can act on a row unless the Host holds it, refused it or waits on a sign-in or a receipt', () => {
  assert.equal(canSendNow(row('a')), true);
  assert.equal(canSendNow(row('a', { waitingFor: 'compaction' })), true);
  for (const extra of [
    { pendingStart: true },
    { steered: true },
    { waitingFor: 'hostRefused' },
    { waitingFor: 'hostQueued' },
    { waitingFor: 'orgSignin' },
  ])
    assert.equal(canSendNow(row('a', extra)), false, JSON.stringify(extra));
  assert.equal(joinCount([row('a'), row('b')]), 2);
  assert.equal(joinCount([row('a')]), 1);
});

test('the send key sends the first row that can go, once, and says what main answers', async () => {
  const pending = deferred<unknown>();
  sendNow = () => pending.promise;
  const queue = [row('held', { waitingFor: 'hostRefused' }), row('first'), row('second')];
  assert.equal(sendFirstQueued('chat', queue), true);
  assert.equal(sendFirstQueued('chat', queue), false, 'the same press, while it is under way');
  pending.resolve({ status: 'queued', waitingFor: 'compaction' });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls, [['now', 'chat', 'first']]);
  assert.deepEqual(said(), ['Message queued. It will send after compaction finishes.']);
  // nothing waiting, nothing that can go, and no chat
  assert.equal(sendFirstQueued('chat', []), false);
  assert.equal(sendFirstQueued('chat', [row('held', { steered: true })]), false);
  assert.equal(sendFirstQueued(null, [row('a')]), false);
  // a refused call is said and frees the key
  sendNow = async () => {
    throw new Error('main refused');
  };
  assert.equal(sendFirstQueued('chat', queue), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.match(String(said().at(-1)), /Could not send queued message: Main refused/);
  assert.equal(sendFirstQueued('chat', queue), true, 'free again');
  await new Promise((r) => setTimeout(r, 0));
});

test('Send all asks main once, says when nothing was left to join, and says a refusal', async () => {
  const pending = deferred<unknown>();
  sendAll = () => pending.promise;
  const first = sendAllNow('chat');
  await sendAllNow('chat');
  assert.deepEqual(calls, [['all', 'chat']], 'a press while one is under way does nothing');
  pending.resolve({ status: 'nothing' });
  await first;
  assert.deepEqual(said(), ['Nothing left to join.']);
  sendAll = async () => ({ status: 'queued' });
  await sendAllNow('chat');
  assert.equal(said().at(-1), 'Messages moved to the front of the queue. They will send after the current turn.');
  sendAll = async () => {
    throw new Error('gone');
  };
  await sendAllNow('chat');
  assert.match(String(said().at(-1)), /Could not send queued messages: Gone/);
});

test('joined messages say they were joined when compaction holds them', () => {
  reportQueuedSend({ status: 'queued', waitingFor: 'compaction' } as never, 'messages');
  reportQueuedSend({ status: 'queued', waitingFor: 'compactionRetry' } as never, 'messages');
  assert.deepEqual(said(), [
    'Messages joined. They will send after compaction finishes.',
    'Messages joined and kept in the queue. Retry when you’re ready.',
  ]);
});

test('the send key on an empty box sends the first queued message, but never on a held key or a moment after this composer sent', async () => {
  const queue = [row('first'), row('second')];
  const press = (repeat: boolean, lastSendAt: number, now = 10_000) => pressSendQueued('chat', queue, { repeat }, lastSendAt, now);
  assert.equal(queuedSendable('chat', queue), true);
  assert.equal(queuedSendable(null, queue), false);
  assert.equal(queuedSendable('chat', [row('h', { steered: true })]), false);
  // nothing waiting: the key does what it always did
  assert.equal(pressSendQueued('chat', [], { repeat: false }, 0, 10_000), false);
  assert.equal(pressSendQueued(null, queue, { repeat: false }, 0, 10_000), false);
  // a held key, and a press right after this composer sent: taken, and nothing is sent
  assert.equal(press(true, 0), true);
  assert.equal(press(false, 9_500), true);
  assert.deepEqual(calls, []);
  // a fresh press a second after the last send goes
  assert.equal(press(false, 9_000), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls, [['now', 'chat', 'first']]);
  // the default time is the clock's
  assert.equal(pressSendQueued('chat', queue, { repeat: false }, Date.now()), true);
  assert.equal(calls.length, 1, 'a press right after a send does not send the queue');
});
