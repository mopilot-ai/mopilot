// The sidebar's Computer History row (src/components/sidebar/SidebarHistory.tsx): absent while it is off, opens its settings when pressed.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';

const opened: unknown[] = [];
let status: string | null = null;
mock.module('../src/store/computerHistory.ts', {
  namedExports: { useComputerHistoryStatus: () => status, SHORT_LABEL: { paused: 'Paused' } },
});
mock.module('../src/store/panes.ts', { namedExports: { navigate: (route: unknown) => opened.push(route) } });
const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');
const { SidebarHistory } = await import('../src/components/sidebar/SidebarHistory.tsx');

test('the row shows the status while history is on, and opens Computer History settings', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(() => root.render(createElement(SidebarHistory)));
  assert.equal(host.innerHTML, '');
  status = 'paused';
  await act(() => root.render(createElement(SidebarHistory)));
  const row = host.querySelector('button')!;
  assert.equal(row.textContent, 'Computer History · Paused');
  await act(() => row.click());
  assert.deepEqual(opened, [{ name: 'settings', section: 'computer-history' }]);
  await act(() => root.unmount());
});
