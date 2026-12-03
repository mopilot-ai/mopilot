// The sidebar Bots section: hidden while off, empty or unloaded, then its rows, pause mark, Needs-you badge and nested chats.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render, click, byText } from './support/shell-chrome-kit.ts';

let enabled = true;
let snapshot: any = { state: null, loading: false };
let route: any = { name: 'home' };
const navigations: any[] = [];
mock.module('../src/lib/flags.ts', { namedExports: { useFlag: () => enabled } });
mock.module('../src/store/core.ts', { namedExports: { useStore: (sel: (s: any) => unknown) => sel({ route }) } });
mock.module('../src/store/panes.ts', { namedExports: { navigate: (r: any) => navigations.push(r) } });
mock.module('../src/components/bots/useMolly.ts', {
  namedExports: { useMollyEnabled: () => enabled, useMollyState: () => snapshot },
});

const { BotsSection } = await import('../src/components/bots/BotsSection.tsx');

const bot = (patch: any = {}) => ({ id: 'b1', name: 'Molly', paused: false, counts: { needs_you: 0 }, chats: [], ...patch });

test('nothing draws while off, unloaded, empty or failed', async () => {
  const off = await render(h(BotsSection));
  enabled = false;
  await off.rerender(h(BotsSection));
  assert.equal(off.host.textContent, '');
  enabled = true;
  snapshot = { state: null, loading: true };
  await off.rerender(h(BotsSection));
  assert.equal(off.host.textContent, '');
  snapshot = { state: { ok: false, error: { code: 'off', message: 'x' } }, loading: false };
  await off.rerender(h(BotsSection));
  assert.equal(off.host.textContent, '');
  snapshot = { state: { ok: true, bots: [] }, loading: false };
  await off.rerender(h(BotsSection));
  assert.equal(off.host.textContent, '');
  await off.unmount();
});

test('a paused bot with work, selected, lists its home and worker and opens them', async () => {
  enabled = true;
  route = { name: 'bots', botId: 'b1', tab: 'memory' };
  snapshot = {
    state: {
      ok: true,
      bots: [
        bot({
          paused: true,
          counts: { needs_you: 2 },
          chats: [
            { chatId: 'c1', role: 'home', item: null, at: 1, kind: 'codex' },
            { chatId: 'c2', role: 'side', item: null, at: 2, kind: 'codex' },
            { chatId: 'w1', role: 'worker', item: 4, at: 3, kind: 'codex' },
          ],
        }),
        bot({ id: 'b2', name: 'Scout' }),
      ],
    },
    loading: false,
  };
  const view = await render(h(BotsSection));
  assert.match(view.host.textContent ?? '', /paused/);
  assert.match(view.host.textContent ?? '', /Home Chat/);
  assert.match(view.host.textContent ?? '', /Worker #4/);
  assert.doesNotMatch(view.host.textContent ?? '', /Side chat/);
  await click(byText(view.host, 'Molly'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'memory' });
  await click(byText(view.host, 'Home Chat'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'c1' });
  await click(byText(view.host, 'Scout'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b2', tab: 'home' });
  await view.unmount();
  route = { name: 'home' };
});

test('with no bot in the route the first bot is selected, and off the page the row is not', async () => {
  enabled = true;
  snapshot = { state: { ok: true, bots: [bot({ chats: [] })] }, loading: false };
  route = { name: 'bots' };
  const selected = await render(h(BotsSection));
  await click(byText(selected.host, 'Molly'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'home' });
  await selected.unmount();
  route = { name: 'home' };
  const elsewhere = await render(h(BotsSection));
  await click(byText(elsewhere.host, 'Molly'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'home' });
  await elsewhere.unmount();
});
