// The Bots view reloads when the molly flag turns on or off while the app runs: main answered "off" at startup and never
// says when the flag changes, so without this the sidebar stayed empty until a restart.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { useFakeNative } from './support/ports/native.ts';

mock.module('../src/lib/flags.ts', { namedExports: { useFlag: () => true } });
mock.module('../src/store/core.ts', { namedExports: { toast: () => undefined } });

test('the molly flag turning on reloads the bots; another flag changing does not', async (t) => {
  let reads = 0;
  let molly = false;
  let flagsChanged: () => void = () => {};
  useFakeNative(t, {
    molly: {
      state: async () => (
        reads++, molly ? { ok: true, dir: '/', bots: [] } : { ok: false, error: { code: 'off', message: 'Bots are off.' } }
      ),
      onChanged: () => () => undefined,
    },
    flags: {
      isEnabled: (key: string) => key === 'molly' && molly,
      onChanged: (cb: () => void) => ((flagsChanged = cb), () => undefined),
    },
  });
  const { loadBots } = await import('../src/components/bots/useMolly.ts');
  await loadBots();
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const atStart = reads;
  // a snapshot where molly stays off (another flag moved) reads nothing
  flagsChanged();
  await settle();
  assert.equal(reads, atStart);
  // the flag turns on: the view is read again
  molly = true;
  flagsChanged();
  await settle();
  assert.equal(reads, atStart + 1);
  // still on: nothing more
  flagsChanged();
  await settle();
  assert.equal(reads, atStart + 1);
  // and off again: read once more, so the sidebar empties
  molly = false;
  flagsChanged();
  await settle();
  assert.equal(reads, atStart + 2);
});
