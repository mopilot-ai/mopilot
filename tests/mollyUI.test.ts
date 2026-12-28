// The Bots page: the first bot card, one bot's header and tabs, an item's Needs-you answer, and a failed store with its fresh-start action.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { act, createElement as h } from 'react';
import { render, click, byText, type, flush } from './support/shell-chrome-kit.ts';
import { useFakeNative } from './support/ports/native.ts';
import type { MollyBot, MollyState } from '../shared/model/molly';
import { stubBotLeaves } from './support/botLeaves.ts';

const navigations: any[] = [];
const toasts: any[] = [];
stubBotLeaves(mock);
mock.module('../src/lib/flags.ts', {
  namedExports: { useFlag: () => true, useEnabledHarnesses: () => ['codex', 'claude'] },
});
mock.module('../src/session/open.ts', {
  namedExports: { openFile: () => {}, openMessagePath: () => {}, openLink: () => undefined, openPath: () => {}, openMessageLink: () => {} },
});
mock.module('../src/store/panes.ts', { namedExports: { navigate: (route: any) => navigations.push(route) } });
mock.module('../src/store/send.ts', { namedExports: { sendOrDraft: async () => true, giveBackToComposer: () => {} } });
mock.module('../src/store/threads.ts', { namedExports: { openThread: async () => undefined } });
const storeState: any = { route: { name: 'home' } };
mock.module('../src/store/core.ts', {
  namedExports: { toast: (...args: any[]) => toasts.push(args), useStore: (sel: (s: any) => unknown) => sel(storeState) },
});
mock.module('../src/components/thread/ThreadView.tsx', {
  namedExports: { ThreadView: ({ threadId }: any) => h('div', { 'data-chat': threadId }, `chat ${threadId}`) },
});

function bot(patch: Partial<MollyBot> = {}): MollyBot {
  return {
    id: 'b1',
    name: 'Molly',
    slug: 'molly',
    purpose: 'Your coding work, delegated.',
    harness: 'codex',
    model: null,
    effort: null,
    permission: 'default',
    paused: false,
    settings: {
      lookAround: { on: false, everyHours: 4, from: 8, to: 20, weekdaysOnly: true, focus: '' },
      tidyUp: { on: true, hour: 3 },
      asks: { mode: 'off', github: [], linear: [], slack: [], fullAccess: false },
      events: [],
      tools: [],
    },
    createdAt: 1,
    updatedAt: 1,
    home: '/tmp/molly',
    folder: 'molly',
    soul: '# Molly\n\nFinds bugs.',
    soulDescription: 'Finds bugs.',
    memoryLines: 2,
    memoryOmitted: 0,
    memoryFacts: [{ line: '- ', date: '2026-12-01', text: 'Likes tests' }],
    counts: { needs_you: 0, working: 0, waiting: 0, planned: 0, done: 0, canceled: 0 },
    items: [],
    closed: [],
    chats: [],
    activity: [],
    suggestions: [],
    waits: [],
    memoryHistory: [],
    runs: [],
    asks: [],
    ...patch,
  };
}

const item: MollyBot['items'][number] = {
  uid: 'i1',
  number: 1,
  botId: 'b1',
  chatId: 'c1',
  source: 'chat',
  title: 'Fix it',
  description: 'The thing',
  doneMeans: 'green',
  status: 'needs_you',
  ask: { text: 'Which way?', options: ['Left', 'Right'], recommended: 0 },
  closeNote: null,
  version: 2,
  lastEventId: 1,
  lastActivityAt: 2,
  snoozedUntil: null,
  createdAt: 1,
  updatedAt: 2,
  closedAt: null,
  events: [{ id: 1, kind: 'comment', actor: 'bot', data: { text: 'Ready to pick' }, at: 2 }],
  links: [{ kind: 'session', ref: 'w1', at: 2 }],
};

const { BotsRoute } = await import('../src/components/bots/BotsRoute.tsx');
const { BotsNav } = await import('../src/components/bots/BotsNav.tsx');
const { refreshMolly } = await import('../src/components/bots/useMolly.ts');

test('an empty store offers the first bot, and creating it opens that bot', async (t) => {
  let state: MollyState = { ok: true, dir: '/tmp', bots: [] };
  const native = useFakeNative(t, {
    molly: {
      state: async () => state,
      create: async (input: any) => {
        state = { ok: true, dir: '/tmp', bots: [bot({ name: input.name })] };
        return state.bots[0];
      },
      onChanged: () => () => undefined,
    },
  });
  await refreshMolly();
  const view = await render(h(BotsRoute, { route: { name: 'bots' } }));
  assert.match(view.host.textContent ?? '', /Meet your first bot/);
  const name = view.host.querySelector<HTMLInputElement>('#first-bot-name')!;
  await type(name, '');
  assert.match(view.host.textContent ?? '', /Create the bot/);
  await type(name, 'Scout');
  await type(view.host.querySelector('#first-bot-purpose'), 'Find bugs');
  await click(byText(view.host, 'Create Scout'));
  assert.deepEqual(native.callsTo('molly.create')[0][0], { name: 'Scout', purpose: 'Find bugs', permission: 'default' });
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1' });
  await view.unmount();
});

test('one bot shows its items, answers a Needs-you question and opens a worker chat', async (t) => {
  const state: MollyState = {
    ok: true,
    dir: '/tmp',
    bots: [
      bot({
        items: [item],
        counts: { ...bot().counts, needs_you: 1 },
        chats: [{ chatId: 'w1', role: 'worker', item: 1, at: 2, kind: 'codex' }],
      }),
    ],
  };
  const native = useFakeNative(t, {
    molly: {
      state: async () => state,
      itemSay: async () => item,
      itemClose: async () => item,
      itemAdd: async () => item,
      onChanged: () => () => undefined,
    },
  });
  await refreshMolly();
  const view = await render(h(BotsRoute, { route: { name: 'bots', tab: 'home' } }));
  assert.match(view.host.textContent ?? '', /Molly/);
  assert.match(view.host.textContent ?? '', /Fix it/);
  assert.doesNotMatch(view.host.textContent ?? '', /Which way\?/, 'a row is closed until it is opened');
  await click(byText(view.host, 'Fix it'));
  assert.match(view.host.textContent ?? '', /Which way\?/);
  await click(byText(view.host, 'Left'));
  assert.deepEqual(native.callsTo('molly.itemSay')[0], ['b1', 1, 'Left'], 'the answer goes to the bot as it was given');
  await click(byText(view.host, 'Open worker'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'w1' });
  await view.unmount();
  const settings = await render(h(BotsRoute, { route: { name: 'bots', tab: 'settings' } }));
  await click(byText(settings.host, 'Delete…'));
  await click([...settings.host.querySelectorAll('button')].find((b) => b.textContent === 'Delete'));
  assert.equal(native.callsTo('molly.remove').length, 1);
  await settings.unmount();
});

test("a bot's bar sits in the window's title band while it is free, and on the page while a chat's title holds it", async (t) => {
  const { setTitleBarSlot } = await import('../src/components/titleBar/titleBarSlot.ts');
  useFakeNative(t, { molly: { state: async () => ({ ok: true, dir: '/tmp', bots: [bot()] }), onChanged: () => () => undefined } });
  await refreshMolly();
  const band = document.createElement('div');
  document.body.append(band);
  await act(async () => setTitleBarSlot(band));
  // the title bar's ref set again to the same element changes nothing
  setTitleBarSlot(band);
  const view = await render(h(BotsRoute, { route: { name: 'bots', botId: 'b1', tab: 'home' } }));
  const tabs = () => view.host.ownerDocument.querySelector('nav[aria-label="Bot"]')!;
  // one bar with the window's buttons: the bot, its tabs and New chat, none of it left on the page
  assert.ok(band.contains(tabs()));
  assert.match(band.textContent ?? '', /Molly.*Your coding work.*Chat.*Items.*Settings/);
  assert.ok(band.querySelector('button[aria-label="New chat"]'));
  assert.equal(view.host.querySelector('nav[aria-label="Bot"]'), null);
  assert.ok(view.host.contains(view.host.querySelector('[class*=body]')));
  await click(byText(band, 'Activity'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'activity' });
  // a split chat's title takes the band: the bar comes back to the top of the page
  await act(async () => setTitleBarSlot(null));
  assert.equal(band.childElementCount, 0);
  assert.ok(view.host.contains(tabs()));
  assert.equal(view.host.querySelector('[class*=page]')?.firstElementChild, tabs().parentElement);
  await view.unmount();
  band.remove();
});

test('a damaged store tells the person and offers a fresh database', async (t) => {
  const state: MollyState = { ok: false, error: { code: 'damaged', message: 'Your bots could not be read. A copy was kept.' } };
  const native = useFakeNative(t, {
    molly: { state: async () => state, acknowledge: async () => true, revealCopy: async () => true, onChanged: () => () => undefined },
  });
  await refreshMolly();
  const view = await render(h(BotsRoute, { route: { name: 'bots' } }));
  assert.match(view.host.textContent ?? '', /could not open/);
  assert.match(view.host.textContent ?? '', /could not be read/);
  assert.doesNotMatch(view.host.textContent ?? '', /sqlite|database|\//i);
  await click(byText(view.host, 'Show the copy'));
  assert.equal(native.callsTo('molly.revealCopy').length, 1);
  await click(byText(view.host, 'Start again'));
  await flush();
  assert.equal(native.callsTo('molly.acknowledge').length, 1);
  await view.unmount();
});

test('a store that could not be opened says why and offers to try again, with no copy to show', async (t) => {
  const state: MollyState = { ok: false, error: { code: 'failed', message: 'The disk is full.' } };
  const native = useFakeNative(t, { molly: { state: async () => state, onChanged: () => () => undefined } });
  await refreshMolly();
  const view = await render(h(BotsRoute, { route: { name: 'bots' } }));
  assert.match(view.host.textContent ?? '', /could not open.*The disk is full\./);
  assert.doesNotMatch(view.host.textContent ?? '', /Show the copy|Start again/);
  const before = native.callsTo('molly.state').length;
  await click(byText(view.host, 'Try again'));
  await flush();
  assert.equal(native.callsTo('molly.state').length, before + 1);
  await view.unmount();
});

test('the sidebar section lists the bots and their chats under the selected one', async (t) => {
  const state: MollyState = {
    ok: true,
    dir: '/tmp',
    bots: [
      bot({
        counts: { ...bot().counts, needs_you: 2 },
        chats: [
          { chatId: 'c1', role: 'home', item: null, at: 1, kind: 'codex' },
          { chatId: 'w1', role: 'worker', item: 3, at: 2, kind: 'codex' },
        ],
      }),
    ],
  };
  useFakeNative(t, { molly: { state: async () => state, onChanged: () => () => undefined } });
  await refreshMolly();
  storeState.route = { name: 'bots', botId: 'b1', tab: 'home' };
  const view = await render(h(BotsNav));
  assert.match(view.host.textContent ?? '', /Bots/);
  assert.match(view.host.textContent ?? '', /Molly/);
  // the bot's row is its Home Chat, so no row of its own names it
  assert.doesNotMatch(view.host.textContent ?? '', /Home Chat/);
  assert.match(view.host.textContent ?? '', /Worker #3/);
  // from another tab the bot's row opens its Home Chat in the Chat tab, where it fills the page
  await click(byText(view.host, 'Molly'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chat' });
  await click(byText(view.host, 'Worker #3'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'w1' });
  await view.unmount();
  // another page: a bot's row opens it on its Chat tab
  storeState.route = { name: 'home' };
  const away = await render(h(BotsNav));
  await click(byText(away.host, 'Molly'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chat' });
  await away.unmount();
  // the Bots page with no tab named is on the Chat tab, which the selected bot's row keeps
  storeState.route = { name: 'bots', botId: 'b1' };
  const untabbed = await render(h(BotsNav));
  await click(byText(untabbed.host, 'Molly'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chat' });
  await untabbed.unmount();
  storeState.route = { name: 'home' };
});
