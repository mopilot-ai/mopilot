// The Bots pages added for Labs, through the whole page: New bot shows the agent and the permission it starts with, an item is a closed row that opens, a wait that could not be delivered waits under Needs you with Try again, and Settings shows where the Home Chat goes after an agent change.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h } from 'react';
import { render, click, byText, type, press, flush } from './support/shell-chrome-kit.ts';
import { useFakeNative } from './support/ports/native.ts';
import type { MollyBot, MollyState } from '../shared/model/molly';
import { stubBotLeaves } from './support/botLeaves.ts';
import { popoverStubs } from './support/stubs.ts';

const navigations: any[] = [];
const toasts: any[] = [];
const opened: string[] = [];
stubBotLeaves(mock);
mock.module('../src/components/ui/Popover.tsx', { namedExports: popoverStubs({ item: 'button', closeOnPick: true }) });
mock.module('../src/lib/flags.ts', {
  namedExports: { useFlag: (key: string) => key === 'molly', useEnabledHarnesses: () => ['codex', 'claude'] },
});
mock.module('../src/session/open.ts', {
  namedExports: {
    openFile: () => {},
    openMessagePath: () => {},
    openLink: () => undefined,
    openPath: (p: string) => opened.push(p),
    openMessageLink: () => {},
  },
});
mock.module('../src/store/panes.ts', { namedExports: { navigate: (route: any) => navigations.push(route) } });
mock.module('../src/store/send.ts', { namedExports: { sendOrDraft: async () => true, giveBackToComposer: () => {} } });
mock.module('../src/store/threads.ts', { namedExports: { openThread: async () => undefined } });
mock.module('../src/store/core.ts', {
  namedExports: { toast: (...args: any[]) => toasts.push(args), useStore: (sel: (s: any) => unknown) => sel({ route: { name: 'home' } }) },
});
mock.module('../src/components/thread/ThreadView.tsx', { namedExports: { ThreadView: () => null } });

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

const { BotsRoute } = await import('../src/components/bots/BotsRoute.tsx');
const { NewBot } = await import('../src/components/bots/NewBot.tsx');
const { refreshMolly } = await import('../src/components/bots/useMolly.ts');

async function page(t: any, state: MollyState, extra: any = {}, tab: any = 'home') {
  // biome-ignore lint/correctness/useHookAtTopLevel: a test helper installs the bridge's fake for the rest of the test
  const native = useFakeNative(t, { molly: { state: async () => state, onChanged: () => () => undefined, ...extra } });
  await refreshMolly();
  const view = await render(h(BotsRoute, { route: { name: 'bots', tab } }));
  return { native, view };
}
const ok = (...bots: MollyBot[]): MollyState => ({ ok: true, dir: '/tmp', bots });
const item = (patch: any = {}): any => ({
  uid: 'i1',
  number: 1,
  botId: 'b1',
  chatId: 'c1',
  source: 'chat',
  title: 'Fix it',
  description: null,
  doneMeans: 'green',
  status: 'working',
  ask: null,
  closeNote: null,
  version: 1,
  lastEventId: 1,
  lastActivityAt: 1,
  snoozedUntil: null,
  createdAt: 1,
  updatedAt: 1,
  closedAt: null,
  events: [{ id: 1, kind: 'comment', actor: 'owner', data: { text: 'Start with the page' }, at: 2 }],
  links: [],
  ...patch,
});
const stuck = (): any => ({
  id: 'w1',
  botId: 'b1',
  chatId: 'c1',
  kind: 'time',
  ref: null,
  prompt: 'Check the build',
  dueAt: null,
  attempts: 3,
  maxAttempts: 0,
  status: 'open',
  spec: { undelivered: { cause: "The bot's agent is signed out.", at: 5 } },
  createdAt: 1,
  updatedAt: 1,
});

test('New bot shows the agent and permission it starts with, and sends them', async (t) => {
  const native = useFakeNative(t, {
    molly: {
      state: async () => ok(bot()),
      newBotDefaults: async () => ({ harness: 'claude', permission: 'read-only' }),
      create: async () => bot({ id: 'b2' }),
      onChanged: () => () => undefined,
    },
  });
  await refreshMolly();
  const view = await render(h(NewBot, { first: false }));
  await flush();
  const root = view.host;
  assert.match(root.textContent ?? '', /Agent and permission/);
  assert.equal(root.querySelector('button[aria-label="Change permissions"]')!.textContent, 'read-only');
  await click(root.querySelector('button[aria-label="Agent"]'));
  await click(byText(root, 'Codex'));
  await click(root.querySelector('button[aria-label="Change permissions"]'));
  await type(root.querySelector('#first-bot-name'), 'Scout');
  await click(byText(root, 'Create Scout'));
  assert.deepEqual(native.callsTo('molly.create')[0][0], { name: 'Scout', harness: 'codex', permission: 'default' });
  await view.unmount();
});

test('New bot still opens when main gives no defaults', async (t) => {
  useFakeNative(t, { molly: { state: async () => ok(bot()), newBotDefaults: async () => null, onChanged: () => () => undefined } });
  await refreshMolly();
  const view = await render(h(NewBot, { first: false }));
  await flush();
  assert.doesNotMatch(view.host.textContent ?? '', /Agent and permission/);
  await view.unmount();
  useFakeNative(t, {
    molly: { state: async () => ok(bot()), newBotDefaults: async () => Promise.reject(new Error('x')), onChanged: () => () => undefined },
  });
  const again = await render(h(NewBot, { first: false }));
  await flush();
  await again.unmount();
});

test('items are closed rows that open; counts say nothing about zero; a wait that could not be delivered shows its cause and Try again', async (t) => {
  const b = bot({
    items: [
      item(),
      item({
        uid: 'i2',
        number: 2,
        title: 'Needs a call',
        doneMeans: 'blue',
        status: 'needs_you',
        description: 'Long words',
        ask: { text: 'Which?', options: ['A'], recommended: 0 },
      }),
    ],
    counts: { ...bot().counts, needs_you: 1 },
    waits: [stuck()],
  });
  const { native, view } = await page(t, ok(b), {
    itemSay: async () => item(),
    itemClose: async () => item(),
    waitRetry: async () => stuck(),
    itemAdd: async () => item(),
  });
  const root = view.host;
  assert.match(root.textContent ?? '', /2 open · 2 need you/);
  assert.equal(root.querySelector('[aria-label="Needs you"]') !== null, true);
  assert.match(root.textContent ?? '', /Check the build/);
  assert.match(root.textContent ?? '', /signed out/);
  await click(byText(root, 'Try again'));
  assert.deepEqual(native.callsTo('molly.waitRetry')[0], ['b1', 'w1']);
  await click(byText(root, 'Fix it'));
  assert.match(root.textContent ?? '', /Done means: green/);
  assert.match(root.textContent ?? '', /Start with the page/);
  await click(byText(root, 'Needs a call'));
  assert.match(root.textContent ?? '', /Long words/);
  // both rows are open: the plain one takes a comment, the one that asks takes the answer in the owner's own words
  const box = root.querySelector<HTMLInputElement>('input[aria-label="Comment on this item"]')!;
  await type(box, 'Note');
  await press(box, 'Enter');
  assert.deepEqual(native.callsTo('molly.itemSay')[0], ['b1', 1, 'Note']);
  assert.match(byText(root, 'Recommended')?.textContent ?? '', /^A/, 'the option the bot would take says so');
  const reply = root.querySelector<HTMLInputElement>('input[aria-label="Answer in your own words"]')!;
  await type(reply, 'Neither, wait');
  await click(byText(root, 'Answer', 'button'));
  assert.deepEqual(native.callsTo('molly.itemSay')[1], ['b1', 2, 'Neither, wait']);
  await click(byText(root, 'Close', 'button'));
  await click(byText(root, 'Fix it'));
  assert.doesNotMatch(root.textContent ?? '', /Done means: green/);
  await view.unmount();
});

test('only a wait that could not be delivered keeps Needs you open, and a refused Try again says why', async (t) => {
  const { view, native } = await page(t, ok(bot({ waits: [stuck()] })), { waitRetry: async () => Promise.reject(new Error('nope')) });
  assert.match(view.host.textContent ?? '', /1 needs you/);
  assert.doesNotMatch(view.host.textContent ?? '', /\b0 open/);
  await click(byText(view.host, 'Try again'));
  assert.equal(native.callsTo('molly.waitRetry').length, 1);
  await view.unmount();
  const plain = await page(t, ok(bot()), {});
  assert.doesNotMatch(plain.view.host.textContent ?? '', /needs? you/);
  await plain.view.unmount();
});

test('a new item that could not be opened keeps what was typed', async (t) => {
  const { view, native } = await page(t, ok(bot()), { itemAdd: async () => Promise.reject(new Error('full')) });
  await click(byText(view.host, 'New item'));
  await type(view.host.querySelector('#bot-item-title'), 'Fix');
  await click(byText(view.host, 'Open item'));
  assert.equal(native.callsTo('molly.itemAdd').length, 1);
  assert.equal(view.host.querySelector<HTMLInputElement>('#bot-item-title')!.value, 'Fix');
  await view.unmount();
});

test('Settings says where the Home Chat goes after an agent change, the model of a Claude Code or Codex bot, and the folder', async (t) => {
  const pending = bot({ homeMove: { pending: true, error: null } } as any);
  const { native, view } = await page(t, ok(pending), { update: async () => pending }, 'settings');
  const root = view.host;
  assert.match(root.textContent ?? '', /Its Home Chat moves at its next message\./);
  await click(root.querySelector('button[aria-label="Model"]'));
  await click(byText(root, 'Default'));
  await click(root.querySelector('button[aria-label="Change permissions"]'));
  await click(byText(root, 'Open', 'button'));
  assert.deepEqual(opened, ['/tmp/molly']);
  await click(byText(root, 'Pause'));
  assert.equal((native.callsTo('molly.update').at(-1) as any)[1].paused, true);
  await view.unmount();
  const refused = await page(
    t,
    ok(bot({ homeMove: { pending: false, error: 'This session runs on another machine.' } } as any)),
    {},
    'settings',
  );
  assert.match(refused.view.host.textContent ?? '', /stays on its agent: This session runs on another machine\./);
  await refused.view.unmount();
  const acp = await page(t, ok(bot({ harness: 'acp:kimi', paused: true })), {}, 'settings');
  assert.equal(acp.view.host.querySelector('button[aria-label="Model"]'), null);
  assert.ok(byText(acp.view.host, 'Resume'));
  await acp.view.unmount();
});

test('Look around and the tidy-up say why the last run failed, in words', async (t) => {
  const run = (kind: string) => ({
    id: kind,
    botId: 'b1',
    kind,
    chatId: 'c',
    status: 'failed',
    note: "The bot's agent is out of usage.",
    startedAt: 1,
    endedAt: 2,
  });
  const { view } = await page(t, ok(bot({ runs: [run('look'), run('tidy')] as any })), {}, 'settings');
  assert.match(view.host.textContent ?? '', /The last look failed\. The bot's agent is out of usage\./);
  assert.match(view.host.textContent ?? '', /The last tidy-up failed\. The bot's agent is out of usage\./);
  await view.unmount();
});

test('a bot store that is newer says to update; Memory names a change it has no word for; the first bot’s greeting shows its permission', async (t) => {
  useFakeNative(t, {
    molly: {
      state: async () => ({
        ok: false,
        error: { code: 'newer', message: 'These bots were made by a newer MoPilot. Update MoPilot to open them.' },
      }),
      onChanged: () => () => undefined,
    },
  });
  await refreshMolly();
  const newer = await render(h(BotsRoute, { route: { name: 'bots' } }));
  assert.match(newer.host.textContent ?? '', /Update MoPilot/);
  await newer.unmount();
  const mem = await page(
    t,
    ok(bot({ memoryHistory: [{ id: 1, action: 'other', fact: 'x', lineIndex: 0, at: 1, undoneAt: null }] as any })),
    {},
    'memory',
  );
  assert.match(mem.view.host.textContent ?? '', /Changed/);
  await mem.view.unmount();
  const greeting = await page(t, ok(bot()), { update: async () => bot() }, 'chat');
  assert.ok(greeting.view.host.querySelector('button[aria-label="Change permissions"]'));
  await click(greeting.view.host.querySelector('button[aria-label="Change permissions"]'));
  assert.equal((greeting.native.callsTo('molly.update')[0] as any)[1].permission, 'read-only');
  await greeting.view.unmount();
});

test('Activity cancels a wait it promised', async (t) => {
  const wait = { ...stuck(), spec: {}, dueAt: Date.now() + 60_000 };
  const { view, native } = await page(t, ok(bot({ waits: [wait] })), { waitCancel: async () => wait }, 'activity');
  await click(byText(view.host, 'Cancel'));
  assert.deepEqual(native.callsTo('molly.waitCancel')[0], ['b1', 'w1']);
  await view.unmount();
});

test('suggestions start or dismiss, a refused comment keeps its words, and a refused delete leaves the bot', async (t) => {
  const b = bot({ items: [item()], suggestions: [{ id: 's1', text: 'Try the flaky test', createdAt: 1 }] as any });
  const { native, view } = await page(t, ok(b), {
    suggestStart: async () => ({}),
    suggestDismiss: async () => ({}),
    itemSay: async () => Promise.reject(new Error('busy')),
  });
  const root = view.host;
  await click(byText(root, 'Start'));
  await click(byText(root, 'Dismiss'));
  assert.deepEqual(native.callsTo('molly.suggestStart')[0], ['b1', 's1']);
  assert.deepEqual(native.callsTo('molly.suggestDismiss')[0], ['b1', 's1']);
  await click(byText(root, 'Fix it'));
  const box = root.querySelector<HTMLInputElement>('input[aria-label="Comment on this item"]')!;
  await type(box, 'Keep me');
  await click(byText(root, 'Comment', 'button'));
  assert.equal(root.querySelector<HTMLInputElement>('input[aria-label="Comment on this item"]')!.value, 'Keep me');
  await view.unmount();
  const settings = await page(t, ok(b), { remove: async () => Promise.reject(new Error('locked')) }, 'settings');
  await click(byText(settings.view.host, 'Delete…'));
  await click([...settings.view.host.querySelectorAll('button')].find((x) => x.textContent === 'Delete'));
  assert.equal(settings.native.callsTo('molly.remove').length, 1);
  assert.ok(byText(settings.view.host, 'Keep it'), 'the bot is still here, still asking');
  await settings.view.unmount();
});

test('a model is picked for the bot, and Default clears it', async (t) => {
  const { native, view } = await page(t, ok(bot()), { update: async () => bot() }, 'settings');
  await click(view.host.querySelector('button[aria-label="Model"]'));
  await click(byText(view.host, 'GPT X'));
  assert.deepEqual((native.callsTo('molly.update')[0] as any)[1], { model: 'gpt-x' });
  await view.unmount();
  const set = await page(t, ok(bot({ model: 'gpt-x' })), { update: async () => bot() }, 'settings');
  await click(set.view.host.querySelector('button[aria-label="Model"]'));
  await click(byText(set.view.host, 'Default'));
  assert.deepEqual((set.native.callsTo('molly.update')[0] as any)[1], { model: null });
  await set.view.unmount();
});

test('New bot ignores defaults that arrive after it was left', async (t) => {
  let release: (v: any) => void = () => {};
  useFakeNative(t, {
    molly: {
      state: async () => ok(bot()),
      newBotDefaults: () => new Promise((resolve) => (release = resolve)),
      onChanged: () => () => undefined,
    },
  });
  await refreshMolly();
  const view = await render(h(NewBot, { first: false }));
  await view.unmount();
  release({ harness: 'claude', permission: 'read-only' });
  await flush();
});

test('an item whose worker was cut off asks Continue, which sends the worker on; deleting a working bot says it stops', async (t) => {
  const cut = item({
    status: 'needs_you',
    cutOff: true,
    ask: { text: 'Its worker stopped when MoPilot closed.', options: ['Continue'], recommended: 0 },
  });
  const b = bot({ items: [cut], counts: { ...bot().counts, needs_you: 1 } });
  const { native, view } = await page(t, ok(b), { itemContinue: async () => item() });
  await click(byText(view.host, 'Fix it'));
  await click(byText(view.host, 'Continue'));
  assert.deepEqual(native.callsTo('molly.itemContinue')[0], ['b1', 1]);
  await view.unmount();
  const working = bot({ counts: { ...bot().counts, working: 1 } });
  const settings = await page(t, ok(working), {}, 'settings');
  assert.match(settings.view.host.textContent ?? '', /Its chats go to Archived chats\. Its folder stays\./);
  await click(byText(settings.view.host, 'Delete…'));
  assert.match(settings.view.host.textContent ?? '', /It is working: that stops\./);
  await settings.view.unmount();
});
