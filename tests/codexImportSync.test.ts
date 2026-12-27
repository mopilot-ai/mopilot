// Settings → Import's "Content to sync" row: no button until something was imported (a disabled one could never be pressed),
// then Stop syncing, which drops the sources.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { fakeStore, settingsExports, render, click, maybeText } from './support/pages-kit.ts';
import { stubStore } from './support/stubs.ts';

const { createElement: h } = await import('react');
const store = fakeStore<any>({ prefs: {} });
const patches: unknown[] = [];
stubStore({
  useStore: store.useStore,
  toast: () => {},
  setPrefs: (p: any) => {
    patches.push(p);
    store.useStore.setState((s: any) => ({ prefs: { ...s.prefs, ...p } }));
  },
});
mock.module('../src/store/projects.ts', { namedExports: { currentCwdForNewChat: () => '/w' } });
mock.module('../src/harness/adapters/codex.ts', { namedExports: { codexRequest: async () => ({ items: [] }) } });
mock.module('../src/components/pages/Settings.tsx', { namedExports: settingsExports });

const { ImportSection } = await import('../src/components/harness/codex/settingsImport.tsx');

test('Content to sync has a button only once there is something to stop', async () => {
  const view = await render(h(ImportSection));
  assert.ok(maybeText(view.host, 'Available after your first import', 'div'));
  assert.equal(maybeText(view.host, 'Customize'), null);
  assert.equal(maybeText(view.host, 'Stop syncing'), null);
  await view.unmount();

  store.useStore.setState({ prefs: { importedSources: ['claude'] } });
  const synced = await render(h(ImportSection));
  await click(maybeText(synced.host, 'Stop syncing')!);
  assert.deepEqual(patches, [{ importedSources: [] }]);
  assert.equal(maybeText(synced.host, 'Stop syncing'), null);
  await synced.unmount();
});
