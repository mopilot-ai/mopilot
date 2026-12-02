// Which machines' groups a window shows, told to main (src/lib/hostNativeSessions.ts useNativeShown, #5576 Phase 4): a change of the shown groups sends the new set at once, with no empty set between (main would stop and start every watch), and none only when the view goes or the flag turns off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { h, native, render, settle } from './support/thread-view/fixture.ts';

const { useNativeShown } = await import('../src/lib/hostNativeSessions.ts');

function Shown({ ids, open }: { ids: string[]; open: boolean }) {
  useNativeShown(ids, open);
  return null;
}

test('expanding a second group sends both at once, never none between; none goes only when the view goes', async () => {
  let flag = true;
  let flagChanged = () => {};
  (native as any).flags = {
    isEnabled: (k: string) => flag && k === 'hosts.nativeSessions',
    onChanged: (cb: () => void) => ((flagChanged = cb), () => undefined),
  };
  (native as any).host = new Proxy({ access: async () => true } as Record<string, unknown>, {
    get: (target, k: string) => target[k] ?? (k.startsWith('on') ? () => () => undefined : async () => null),
  });
  const sent: string[][] = [];
  (native as any).hostNative = {
    shown: async (ids: string[]) => void sent.push(ids),
    list: async () => [],
    onChanged: () => () => undefined,
  };
  const tick = () => settle(() => new Promise((r) => setTimeout(r, 0)));

  const v = await render(h(Shown, { ids: ['a'], open: true }));
  await tick();
  assert.deepEqual(sent.at(-1), ['a']);
  sent.length = 0;
  await v.rerender(h(Shown, { ids: ['b', 'a'], open: true }));
  await tick();
  assert.deepEqual(sent, [['a', 'b']], "B's group opened: A's watch is not stopped in between");
  await v.rerender(h(Shown, { ids: ['b', 'a'], open: false }));
  await tick();
  assert.deepEqual(sent.at(-1), [], 'the sidebar folded: none');
  await v.rerender(h(Shown, { ids: ['a'], open: true }));
  await tick();
  sent.length = 0;
  flag = false;
  await settle(async () => flagChanged());
  await tick();
  assert.deepEqual(sent, [[]], 'the flag off: none, once');
  flag = true;
  await settle(async () => flagChanged());
  await tick();
  sent.length = 0;
  await v.unmount();
  assert.deepEqual(sent, [[]], 'the view gone: none');
});
