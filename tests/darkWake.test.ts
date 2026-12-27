// Whether the Mac is in a dark wake, read from what macOS says it can do now (electron/platform/darkWake.cjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { inDarkWake } = createRequire(import.meta.url)('../electron/platform/darkWake.cjs');

/** A `pmset` that answers with `out`, or fails. */
const pmset = (out: string | Error) => {
  const asked: unknown[] = [];
  const run = (file: string, args: string[], _opts: unknown, done: (error: unknown, out: string) => void) => {
    asked.push([file, ...args]);
    if (typeof out === 'string') done(null, out);
    else done(out, '');
  };
  return { asked, run };
};

test('a wake without Graphics is a dark one; with it the Mac is awake, whether or not anyone is there', async () => {
  const awake = pmset('Current System Capabilities are: CPU Graphics Audio Network \nCurrent Power State: 4\n');
  assert.equal(await inDarkWake({ platform: 'darwin', run: awake.run }), false);
  assert.deepEqual(awake.asked, [['/usr/bin/pmset', '-g', 'systemstate']]);
  assert.equal(await inDarkWake({ platform: 'darwin', run: pmset('Current System Capabilities are: CPU Network Disk\n').run }), true);
});

test('where it cannot be told the answer is null: another system, a failure, words that are not known', async () => {
  const never = pmset('');
  assert.equal(await inDarkWake({ platform: 'linux', run: never.run }), null);
  assert.deepEqual(never.asked, []);
  assert.equal(await inDarkWake({ platform: 'darwin', run: pmset(new Error('no such file')).run }), null);
  assert.equal(await inDarkWake({ platform: 'darwin', run: pmset('Usage: pmset <options>').run }), null);
  // the words are those of the macOS this runs on
  assert.equal(typeof (await inDarkWake()), process.platform === 'darwin' ? 'boolean' : 'object');
});
