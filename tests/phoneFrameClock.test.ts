// The shared frame clock ticks once a frame while words fade and stops by itself (#6332): a streamed reply redraws only the fading words, and no loop runs while nobody listens or after the last word is opaque.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const clockPath = '../mobile/src/presentation/frameClock';
const { createFrameClock } = await import(clockPath);

function rig() {
  let time = 1000;
  let next: (() => void) | null = null;
  let cancelled = 0;
  const clock = createFrameClock({
    now: () => time,
    raf: (cb: () => void) => ((next = cb), 1),
    caf: () => ((next = null), (cancelled += 1)),
  });
  const frame = (advance = 16) => {
    time += advance;
    const cb = next;
    next = null;
    cb?.();
  };
  return { clock, frame, scheduled: () => next !== null, cancelled: () => cancelled, at: (t: number) => (time = t) };
}

test('A: no frame is scheduled while nobody listens or no fade is due', () => {
  const r = rig();
  assert.equal(r.scheduled(), false);
  r.clock.until(1500);
  assert.equal(r.scheduled(), false, 'a fade is due but nobody listens');
  const stop = r.clock.subscribe(() => undefined);
  assert.equal(r.scheduled(), true, 'a listener with a fade due starts the loop');
  stop();
  assert.equal(r.scheduled(), false, 'the last listener leaving cancels the frame');
  assert.equal(r.cancelled(), 1);
  r.at(2000);
  const late = r.clock.subscribe(() => undefined);
  assert.equal(r.scheduled(), false, 'cancelled, and a fade that is over starts nothing');
  late();
});

test('A: a listener is told once a frame until the fade ends, the snapshot counts the frames, and the loop then stops', () => {
  const r = rig();
  let told = 0;
  r.clock.until(1040);
  const stop = r.clock.subscribe(() => (told += 1));
  assert.equal(r.clock.frame(), 0);
  r.frame();
  r.frame();
  assert.equal(told, 2);
  assert.equal(r.clock.frame(), 2);
  r.frame();
  assert.equal(told, 3);
  assert.equal(r.scheduled(), false, 'past the end of the fade no frame is asked for');
  assert.equal(r.clock.frame(), 3, 'the snapshot does not move on its own when idle');
  stop();
  assert.equal(r.cancelled(), 0, 'nothing to cancel once the loop stopped itself');
});

test('A: a later fade restarts an idle loop and extends a running one; a listener that leaves is not told', () => {
  const r = rig();
  const told: string[] = [];
  r.clock.until(1020);
  const a = r.clock.subscribe(() => told.push('a'));
  const b = r.clock.subscribe(() => told.push('b'));
  r.frame(30);
  assert.deepEqual(told, ['a', 'b']);
  assert.equal(r.scheduled(), false, 'ended');
  r.at(2000);
  r.clock.until(2100);
  assert.equal(r.scheduled(), true, 'restarted by a new fade');
  r.clock.until(2200);
  b();
  r.frame(50);
  assert.deepEqual(told, ['a', 'b', 'a']);
  assert.equal(r.scheduled(), true, 'the later end keeps it running');
  a();
});

test('A: a clock that stands still does not loop for ever', () => {
  const r = rig();
  r.clock.until(1100);
  const stop = r.clock.subscribe(() => undefined);
  let frames = 0;
  while (r.scheduled() && frames < 1000) {
    r.frame(0);
    frames += 1;
  }
  assert.ok(frames < 100, `stopped after ${frames} frames with the time standing still`);
  stop();
});
