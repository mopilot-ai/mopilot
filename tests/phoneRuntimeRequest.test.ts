// The phone's requests to the computer: they wait for it, are asked again under their id, and end by answer, limit or the end of the connection.
import { test, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';

// through a variable: a path tsc follows would bring the phone's global types into the Node project
const requestPath = '../mobile/src/runtimeRequest';
const { createRequests, ANSWER_S, ASK_AGAIN_S, PERSON_S, WAIT_S } = await import(requestPath);

afterEach(() => mock.timers.reset());

function rig(o: { there?: boolean; phase?: string; session?: boolean; constantIds?: boolean } = {}) {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setInterval'] });
  let there = o.there ?? true;
  let otherThere = true;
  let n = 0;
  const frames: Array<{ id: string; method: string; params: unknown }> = [];
  /** What went to the other paired computer, which is not on screen. */
  const other: Array<{ id: string; method: string }> = [];
  const expired: Array<() => boolean> = [];
  const changes: number[] = [];
  let sendError: unknown = null;
  let holdSend: null | ((reject: (error: Error) => void) => void) = null;
  const hello: Promise<unknown>[] = [];
  const asked: string[] = [];
  const ctx: any = {
    session:
      o.session === false
        ? null
        : {
            send: async (frame: any, opts: any) => {
              frames.push(frame);
              expired.push(opts.expired);
              if (sendError !== null) throw sendError;
              if (holdSend) await new Promise<void>((_, reject) => holdSend!(reject));
            },
          },
    state: { phase: o.phase ?? 'online', selectedPair: 'p' },
    channels: new Map([['q', { send: async (frame: any) => void other.push(frame) }]]),
    now: () => 0,
    connection: { there: (pair: string) => (pair === 'p' ? there : otherThere), look: () => {}, silent: () => {} },
    prim: {
      randomBytes: (length: number) => {
        const bytes = new Uint8Array(length);
        bytes[0] = o.constantIds ? 1 : ++n;
        return bytes;
      },
    },
    observeHello: (answer: Promise<unknown>, pair: string) => (hello.push(answer), asked.push(pair)),
  };
  const requests = createRequests(ctx, () => changes.push(requests.open()));
  /** Time passes while the computer says other things (one that says nothing at all is phoneRuntimeSilence.test.ts). */
  const seconds = (count: number) => {
    for (let i = 0; i < count; i++) {
      requests.heard();
      mock.timers.tick(1000);
    }
  };
  const outcome = (promise: Promise<unknown>): any => {
    const box: { value?: unknown; error: any } = { error: undefined };
    promise.then(
      (value) => (box.value = value),
      (error) => (box.error = error),
    );
    return box;
  };
  return {
    requests,
    frames,
    other,
    expired,
    changes,
    hello,
    asked,
    seconds,
    outcome,
    ask: (method = 'chat.read', pair?: string) => outcome(requests.request(method, { chatId: 'c' }, pair)),
    otherAway: (away: boolean) => {
      otherThere = !away;
    },
    away: () => {
      there = false;
    },
    back: () => {
      there = true;
    },
    sendFails: (error: unknown) => {
      sendError = error;
    },
    /** Every send from now on stays out until the test fails it. */
    holdSends: (each: (reject: (error: Error) => void) => void) => {
      holdSend = each;
    },
  };
}

const settle = () => new Promise((r) => setImmediate(r));
const settled = async (outcome: any) => (await settle(), outcome);

test('a request with no computer chosen, or while the app is offline, says to connect first and sends nothing', async () => {
  for (const o of [{ session: false }, { phase: 'offline' }]) {
    const r = rig(o);
    await assert.rejects(r.requests.request('chat.read', {}), /^Error: Connect to a computer first$/);
    assert.equal(r.frames.length, 0);
    assert.equal(r.requests.open(), 0);
  }
});

test('a request goes at once when the computer is there and ends with its answer', async () => {
  const r = rig();
  const got = r.ask('chat.send');
  await settle();
  assert.equal(r.frames.length, 1);
  assert.equal(r.frames[0].method, 'chat.send');
  assert.deepEqual(r.frames[0].params, { chatId: 'c' });
  assert.equal(r.requests.open(), 1);
  r.requests.answered({ inReplyTo: r.frames[0].id, ok: true, result: { done: 1 } }, 'p');
  await settle();
  assert.deepEqual(got.value, { done: 1 });
  assert.equal(r.requests.open(), 0);
  assert.equal(r.expired[0](), true, 'a frame still waiting to leave is dropped once its request ended');
  r.requests.answered({ inReplyTo: r.frames[0].id, ok: true, result: 2 }, 'p');
  assert.deepEqual(got.value, { done: 1 }, 'a second answer changes nothing');
});

test("the computer's refusal ends the request with its code and words", async () => {
  const r = rig();
  const got = r.ask();
  await settle();
  r.requests.answered({ inReplyTo: r.frames[0].id, ok: false, error: { code: 'forbidden', message: 'Not allowed' } }, 'p');
  await settle();
  assert.equal(got.error.message, 'Not allowed');
  assert.equal(got.error.code, 'forbidden');
});

test('a reply that cannot be read ends only the request it answers', async () => {
  const r = rig();
  const one = r.ask();
  const two = r.ask();
  await settle();
  r.requests.unreadable(null, 'p');
  r.requests.unreadable('not-a-request', 'p');
  r.requests.unreadable(r.frames[0].id, 'p');
  await settle();
  assert.equal(one.error.code, 'reply_unreadable');
  assert.equal(one.error.message, 'The computer sent a reply this phone could not read');
  assert.equal(two.error, undefined);
  assert.equal(r.requests.open(), 1);
});

test('a request made while the computer is away is not sent, waits, and goes when the computer is back', async () => {
  const r = rig({ there: false });
  const got = r.ask('chat.send');
  await settle();
  r.seconds(10);
  assert.equal(r.frames.length, 0, 'a sealed one could run hours later, unasked');
  assert.equal(r.requests.open(), 0, 'it did not leave the phone');
  r.back();
  r.requests.there('p', false);
  await settle();
  assert.equal(r.frames.length, 1);
  assert.equal(r.requests.open(), 1);
  r.requests.answered({ inReplyTo: r.frames[0].id, ok: true, result: 'ok' }, 'p');
  await settle();
  assert.equal(got.value, 'ok');
});

test('a request that waits for the computer ends after 60 seconds and says it never left', async () => {
  const r = rig({ there: false });
  const got = r.ask();
  r.seconds(WAIT_S - 1);
  await settle();
  assert.equal(got.error, undefined);
  r.seconds(1);
  await settle();
  assert.equal(got.error.message, 'Connect to a computer first');
  assert.equal(r.frames.length, 0);
});

test('a request that left ends after 30 seconds with the computer there and says it timed out', async () => {
  const r = rig();
  const got = r.ask();
  await settle();
  r.seconds(ANSWER_S - 1);
  await settle();
  assert.equal(got.error, undefined);
  r.seconds(1);
  await settle();
  assert.equal(got.error.message, 'Request timed out');
  assert.equal(r.requests.open(), 0);
});

test('seconds with the computer away do not count against the 30 seconds, but count against the 60', async () => {
  const r = rig();
  const got = r.ask();
  await settle();
  r.away();
  r.seconds(20);
  r.back();
  r.seconds(ANSWER_S - 1);
  await settle();
  assert.equal(got.error, undefined, '20 s away and 29 s there is not yet 30 s there');
  r.seconds(1);
  await settle();
  assert.equal(got.error.message, 'Request timed out');
  const long = rig();
  const other = long.ask();
  await settle();
  long.away();
  long.seconds(WAIT_S - 1);
  await settle();
  assert.equal(other.error, undefined);
  long.seconds(1);
  await settle();
  assert.equal(other.error.message, 'Request timed out', 'a request that left says timed out, not that it never left');
});

test('with no second passing no limit is reached, as when the phone is suspended', async () => {
  const r = rig();
  const got = r.ask();
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(got.error, undefined);
  assert.equal(got.value, undefined);
});

test('an unanswered request that can be repeated is asked again under the same id 3 seconds after the computer returned', async () => {
  const r = rig();
  const got = r.ask('chat.read');
  await settle();
  r.requests.there('p', true);
  r.seconds(ASK_AGAIN_S - 1);
  await settle();
  assert.equal(r.frames.length, 1);
  r.seconds(1);
  await settle();
  assert.equal(r.frames.length, 2);
  assert.equal(r.frames[0].id, r.frames[1].id);
  assert.deepEqual(r.frames[1].params, r.frames[0].params);
  r.seconds(10);
  await settle();
  assert.equal(r.frames.length, 2, 'it is asked again once per return');
  r.requests.answered({ inReplyTo: r.frames[1].id, ok: true, result: 'later' }, 'p');
  await settle();
  assert.equal(got.value, 'later');
});

test('every method on the list of repeatable ones is asked again after a restart, and the others end instead', async () => {
  for (const [method, repeats] of [
    ['chat.read', true],
    ['machine.hello', true],
    ['usage.glance', true],
    ['chat.send', false],
    ['chat.stop', false],
  ] as const) {
    const r = rig();
    const got = r.ask(method);
    await settle();
    r.requests.there('p', true);
    r.seconds(ASK_AGAIN_S);
    await settle();
    assert.equal(r.frames.length, repeats ? 2 : 1, method);
    if (repeats) assert.equal(got.error, undefined, method);
    else assert.equal(got.error.message, 'Connection closed', method);
  }
});

test('a method that cannot be repeated is asked again when the computer was there all along', async () => {
  const r = rig();
  const got = r.ask('chat.send');
  await settle();
  r.requests.there('p', false);
  r.seconds(ASK_AGAIN_S);
  await settle();
  assert.equal(r.frames.length, 2);
  assert.equal(r.frames[0].id, r.frames[1].id);
  assert.equal(got.error, undefined);
});

test('a restart seen once is remembered through a later return that saw none', async () => {
  const r = rig();
  const got = r.ask('chat.send');
  await settle();
  r.requests.there('p', true);
  r.requests.there('p', false);
  r.seconds(ASK_AGAIN_S);
  await settle();
  assert.equal(r.frames.length, 1);
  assert.equal(got.error.message, 'Connection closed');
});

test('a request that waited for the computer is not asked twice by the return that sends it', async () => {
  const r = rig({ there: false });
  r.ask('chat.send');
  await settle();
  r.back();
  r.requests.there('p', true);
  r.seconds(ASK_AGAIN_S + 5);
  await settle();
  assert.equal(r.frames.length, 1, 'it never left before, so a restart forgot nothing of it');
});

test('asking again waits while the computer is away again', async () => {
  const r = rig();
  r.ask('chat.read');
  await settle();
  r.requests.there('p', false);
  r.away();
  r.seconds(10);
  await settle();
  assert.equal(r.frames.length, 1);
  r.back();
  r.seconds(ASK_AGAIN_S);
  await settle();
  assert.equal(r.frames.length, 2);
});

test('a computer that went away ends what left with "Connection closed" and what never left with "Connect to a computer first"', async () => {
  const r = rig();
  const left = r.ask('chat.send');
  await settle();
  r.away();
  const waiting = r.ask('chat.send');
  await settle();
  r.requests.away('p');
  await settle();
  assert.equal(left.error.message, 'Connection closed');
  assert.equal(waiting.error.message, 'Connect to a computer first');
  assert.equal(r.requests.open(), 0);
  assert.equal(r.expired[0](), true);
  r.seconds(100);
  assert.equal(r.frames.length, 1, 'nothing is asked again after the end');
});

test('a send the channel refuses ends the request with its error, or with a plain one', async () => {
  const r = rig();
  r.sendFails(new Error('Frame too large'));
  const one = r.ask();
  await settle();
  assert.equal(one.error.message, 'Frame too large');
  r.sendFails('nope');
  const two = r.ask();
  await settle();
  assert.equal(two.error.message, 'Send failed');
  assert.equal(r.requests.open(), 0);
});

test('a send that fails late ends neither the asking that followed it nor another request with its id', async () => {
  const r = rig({ constantIds: true });
  const fails: Array<(error: Error) => void> = [];
  r.holdSends((reject) => fails.push(reject));
  const one = r.ask();
  r.requests.there('p', false);
  r.seconds(ASK_AGAIN_S);
  assert.equal(r.frames.length, 2, 'asked again');
  fails[0]!(new Error('late'));
  await settle();
  assert.equal(one.error, undefined, 'the second asking is out');
  r.requests.away('p');
  const two = r.ask();
  assert.equal(r.frames[2].id, r.frames[0].id);
  fails[1]!(new Error('later still'));
  await settle();
  assert.equal(one.error.message, 'Connection closed');
  assert.equal(two.error, undefined, 'the failure belongs to the request before it');
  fails[2]!(new Error('its own'));
  await settle();
  assert.equal(two.error.message, 'its own');
});

test('two requests with the same identity are not mixed up', async () => {
  const r = rig({ constantIds: true });
  const one = r.ask();
  const two = r.ask();
  await settle();
  assert.equal(two.error.message, 'Request identity collision');
  assert.equal(one.error, undefined);
  assert.equal(r.frames.length, 1);
});

test('the change callback runs when a request leaves and when one ends', async () => {
  const r = rig();
  r.ask();
  await settle();
  assert.deepEqual(r.changes, [1]);
  r.requests.away('p');
  await settle();
  assert.deepEqual(r.changes, [1, 0]);
});

test('machine.hello is handed to the runtime to watch', async () => {
  const r = rig();
  r.ask('machine.hello');
  await settle();
  assert.equal(r.hello.length, 1);
  r.ask('chat.read');
  assert.equal(r.hello.length, 1);
  r.ask('machine.hello', 'q');
  assert.deepEqual(r.asked, ['p', 'q'], 'each says whose it is');
});

test('a request for another computer goes to that one, whichever is on screen, and only its own answer ends it', async () => {
  const r = rig({ phase: 'offline' });
  const got = r.ask('chat.send', 'q');
  await settle();
  assert.deepEqual([r.frames.length, r.other.length], [0, 1]);
  const { id } = r.other[0];
  r.requests.answered({ inReplyTo: id, ok: true, result: 'mine' }, 'p');
  r.requests.unreadable(id, 'p');
  await settle();
  assert.deepEqual([got.value, got.error], [undefined, undefined], 'the one on screen was not asked');
  r.requests.answered({ inReplyTo: id, ok: true, result: 'yours' }, 'q');
  await settle();
  assert.equal(got.value, 'yours');
});

test('another computer is asked only while it is there; one that comes back is asked again for its own requests', async () => {
  const r = rig();
  r.otherAway(true);
  assert.equal((await settled(r.ask('chat.send', 'q'))).error.message, 'Connect to a computer first');
  assert.equal((await settled(r.ask('chat.send', 'nobody'))).error.message, 'Connect to a computer first');
  r.otherAway(false);
  r.ask('chats.recent');
  r.ask('chats.recent', 'q');
  const message = r.ask('chat.send', 'q');
  await settle();
  assert.deepEqual([r.frames.length, r.other.length], [1, 2]);
  r.requests.there('q', true);
  r.seconds(ASK_AGAIN_S);
  await settle();
  assert.deepEqual([r.frames.length, r.other.map((f) => f.method)], [1, ['chats.recent', 'chat.send', 'chats.recent']]);
  assert.equal(message.error.message, 'Connection closed', 'it may have restarted: a message is never sent to it twice');
});

test('a computer that went away ends only what was asked of it', async () => {
  const r = rig();
  const here = r.ask('chat.send');
  const elsewhere = r.ask('chat.send', 'q');
  await settle();
  r.requests.away('q');
  await settle();
  assert.deepEqual([here.error, elsewhere.error.message], [undefined, 'Connection closed']);
});

test('choosing another computer ends what was asked for the screens; a message on its way goes on until the sign-in ends', async () => {
  const r = rig();
  const screen = r.ask();
  const message = r.ask('chat.send', 'p');
  await settle();
  r.requests.leave();
  await settle();
  assert.deepEqual([screen.error.message, message.error], ['Connection closed', undefined]);
  r.requests.end();
  await settle();
  assert.equal(message.error.message, 'Connection closed');
});

test('the timer stops when the last request ends and starts again with the next', async () => {
  const r = rig();
  const first = r.ask();
  await settle();
  r.requests.answered({ inReplyTo: r.frames[0].id, ok: true, result: 1 }, 'p');
  r.seconds(100);
  const second = r.ask();
  await settle();
  r.seconds(ANSWER_S);
  await settle();
  assert.equal(first.value, 1);
  assert.equal(second.error.message, 'Request timed out');
});

test('a request a person at the computer must allow first waits 300 seconds, there or away', async () => {
  const r = rig();
  const got = r.ask('pty.open');
  await settle();
  r.seconds(WAIT_S + 10);
  await settle();
  assert.equal(got.error, undefined, 'the usual 30 and 60 seconds do not apply');
  r.seconds(PERSON_S - WAIT_S - 10);
  await settle();
  assert.equal(got.error.message, 'Request timed out');
  const gone = rig({ there: false });
  const waiting = gone.ask('pty.open');
  gone.seconds(PERSON_S - 1);
  await settle();
  assert.equal(waiting.error, undefined);
  gone.seconds(1);
  await settle();
  assert.equal(waiting.error.message, 'Connect to a computer first');
});
