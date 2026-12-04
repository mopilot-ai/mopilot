// src/lib/prLastAnswer.ts: a PR's failed read, or one whose merge-gate words couldn't be read, keeps the last full
// answer, so the inbox's row never blinks to "Status unavailable" on a rate limit or a dropped connection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastGood } from '../src/lib/prLastAnswer.ts';

const url = 'https://github.com/o/r/pull/7';
const pr = (d: any = {}) => ({
  url,
  number: 7,
  state: 'open' as const,
  details: { checks: 'passing' as const, mergeable: 'MERGEABLE' as const, mergeState: 'CLEAN', ...d },
});

test('a failed read, or one whose gate words could not be read, keeps the last full answer', () => {
  const good = new Map();
  const unknown = { url, number: 7, state: 'unknown' as const };
  // nothing known yet: the failed answer is all there is
  assert.equal(lastGood(url, unknown, good), unknown);
  assert.equal(lastGood(url, null, good), null);
  const full = pr();
  assert.equal(lastGood(url, full, good), full);
  assert.equal(lastGood(url, unknown, good), full);
  assert.equal(lastGood(url, pr({ gateUnread: true }), good), full);
  const next = pr({ checks: 'pending' });
  assert.equal(lastGood(url, next, good), next);
  assert.equal(good.get(url), next);
});

test("a chat's PR and each of its entries keep their last full answers; only a chat's own read is remembered", async () => {
  const { lastGoodChat } = await import('../src/lib/prLastAnswer.ts');
  const good = new Map();
  const other = 'https://github.com/o/r/pull/6';
  const unknown = (u: string, number: number) => ({ url: u, number, state: 'unknown' as const });
  assert.equal(lastGoodChat(null, good), null);
  // nothing known yet: the failed answer is all there is
  assert.deepEqual(lastGoodChat({ ...unknown(url, 7), entries: [unknown(url, 7), unknown(other, 6)] }, good), {
    ...unknown(url, 7),
    entries: [unknown(url, 7), unknown(other, 6)],
  });
  const full = pr();
  const merged = { url: other, number: 6, state: 'merged' as const };
  // a look leaves the window's answers alone
  assert.deepEqual(lastGoodChat({ ...full, entries: [full, merged] }, good, false), { ...full, entries: [full, merged] });
  assert.equal(good.size, 0);
  // a read is remembered PR by PR, never with the chat's entries
  assert.deepEqual(lastGoodChat({ ...full, entries: [full, merged] }, good), { ...full, entries: [full, merged] });
  assert.equal(good.get(url), full);
  assert.equal(good.get(other), merged);
  assert.deepEqual(lastGoodChat({ ...unknown(url, 7), entries: [unknown(url, 7), unknown(other, 6)] }, good), {
    ...full,
    entries: [full, merged],
  });
  // a chat with one PR has no entries
  assert.equal(lastGoodChat(unknown(url, 7), good), full);
});

test("a chat's own report stands in only while GitHub is unread: never kept, and GitHub's answer wins unless the report tells of a change", () => {
  const good = new Map();
  const report = (state: 'open' | 'merged' | 'closed') => ({ url, number: 7, state, source: 'response' as const });
  // nothing known: the report is all there is, and it is not kept
  assert.deepEqual(lastGood(url, report('open'), good), report('open'));
  assert.equal(good.size, 0);
  const full = pr();
  lastGood(url, full, good);
  // the same state: GitHub's answer, checks and all
  assert.equal(lastGood(url, report('open'), good), full);
  // a merge or close the reply tells of since: the report, still not kept
  assert.deepEqual(lastGood(url, report('merged'), good), report('merged'));
  assert.equal(good.get(url), full);
  // GitHub read it merged: an older reply saying open does not undo that
  const merged = { url, number: 7, state: 'merged' as const };
  lastGood(url, merged, good);
  assert.equal(lastGood(url, report('open'), good), merged);
});
