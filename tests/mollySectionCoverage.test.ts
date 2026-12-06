// The Bots page's nav column (src/components/bots/BotsNav.tsx): hidden while off, unloaded or failed, a header with New bot before the first bot, then its rows, pause mark, Needs-you badge and nested chats.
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

const { BotsNav } = await import('../src/components/bots/BotsNav.tsx');

const bot = (patch: any = {}) => ({ id: 'b1', name: 'Molly', paused: false, counts: { needs_you: 0 }, chats: [], ...patch });

test('nothing draws while off, unloaded or failed; before the first bot only the header with New bot', async () => {
  const off = await render(h(BotsNav));
  enabled = false;
  await off.rerender(h(BotsNav));
  assert.equal(off.host.textContent, '');
  enabled = true;
  snapshot = { state: null, loading: true };
  await off.rerender(h(BotsNav));
  assert.equal(off.host.textContent, '');
  snapshot = { state: { ok: false, error: { code: 'off', message: 'x' } }, loading: false };
  await off.rerender(h(BotsNav));
  assert.equal(off.host.textContent, '');
  snapshot = { state: { ok: true, bots: [] }, loading: false };
  await off.rerender(h(BotsNav));
  assert.equal(off.host.querySelector('.sidebar-title')!.textContent, 'Bots');
  assert.ok(off.host.querySelector('.sidebar-header-actions [aria-label="New bot"]'));
  assert.equal(off.host.querySelectorAll('.side-row').length, 0);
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
  const view = await render(h(BotsNav));
  assert.match(view.host.textContent ?? '', /paused/);
  // the badge's number is read as words, in the row's own name
  const molly = byText(view.host, 'Molly');
  assert.equal(molly.querySelector('.sr-only')!.textContent, ', 2 need you');
  assert.ok([...molly.querySelectorAll('[aria-hidden="true"]')].some((el) => el.textContent === '2'));
  // the bot row draws an icon in the column the app rows use, not an unread-like dot
  assert.ok(molly.querySelector('.side-row-icon svg'));
  assert.equal(byText(view.host, 'Scout').querySelector('.sr-only'), null);
  assert.match(view.host.textContent ?? '', /Home Chat/);
  assert.match(view.host.textContent ?? '', /Worker #4/);
  assert.doesNotMatch(view.host.textContent ?? '', /Side chat/);
  await click(byText(view.host, 'Molly'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'memory' });
  await click(byText(view.host, 'Home Chat'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chat' });
  await click(byText(view.host, 'Scout'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b2', tab: 'chat' });
  await view.unmount();
  route = { name: 'home' };
});

test('the row of the chat the page shows is the current one, and the bot row on its other tabs', async () => {
  enabled = true;
  const chats = [
    { chatId: 'c1', role: 'home', item: null, at: 1, kind: 'codex' },
    { chatId: 'w1', role: 'worker', item: 4, at: 3, kind: 'codex' },
  ];
  snapshot = { state: { ok: true, bots: [bot({ chats })] }, loading: false };
  const current = (host: HTMLElement) =>
    [...host.querySelectorAll('[aria-current="page"]')].map((el) => [el.textContent, /\bselected\b/.test(el.className)]);
  // the Chat tab (named or not) shows the Home Chat, so its row is current rather than the bot's
  for (const shown of [
    { name: 'bots', botId: 'b1', tab: 'chat' },
    { name: 'bots', botId: 'b1' },
  ]) {
    route = shown;
    const view = await render(h(BotsNav));
    assert.deepEqual(current(view.host), [['Home Chat', true]]);
    await view.unmount();
  }
  // a worker chat open in the Chats tab marks its row
  route = { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'w1' };
  const worker = await render(h(BotsNav));
  assert.deepEqual(current(worker.host), [['Worker #4', true]]);
  // a chat the sidebar does not list (a side chat) leaves the bot's row current
  route = { name: 'bots', botId: 'b1', tab: 'chats', chatId: 's1' };
  await worker.rerender(h(BotsNav));
  assert.deepEqual(current(worker.host), [['Molly', true]]);
  await worker.unmount();
  // another tab marks the bot's row, and its chats still list under it
  route = { name: 'bots', botId: 'b1', tab: 'settings' };
  const settings = await render(h(BotsNav));
  assert.deepEqual(current(settings.host), [['Molly', true]]);
  assert.match(settings.host.textContent ?? '', /Home Chat/);
  await click(byText(settings.host, 'Molly'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'settings' });
  await settings.unmount();
  route = { name: 'home' };
});

test('with no bot in the route the first bot is selected, and off the page the row is not', async () => {
  enabled = true;
  snapshot = { state: { ok: true, bots: [bot({ chats: [] })] }, loading: false };
  route = { name: 'bots' };
  const selected = await render(h(BotsNav));
  await click(byText(selected.host, 'Molly'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chat' });
  await selected.unmount();
  route = { name: 'home' };
  const elsewhere = await render(h(BotsNav));
  await click(byText(elsewhere.host, 'Molly'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chat' });
  await elsewhere.unmount();
  // off the page, the Groups row and the New bot action are not the current page
  snapshot = { state: { ok: true, bots: [bot()], groups: [{ id: 'g1' }] }, loading: false };
  const groups = await render(h(BotsNav));
  const row = byText(groups.host, 'Groups');
  assert.doesNotMatch(row.className, /selected/);
  assert.equal(row.getAttribute('aria-current'), null);
  assert.equal(groups.host.querySelector('[aria-label="New bot"]')!.getAttribute('aria-current'), null);
  await groups.unmount();
});
