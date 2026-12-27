// Check for updates as the person asks for it: it answers with what it found, and a check that fails is thrown, not swallowed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installNativeStub } from './support/ports/native.ts';

let answer: any;
installNativeStub({ harnessUpdates: { check: async () => answer() } });
const { checkNow } = await import('../src/harness/harnessUpdates.ts');

test('how many updates it found, or why it could not look', async () => {
  for (const [n, said] of [
    [0, 'Every harness is up to date.'],
    [1, '1 update is available.'],
    [2, '2 updates are available.'],
  ] as const) {
    answer = () => ({
      harnesses: Array.from({ length: n }, (_, i) => ({ harness: `h${i}`, updatable: true, installed: '1', latest: '2' })),
      all: null,
      checkedAt: 1,
      checking: false,
    });
    assert.equal(await checkNow(), said);
  }
  const rows = (...harnesses: [string | null, string | null, object?][]) => ({
    harnesses: harnesses.map(([installed, latest, more], i) => ({ harness: `h${i}`, updatable: false, installed, latest, ...more })),
    all: null,
    checkedAt: 1,
    checking: false,
  });
  for (const [state, said] of [
    // newer but not runnable from here still counts; an install ahead of the registry does not
    [rows(['1', '2', { newer: true }]), '1 update is available.'],
    [rows(['2', '1', { newer: false }]), 'Every harness is up to date.'],
    // one that updates itself is not a failed check
    [rows(['1', null, { selfUpdates: true }]), 'Updates itself; nothing to check.'],
    [rows(['1', null, { selfUpdates: true }], ['1', '1']), 'Every harness is up to date.'],
    [rows(['1', null], [null, null]), "Couldn't check for updates."],
    [rows(['1', '1'], ['1', null]), 'No updates found.'],
    [rows(['1', '1']), 'Every harness is up to date.'],
  ] as const) {
    answer = () => state;
    assert.equal(await checkNow(), said);
  }
  answer = () => {
    throw new Error('offline');
  };
  await assert.rejects(checkNow(), /offline/);
});
