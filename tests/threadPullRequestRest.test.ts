// What the minute's poll starts for rows with nothing to change (src/lib/pullRequestRest.ts): "no pull request", "closed" and "merged" rest ten minutes; everything else reads at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPullRequestReader, type ThreadPullRequest } from '../src/lib/threadPullRequest.ts';
import { checkoutPullRequest } from '../src/lib/pullRequestSources.ts';
import { REST_MS } from '../src/lib/pullRequestRest.ts';

const MINUTE = 60_000;
const URL_1 = 'https://github.com/o/r/pull/1';
const URL_2 = 'https://github.com/o/r/pull/2';
type Answer = { ok: boolean; stdout: string; stderr?: string };
const none: Answer = { ok: false, stdout: '', stderr: 'no pull requests found for branch "topic"' };
const offline: Answer = { ok: false, stdout: '', stderr: 'error connecting to api.github.com' };
const found = (state: string, url = URL_1): Answer => ({ ok: true, stdout: JSON.stringify({ url, state }) });

function world() {
  const w = {
    clock: 0,
    branch: 'topic',
    answer: none as Answer,
    bound: null as string | null,
    attached: [] as string[],
    programs: [] as string[],
    read: null as unknown as ReturnType<typeof createPullRequestReader>,
  };
  const git = async (_cwd: string, args: string[]) => (
    w.programs.push(`git ${args[0]}`), args[0] === 'symbolic-ref' ? { ok: true, stdout: `${w.branch}\n` } : { ok: false, stdout: '' }
  );
  const gh = async (_cwd: string, args: string[]) => (w.programs.push(`gh ${args[1]}`), { stderr: '', ...w.answer });
  w.read = createPullRequestReader({
    now: () => w.clock,
    attachments: async () => ({
      data: w.attached.map((url, i) => ({ attachmentType: 'pull_request', payload: { url }, createdAt: Date.now() + i })) as never,
      nextCursor: null,
    }),
    legacy: async () => null,
    monitored: async () => w.bound,
    head: async () => (w.programs.push('git head'), w.branch),
    gh: (url, cwd) => (url ? gh(cwd, ['pr', 'view']) : checkoutPullRequest(cwd, 'url', { gh, git })),
  });
  return w;
}
const gh = (w: ReturnType<typeof world>) => w.programs.filter((p) => p.startsWith('gh ')).length;
/** The minute's poll of one row for `minutes`. */
async function poll(w: ReturnType<typeof world>, minutes: number, cwd = '/a') {
  let pr: ThreadPullRequest | null = null;
  w.programs.length = 0;
  for (let i = 0; i < minutes; i++) {
    w.clock += MINUTE;
    pr = await w.read('chat', cwd, 'poll');
  }
  return pr;
}

test('an hour of polls for 20 rows in 8 folders without a pull request', async () => {
  const w = world();
  for (let m = 0; m < 60; m++) {
    w.clock = m * MINUTE;
    await Promise.all(Array.from({ length: 20 }, (_, i) => w.read(`chat${i}`, `/f${i % 8}`, 'poll')));
  }
  console.log(`# programs in an hour for 20 rows: ${w.programs.length}, of them gh ${gh(w)}`);
  assert.equal(gh(w), 8 * 6);
  // the branch is still asked each minute, so another one shows at once
  assert.equal(w.programs.filter((p) => p === 'git head').length, 8 * 60 + 8 * 6);
});

test('"no pull request" rests for the poll only, and another branch or cause reads at once', async () => {
  const w = world();
  assert.equal(await w.read('chat', '/a', true), null);
  await poll(w, 9);
  assert.equal(gh(w), 0);
  await poll(w, 1);
  assert.equal(gh(w), 1);
  w.programs.length = 0;
  await w.read('chat', '/a', true);
  assert.equal(gh(w), 1);
  w.branch = 'other';
  w.answer = found('OPEN');
  assert.equal((await poll(w, 1))?.state, 'open');
  assert.equal(gh(w), 1);
  // an open one keeps the minute
  await poll(w, 5);
  assert.equal(gh(w), 5);
});

test('a failed read is not "none": it is read again the next minute, and keeps the last known one', async () => {
  const w = world();
  w.answer = offline;
  await w.read('chat', '/a', true);
  await poll(w, 3);
  assert.equal(gh(w), 3);
  w.answer = found('OPEN');
  await w.read('chat', '/a', true);
  w.answer = none;
  assert.equal((await poll(w, 1))?.state, 'unknown');
  await poll(w, 3);
  assert.equal(gh(w), 3);
});

for (const state of ['CLOSED', 'MERGED'])
  test(`a ${state.toLowerCase()} pull request rests for the poll, found by branch or by link`, async () => {
    const w = world();
    w.answer = found(state);
    await w.read('chat', '/a', true);
    assert.equal((await poll(w, 9))?.state, state.toLowerCase());
    assert.equal(gh(w), 0);
    w.bound = URL_2;
    w.answer = found(state, URL_2);
    assert.equal((await poll(w, 1))?.url, URL_2, 'a new binding reads at once');
    assert.equal(gh(w), 1);
    await poll(w, REST_MS / MINUTE - 1);
    assert.equal(gh(w), 0);
  });

test("a chat's other closed links rest on the poll too, and the menu's read is as before", async () => {
  const w = world();
  w.attached = [URL_1, URL_2];
  w.answer = found('CLOSED', URL_2);
  w.bound = URL_2;
  await w.read('chat', '', true);
  await poll(w, 5, '');
  assert.equal(gh(w), 0);
  // the menu takes a minute's cache, resting or not
  w.programs.length = 0;
  w.clock += MINUTE;
  await w.read('chat', '', false);
  assert.equal(gh(w), 2);
});

test('a finished turn reads again behind a poll read that began before it', async () => {
  const { deferred } = await import('./support/async-scenarios.ts');
  const slow = deferred<Answer>();
  let calls = 0;
  let clock = 0;
  const read = createPullRequestReader({
    now: () => clock,
    attachments: async () => ({ data: [], nextCursor: null }),
    legacy: async () => null,
    monitored: async () => null,
    head: async () => 'topic',
    gh: async () => (++calls === 1 ? slow.promise : found('OPEN')),
  });
  const poll = read('chat', '/a', 'poll');
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(calls, 1);
  // the turn made the pull request after that gh started; two rows of the folder share one more read
  const full = [read('chat', '/a', true), read('other', '/a', true)];
  await new Promise((r) => setTimeout(r, 5));
  slow.resolve(none);
  assert.equal(await poll, null);
  assert.deepEqual(
    (await Promise.all(full)).map((pr) => pr?.state),
    ['open', 'open'],
  );
  assert.equal(calls, 2);
  clock += MINUTE;
  assert.equal((await read('chat', '/a', 'poll'))?.state, 'open');
});

test('a read behind one that fails reads again, and behind one that finds a merged one takes it', async () => {
  const { restingCaches } = await import('../src/lib/pullRequestRest.ts');
  const { deferred } = await import('./support/async-scenarios.ts');
  for (const [ends, want, reads] of [
    ['reject', 'second', 2],
    ['merged', 'merged', 1],
  ] as const) {
    const first = deferred<string>();
    let calls = 0;
    const caches = restingCaches(() => 0, MINUTE);
    const read = caches(
      async () => (++calls === 1 ? first.promise : 'second'),
      (v) => v === 'merged',
    );
    const one = read('k', true, caches.mark());
    await new Promise((r) => setTimeout(r, 1));
    const two = read('k', true, caches.mark());
    if (ends === 'reject') {
      first.reject(new Error('offline'));
      await assert.rejects(one, /offline/);
    } else first.resolve('merged');
    assert.equal(await two, want);
    assert.equal(calls, reads);
  }
});

test('a clock set back ends a rest and an answer\u2019s minute', async () => {
  const w = world();
  w.clock = 48 * 60 * MINUTE;
  await w.read('chat', '/a', true);
  w.clock -= 24 * 60 * MINUTE;
  w.answer = found('OPEN');
  assert.equal((await poll(w, 1))?.state, 'open');
  w.answer = found('OPEN', URL_2);
  w.clock -= 24 * 60 * MINUTE;
  assert.equal((await w.read('chat', '/a'))?.url, URL_2);
});
