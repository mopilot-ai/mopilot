// The Bots page reloads when the peer message journal changes: a request one bot holds for another lives there.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { useFakeNative } from './support/ports/native.ts';

mock.module('../src/lib/flags.ts', { namedExports: { useFlag: () => true } });
mock.module('../src/store/core.ts', { namedExports: { toast: () => undefined } });

test('a peer message change reloads the bots', async (t) => {
  let reads = 0;
  let changed: () => void = () => {};
  useFakeNative(t, {
    molly: { state: async () => (reads++, { ok: true, dir: '/', bots: [] }), onChanged: () => () => undefined },
    peer: { onChanged: (cb: () => void) => ((changed = cb), () => undefined) },
  });
  const { loadBots } = await import('../src/components/bots/useMolly.ts');
  await loadBots();
  const before = reads;
  changed();
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(reads > before);
});
