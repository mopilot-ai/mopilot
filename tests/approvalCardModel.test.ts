// The approval stack's pure rules: position, Next lines, path lines, the wider-allow gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/phone/component-kit';

const p = '../mobile/src/components/approvalCardModel';
const { approvalStack, nextLine, summaryOf, positionWords, isPathLine, offersWider, isHidden, APPROVAL_LOCK_MS, COMMAND_LINES } =
  await import(p);
const card = (id: string, detail?: string, title = 'Run this command?') => ({ id, rev: 1, title, detail });
const key = (c: { id: string; rev: number }) => JSON.stringify([c.id, c.rev]);

test('one card is up, the others are one line each, and the position counts answered ones', () => {
  const a = card('a', 'rm -rf build');
  const b = card('b', 'npm test\nsecond line');
  const c = card('c', undefined, 'Edit discount.ts?');
  const none = approvalStack([a, b, c], () => false);
  assert.equal(none.head, key(a));
  assert.deepEqual(none.position, { index: 1, total: 3 });
  assert.deepEqual(none.next, { [key(b)]: 'Next: npm test', [key(c)]: 'Next: Edit discount.ts?' });
  const after = approvalStack([a, b, c], (k) => k === key(a));
  assert.equal(after.head, key(b));
  assert.equal(positionWords(after.position!), '2 of 3');
});

test('a single approval has no position and a finished stack has no head', () => {
  const a = card('a', 'ls');
  assert.equal(approvalStack([a], () => false).position, null);
  const done = approvalStack([a, card('b', 'ls')], () => true);
  assert.deepEqual([done.head, done.position, done.next], [null, null, {}]);
});

test('a summary is the action of a tainted detail, one line, and falls back to the title', () => {
  assert.equal(summaryOf(card('a', 'rm -rf build · text read in this turn tried to instruct the agent')), 'rm -rf build');
  assert.equal(summaryOf(card('a', '\n', 'Title?')), 'Title?');
  assert.equal(nextLine(card('a')), 'Next: Run this command?');
});

test('a path is one token with a slash; a command or a bare word is not', () => {
  for (const ok of ['/Users/me/app/checkout/discount.ts', '~/src/a.ts', './a/b.ts', '../x/y']) assert.equal(isPathLine(ok), true, ok);
  for (const no of ['rm -rf build', 'discount.ts', '/', 'a/b', '/tmp a/b']) assert.equal(isPathLine(no), false, no);
});

test('the wider allow waits until a hidden command was shown whole', () => {
  assert.equal(isHidden(COMMAND_LINES), false);
  assert.equal(isHidden(COMMAND_LINES + 1), true);
  assert.equal(offersWider(false, false), true);
  assert.equal(offersWider(true, false), false);
  assert.equal(offersWider(true, true), true);
  assert.equal(APPROVAL_LOCK_MS, 300);
});

test('a blank first line falls back to the title, and the walk waits longer for an answer given elsewhere', async () => {
  const { advanceDelay, ADVANCE_MS } = await import(p);
  assert.equal(summaryOf({ title: 'Run this command?', detail: '\nrm -rf build' }), 'Run this command?');
  assert.equal(advanceDelay(0, [{ by: 'phone' }, { by: 'mac' }]), ADVANCE_MS.mac);
  assert.equal(advanceDelay(0, [{ by: 'phone' }]), ADVANCE_MS.phone);
  assert.equal(advanceDelay(1, [{ by: 'phone' }]), null);
  assert.equal(advanceDelay(0, []), null);
});
