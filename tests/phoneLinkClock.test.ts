// The link's clock (mobile/src/linkClock.ts): sleep counts, a wall clock set back does not move it, and it never runs backwards.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLinkClock } from '../mobile/src/linkClock.ts';

function clocks(steadyRunsAsleep: boolean) {
  let steady = 500;
  let wall = 1_700_000_000_000;
  const now = createLinkClock(
    () => steady,
    () => wall,
  );
  return {
    now,
    pass(ms: number) {
      steady += ms;
      wall += ms;
    },
    sleep(ms: number) {
      if (steadyRunsAsleep) steady += ms;
      wall += ms;
    },
    setWall(by: number) {
      wall += by;
    },
  };
}

test('time asleep counts, whether or not the steady clock runs through it', () => {
  for (const runs of [true, false]) {
    const c = clocks(runs);
    const start = c.now();
    c.pass(1000);
    c.sleep(600_000);
    assert.equal(c.now() - start, 601_000);
    c.pass(250);
    assert.equal(c.now() - start, 601_250);
  }
});

test('a wall clock set back an hour changes nothing: the next second is one second later', () => {
  const c = clocks(true);
  const start = c.now();
  c.setWall(-3_600_000);
  assert.equal(c.now(), start);
  c.pass(1000);
  assert.equal(c.now() - start, 1000);
  // and a sleep after that still counts as far as the wall clock can tell it
  c.setWall(3_600_000);
  assert.equal(c.now() - start, 1000);
});

test('a wall clock set ahead looks like a sleep, once', () => {
  const c = clocks(true);
  const start = c.now();
  c.setWall(120_000);
  assert.equal(c.now() - start, 120_000);
  c.pass(1000);
  assert.equal(c.now() - start, 121_000);
});
