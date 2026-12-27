// The sidebar's one Bots row (src/components/bots/BotsRow.tsx): hidden while off; there while the bots are read and before the first bot; the sum of every bot's Needs-you count; opens the Bots page and is marked while it is open.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render, click } from './support/shell-chrome-kit.ts';
import { stubWords } from './support/botLeaves.ts';

let enabled = true;
let snapshot: any = { state: null, loading: false };
let route: any = { name: 'home' };
const navigations: any[] = [];
stubWords(mock);
mock.module('../src/store/core.ts', { namedExports: { useStore: (sel: (s: any) => unknown) => sel({ route }) } });
mock.module('../src/store/panes.ts', { namedExports: { navigate: (r: any) => navigations.push(r) } });
mock.module('../src/components/bots/useMolly.ts', {
  namedExports: { useMollyEnabled: () => enabled, useMollyState: () => snapshot },
});

const { BotsRow } = await import('../src/components/bots/BotsRow.tsx');

const bot = (id: string, needs: number) => ({ id, name: id, paused: false, counts: { needs_you: needs }, chats: [] });

test('nothing draws while off, or in a window whose bridge has no bots', async () => {
  enabled = false;
  snapshot = { state: { ok: true, bots: [] }, loading: false };
  const view = await render(h(BotsRow));
  assert.equal(view.host.textContent, '');
  // on, but nothing was read and nothing is being read
  enabled = true;
  snapshot = { state: null, loading: false };
  await view.rerender(h(BotsRow));
  assert.equal(view.host.textContent, '');
  snapshot = { state: { ok: false, error: { code: 'off', message: 'x' } }, loading: false };
  await view.rerender(h(BotsRow));
  assert.equal(view.host.textContent, '');
  await view.unmount();
});

test('the row is there while the bots are first read, and only its count comes with them', async () => {
  enabled = true;
  route = { name: 'home' };
  navigations.length = 0;
  snapshot = { state: null, loading: true };
  const view = await render(h(BotsRow));
  const row = view.host.querySelector('button')!;
  assert.equal(row.textContent, 'Bots', 'a row that came later would move the rows under it from a press');
  // a press meanwhile opens the page, which shows its own loading
  await click(row);
  assert.deepEqual(navigations, [{ name: 'bots' }]);
  snapshot = { state: { ok: true, bots: [bot('a', 2)] }, loading: false };
  await view.rerender(h(BotsRow));
  assert.equal(view.host.querySelector('button'), row, 'the same row');
  assert.equal(row.querySelector('.sr-only')!.textContent, ', 2 need you');
  await view.unmount();
});

test('bots that could not open keep their row, which leads to the page that recovers them', async () => {
  enabled = true;
  route = { name: 'home' };
  navigations.length = 0;
  snapshot = { state: { ok: false, error: { code: 'damaged', message: 'x' } }, loading: false };
  const view = await render(h(BotsRow));
  await click(view.host.querySelector('button')!);
  assert.deepEqual(navigations, [{ name: 'bots' }]);
  assert.equal(view.host.querySelector('.sr-only'), null);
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
