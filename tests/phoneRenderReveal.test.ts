// The v2 renderer's pacing, pure and on a fake clock: even steps, bursts steadied, Markdown-safe cuts, a drained and a paused reply, a corrected one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PACE } from '../src/lib/textPacer.ts';

const { Reveal } = await import(String('../mobile/src/ui/render/reveal'));

type Arrival = { at: number; text: string; streaming?: boolean };
type Shown = { at: number; length: number; text: string };

/** Runs a reveal on a fake clock: each arrival is pushed at its time and wakes the pacer, which then ticks whenever it asked to. Returns every change of what shows. */
function play(arrivals: Arrival[], until: number, initial = '') {
  let now = 0;
  const reveal = new Reveal('reply', initial, () => now);
  const changes: Shown[] = [];
  const queue = [...arrivals].sort((a, b) => a.at - b.at);
  let due: number | null = null;
  const note = () => {
    const last = changes.at(-1);
    if (reveal.length !== (last?.length ?? initial.length)) changes.push({ at: now, length: reveal.length, text: reveal.shown });
  };
  while (now <= until) {
    const next = queue[0];
    const arriveAt = next ? next.at : Infinity;
    const tickAt = due ?? Infinity;
    if (arriveAt === Infinity && tickAt === Infinity) break;
    now = Math.min(arriveAt, tickAt);
    if (now > until) break;
    if (arriveAt <= tickAt) {
      queue.shift();
      reveal.push(next!.text, next!.streaming ?? true);
      due = now;
    } else {
      const wait = reveal.tick(now);
      due = wait === null ? null : now + wait;
      note();
    }
  }
  return { reveal, changes, end: now };
}

const PROSE = 'The quick brown fox jumps over the lazy dog while the rest of the sentence keeps arriving word by word. '.repeat(5);

test('what arrives shows in even steps of about a step each, spaced evenly, in order', () => {
  const { changes, reveal } = play([{ at: 0, text: PROSE }], 6000);
  assert.equal(reveal.shown, PROSE);
  const jumps = changes.map((c, i) => c.length - (changes[i - 1]?.length ?? 0));
  assert.ok(changes.length > 10, 'many steps, not one jump');
  assert.ok(Math.max(...jumps) <= PACE.stepChars + 24, `no step much beyond a step: ${Math.max(...jumps)}`);
  const mean = jumps.reduce((a, b) => a + b, 0) / jumps.length;
  assert.ok(mean >= PACE.stepChars / 2 && mean <= PACE.stepChars * 2, `about ${PACE.stepChars} a step: ${mean}`);
  for (let i = 1; i < changes.length; i++) {
    assert.ok(changes[i].at - changes[i - 1].at >= PACE.minStepMs, 'steps are at least minStepMs apart');
    assert.ok(changes[i].text.startsWith(changes[i - 1].text), 'each step extends the last: nothing shown changes');
  }
});

test('bursts of deltas are steadied into the same even flow', () => {
  // a burst of 200 characters, a pause, another burst, then a long one: the flow never jumps
  const arrivals: Arrival[] = [
    { at: 0, text: PROSE.slice(0, 200) },
    { at: 900, text: PROSE.slice(0, 400) },
    { at: 1000, text: PROSE },
  ];
  const { changes } = play(arrivals, 8000);
  const jumps = changes.map((c, i) => c.length - (changes[i - 1]?.length ?? 0));
  assert.ok(Math.max(...jumps) <= PACE.stepChars * 4, `bursts do not jump: ${Math.max(...jumps)}`);
  assert.equal(changes.at(-1)!.text, PROSE);
});

test('the text shown never changes form: a step never ends inside an open construct, and every state extends the last', () => {
  const text = 'Use **bold words here** and `inline code` or [a link](https://example.com/page) plus *emphasis in stars* to end. '.repeat(
    4,
  );
  const { changes } = play([{ at: 0, text }], 8000);
  assert.ok(changes.length > 5);
  for (const [i, change] of changes.entries()) {
    if (i && change.length < text.length) {
      assert.equal((change.text.match(/\*\*/g) ?? []).length % 2, 0, `bold closed in: ${change.text.slice(-30)}`);
      assert.equal((change.text.match(/`/g) ?? []).length % 2, 0, 'code closed');
      const link = change.text.lastIndexOf('[');
      assert.ok(link < 0 || change.text.indexOf(')', link) > link, 'a link is whole or not there');
    }
    if (i) assert.ok(change.text.startsWith(changes[i - 1].text));
  }
  assert.equal(changes.at(-1)!.text, text);
});

test('a text that was there when the reveal began shows whole; only what arrives after is paced', () => {
  const { reveal, changes } = play([{ at: 100, text: `${PROSE.slice(0, 50)}${PROSE.slice(50, 300)}` }], 4000, PROSE.slice(0, 50));
  assert.equal(changes[0].length > 50, true);
  assert.ok(changes[0].at >= 100);
  assert.equal(reveal.view(PROSE.slice(0, 50)), PROSE.slice(0, 50));
  assert.equal(new Reveal('x', 'already here', () => 0).shown, 'already here');
});

test('a reply that finished drains within finishMs, in quick steps of its own', () => {
  const { changes, end } = play([{ at: 0, text: PROSE, streaming: false }], 6000);
  assert.equal(changes.at(-1)!.text, PROSE);
  assert.ok(end <= PACE.finishMs + 150, `drained by ${end}`);
  assert.ok(changes.length > 5, 'still in steps, not one jump');
  // finish() on its own does the same for a reply that was streaming
  let now = 0;
  const reveal = new Reveal('x', '', () => now);
  reveal.push(PROSE, true);
  reveal.finish();
  const started = now;
  for (let wait: number | null = 0; wait !== null; wait = reveal.tick(now)) now += wait;
  assert.equal(reveal.shown, PROSE);
  assert.ok(now - started <= PACE.finishMs + 150);
});

test('a reply that pauses shows the word it held back once it has been quiet for quietMs', () => {
  const text = 'A sentence whose last wor';
  const { changes, reveal } = play([{ at: 0, text }], PACE.quietMs + 500);
  const held = changes.find((c) => c.length < text.length);
  assert.ok(held, 'the unfinished word waits');
  assert.equal(held!.text.endsWith(' '), true);
  assert.equal(reveal.shown, text);
  const last = changes.at(-1)!;
  assert.ok(last.at >= PACE.quietMs, `shown at ${last.at}, after the pause`);
  // the held-back word shows after a pause waits one step, as the first text after any pause does
  assert.ok(last.at <= PACE.quietMs + PACE.maxStepMs + 5, `and then: ${last.at}`);
});

test('a correction cuts what shows back to the shorter reply and the flow goes on from there', () => {
  let now = 0;
  const reveal = new Reveal('x', '', () => now);
  reveal.push(PROSE, false);
  for (let wait: number | null = 0; wait !== null; wait = reveal.tick(now)) now += wait;
  assert.equal(reveal.length, PROSE.length);
  reveal.push('The quick brown', true);
  assert.equal(reveal.length, 'The quick brown'.length);
  assert.equal(reveal.shown, 'The quick brown');
  assert.equal(reveal.view(PROSE), 'The quick brown', 'a longer text than the pacer has shown is cut at what it shows');
  const grown = 'The quick brown fox jumps over the lazy dog today and tomorrow too';
  reveal.push(grown, true);
  const lengths = [reveal.length];
  for (let wait: number | null = 0; wait !== null; wait = reveal.tick(now)) {
    now += wait;
    lengths.push(reveal.length);
  }
  assert.equal(reveal.shown, grown, 'the flow went on, and the held-back last word showed once the reply was quiet');
  assert.deepEqual(
    lengths,
    [...lengths].sort((a, b) => a - b),
  );
});

test('flush shows everything that arrived, tick has nothing left to do, and a view of a shorter text is that text', () => {
  let now = 0;
  const reveal = new Reveal('x', '', () => now);
  reveal.push(PROSE, true);
  assert.equal(reveal.shown, '');
  assert.equal(reveal.flush(), PROSE.length);
  assert.equal(reveal.shown, PROSE);
  assert.equal(reveal.tick(now), null);
  assert.equal(reveal.view('short'), 'short');
  assert.equal(reveal.view(`${PROSE}more`), PROSE, 'what the pacer has not shown yet is cut off');
});
