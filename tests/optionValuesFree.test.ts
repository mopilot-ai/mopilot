// A model option's value rows (src/components/harnessPicker/BasicRows.tsx): the Free tag and the window come from the harness's own
// model data when it has some, so a model named "Free" that its data says is paid is not tagged, and one it says is free is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { fakeStore, render, until } from './support/pages-kit.ts';
import { mockSource } from './support/stubs.ts';
import { useFakeNative } from './support/ports/native.ts';

const store = fakeStore<any>({ basicHarnesses: [{ id: 'opencode', providerConnect: true }, { id: 'kimi' }], prefs: {} });
mockSource('src/store/core.ts', { useStore: store.useStore });
mockSource('src/session/harness/acp.ts', {
  basicLabel: (id: string) => id,
  useFreshBasics: () => {},
  optionValues: (o: any) => o.values,
});
mockSource('src/components/harness/UpdateAvailable.tsx', { UpdateAvailable: () => null });
mockSource('src/components/harnessPicker/badges.tsx', { BasicHarnessIcon: () => null });
mockSource('src/session/harness/autoRoute.ts', { AUTO_MODEL_ID: 'auto' });
const { OptionValues } = await import('../src/components/harnessPicker/BasicRows.tsx');

const option = (category: string) =>
  ({
    id: 'model',
    category,
    currentValue: 'opencode/paid',
    values: [
      { value: 'opencode/big-pickle', name: 'OpenCode/Big Pickle' },
      { value: 'opencode/paid', name: 'OpenCode/Paid Free' },
      { value: 'x/plain', name: 'Plain' },
    ],
  }) as any;

test('model rows take Free and the window from the harness’s data; another harness’s and other options’ rows read as named', async (t) => {
  useFakeNative(t, {
    providers: {
      catalog: async () => [
        { id: 'opencode/big-pickle', free: true, context: 200000 },
        { id: 'opencode/paid', free: false, context: 1048576 },
      ],
    },
  });
  const v = await render(h(OptionValues, { o: option('model'), harness: 'OpenCode', harnessId: 'opencode', onPick: () => {} }));
  await until('the windows', () => v.host.querySelectorAll('.model-window').length === 2);
  assert.deepEqual(
    [...v.host.querySelectorAll('.menu-title')].map((e) => [e.textContent, !!e.querySelector('.model-free')]),
    [
      ['Big PickleFree 200K context', true],
      ['Paid 1M context', false],
      ['Plain', false],
    ],
  );
  await v.unmount();
  // no harness id, or a harness with no server of its own: the names say it
  const named = await render(h(OptionValues, { o: option('model'), harness: 'OpenCode', onPick: () => {} }));
  assert.deepEqual(
    [...named.host.querySelectorAll('.menu-title')].map((e) => !!e.querySelector('.model-free')),
    [false, true, false],
  );
  await named.unmount();
  const other = await render(h(OptionValues, { o: option('effort'), harness: 'OpenCode', harnessId: 'opencode', onPick: () => {} }));
  assert.deepEqual(
    [...other.host.querySelectorAll('.menu-title')].map((e) => e.textContent),
    ['OpenCode/Big Pickle', 'OpenCode/Paid Free', 'Plain'],
  );
  await other.unmount();
});
