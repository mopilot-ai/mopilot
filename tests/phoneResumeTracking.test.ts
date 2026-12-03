// The phone's automatic connects in flight (mobile/src/resumeTracking.ts): the flag ends with the last one, never with an older one that finishes first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const path = '../mobile/src/resumeTracking';
const { trackResuming } = await import(path);

const later = () => {
  let done: () => void = () => {};
  let fail: (e: Error) => void = () => {};
  const promise = new Promise<void>((res, rej) => ((done = res), (fail = rej)));
  return { promise, done, fail };
};

test('a stale resume finishing does not clear the flag of a newer one still in flight', async () => {
  const flags: boolean[] = [];
  const gates = [later(), later()];
  const resume = trackResuming(
    (r: boolean) => flags.push(r),
    (owner: number) => gates[owner].promise,
  );
  const first = resume(0);
  const second = resume(1);
  gates[0].done();
  await first;
  assert.equal(flags.at(-1), true, 'the newer connect is still on its way');
  gates[1].done();
  await second;
  assert.equal(flags.at(-1), false, 'the last one ends it');
});

test('a resume that fails ends the flag too', async () => {
  const flags: boolean[] = [];
  const gate = later();
  const resume = trackResuming(
    (r: boolean) => flags.push(r),
    () => gate.promise,
  );
  const run = resume(0);
  gate.fail(new Error('vault'));
  await assert.rejects(run);
  assert.deepEqual(flags, [true, false]);
});

test('a step before the connect is counted with it: its failure ends the flag and nothing connects', async () => {
  const flags: boolean[] = [];
  const connects: number[] = [];
  const gate = later();
  const resume = trackResuming(
    (r: boolean) => flags.push(r),
    async (owner: number, first?: () => Promise<unknown>) => {
      if (first) await first();
      connects.push(owner);
    },
  );
  const run = resume(0, () => gate.promise);
  assert.deepEqual(flags, [true]);
  gate.fail(new Error('listener'));
  await assert.rejects(run);
  assert.deepEqual([flags, connects], [[true, false], []]);
});
