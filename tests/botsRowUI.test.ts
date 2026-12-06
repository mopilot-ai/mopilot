// The sidebar's one Bots row (src/components/bots/BotsRow.tsx): hidden while off, unloaded or failed; shown before the first bot; the sum of every bot's Needs-you count; opens the Bots page and is marked while it is open.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render, click } from './support/shell-chrome-kit.ts';

let enabled = true;
let snapshot: any = { state: null, loading: false };
let route: any = { name: 'home' };
const navigations: any[] = [];
mock.module('../src/store/core.ts', { namedExports: { useStore: (sel: (s: any) => unknown) => sel({ route }) } });
mock.module('../src/store/panes.ts', { namedExports: { navigate: (r: any) => navigations.push(r) } });
mock.module('../src/components/bots/useMolly.ts', {
  namedExports: { useMollyEnabled: () => enabled, useMollyState: () => snapshot },
});

const { BotsRow } = await import('../src/components/bots/BotsRow.tsx');

const bot = (id: string, needs: number) => ({ id, name: id, paused: false, counts: { needs_you: needs }, chats: [] });

test('nothing draws while off, unloaded or failed', async () => {
  enabled = false;
  snapshot = { state: { ok: true, bots: [] }, loading: false };
  const view = await render(h(BotsRow));
  assert.equal(view.host.textContent, '');
  enabled = true;
  snapshot = { state: null, loading: true };
  await view.rerender(h(BotsRow));
  assert.equal(view.host.textContent, '');
  snapshot = { state: { ok: false, error: { code: 'off', message: 'x' } }, loading: false };
  await view.rerender(h(BotsRow));
  assert.equal(view.host.textContent, '');
  await view.unmount();
});

test('before the first bot the row is there, with no count, and opens the Bots page', async () => {
  enabled = true;
  route = { name: 'home' };
  navigations.length = 0;
  snapshot = { state: { ok: true, bots: [] }, loading: false };
  const view = await render(h(BotsRow));
  const row = view.host.querySelector('button')!;
  assert.equal(row.querySelector('.side-row-label')!.textContent, 'Bots');
  assert.equal(row.querySelector('.sr-only'), null);
  assert.equal(row.getAttribute('aria-current'), null);
  assert.doesNotMatch(row.className, /selected/);
  await click(row);
  assert.deepEqual(navigations, [{ name: 'bots' }]);
  await view.unmount();
});

test("the count is every bot's Needs-you, said in words too; the row is marked on the Bots page", async () => {
  enabled = true;
  route = { name: 'bots', botId: 'b' };
  snapshot = { state: { ok: true, bots: [bot('a', 2), bot('b', 0), bot('c', 3)] }, loading: false };
  const view = await render(h(BotsRow));
  const row = view.host.querySelector('button')!;
  assert.equal(row.querySelector('span[aria-hidden="true"]')!.textContent, '5');
  assert.equal(row.querySelector('.sr-only')!.textContent, ', 5 need you');
  assert.equal(row.getAttribute('aria-current'), 'page');
  assert.match(row.className, /selected/);
  await view.unmount();
  route = { name: 'home' };
});
