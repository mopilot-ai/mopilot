// The Bots page's other tabs: Activity with a wait and an event, Memory with SOUL.md, Forget and Undo, the Chats list and an open chat, and Settings saving and pausing.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act } from 'react';
import { render, click, byText, type, press, flush } from './support/shell-chrome-kit.ts';
import { useFakeNative } from './support/ports/native.ts';
import type { MollyBot, MollyState } from '../shared/model/molly';
import { stubBotLeaves } from './support/botLeaves.ts';
import { popoverStubs } from './support/stubs.ts';

const navigations: any[] = [];
const toasts: any[] = [];
stubBotLeaves(mock);
mock.module('../src/components/ui/Popover.tsx', { namedExports: popoverStubs({ item: 'button', closeOnPick: true }) });
mock.module('../src/lib/flags.ts', {
  namedExports: { useFlag: () => true, useEnabledHarnesses: () => ['codex', 'claude'] },
});
mock.module('../src/session/open.ts', {
  namedExports: { openFile: () => {}, openMessagePath: () => {}, openLink: () => undefined, openPath: () => {}, openMessageLink: () => {} },
});
mock.module('../src/store/panes.ts', { namedExports: { navigate: (route: any) => navigations.push(route) } });
mock.module('../src/store/send.ts', { namedExports: { sendOrDraft: async () => true, giveBackToComposer: () => {} } });
let openThreadImpl: () => Promise<void> = async () => undefined;
mock.module('../src/store/threads.ts', { namedExports: { openThread: () => openThreadImpl() } });
mock.module('../src/store/core.ts', {
  namedExports: { toast: (...args: any[]) => toasts.push(args), useStore: (sel: (s: any) => unknown) => sel({ route: { name: 'home' } }) },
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

async function blur(el: Element | null) {
  await act(async () => {
    el!.dispatchEvent(new (globalThis as any).window.FocusEvent('focusout', { bubbles: true }));
  });
  await flush();
}

async function typeArea(el: Element | null, value: string) {
  const w = (globalThis as any).window;
  await act(async () => {
    Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
    el!.dispatchEvent(new w.Event('input', { bubbles: true }));
  });
  await flush();
}

const { BotsRoute } = await import('../src/components/bots/BotsRoute.tsx');
const { refreshMolly } = await import('../src/components/bots/useMolly.ts');

async function page(t: any, state: MollyState, extra: any = {}, tab: any = 'home', chatId?: string) {
  // biome-ignore lint/correctness/useHookAtTopLevel: a test helper installs the bridge's fake for the rest of the test
  const native = useFakeNative(t, { molly: { state: async () => state, onChanged: () => () => undefined, ...extra } });
  await refreshMolly();
  const view = await render(h(BotsRoute, { route: { name: 'bots', tab, chatId } }));
  return { native, view };
}

test('Activity shows the wait it promised and what happened on an item', async (t) => {
  const state: MollyState = {
    ok: true,
    dir: '/tmp',
    bots: [
      bot({
        waits: [
          {
            id: 'w',
            botId: 'b1',
            chatId: 'c1',
            kind: 'time',
            ref: null,
            prompt: 'Check the build',
            dueAt: Date.now() + 600_000,
            attempts: 0,
            maxAttempts: 0,
            status: 'open',
            createdAt: 1,
            updatedAt: 1,
          },
          {
            id: 'w2',
            botId: 'b1',
            chatId: 'c1',
            kind: 'time',
            ref: null,
            prompt: 'No time yet',
            dueAt: null,
            attempts: 0,
            maxAttempts: 0,
            status: 'open',
            createdAt: 1,
            updatedAt: 1,
          },
        ],
        activity: [{ id: 1, kind: 'comment', actor: 'bot', data: { text: 'Ready' }, at: Date.now(), number: 3, title: 'Ship it' }],
      }),
    ],
  };
  const { view } = await page(t, state, {}, 'activity');
  assert.match(view.host.textContent ?? '', /Upcoming/);
  assert.match(view.host.textContent ?? '', /Check the build/);
  assert.match(view.host.textContent ?? '', /No time yet/);
  assert.match(view.host.textContent ?? '', /#3 Ship it/);
  assert.match(view.host.textContent ?? '', /Ready/);
  await view.unmount();
});

test('Memory saves SOUL.md, forgets a fact and undoes it', async (t) => {
  const state: MollyState = {
    ok: true,
    dir: '/tmp',
    bots: [
      bot({
        memoryHistory: [
          { id: 7, action: 'forget', fact: '- old line', lineIndex: 2, at: Date.now(), undoneAt: null },
          { id: 8, action: 'restore', fact: '- put back', lineIndex: 1, at: Date.now(), undoneAt: null },
        ],
      }),
    ],
  };
  const { native, view } = await page(
    t,
    state,
    {
      soulUpdate: async () => '# Molly',
      memoryForget: async () => ({ id: 9, action: 'forget', fact: 'x', lineIndex: 0, at: 1, undoneAt: null }),
      memoryUndo: async () => null,
    },
    'memory',
  );
  const area = view.host.querySelector('textarea')!;
  await typeArea(area, '# Molly\n\nFinds bugs fast.');
  await click(byText(view.host, 'Save SOUL.md'));
  assert.equal((native.callsTo('molly.soulUpdate')[0] as any)[1], '# Molly\n\nFinds bugs fast.');
  await click(view.host.querySelector<HTMLButtonElement>('[aria-label="Forget: Likes tests"]')!);
  assert.deepEqual((native.callsTo('molly.memoryForget')[0] as any).slice(0, 2), ['b1', 'Likes tests']);
  await click(byText(view.host, 'Undo'));
  assert.deepEqual((native.callsTo('molly.memoryUndo')[0] as any).slice(0, 2), ['b1', 7]);
  assert.match(view.host.textContent ?? '', /undone|[Rr]estore/);
  await view.unmount();
});

test('Chats opens the Home Chat, lists a chat and shows one open', async (t) => {
  const state: MollyState = { ok: true, dir: '/tmp', bots: [bot()] };
  const first = await page(t, state, { openChat: async () => ({ chatId: 'c1', created: true }) }, 'chats');
  assert.match(first.view.host.textContent ?? '', /Say hello to Molly/);
  await click(byText(first.view.host, 'Say hello to Molly'));
  assert.deepEqual((first.native.callsTo('molly.openChat')[0] as any).slice(0, 2), ['b1', 'home']);
  await click(byText(first.view.host, 'New side chat'));
  assert.deepEqual((first.native.callsTo('molly.openChat')[1] as any).slice(0, 2), ['b1', 'side']);
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'c1' });
  await first.view.unmount();

  const listed: MollyState = {
    ok: true,
    dir: '/tmp',
    bots: [bot({ chats: [{ chatId: 'c1', role: 'home', item: null, at: Date.now(), kind: 'codex' }] })],
  };
  const second = await page(t, listed, {}, 'chats');
  assert.match(second.view.host.textContent ?? '', /Home Chat/);
  // the Home Chat that exists opens in the Chat tab, from the button and from its row, without opening another
  navigations.length = 0;
  await click(byText(second.view.host, 'Open Home Chat'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chat' });
  const row = [...second.view.host.querySelectorAll('button')].filter((b) => b.textContent?.startsWith('Home Chat')).at(-1);
  navigations.length = 0;
  await click(row);
  assert.deepEqual(navigations, [{ name: 'bots', botId: 'b1', tab: 'chat' }]);
  assert.equal(second.native.callsTo('molly.openChat').length, 0);
  await second.view.unmount();

  const open = await page(t, listed, {}, 'chats', 'c1');
  assert.match(open.view.host.textContent ?? '', /chat c1/);
  await open.view.unmount();
});

test('Settings saves the bot and pauses it', async (t) => {
  const state: MollyState = { ok: true, dir: '/tmp', bots: [bot()] };
  const { native, view } = await page(t, state, { update: async () => bot({ paused: true }) }, 'settings');
  assert.equal(
    [...view.host.querySelectorAll('button')].some((b) => b.textContent === 'Save'),
    false,
    'no Save button: each change is saved at once',
  );
  await type(view.host.querySelector('input[aria-label="Name"]'), 'Scout');
  await blur(view.host.querySelector('input[aria-label="Name"]'));
  assert.deepEqual((native.callsTo('molly.update')[0] as any).slice(0, 2), ['b1', { name: 'Scout' }]);
  await click(byText(view.host, 'Pause'));
  assert.equal((native.callsTo('molly.update')[1] as any)[1].paused, true);
  await view.unmount();
});

test('an open chat that fails to load is told, not shown blank', async (t) => {
  openThreadImpl = async () => Promise.reject(new Error('gone'));
  const state: MollyState = { ok: true, dir: '/tmp', bots: [bot()] };
  const { view } = await page(t, state, {}, 'chats', 'c1');
  await flush();
  assert.match(view.host.textContent ?? '', /gone/);
  await view.unmount();
});

test('an empty bot says where to start, and the item form opens one', async (t) => {
  const state: MollyState = { ok: true, dir: '/tmp', bots: [bot()] };
  const { native, view } = await page(t, state, { itemAdd: async () => ({ ...bot().items[0], number: 1 }) }, 'home');
  assert.match(view.host.textContent ?? '', /No open items/);
  await click(byText(view.host, 'New item'));
  await type(view.host.querySelector('#bot-item-title'), 'Fix the flaky test');
  await type(view.host.querySelector('#bot-item-done'), 'It passes ten times');
  await click(byText(view.host, 'Open item'));
  const added = native.callsTo('molly.itemAdd')[0] as any[];
  assert.deepEqual(added.slice(0, 2), ['b1', { title: 'Fix the flaky test', doneMeans: 'It passes ten times' }]);
  await view.unmount();

  const activity = await page(t, { ok: true, dir: '/tmp', bots: [bot()] }, {}, 'activity');
  assert.match(activity.view.host.textContent ?? '', /Nothing yet/);
  await activity.view.unmount();

  const memory = await page(t, { ok: true, dir: '/tmp', bots: [bot({ memoryFacts: [], memoryHistory: [] })] }, {}, 'memory');
  assert.match(memory.view.host.textContent ?? '', /Nothing remembered yet/);
  assert.match(memory.view.host.textContent ?? '', /No memory changes yet/);
  await memory.view.unmount();
});

test('a page that is not the Bots page draws nothing', async (t) => {
  useFakeNative(t, { molly: { state: async () => ({ ok: true, dir: '/tmp', bots: [] }), onChanged: () => () => undefined } });
  await refreshMolly();
  const view = await render(h(BotsRoute, { route: { name: 'home' } }));
  assert.equal(view.host.textContent, '');
  await view.unmount();
});

test('an item without a question or links still comments, closes and shows its last status', async (t) => {
  const plain: any = {
    uid: 'i2',
    number: 2,
    botId: 'b1',
    chatId: 'c1',
    source: 'chat',
    title: 'Quiet item',
    description: null,
    doneMeans: null,
    status: 'planned',
    ask: null,
    closeNote: null,
    version: 2,
    lastEventId: 2,
    lastActivityAt: 2,
    snoozedUntil: null,
    createdAt: 1,
    updatedAt: 2,
    closedAt: null,
    events: [{ id: 2, kind: 'status', actor: 'bot', data: { from: 'working', to: 'planned' }, at: 2 }],
    links: [{ kind: 'pr', ref: 'https://example.test/pr/2', at: 2 }],
  };
  const bare: any = {
    ...plain,
    uid: 'i4',
    number: 4,
    title: 'Bare item',
    events: [{ id: 1, kind: 'create', actor: 'bot', data: { status: 'working' }, at: 1 }],
    links: [],
  };
  const state: MollyState = {
    ok: true,
    dir: '/tmp',
    bots: [
      bot({
        items: [plain, bare],
        closed: [{ ...plain, uid: 'i3', number: 3, title: 'Done item', status: 'done' }],
      }),
    ],
  };
  const { native, view } = await page(t, state, { itemClose: async () => plain, itemSay: async () => plain }, 'home');
  // rows are closed: title and status, nothing of the details
  assert.doesNotMatch(view.host.textContent ?? '', /pr\/2/);
  await click(byText(view.host, 'Quiet item'));
  assert.match(view.host.textContent ?? '', /Pull request: https/);
  assert.match(view.host.textContent ?? '', /Closed \(1\)/);
  assert.match(view.host.textContent ?? '', /Done item/);
  assert.match(view.host.textContent ?? '', /Bare item/);
  await click(byText(view.host, 'Close'));
  assert.deepEqual((native.callsTo('molly.itemClose')[0] as any).slice(0, 2), ['b1', 2]);
  const input = view.host.querySelector<HTMLInputElement>('input[placeholder="Comment on this item"]')!;
  await type(input, 'A note');
  await press(input, 'Enter', { isComposing: true });
  await type(input, 'A note');
  await press(input, 'Enter');
  await type(input, 'A note');
  await click(byText(view.host, 'Comment'));
  assert.deepEqual(native.callsTo('molly.itemSay')[0], ['b1', 2, 'A note']);
  await click(byText(view.host, 'New item'));
  assert.equal((byText(view.host, 'Open item') as HTMLButtonElement).disabled, true);
  await view.unmount();
});

test('settings can keep the bot after opening Delete, and a bot without a purpose says so', async (t) => {
  const state: MollyState = { ok: true, dir: '/tmp', bots: [bot({ purpose: '', harness: 'acp:kimi' })] };
  const settings = await page(
    t,
    {
      ...state,
      bots: [
        bot({
          purpose: '',
          paused: true,
          memoryOmitted: 2,
          memoryFacts: [{ line: '', date: null, text: 'No date', source: 'chat' }],
          memoryHistory: [{ id: 1, action: 'forget', fact: 'x', lineIndex: 0, at: 1, undoneAt: 2 }],
        }),
      ],
    },
    {},
    'settings',
  );
  assert.match(settings.view.host.textContent ?? '', /No purpose written yet/);
  assert.match(settings.view.host.textContent ?? '', /Paused/);
  await click(byText(settings.view.host, 'Chats'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chats' });
  await click(byText(settings.view.host, 'Items', 'button'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'home' });
  await type(settings.view.host.querySelector('input[aria-label="Name"]'), 'Scout');
  await blur(settings.view.host.querySelector('input[aria-label="Name"]'));
  await type(settings.view.host.querySelector('input[aria-label="Purpose"]'), 'Find bugs');
  await blur(settings.view.host.querySelector('input[aria-label="Purpose"]'));
  await click(settings.view.host.querySelector('button[aria-label="Agent"]'));
  await click(byText(settings.view.host, 'Claude Code'));
  await click(settings.view.host.querySelector('button[aria-label="Change permissions"]'));
  assert.deepEqual(
    settings.native.callsTo('molly.update').map((c: any) => c[1]),
    [{ name: 'Scout' }, { purpose: 'Find bugs' }, { harness: 'claude' }, { permission: 'read-only' }],
  );
  await click(byText(settings.view.host, 'Resume'));
  await click(byText(settings.view.host, 'Delete…'));
  await click(byText(settings.view.host, 'Keep it'));
  assert.equal(settings.native.callsTo('molly.remove').length, 0);
  await settings.view.unmount();
  const memory = await page(
    t,
    {
      ok: true,
      dir: '/tmp',
      bots: [
        bot({
          memoryOmitted: 2,
          memoryFacts: [{ line: '', date: null, source: 'chat', text: 'No date' }],
          memoryHistory: [{ id: 1, action: 'forget', fact: 'x', lineIndex: 0, at: 1, undoneAt: 2 }],
        }),
      ],
    },
    {},
    'memory',
  );
  assert.match(memory.view.host.textContent ?? '', /more on disk/);
  assert.match(memory.view.host.textContent ?? '', /from chat/);
  assert.match(memory.view.host.textContent ?? '', /undone/);
  await memory.view.unmount();

  const unknown = await page(t, state, {}, 'bogus' as any);
  assert.equal(unknown.view.host.querySelector('textarea'), null);
  await unknown.view.unmount();
});

test('a chat shows its role and item and returns to the list; a side chat that opens nothing stays', async (t) => {
  const chats = [
    { chatId: 'c1', role: 'side', item: 4, at: Date.now(), kind: null },
    { chatId: 'c2', role: 'odd', item: null, at: Date.now(), kind: 'codex' },
    { chatId: 'c3', role: null, item: null, at: Date.now(), kind: null },
  ];
  const state: MollyState = { ok: true, dir: '/tmp', bots: [bot({ chats: chats as any })] };
  const side = await page(t, state, {}, 'chats', 'c1');
  assert.match(side.view.host.textContent ?? '', /Side chat for item #4/);
  await click(byText(side.view.host, 'All chats'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chats' });
  await side.view.unmount();

  const odd = await page(t, state, {}, 'chats', 'c2');
  assert.match(odd.view.host.textContent ?? '', /Chat/);
  await odd.view.unmount();

  const empty = await page(t, state, { openChat: async () => undefined }, 'chats');
  await click(byText(empty.view.host, 'Side chat'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'c1' });
  await click(byText(empty.view.host, 'New side chat'));
  assert.equal(empty.native.callsTo('molly.openChat').length, 1);
  await empty.view.unmount();
});

test("request settings say when the bot's harness can't answer", async (t) => {
  const settings = async (answersRequests: boolean) =>
    (await page(t, { ok: true, dir: '/tmp', bots: [bot({ answersRequests })] }, {}, 'settings')).view;
  const cannot = await settings(false);
  assert.match(cannot.host.textContent!, /can't answer requests yet/);
  await cannot.unmount();
  const can = await settings(true);
  assert.doesNotMatch(can.host.textContent!, /can't answer requests yet/);
  await can.unmount();
});
