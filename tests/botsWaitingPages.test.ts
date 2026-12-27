// Where the pages say that one of a bot's chats waits on its owner: the bot's row and its worker's in the Bots nav, the tab it is under, its card among the chats, the item it works on, and a room.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { click, render } from './support/shell-chrome-kit.ts';
import { at, bot, item, navigations, ok, openBots, stubBotsPage } from './support/botsPage.ts';
import type { MollyChat } from '../shared/model/molly';

stubBotsPage(mock);

const chat = (chatId: string, patch: Partial<MollyChat> = {}): MollyChat => ({
  chatId,
  role: 'worker',
  item: 1,
  at: 1,
  kind: 'codex',
  needs: null,
  ...patch,
});
const work = item({ links: [{ kind: 'session', ref: 'w1' }] } as any);
const badges = (root: HTMLElement) =>
  Object.fromEntries(
    [...root.querySelectorAll('nav[aria-label="Bot"] button')].map((b) => [
      b.firstChild!.textContent,
      b.querySelector('.badge')?.textContent ?? null,
    ]),
  );

test('a worker that waits is marked on its row first, on its bot, under Chats and on its item', async (t) => {
  const workers = [1, 2, 3, 4].map((n) => chat(`old${n}`, { item: null }));
  const molly = bot({ items: [work], chats: [...workers, chat('w1', { needs: 'approval' }), chat('h1', { role: 'home', item: null })] });
  const { view, root, text } = await openBots(t, ok(molly));
  assert.deepEqual(badges(root), { Chat: null, Items: null, Chats: '1', Activity: null, Memory: null, Settings: null });
  // the item goes on; the mark says that the chat on it waits
  const row = root.querySelector('button[aria-expanded]')!;
  assert.equal(row.querySelector('[role="img"]')!.getAttribute('aria-label'), 'Its worker needs you');
  assert.match(row.textContent!, /Working/);
  await click(row);
  assert.match(text(), /Open worker.*It needs your approval/);
  await view.unmount();

  const { BotsNav } = await import('../src/components/bots/BotsNav.tsx');
  at.route = { name: 'bots', botId: 'b1', tab: 'chat' };
  const nav = await render(h(BotsNav));
  assert.match(nav.host.querySelector('.side-row')!.textContent!, /Molly.*1 needs you/);
  // four rows at most: the one that waits is the first of them, and the only one marked
  const rows = [...nav.host.querySelectorAll('.side-children button')];
  assert.deepEqual(
    rows.map((r) => [r.textContent, r.querySelector('.row-dot.waiting')?.getAttribute('aria-label') ?? null]),
    [
      ['Fix it', 'Needs you'],
      ['Worker', null],
      ['Worker', null],
      ['Worker', null],
    ],
  );
  await nav.unmount();
  at.route = { name: 'home' };
});

test('a question in the Home Chat is counted on the Chat tab, and each waiting chat is marked in the list', async (t) => {
  const molly = bot({
    chats: [chat('h1', { role: 'home', item: null, needs: 'question' }), chat('w1', { needs: 'question' }), chat('w2', { item: 2 })],
    items: [work],
  });
  const { view, root } = await openBots(t, ok(molly), {}, { name: 'bots', tab: 'chats' });
  assert.deepEqual(badges(root), { Chat: '1', Items: null, Chats: '1', Activity: null, Memory: null, Settings: null });
  const cards = [...root.querySelectorAll('button.card')].map((c) => c.querySelector('.cardTitle')!.textContent!.trim());
  assert.deepEqual(cards, ['Home Chat Needs you', 'Worker chat · item #1 Needs you', 'Worker chat · item #2']);
  await view.unmount();
});

test('a room names the member that asks, with a way to its chat', async (t) => {
  const state: any = ok(bot(), bot({ id: 'b2', name: 'Scout' }));
  state.groups = [
    {
      id: 'g1',
      name: 'Ship',
      replies: 'all',
      members: [
        { botId: 'b1', name: 'Molly' },
        { botId: 'b2', name: 'Scout' },
      ],
      messages: [{ id: 1, author: 'owner', text: 'Plan it', at: 1 }],
      items: [],
      held: [],
      listening: [
        { botId: 'b1', name: 'Molly', chatId: 'g-m', state: 'question', cause: null },
        { botId: 'b2', name: 'Scout', chatId: 'g-s', state: 'approval', cause: null },
        { botId: 'b3', name: 'Rook', chatId: 'g-r', state: 'approval', cause: null, paused: true },
      ],
    },
  ];
  const { view, root } = await openBots(t, state, {}, { name: 'bots', groupId: 'g1' });
  const lines = [...root.querySelectorAll('[role="status"]')];
  assert.deepEqual(
    lines.map((l) => l.textContent),
    ['Molly has a question for youOpen', 'Scout needs your approvalOpen', 'Rook is paused and needs your approvalOpen'],
  );
  await click(lines[0].querySelector('button'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'g-m' });
  await view.unmount();
});
