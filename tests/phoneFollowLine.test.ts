// A chat opened again while it is still being read (mobile/src/presentation/followLine.ts): one question to the computer, one wait, and an end that is dropped or sent as the chat is on screen or not.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MobileRuntime } from '../mobile/src/contracts';
import { ensureFollowed, followRequest, holdFollow } from '../mobile/src/presentation/follow';

/** A computer whose answers wait until they are let go, oldest first. */
function rig() {
  const state = { selectedPair: 'p', generation: 1, relinks: 0 };
  const calls: string[] = [];
  const out: { answer: (value: unknown) => void; refuse: (e: Error) => void }[] = [];
  const listeners = new Set<(event: { ev: string; chatId?: string }) => void>();
  const runtime = {
    snapshot: () => ({ ...state }),
    onEvent: (listener: (event: { ev: string; chatId?: string }) => void) => (listeners.add(listener), () => listeners.delete(listener)),
    request: (method: string, params: { items?: number }) => {
      calls.push(`${method}${params.items ? ` ${params.items}` : ''}`);
      return new Promise((answer, refuse) => out.push({ answer, refuse }));
    },
  } as unknown as MobileRuntime;
  return {
    runtime,
    state,
    calls,
    listeners,
    next: () => out.shift()!,
    say: (chatId?: string) => listeners.forEach((listener) => listener({ ev: 'session.patch', ...(chatId && { chatId }) })),
    /** A page that opens the chat: what it is told, and how it leaves. */
    open: (rows?: number) => {
      const leave = holdFollow(runtime, 'c1');
      return { leave, answer: followRequest(runtime, 'c1', 'chat.follow', rows) };
    },
  };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('a chat left and opened again, however often, is asked for once, and every page waits for that one answer', async () => {
  const r = rig();
  const answers: Promise<unknown>[] = [];
  let last = r.open();
  for (let i = 0; i < 4; i++) {
    answers.push(last.answer);
    last.leave();
    await tick();
    last = r.open();
  }
  assert.deepEqual(r.calls, ['chat.follow 30']);
  r.next().answer('rows');
  assert.deepEqual(await Promise.all([...answers, last.answer]), Array(5).fill('rows'));
  await tick();
  assert.deepEqual(r.calls, ['chat.follow 30'], 'the ends that had not left are not sent: the chat is on screen');
  assert.equal(r.listeners.size, 1, 'one ear, however many pages');
  await ensureFollowed(r.runtime, 'c1');
  assert.equal(r.calls.length, 1, 'the page that took the answer counts as following');
  last.leave();
  assert.deepEqual(r.calls, ['chat.follow 30', 'chat.unfollow']);
  assert.equal(r.listeners.size, 1, 'it hears until the end is over');
  r.next().answer({});
  await tick();
  assert.equal(r.listeners.size, 0, 'nothing is left behind: a machine’s chat has a runtime of its own for each page');
});

test('a page opened after a gap does not take an answer from before it: what came of the chat in the gap is lost', async () => {
  const r = rig();
  r.open().leave();
  r.state.relinks = 1;
  const second = r.open();
  r.next().answer('before the gap');
  await tick();
  r.next().answer('after it');
  assert.equal(await second.answer, 'after it');
  assert.deepEqual(r.calls, ['chat.follow 30', 'chat.follow 30']);
  await ensureFollowed(r.runtime, 'c1');
  assert.equal(r.calls.length, 2);
});

test('two screens of one chat: the second takes the answer too, and only the last to leave ends the follow', async () => {
  const r = rig();
  const page = r.open();
  const sheet = r.open();
  r.next().answer('rows');
  assert.deepEqual(await Promise.all([page.answer, sheet.answer]), ['rows', 'rows']);
  page.leave();
  await tick();
  assert.deepEqual(r.calls, ['chat.follow 30']);
  sheet.leave();
  assert.deepEqual(r.calls, ['chat.follow 30', 'chat.unfollow']);
});

test('when the first read fails the page opened meanwhile is told at once; it does not start a wait of its own', async () => {
  for (const moved of [false, true]) {
    const r = rig();
    const first = r.open();
    first.leave();
    if (moved) r.say('c1');
    const second = r.open();
    r.next().refuse(new Error('Request timed out'));
    await assert.rejects(first.answer, /timed out/);
    await assert.rejects(second.answer, /timed out/);
    await tick();
    assert.deepEqual(r.calls, ['chat.follow 30'], moved ? 'also when something came of the chat' : '');
    // the next read, the person's or the page's own, is a question again
    void followRequest(r.runtime, 'c1', 'chat.follow');
    assert.equal(r.calls.length, 2);
  }
});

test('left again before the answer: the end goes out once it is there', async () => {
  const r = rig();
  r.open().leave();
  const second = r.open();
  second.leave();
  await tick();
  assert.deepEqual(r.calls, ['chat.follow 30']);
  r.next().answer('rows');
  await second.answer;
  await tick();
  assert.deepEqual(r.calls, ['chat.follow 30', 'chat.unfollow']);
});

test('what came of the chat before the page was there may be missing in the answer: it is asked for again after it', async () => {
  const r = rig();
  r.open().leave();
  r.say('another');
  r.say();
  assert.equal(r.calls.length, 1);
  r.say('c1');
  const second = r.open();
  await tick();
  assert.deepEqual(r.calls, ['chat.follow 30'], 'one question at a time');
  r.next().answer('old');
  await tick();
  r.next().answer('new');
  assert.equal(await second.answer, 'new');
  await tick();
  assert.deepEqual(r.calls, ['chat.follow 30', 'chat.follow 30']);
});

test('another question is not given the answer: more rows, or what changed since a mark', async () => {
  const r = rig();
  const first = r.open();
  const more = followRequest(r.runtime, 'c1', 'chat.follow', 60);
  const since = followRequest(r.runtime, 'c1', 'chat.follow', 60, 'mark');
  const since2 = followRequest(r.runtime, 'c1', 'chat.follow', 60, 'mark');
  for (const value of ['a', 'b', 'c', 'd']) {
    r.next().answer(value);
    await tick();
  }
  assert.deepEqual(await Promise.all([first.answer, more, since, since2]), ['a', 'b', 'c', 'd']);
});

test('a page that opens on a new connection does not wait for the old one', async () => {
  const r = rig();
  r.open().leave();
  r.state.generation = 2;
  const second = r.open();
  assert.deepEqual(r.calls, ['chat.follow 30', 'chat.follow 30']);
  r.next().refuse(new Error('Connection closed'));
  r.next().answer('rows');
  assert.equal(await second.answer, 'rows');
});
