// The Bots page's rhythms: Settings turns look around and tidy-up on, sets how often and the focus, and runs either now; Activity shows the background runs and each kind of wait; Memory undoes a tidy-up; a chat's menu hands it to a bot.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act } from 'react';
import { render, click, byText, type, flush, pick } from './support/shell-chrome-kit.ts';
import { useFakeNative } from './support/ports/native.ts';
import type { MollyBot, MollyState } from '../shared/model/molly';
import { stubBotLeaves } from './support/botLeaves.ts';
import { popoverStubs } from './support/stubs.ts';

const navigations: any[] = [];
const toasts: any[] = [];
const titled: any[] = [];
const flagsOff = new Set<string>();
stubBotLeaves(mock);
mock.module('../src/lib/flags.ts', {
  namedExports: { useFlag: (k: string) => !flagsOff.has(k), useEnabledHarnesses: () => ['codex', 'claude'] },
});
mock.module('../src/components/ui/Popover.tsx', {
  namedExports: {
    ...popoverStubs({ item: 'button', closeOnPick: true }),
    SubMenu: ({ label, children }: any) => h('div', { role: 'group' }, h('span', null, label), children),
  },
});
const linksOpened: string[] = [];
mock.module('../src/session/open.ts', {
  namedExports: {
    openFile: () => {},
    openMessagePath: () => {},
    openLink: (url: string) => linksOpened.push(url),
    openPath: () => {},
    openMessageLink: () => {},
  },
});
mock.module('../src/store/panes.ts', { namedExports: { navigate: (route: any) => navigations.push(route) } });
mock.module('../src/store/send.ts', { namedExports: { sendOrDraft: async () => true, giveBackToComposer: () => {} } });
let openThreadImpl: () => Promise<void> = async () => undefined;
mock.module('../src/store/threads.ts', { namedExports: { openThread: () => openThreadImpl() } });
mock.module('../src/store/core.ts', {
  namedExports: {
    toast: (...args: any[]) => toasts.push(args),
    useStore: (sel: (s: any) => unknown) => sel({ route: { name: 'home' } }),
    threadTitle: (t: any) => (titled.push(t), t.title ?? null),
  },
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

async function choose(el: Element | null, value: string) {
  const w = (globalThis as any).window;
  await act(async () => {
    Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
    el!.dispatchEvent(new w.Event('change', { bubbles: true }));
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

const wait = (patch: any) => ({
  id: 'w',
  botId: 'b1',
  chatId: 'c1',
  kind: 'time',
  ref: null,
  prompt: 'p',
  dueAt: null,
  attempts: 0,
  maxAttempts: 0,
  status: 'open',
  createdAt: 1,
  updatedAt: 1,
  ...patch,
});
const run = (patch: any) => ({
  id: 'r',
  botId: 'b1',
  kind: 'look',
  chatId: 'c',
  status: 'done',
  note: null,
  startedAt: Date.now() - 60_000,
  endedAt: null,
  ...patch,
});
const ok = (b: MollyBot): MollyState => ({ ok: true, dir: '/tmp', bots: [b] });

test('Settings turns look around on, sets how often and its focus, and looks or tidies now', async (t) => {
  const calls: any[] = [];
  const on = bot({ settings: { ...bot().settings, lookAround: { ...bot().settings.lookAround, on: true } } });
  const { view } = await page(
    t,
    ok(on),
    {
      settings: async (...a: any[]) => (calls.push(['settings', ...a]), on),
      runNow: async (...a: any[]) => (calls.push(['run', ...a]), run({})),
    },
    'settings',
  );
  const root = view.host;
  assert.match(root.textContent ?? '', /on weekdays from 8:00 to 20:00/);
  const switches = () => root.querySelectorAll('button[role=switch]');
  await click(root.querySelector('button[aria-label="How often"]'));
  await click(byText(root, 'Every 2 hours'));
  const focus = root.querySelector('input[aria-label="Look for"]');
  await type(focus, 'Failing CI');
  await act(async () => focus!.dispatchEvent(new (globalThis as any).window.FocusEvent('focusout', { bubbles: true })));
  await click(byText(root, 'Look now'));
  await click(switches()[0]);
  await click(switches()[1]);
  await click(byText(root, 'Tidy now'));
  assert.deepEqual(calls, [
    ['settings', 'b1', { lookAround: { everyHours: 2 } }],
    ['settings', 'b1', { lookAround: { focus: 'Failing CI' } }],
    ['run', 'b1', 'look'],
    ['settings', 'b1', { lookAround: { on: false } }],
    ['settings', 'b1', { tidyUp: { on: false } }],
    ['run', 'b1', 'tidy'],
  ]);
});

test('a running run disables its button, a failed call is told, and every-day looks say so', async (t) => {
  toasts.length = 0;
  const b = bot({
    runs: [run({ status: 'running' }), run({ id: 'r2', kind: 'tidy', status: 'running' })],
    settings: {
      lookAround: { on: true, everyHours: 1, from: 9, to: 17, weekdaysOnly: false, focus: '' },
      tidyUp: { on: true, hour: 3 },
      asks: { mode: 'off', github: [], linear: [], slack: [], fullAccess: false },
      events: [],
      tools: [],
    },
  });
  const { view } = await page(
    t,
    ok(b),
    {
      runNow: async () => run({}),
      settings: async () => {
        throw new Error('nope');
      },
    },
    'settings',
  );
  const root = view.host;
  assert.match(root.textContent ?? '', /Suggests next steps from 9:00 to 17:00/);
  assert.equal((byText(root, 'Look now') as HTMLButtonElement).disabled, true);
  assert.equal((byText(root, 'Tidy now') as HTMLButtonElement).disabled, true);
  assert.match(root.querySelector('button[aria-label="How often"]')!.textContent ?? '', /Every hour/);
  await click(root.querySelectorAll('button[role=switch]')[0]);
  assert.match(String(toasts.at(-1)?.[0]), /Could not change look around: nope/);
});

test('Activity shows background runs and each kind of wait', async (t) => {
  const b = bot({
    runs: [run({ note: '2 moved', kind: 'tidy' }), run({ id: 'r2', status: 'failed' })],
    waits: [
      wait({ id: 'a', kind: 'pr', ref: 'https://github.com/a/b/pull/1', prompt: 'a/b#1', dueAt: Date.now() + 3_600_000 }),
      wait({ id: 'b', kind: 'pr', prompt: 'a/b#2' }),
      wait({ id: 'c', kind: 'repeat', ref: 'daily 09:00', prompt: 'Brief me', dueAt: Date.now() + 7_200_000 }),
      wait({ id: 'd', kind: 'repeat', ref: null, prompt: 'Odd' }),
      wait({ id: 'e', kind: 'time', prompt: 'Later', dueAt: Date.now() + 600_000 }),
      wait({ id: 'f', kind: 'time', prompt: 'Whenever' }),
    ],
  });
  const { view } = await page(t, ok(b), {}, 'activity');
  const text = view.host.textContent ?? '';
  assert.match(text, /Background runs/);
  assert.match(text, /Memory tidy-up · done · .* · 2 moved/);
  assert.match(text, /Look around · failed/);
  assert.match(text, /Pull request, until in 1h · a\/b#1/);
  assert.match(text, /Pull request, until it changes · a\/b#2/);
  assert.match(text, /daily 09:00, next in 2h · Brief me/);
  assert.match(text, /Repeats, next soon · Odd/);
  assert.match(text, /in 10 min · Later/);
  assert.match(text, /A wait · Whenever/);
});

test('Memory offers Undo on a tidy-up that is not undone yet', async (t) => {
  const undone: any[] = [];
  const b = bot({
    memoryHistory: [
      { id: 1, action: 'tidy', fact: 'Tidy-up moved 2 lines', lineIndex: -1, at: 1, undoneAt: null },
      { id: 2, action: 'tidy', fact: 'Tidy-up moved 1 line', lineIndex: -1, at: 1, undoneAt: 5 },
    ],
  });
  const { view } = await page(t, ok(b), { memoryUndo: async (...a: any[]) => (undone.push(a), null) }, 'memory');
  const undos = [...view.host.querySelectorAll('button')].filter((x) => x.textContent === 'Undo');
  assert.equal(undos.length, 1);
  await click(undos[0]);
  assert.deepEqual(undone, [['b1', 1]]);
});

const { HandToBotMenu } = await import('../src/components/bots/HandToBot.tsx');

test('Hand to bot lists the bots, hands the chat, and says who follows it', async (t) => {
  toasts.length = 0;
  const handed: any[] = [];
  useFakeNative(t, {
    molly: {
      state: async () => ok(bot()),
      onChanged: () => () => undefined,
      hand: async (...a: any[]) => {
        handed.push(a);
        if (a[1] === 'bad') throw new Error('gone');
        return {};
      },
    },
  });
  await refreshMolly();
  const view = await render(h(HandToBotMenu, { thread: { id: 'chat-1', title: 'Fix login' } as never }));
  const menu = view.host;
  assert.match(menu.textContent ?? '', /Hand to bot/);
  await click(byText(menu, 'Molly'));
  assert.deepEqual(handed, [['b1', 'chat-1', { title: 'Fix login' }]]);
  assert.deepEqual(titled.at(-1), { id: 'chat-1', title: 'Fix login' });
  assert.match(String(toasts.at(-1)?.[0]), /Molly follows this chat now/);
  const bad = await render(h(HandToBotMenu, { thread: { id: 'bad', title: null } as never }));
  await click(byText(bad.host, 'Molly'));
  assert.match(String(toasts.at(-1)?.[0]), /Could not hand the chat to Molly: gone/);
});

test('Hand to bot shows nothing when there are no bots', async (t) => {
  useFakeNative(t, { molly: { state: async () => ({ ok: true, dir: '/tmp', bots: [] }), onChanged: () => () => undefined } });
  await refreshMolly();
  const view = await render(h(HandToBotMenu, { thread: { id: 'c' } as never }));
  assert.equal(view.host.textContent, '');
});

const ask = (patch: any) => ({
  id: 'a1',
  botId: 'b1',
  source: 'github',
  externalId: 'e',
  threadKey: 't',
  threadUrl: null,
  actor: 'alice',
  actorName: null,
  text: 'please fix',
  status: 'held',
  chatId: null,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  ...patch,
});

test('Settings sets what the bot does with requests and who can ask, and shows a source that failed', async (t) => {
  const calls: any[] = [];
  const state: MollyState = { ok: true, dir: '/tmp', bots: [bot()], sources: { github: null, linear: 'Linear is not connected.' } };
  const { view } = await page(t, state, { settings: async (...a: any[]) => (calls.push(a), bot()) }, 'settings');
  const root = view.host;
  assert.match(root.textContent ?? '', /Start a comment with "\/molly"/);
  assert.match(root.textContent ?? '', /linear: Linear is not connected\./);
  assert.doesNotMatch(root.textContent ?? '', /github:/);
  await choose(root.querySelector('#bot-ask-mode'), 'on');
  await type(root.querySelector('#bot-ask-github'), 'alice, @Bob');
  await type(root.querySelector('#bot-ask-linear'), 'al@x.io');
  await click(byText(root, 'Save Who can ask'));
  const boxes = root.querySelectorAll('input[type=checkbox]');
  await click(boxes[boxes.length - 1]);
  assert.deepEqual(calls, [
    ['b1', { asks: { mode: 'on' } }],
    ['b1', { asks: { github: ['alice', '@Bob'], linear: ['al@x.io'], slack: [] } }],
    ['b1', { asks: { fullAccess: true } }],
  ]);
});

test('Activity lists requests with what the gate made of each, and Allow or Ignore for one held', async (t) => {
  toasts.length = 0;
  const calls: any[] = [];
  const b = bot({
    asks: [
      ask({}),
      ask({ id: 'a2', status: 'accepted', actorName: 'Bob B', source: 'linear' }),
      ask({ id: 'a3', status: 'observed' }),
      ask({ id: 'a4', status: 'refused' }),
    ],
  });
  const { view } = await page(
    t,
    ok(b),
    {
      askAllow: async (...a: any[]) => (calls.push(['allow', ...a]), ask({})),
      askIgnore: async (...a: any[]) => {
        calls.push(['ignore', ...a]);
        throw new Error('gone');
      },
    },
    'activity',
  );
  const text = view.host.textContent ?? '';
  assert.match(text, /alice on github · waiting for you/);
  assert.match(text, /Bob B on linear · answered/);
  assert.match(text, /would have answered/);
  assert.match(text, /ignored/);
  await click(byText(view.host, 'Allow alice'));
  await click(byText(view.host, 'Ignore'));
  assert.deepEqual(calls, [
    ['allow', 'b1', 'a1'],
    ['ignore', 'b1', 'a1'],
  ]);
  assert.match(String(toasts.at(-1)?.[0]), /Could not ignore it: gone/);
});

test('Slack: create the app, paste the tokens to connect, and disconnect once connected', async (t) => {
  const calls: any[] = [];
  const { view } = await page(
    t,
    ok(bot()),
    {
      slackManifest: async (...a: any[]) => (calls.push(['manifest', ...a]), { manifest: {}, url: 'https://api.slack.com/apps?new_app=1' }),
      slackConnect: async (...a: any[]) => (calls.push(['connect', ...a]), { set: true, connected: true, team: 'Acme', error: null }),
    },
    'settings',
  );
  const root = view.host;
  assert.match(root.textContent ?? '', /Slack.*Not connected/);
  await click(byText(root, 'Create the Slack app'));
  await type(root.querySelector('#bot-slack-app'), 'xapp-1');
  await type(root.querySelector('#bot-slack-bot'), 'xoxb-1');
  await type(root.querySelector('#bot-slack-owner'), 'UOWN');
  await click(byText(root, 'Connect'));
  assert.deepEqual(calls, [
    ['manifest', 'b1'],
    ['connect', 'b1', { appToken: 'xapp-1', botToken: 'xoxb-1', ownerId: 'UOWN' }],
  ]);
  assert.deepEqual(linksOpened, ['https://api.slack.com/apps?new_app=1']);
  assert.equal((root.querySelector('#bot-slack-app') as HTMLInputElement).value, '', 'the token is not kept on the page');
});

test('Slack shows its workspace and error, and disconnects', async (t) => {
  const calls: any[] = [];
  const b = bot({ slack: { set: true, connected: false, team: 'Acme', error: 'Slack apps.connections.open: invalid_auth' } });
  const { view } = await page(t, ok(b), { slackDisconnect: async (...a: any[]) => (calls.push(a), {}) }, 'settings');
  assert.match(view.host.textContent ?? '', /Saved, not connected · Slack apps\.connections\.open: invalid_auth/);
  await click(byText(view.host, 'Disconnect Slack'));
  assert.deepEqual(calls, [['b1']]);
  const live = bot({ slack: { set: true, connected: true, team: null, error: null } });
  const again = await page(t, ok(live), {}, 'settings');
  assert.match(again.view.host.textContent ?? '', /Connected to Slack\./);
});

const { NewBot } = await import('../src/components/bots/NewBot.tsx');

test('New bot: a template fills the name and purpose left empty and is sent; a written one is sent as written', async (t) => {
  navigations.length = 0;
  const calls: any[] = [];
  useFakeNative(t, {
    molly: {
      state: async () => ok(bot()),
      onChanged: () => () => undefined,
      create: async (input: any) => {
        calls.push(input);
        if (input.name === 'Bad') throw new Error('taken');
        return bot({ id: 'b9' });
      },
    },
  });
  const view = await render(h(NewBot, { first: false }));
  const root = view.host;
  assert.match(root.textContent ?? '', /New bot/);
  assert.equal((byText(root, 'Create the bot') as HTMLButtonElement).disabled, true);
  await pick(root, 'Start from', 'Pull request review');
  assert.match(root.textContent ?? '', /Reviews pull requests[^]*It watches pull requests waiting on your review/);
  await click(byText(root, 'Create Pull request review'));
  assert.deepEqual(calls.at(-1), { template: 'pr-review', permission: 'default' });
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b9' });
  await type(root.querySelector('#first-bot-name'), 'Bad');
  await type(root.querySelector('#first-bot-purpose'), 'Mine');
  await click(byText(root, 'Create Bad'));
  assert.deepEqual(calls.at(-1), { name: 'Bad', purpose: 'Mine', template: 'pr-review', permission: 'default' });
  assert.match(String(toasts.at(-1)?.[0]), /Could not create the bot: taken/);
  const first = await render(h(NewBot, { first: true }));
  assert.match(first.host.textContent ?? '', /Meet your first bot/);
});

test('Settings: a bot is given gateway servers and its event automations are listed and removed; webhooks are made with their URL shown once', async (t) => {
  toasts.length = 0;
  const calls: any[] = [];
  const events = [
    { id: 'e1', source: 'github', event: 'ci_failed', prompt: 'Look at CI' },
    { id: 'h1', source: 'webhook', event: '123e4567-e89b-12d3-a456-426614174000', prompt: 'Deploy came' },
  ];
  const b = bot({ settings: { ...bot().settings, events, tools: ['k1'] } });
  const state: MollyState = {
    ok: true,
    dir: '/tmp',
    bots: [b],
    toolServers: [
      { key: 'k1', name: 'Sentry', status: 'ready' },
      { key: 'k2', name: 'Vercel', status: 'off' },
    ],
  };
  const { view } = await page(
    t,
    state,
    {
      settings: async (...a: any[]) => (calls.push(['settings', ...a]), b),
      hookCreate: async (...a: any[]) => {
        calls.push(['hook', ...a]);
        if (a[1].name === 'Bad') throw new Error('signed out');
        return { id: 'h2', url: 'https://m/api/hooks/secret' };
      },
      hookRemove: async (...a: any[]) => (calls.push(['unhook', ...a]), b),
    },
    'settings',
  );
  const root = view.host;
  assert.match(root.textContent ?? '', /Sentry\s*ready[^]*Vercel\s*off/);
  assert.match(root.textContent ?? '', /github: ci_failed\s*Look at CI/);
  const tools = ['Sentry', 'Vercel'].map((name) => root.querySelector(`button[role=switch][aria-label="${name}"]`));
  await click(tools[0]);
  await click(tools[1]);
  const removes = [...root.querySelectorAll('button')].filter((x) => x.textContent === 'Remove');
  await click(removes[0]);
  await click(removes[1]);
  await type(root.querySelector('#bot-hook-name'), 'Deploys');
  await type(root.querySelector('#bot-hook-prompt'), 'Check it');
  await click(byText(root, 'Make a webhook'));
  assert.match(root.textContent ?? '', /not shown again: https:\/\/m\/api\/hooks\/secret/);
  await type(root.querySelector('#bot-hook-name'), 'Bad');
  await type(root.querySelector('#bot-hook-prompt'), 'x');
  await click(byText(root, 'Make a webhook'));
  assert.deepEqual(calls, [
    ['settings', 'b1', { tools: [] }],
    ['settings', 'b1', { tools: ['k1', 'k2'] }],
    ['settings', 'b1', { events: [events[1]] }],
    ['unhook', 'b1', events[1].event],
    ['hook', 'b1', { name: 'Deploys', prompt: 'Check it' }],
    ['hook', 'b1', { name: 'Bad', prompt: 'x' }],
  ]);
  assert.match(String(toasts.at(-1)?.[0]), /Could not make the webhook: signed out/);
});

test('Settings with no gateway servers says where to add one, and a bot with no automations says so', async (t) => {
  const { view } = await page(t, ok(bot()), {}, 'settings');
  assert.match(view.host.textContent ?? '', /No servers yet[^]*None yet\./);
});

test('with requests and Slack off, Settings shows neither card; with only requests on, no Slack card', async (t) => {
  flagsOff.add('molly.asks');
  flagsOff.add('molly.slack');
  t.after(() => flagsOff.clear());
  const off = await page(t, ok(bot()), {}, 'settings');
  assert.doesNotMatch(off.view.host.textContent ?? '', /Requests from outside|Create the Slack app|Webhooks/);
  flagsOff.delete('molly.asks');
  const asksOnly = await page(t, ok(bot()), {}, 'settings');
  assert.match(asksOnly.view.host.textContent ?? '', /Requests from outside/);
  assert.doesNotMatch(asksOnly.view.host.textContent ?? '', /Create the Slack app/);
});
