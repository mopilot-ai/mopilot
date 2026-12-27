// What a screen holds open of a chat (mobile/src/presentation/follow.ts): the last screen to let go ends the follow, a computer no longer chosen is left alone, a followed chat is not asked for its rows again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MobileRuntime } from '../mobile/src/contracts';
import { ensureFollowed, holdFollow } from '../mobile/src/presentation/follow';

function rig() {
  const state = { selectedPair: 'p', generation: 1, relinks: 0 };
  const calls: string[] = [];
  const gates: Array<() => void> = [];
  let hold = false;
  let failNext = false;
  const runtime = {
    snapshot: () => ({ ...state }),
    request: async (method: string, params: { chatId: string }, pair?: string) => {
      calls.push([method, params.chatId, ...(pair ? [`to ${pair}`] : [])].join(' '));
      if (failNext) {
        failNext = false;
        throw new Error('Connection closed');
      }
      if (hold) await new Promise<void>((resolve) => gates.push(resolve));
      return {};
    },
  } as unknown as MobileRuntime;
  return {
    runtime,
    state,
    calls,
    gates,
    holdRequests: (on: boolean) => (hold = on),
    failNextRequest: () => (failNext = true),
  };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('two screens hold one chat: only the last one to let go ends the follow', async () => {
  const r = rig();
  const sheet = holdFollow(r.runtime, 'c1');
  const page = holdFollow(r.runtime, 'c1');
  sheet();
  await tick();
  assert.deepEqual(r.calls, [], 'the sheet closing does not stop the chat under it');
  page();
  await tick();
  assert.deepEqual(r.calls, ['chat.unfollow c1']);
});

test('one screen letting go twice counts once', async () => {
  const r = rig();
  const a = holdFollow(r.runtime, 'c1');
  const b = holdFollow(r.runtime, 'c1');
  a();
  a();
  await tick();
  assert.deepEqual(r.calls, []);
  b();
  await tick();
  assert.deepEqual(r.calls, ['chat.unfollow c1']);
});

test('holds of different chats do not share a count', async () => {
  const r = rig();
  const a = holdFollow(r.runtime, 'c1');
  const b = holdFollow(r.runtime, 'c2');
  a();
  await tick();
  assert.deepEqual(r.calls, ['chat.unfollow c1']);
  b();
  await tick();
  assert.deepEqual(r.calls, ['chat.unfollow c1', 'chat.unfollow c2']);
});

test('a computer that is no longer on screen is told that nobody follows the chat any more: it would go on sending', async () => {
  const r = rig();
  const letGo = holdFollow(r.runtime, 'c1');
  r.state.selectedPair = 'q';
  letGo();
  await tick();
  assert.deepEqual(r.calls, ['chat.unfollow c1 to p']);
  const again = holdFollow(r.runtime, 'c1');
  r.state.generation = 2;
  again();
  await tick();
  assert.equal(r.calls.length, 1, 'the same computer chosen again: the chat may be followed anew');
  r.state.selectedPair = null as unknown as string;
  const nobody = holdFollow(r.runtime, 'c1');
  r.state.selectedPair = 'q';
  nobody();
  await tick();
  assert.equal(r.calls.length, 1, 'no computer was followed');
});

test('a failed unfollow is not an error for the screen that left', async () => {
  const r = rig();
  const letGo = holdFollow(r.runtime, 'c1');
  r.failNextRequest();
  assert.doesNotThrow(letGo);
  await tick();
  assert.deepEqual(r.calls, ['chat.unfollow c1']);
});

test('a chat is followed once for every screen that needs it, and again after a gap', async () => {
  const r = rig();
  const letGo = holdFollow(r.runtime, 'c1');
  await ensureFollowed(r.runtime, 'c1');
  await ensureFollowed(r.runtime, 'c1');
  assert.deepEqual(r.calls, ['chat.follow c1'], 'asked once');
  r.state.relinks = 1;
  await ensureFollowed(r.runtime, 'c1');
  assert.deepEqual(r.calls, ['chat.follow c1', 'chat.follow c1'], 'a gap since may have cost the follow');
  await ensureFollowed(r.runtime, 'c1');
  assert.equal(r.calls.length, 2);
  letGo();
});

test('a screen that asks while the follow is on its way waits for that one', async () => {
  const r = rig();
  const letGo = holdFollow(r.runtime, 'c1');
  r.holdRequests(true);
  const first = ensureFollowed(r.runtime, 'c1');
  const second = ensureFollowed(r.runtime, 'c1');
  await tick();
  assert.deepEqual(r.calls, ['chat.follow c1']);
  r.gates.shift()!();
  await Promise.all([first, second]);
  assert.deepEqual(r.calls, ['chat.follow c1']);
  letGo();
});

test('a follow that failed is asked for again by the next screen', async () => {
  const r = rig();
  const letGo = holdFollow(r.runtime, 'c1');
  r.failNextRequest();
  await assert.rejects(ensureFollowed(r.runtime, 'c1'), /Connection closed/);
  await ensureFollowed(r.runtime, 'c1');
  assert.deepEqual(r.calls, ['chat.follow c1', 'chat.follow c1']);
  letGo();
});

test('a chat nobody holds is followed every time it is asked for', async () => {
  const r = rig();
  await ensureFollowed(r.runtime, 'c1');
  await ensureFollowed(r.runtime, 'c1');
  assert.deepEqual(r.calls, ['chat.follow c1', 'chat.follow c1']);
});

test('a follow sent before the screen held the chat counts for the hold', async () => {
  const r = rig();
  const { followRequest } = await import('../mobile/src/presentation/follow');
  const letGo = holdFollow(r.runtime, 'c1');
  r.holdRequests(true);
  const early = followRequest(r.runtime, 'c1', 'chat.follow');
  r.gates.shift()!();
  await early;
  await ensureFollowed(r.runtime, 'c1');
  assert.deepEqual(r.calls, ['chat.follow c1']);
  letGo();
});

test('a snapshot that tells nothing of gaps counts as no gap, so a followed chat stays followed', async () => {
  const r = rig();
  const bare = { ...r.runtime, snapshot: () => ({ selectedPair: 'p', generation: 1 }) } as unknown as MobileRuntime;
  const letGo = holdFollow(bare, 'c1');
  await ensureFollowed(bare, 'c1');
  await ensureFollowed(bare, 'c1');
  assert.deepEqual(r.calls, ['chat.follow c1']);
  letGo();
});

test('a request queued behind one that failed still goes, and a request that throws at once is a failed follow', async () => {
  const { followRequest } = await import('../mobile/src/presentation/follow');
  const calls: string[] = [];
  let failFirst!: (e: Error) => void;
  const runtime = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    request: (method: string) => {
      calls.push(method);
      return calls.length === 1 ? new Promise((_resolve, reject) => (failFirst = reject)) : Promise.resolve({});
    },
  } as unknown as MobileRuntime;
  const first = followRequest(runtime, 'c1', 'chat.follow');
  const second = followRequest(runtime, 'c1', 'chat.unfollow');
  failFirst(new Error('Connection closed'));
  await assert.rejects(first, /Connection closed/);
  await second;
  assert.deepEqual(calls, ['chat.follow', 'chat.unfollow']);
  const throwing = {
    snapshot: () => ({ selectedPair: 'p', generation: 1 }),
    request: () => {
      throw new Error('no socket');
    },
  } as unknown as MobileRuntime;
  await assert.rejects(followRequest(throwing, 'c1', 'chat.follow'), /no socket/);
});
