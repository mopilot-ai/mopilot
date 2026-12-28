// A computer that is there and says nothing: it is asked for a sign of life, then told as not answering, and any word from it ends that. An open chat that waits long to be shown says so too.
import { test, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';

// through a variable: a path tsc follows would bring the phone's global types into the Node project
const requestPath = '../mobile/src/runtimeRequest';
const { createRequests, ANSWER_S, QUIET_S, SILENT_S } = await import(requestPath);

afterEach(() => mock.timers.reset());

function rig(look: (requests: any) => void = () => undefined) {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setInterval'] });
  let there = true;
  let now = 0;
  let n = 0;
  const sent: string[] = [];
  const said: boolean[] = [];
  const looked: (number | null)[] = [];
  const answers: Array<(value: unknown) => void> = [];
  const ctx: any = {
    now: () => now,
    session: { send: async (frame: any) => void sent.push(frame.method) },
    state: { phase: 'online', selectedPair: 'p' },
    channels: new Map([['q', { send: async () => {} }]]),
    connection: {
      there: () => there,
      silent: (on: boolean) => said.push(on),
      look: () => (looked.push(requests.followSince()), look(requests)),
    },
    prim: { randomBytes: (length: number) => Uint8Array.from({ length }, (_, i) => (i ? 0 : ++n)) },
    observeHello: () => {},
  };
  const requests = createRequests(ctx, () => {});
  const seconds = (count: number) => {
    for (let i = 0; i < count; i++) {
      now += 1000;
      mock.timers.tick(1000);
    }
  };
  const ids: string[] = [];
  const send = ctx.session.send;
  ctx.session.send = async (frame: any) => (ids.push(frame.id), send(frame));
  const ask = (method: string, pair?: string) => {
    const promise = requests.request(method, {}, pair);
    promise.catch(() => {});
    return promise;
  };
  return {
    requests,
    ask,
    seconds,
    sent,
    said,
    looked,
    answers,
    answer: (index: number) => requests.answered({ inReplyTo: ids[index], ok: true, result: {} }, 'p'),
    away: (value: boolean) => void (there = !value),
  };
}

test('eight quiet seconds with an answer owed ask for a sign of life; three more tell the person, once', () => {
  const r = rig();
  r.ask('chat.read');
  r.seconds(QUIET_S - 1);
  assert.deepEqual(r.sent, ['chat.read']);
  r.seconds(1);
  assert.deepEqual(r.sent, ['chat.read', 'machine.hello'], 'the cheapest thing it can answer');
  r.seconds(SILENT_S - QUIET_S - 1);
  assert.deepEqual(r.said, []);
  r.seconds(1);
  assert.deepEqual(r.said, [true]);
  r.seconds(5);
  assert.deepEqual([r.said, r.sent.length], [[true], 2], 'told once, and one question at a time');
});

test('any word from the computer starts the count over, and ends what was told', () => {
  const r = rig();
  r.ask('chat.read');
  r.seconds(QUIET_S - 1);
  r.requests.heard();
  r.seconds(QUIET_S - 1);
  assert.deepEqual([r.sent, r.said], [['chat.read'], []]);
  r.seconds(SILENT_S);
  assert.deepEqual(r.said, [true]);
  r.requests.heard();
  assert.deepEqual(r.said, [true, false]);
  r.requests.heard();
  assert.deepEqual(r.said, [true, false], 'a word from a computer that answers is nothing new');
});

test('after its answers were given up it is asked on until it says a word, and nothing is counted once it did', () => {
  const r = rig();
  r.ask('chat.read');
  r.seconds(ANSWER_S);
  assert.deepEqual(r.said, [true]);
  const asked = r.sent.filter((m) => m === 'machine.hello').length;
  r.seconds(ANSWER_S);
  assert.ok(r.sent.filter((m) => m === 'machine.hello').length > asked, 'asked again though nobody waits for anything');
  r.requests.heard();
  const { length } = r.sent;
  r.requests.away('p');
  r.seconds(60);
  assert.equal(r.sent.length, length);
  assert.deepEqual(r.said, [true, false]);
});

test('a computer that is away is not silent: that is told in other words, and the count starts over at its return', () => {
  const r = rig();
  r.ask('chat.read');
  r.seconds(SILENT_S);
  assert.deepEqual(r.said, [true]);
  r.away(true);
  r.seconds(1);
  assert.deepEqual(r.said, [true, false]);
  r.seconds(5);
  r.away(false);
  r.seconds(QUIET_S - 1);
  assert.deepEqual(r.said, [true, false]);
  assert.equal(r.sent.filter((m) => m === 'machine.hello').length, 1);
});

test('a request that has not left yet says nothing about the computer, and one answered in time never leads to a question', () => {
  const r = rig();
  r.ask('chat.read');
  r.seconds(QUIET_S - 1);
  r.answer(0);
  r.requests.heard();
  r.seconds(20);
  assert.deepEqual([r.sent, r.said], [['chat.read'], []]);
  // nothing asked, nothing owed: a fresh request starts from zero
  r.ask('chat.read');
  r.seconds(QUIET_S - 1);
  assert.equal(r.sent.length, 2);
});

test('an open chat waits from the moment it was asked for; a return counts from the return, and the answer ends it', () => {
  const r = rig();
  assert.equal(r.requests.followSince(), null);
  r.seconds(2);
  r.ask('chat.follow');
  assert.deepEqual([r.requests.followSince(), r.looked], [2000, [2000]]);
  r.seconds(3);
  r.ask('momo.chat.follow');
  assert.equal(r.requests.followSince(), 2000, 'the one that waits longest');
  r.ask('chat.read');
  assert.equal(r.looked.length, 2, 'a read under rows already shown is nothing to tell');
  r.seconds(1);
  r.requests.there('p', false);
  assert.equal(r.requests.followSince(), 6000);
  r.answer(0);
  assert.equal(r.requests.followSince(), 6000);
  r.answer(1);
  assert.equal(r.requests.followSince(), null);
  assert.equal(r.looked.at(-1), null);
});

test('a look whether the answer on screen still stands is nothing a person waits for; a read of its rows is', () => {
  const r = rig();
  r.requests.request('chat.follow', { chatId: 'c', have: 'm1' }).catch(() => {});
  assert.deepEqual([r.requests.followSince(), r.looked], [null, [null]]);
  r.seconds(4);
  r.requests.request('chat.follow', { chatId: 'c' }).catch(() => {});
  assert.equal(r.requests.followSince(), 4000);
  r.answer(1);
  assert.equal(r.requests.followSince(), null, 'the look is still out');
});

test('a message that waits for the answer of another computer says nothing about the one on screen', () => {
  const r = rig();
  r.ask('chat.send', 'q');
  r.seconds(ANSWER_S);
  assert.deepEqual([r.sent, r.said], [[], []]);
});

test('the screens, told that a chat is no longer waited for, may end the other requests on the spot: each still ends once', async () => {
  let left = false;
  const r = rig((requests) => left && requests.away('p'));
  const ends: string[] = [];
  for (const method of ['chat.follow', 'chat.read', 'usage.get'])
    r.requests.request(method, {}).then(
      () => ends.push(`${method} answered`),
      (error: Error) => ends.push(`${method}: ${error.message}`),
    );
  left = true;
  r.requests.leave();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(ends.sort(), ['chat.follow: Connection closed', 'chat.read: Connection closed', 'usage.get: Connection closed']);
  assert.equal(r.requests.open(), 0);
});
