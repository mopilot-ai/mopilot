// What a harness said about its quota (src/harness/limitDetail.ts): kept per chat, its upgrade page only when https, the note's sentence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearLimitDetail, limitDetailOf, limitDetailText, noteLimitDetail } from '../src/harness/limitDetail.ts';

test('the detail is kept for the chat, drops a page that is not https, and clears', () => {
  noteLimitDetail('c', { resetsAt: 5, upgradeUri: 'http://x' });
  assert.deepEqual(limitDetailOf('c'), { resetsAt: 5 });
  noteLimitDetail('c', { resetsAt: null, upgradeUri: 'https://x' });
  assert.deepEqual(limitDetailOf('c'), { resetsAt: null, upgradeUri: 'https://x' });
  clearLimitDetail('c');
  assert.equal(limitDetailOf('c'), undefined);
});

test('the sentence names the reset time, its day when it is more than a day off, and none when it is not known or past', () => {
  const now = new Date(2030, 0, 1, 12, 0).getTime();
  const at = (ms: number) => new Date(now + ms);
  const clock = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  assert.equal(limitDetailText({ resetsAt: at(3 * 3_600_000).getTime() }, now), `Out of quota until ${clock(at(3 * 3_600_000))}.`);
  const far = at(3 * 86_400_000);
  assert.equal(
    limitDetailText({ resetsAt: far.getTime() }, now),
    `Out of quota until ${far.toLocaleDateString([], { weekday: 'short' })} ${clock(far)}.`,
  );
  assert.equal(limitDetailText({ resetsAt: null }, now), 'Out of quota.');
  assert.equal(limitDetailText({ resetsAt: now - 1 }, now), 'Out of quota.');
  assert.match(limitDetailText({ resetsAt: Date.now() + 60_000 }), /^Out of quota until /);
});
