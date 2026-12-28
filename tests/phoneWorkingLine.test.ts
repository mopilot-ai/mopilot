// What the line under a turn says: what the agent thinks about, how long, what ends the transcript, and the last turn's copy and retry text.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lastTurn, shortDuration, tailOf, thinkingWords } from '../mobile/src/presentation/workingLine';

test('the agent thinks about the last heading of its reasoning, when there is a short one', () => {
  assert.equal(thinkingWords(undefined), 'Thinking');
  assert.equal(thinkingWords([{ type: 'agentMessage', text: 'Hi' }]), 'Thinking');
  assert.equal(
    thinkingWords([{ type: 'reasoning', summary: ['**Reading the tests**\n\nI look at…', '**Fixing the seam**\n'] }]),
    'Fixing the seam',
  );
  assert.equal(thinkingWords([{ type: 'reasoning', summary: [`**${'long '.repeat(20)}**`] }]), 'Thinking');
  assert.equal(thinkingWords([{ type: 'reasoning', summary: 'plain' }]), 'Thinking');
  assert.equal(thinkingWords([{ type: 'contextCompaction' }]), 'Compacting the chat');
});

test('a time is compact, and nothing under a second', () => {
  assert.equal(shortDuration(999), null);
  assert.equal(shortDuration(6_400), '6s');
  assert.equal(shortDuration(80_000), '1m 20s');
  assert.equal(shortDuration(3_720_000), '1h 2m');
});

test('the tail is what ends the transcript', () => {
  assert.deepEqual(tailOf([]), { type: 'none' });
  assert.deepEqual(tailOf([{ role: 'user', text: 'a' }]), { type: 'you' });
  assert.deepEqual(tailOf([{ role: 'liveUser', text: 'a' }]), { type: 'you' });
  assert.deepEqual(tailOf([{ role: 'assistant', text: 'a' }]), { type: 'reply' });
  assert.deepEqual(tailOf([{ role: 'preview', text: 'a' }]), { type: 'reply' });
  assert.deepEqual(tailOf([{ role: 'live', text: 'a', kind: 'run', state: 'running' }]), { type: 'step', running: true });
  assert.deepEqual(tailOf([{ role: 'step', text: 'a' }]), { type: 'step', running: false });
  assert.deepEqual(tailOf([{ role: 'something', text: 'a' }]), { type: 'none' });
});

test('the last turn is your last message and every reply after it', () => {
  const rows = [
    { role: 'user', text: 'old' },
    { role: 'assistant', text: 'old reply' },
    { role: 'user', text: 'Fix it' },
    { role: 'step', text: 'Ran ls' },
    { role: 'assistant', text: 'First.' },
    { role: 'assistant', text: '  ' },
    { role: 'preview', text: 'Second.' },
  ];
  assert.deepEqual(lastTurn(rows), { you: 'Fix it', reply: 'First.\n\nSecond.' });
  assert.deepEqual(lastTurn([{ role: 'assistant', text: 'Hi' }]), { you: null, reply: 'Hi' });
  assert.deepEqual(lastTurn([{ role: 'user', text: ' ' }]), { you: null, reply: null });
});

test('a message with pictures is not one a retry can send whole, whatever says it has them', () => {
  const mine = { role: 'user', text: 'Look at this' };
  for (const pictures of [{ images: 1 }, { pictures: ['file:///a.jpg'] }, { hostPictures: true as const }, { images: 1, asSent: 'raw' }])
    assert.deepEqual(lastTurn([{ ...mine, ...pictures }]), { you: 'Look at this', cut: true, reply: null });
  assert.deepEqual(lastTurn([{ ...mine, pictures: [] }]), { you: 'Look at this', reply: null });
});
