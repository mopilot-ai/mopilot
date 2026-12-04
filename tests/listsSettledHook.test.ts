// A component that asks whether the launch's lists are settled (the new chat's next step does) is drawn again when the last one answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { stubStore } from './support/stubs.ts';

stubStore({});
const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const { expectLists, settleList, useListsSettled } = await import('../src/store/sidebarSnapshot.ts');

test('the answer of the last list the window waits for redraws what asked', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const Probe = () => String(useListsSettled());
  expectLists(['claude']);
  await act(async () => root.render(createElement(Probe)));
  assert.equal(host.textContent, 'false');
  await act(async () => settleList('claude'));
  assert.equal(host.textContent, 'true');
  await act(async () => root.unmount());
});
