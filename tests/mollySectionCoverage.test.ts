// The Bots page's nav column (src/components/bots/BotsNav.tsx): hidden while off, unloaded or failed, a header with New bot before the first bot, then its rows (each opening the bot's Home Chat), pause mark, Needs-you badge, status dot and nested workers.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render, click, byText } from './support/shell-chrome-kit.ts';
import { stubBotLeaves } from './support/botLeaves.ts';

let enabled = true;
let snapshot: any = { state: null, loading: false };
let route: any = { name: 'home' };
const navigations: any[] = [];
stubBotLeaves(mock);
mock.module('../src/lib/flags.ts', { namedExports: { useFlag: () => enabled } });
mock.module('../src/store/core.ts', { namedExports: { useStore: (sel: (s: any) => unknown) => sel({ route }) } });
mock.module('../src/store/panes.ts', { namedExports: { navigate: (r: any) => navigations.push(r) } });
mock.module('../src/components/bots/useMolly.ts', {
  namedExports: { useMollyEnabled: () => enabled, useMollyState: () => snapshot },
});

const { BotsNav } = await import('../src/components/bots/BotsNav.tsx');

const bot = (patch: any = {}) => ({
  id: 'b1',
  name: 'Molly',
  paused: false,
  counts: { needs_you: 0, working: 0 },
  chats: [],
  items: [],
  closed: [],
  runs: [],
  ...patch,
});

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

test('a paused bot with work, selected, nests its worker and opens it', async () => {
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
  // the bot row draws an icon in the column the app rows use, and the sidebar's waiting dot at its end
  assert.ok(molly.querySelector('.side-row-icon svg'));
  assert.ok(molly.querySelector('.row-dot.waiting'), 'a bot that needs you carries the waiting dot');
  assert.equal(byText(view.host, 'Scout').querySelector('.sr-only'), null);
  // the bot's row is its Home Chat; only its worker nests under it, on the family guide, and a side chat stays in the Chats tab
  assert.doesNotMatch(view.host.textContent ?? '', /Home Chat|Side chat/);
  const family = view.host.querySelector('.side-children[role="group"]')!;
  assert.equal(family.getAttribute('aria-label'), "Molly's workers");
  assert.deepEqual(
    [...family.querySelectorAll('.side-row.linked-child')].map((el) => el.textContent),
    ['Worker #4'],
  );
  // the bot's row opens its Home Chat from any tab
  await click(byText(view.host, 'Molly'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chat' });
  await click(byText(view.host, 'Worker #4'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'w1' });
  await click(byText(view.host, 'Scout'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b2', tab: 'chat' });
  await view.unmount();
  route = { name: 'home' };
});

test('a bot at work carries the working dot; a paused or idle bot carries none', async () => {
  enabled = true;
  const working = (patch: any = {}) => bot({ counts: { needs_you: 0, working: 1 }, ...patch });
  snapshot = {
    state: {
      ok: true,
      bots: [
        working({ id: 'b1', name: 'Busy' }),
        working({ id: 'b2', name: 'Looking', counts: { needs_you: 0, working: 0 }, runs: [{ status: 'running' }] }),
        working({ id: 'b3', name: 'Paused', paused: true }),
        bot({ id: 'b4', name: 'Idle', runs: [{ status: 'done' }] }),
      ],
    },
    loading: false,
  };
  const view = await render(h(BotsNav));
  assert.equal(byText(view.host, 'Busy').querySelector('.row-dot')!.className, 'row-dot working');
  assert.equal(byText(view.host, 'Busy').querySelector('.row-dot')!.getAttribute('aria-label'), 'Working');
  assert.ok(byText(view.host, 'Looking').querySelector('.row-dot.working'), 'a live background run is work too');
  assert.equal(byText(view.host, 'Paused').querySelector('.row-dot'), null);
  assert.equal(byText(view.host, 'Idle').querySelector('.row-dot'), null);
  // needing the owner wins over work, even while paused
  snapshot = {
    state: { ok: true, bots: [bot({ paused: true, counts: { needs_you: 1, working: 1 } })] },
    loading: false,
  };
  await view.rerender(h(BotsNav));
  assert.ok(byText(view.host, 'Molly').querySelector('.row-dot.waiting'));
  await view.unmount();
});

test('the bot row is current on its Home Chat and other tabs, a worker row while that worker shows', async () => {
  enabled = true;
  const chats = [
    { chatId: 'c1', role: 'home', item: null, at: 1, kind: 'codex' },
    { chatId: 'w1', role: 'worker', item: 4, at: 3, kind: 'codex' },
    { chatId: 'w2', role: 'worker', item: 5, at: 4, kind: 'codex' },
    { chatId: 'w3', role: 'worker', item: null, at: 5, kind: 'codex' },
  ];
  // a worker is named by its item's title, open or closed; one whose item the view lacks keeps its number
  const items = [{ number: 4, title: 'Fix the flaky login test' }];
  const closed = [{ number: 6, title: 'Not this one' }];
  snapshot = { state: { ok: true, bots: [bot({ chats, items, closed })] }, loading: false };
  const current = (host: HTMLElement) =>
    [...host.querySelectorAll('[aria-current="page"]')].map((el) => [el.textContent, /\bselected\b/.test(el.className)]);
  // the Chat tab (named or not) shows the Home Chat, which the bot's row stands for
  for (const shown of [
    { name: 'bots', botId: 'b1', tab: 'chat' },
    { name: 'bots', botId: 'b1' },
  ]) {
    route = shown;
    const view = await render(h(BotsNav));
    assert.deepEqual(current(view.host), [['Molly', true]]);
    await view.unmount();
  }
  // a worker chat open in the Chats tab marks its row, which carries its full name for a cut-short label
  route = { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'w1' };
  const worker = await render(h(BotsNav));
  assert.deepEqual(current(worker.host), [['Fix the flaky login test', true]]);
  assert.equal(byText(worker.host, 'Fix the flaky login test').getAttribute('title'), 'Fix the flaky login test');
  assert.deepEqual(
    [...worker.host.querySelectorAll('.linked-child')].map((el) => el.textContent),
    ['Fix the flaky login test', 'Worker #5', 'Worker'],
  );
  // a closed item still names its worker
  snapshot = { state: { ok: true, bots: [bot({ chats, items: [], closed: [{ number: 5, title: 'Ship it' }] })] }, loading: false };
  await worker.rerender(h(BotsNav));
  assert.match(worker.host.textContent ?? '', /Ship it/);
  snapshot = { state: { ok: true, bots: [bot({ chats, items, closed })] }, loading: false };
  // a chat the sidebar does not list (a side chat) leaves the bot's row current
  route = { name: 'bots', botId: 'b1', tab: 'chats', chatId: 's1' };
  await worker.rerender(h(BotsNav));
  assert.deepEqual(current(worker.host), [['Molly', true]]);
  await worker.unmount();
  // another tab marks the bot's row, its workers still list under it, and the row takes the page back to the Home Chat
  route = { name: 'bots', botId: 'b1', tab: 'settings' };
  const settings = await render(h(BotsNav));
  assert.deepEqual(current(settings.host), [['Molly', true]]);
  assert.match(settings.host.textContent ?? '', /Fix the flaky login test/);
  await click(byText(settings.host, 'Molly'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chat' });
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
