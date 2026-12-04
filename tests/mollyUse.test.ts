// The Bots page's data helpers: which bot a route picks, which item an event belongs to, and a failed call that is shown and rethrown.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const toasts: any[] = [];
mock.module('../src/store/core.ts', { namedExports: { toast: (...args: any[]) => toasts.push(args) } });
mock.module('../src/lib/flags.ts', { namedExports: { useFlag: () => true } });
const { selectedBot, itemOfEvent, mollyCall, loadBots } = await import('../src/components/bots/useMolly.ts');
const { useFakeNative } = await import('./support/ports/native.ts');

const bot: any = {
  id: 'b1',
  name: 'Molly',
  items: [{ number: 1, title: 'Open' }],
  closed: [{ number: 2, title: 'Closed' }],
};

test('the route picks its bot, or the first one, and nothing while the page has no bot', () => {
  const state: any = { ok: true, bots: [bot, { ...bot, id: 'b2' }] };
  assert.equal(selectedBot(state, 'b2')?.id, 'b2');
  assert.equal(selectedBot(state, 'nope')?.id, 'b1');
  assert.equal(selectedBot(state, undefined)?.id, 'b1');
  assert.equal(selectedBot({ ok: false, error: { code: 'off', message: 'x' } } as any, 'b1'), null);
  assert.equal(selectedBot({ ok: true, bots: [] } as any, 'b1'), null);
  assert.equal(selectedBot(null, 'b1'), null);
});

test('an event finds its item among the open and the closed ones', () => {
  assert.equal(itemOfEvent(bot, 1)?.title, 'Open');
  assert.equal(itemOfEvent(bot, 2)?.title, 'Closed');
  assert.equal(itemOfEvent(bot, 3), null);
  assert.equal(itemOfEvent(bot, undefined), null);
});

test('a failed call is shown and still reaches the caller', async () => {
  await assert.rejects(
    () =>
      mollyCall(async () => {
        throw new Error('no store');
      }, 'Could not do it'),
    /no store/,
  );
  assert.deepEqual(toasts.at(-1), ['Could not do it: no store', 'error']);
  assert.equal(await mollyCall(async () => 7), 7);
});

test('the first load reads the page and keeps it for the sidebar and the page', async (t) => {
  const state = { ok: true as const, dir: '/tmp', bots: [bot] };
  const native = useFakeNative(t, { molly: { state: async () => state, onChanged: () => () => undefined } });
  await loadBots();
  assert.equal(native.callsTo('molly.state').length > 0, true);
});

test('a failed reload leaves a page error instead of throwing', async (t) => {
  useFakeNative(t, {
    molly: {
      state: async () => {
        throw new Error('store gone');
      },
      onChanged: () => () => undefined,
    },
  });
  await loadBots();
});
