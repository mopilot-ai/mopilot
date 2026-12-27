// A bot's Chat tab, which the Bots page opens first: the greeting and composer before the Home Chat exists, the first message opening that chat and going into it, starter prompts, the Home Chat filling the page with a Needs-you line, and the header's New chat.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act } from 'react';
import { render, click, byText, press, flush } from './support/shell-chrome-kit.ts';
import { useFakeNative } from './support/ports/native.ts';
import type { MollyBot, MollyState } from '../shared/model/molly';
import { stubBotLeaves } from './support/botLeaves.ts';

const navigations: any[] = [];
const toasts: any[] = [];
const sent: unknown[][] = [];
stubBotLeaves(mock);
mock.module('../src/lib/flags.ts', {
  namedExports: { useFlag: () => true, useEnabledHarnesses: () => ['codex', 'claude'] },
});
mock.module('../src/session/open.ts', {
  namedExports: { openFile: () => {}, openMessagePath: () => {}, openLink: () => undefined, openPath: () => {}, openMessageLink: () => {} },
});
mock.module('../src/store/panes.ts', { namedExports: { navigate: (route: any) => navigations.push(route) } });
const givenBack: unknown[][] = [];
mock.module('../src/store/send.ts', {
  namedExports: {
    sendOrDraft: async (...a: unknown[]) => (sent.push(a), true),
    giveBackToComposer: (...a: unknown[]) => givenBack.push(a),
  },
});
let openThreadImpl: (id: string) => Promise<void> = async () => undefined;
const opened: string[] = [];
mock.module('../src/store/threads.ts', { namedExports: { openThread: (id: string) => (opened.push(id), openThreadImpl(id)) } });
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
    soul: '# Molly',
    soulDescription: null,
    memoryLines: 0,
    memoryOmitted: 0,
    memoryFacts: [],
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
const { chatRoute } = await import('../src/components/bots/parts.tsx');
const { starters } = await import('../src/components/bots/BotHomeChat.tsx');

async function page(t: any, state: MollyState, extra: any = {}, route: any = { name: 'bots' }) {
  // biome-ignore lint/correctness/useHookAtTopLevel: a test helper installs the bridge's fake for the rest of the test
  const native = useFakeNative(t, { molly: { state: async () => state, onChanged: () => () => undefined, ...extra } });
  await refreshMolly();
  const view = await render(h(BotsRoute, { route }));
  return { native, view };
}

const reset = () => {
  navigations.length = 0;
  toasts.length = 0;
  sent.length = 0;
  opened.length = 0;
  givenBack.length = 0;
  openThreadImpl = async () => undefined;
};

test('a bot opens on its Chat tab: a greeting, a composer and starters, and the first message opens the Home Chat and goes into it', async (t) => {
  reset();
  const { native, view } = await page(
    t,
    { ok: true, dir: '/tmp', bots: [bot(), bot({ id: 'b2', name: 'Scout' })] },
    { openChat: async () => ({ chatId: 'c1', created: true }) },
  );
  const text = view.host.textContent ?? '';
  assert.match(text, /Hi, I'm Molly\./);
  assert.match(text, /Your coding work, delegated\./);
  assert.match(text, /What can you help me with\?/);
  assert.equal(byText(view.host, 'Chat').getAttribute('aria-selected'), 'true');
  const box = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
  assert.equal(box.getAttribute('aria-label'), 'Message Molly');
  const sendButton = view.host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!;
  assert.equal(sendButton.disabled, true);

  // Shift+Enter is a new line, and an empty box sends nothing
  await press(box, 'Enter');
  await typeArea(box, 'Fix the flaky login test');
  await press(box, 'Enter', { shiftKey: true });
  await press(box, 'a');
  assert.equal(native.callsTo('molly.openChat').length, 0);

  await press(box, 'Enter');
  assert.deepEqual((native.callsTo('molly.openChat')[0] as any).slice(0, 2), ['b1', 'home']);
  // it waits behind the first-run turn, whatever the person's follow-up setting
  assert.deepEqual(sent, [['c1', 'Fix the flaky login test', { steer: false, human: true, typed: true }]]);
  // sent, so not also put back in the chat's composer
  assert.deepEqual(givenBack, []);
  // the chat it opened fills the page before main's next view lists it
  assert.match(view.host.textContent ?? '', /chat c1/);
  assert.deepEqual(opened, ['c1']);
  // another bot's Chat tab does not show the chat this one just opened
  await view.rerender(h(BotsRoute, { route: { name: 'bots', botId: 'b2' } }));
  assert.match(view.host.textContent ?? '', /Hi, I'm Scout\./);
  assert.doesNotMatch(view.host.textContent ?? '', /chat c1/);
  await view.unmount();
});

test('a starter sends itself, the form sends on submit, and a Home Chat that cannot open keeps the words', async (t) => {
  reset();
  const first = await page(t, { ok: true, dir: '/tmp', bots: [bot()] }, { openChat: async () => ({ chatId: 'c1', created: true }) });
  await click(byText(first.view.host, 'What needs my attention today?'));
  // a starter is the app's words: the person's turn, but nothing they typed
  assert.deepEqual(sent, [['c1', 'What needs my attention today?', { steer: false, human: true, typed: false }]]);
  await first.view.unmount();

  reset();
  const failing = await page(
    t,
    { ok: true, dir: '/tmp', bots: [bot({ purpose: '' })] },
    {
      openChat: async () => {
        throw new Error('no harness');
      },
    },
  );
  assert.match(failing.view.host.textContent ?? '', /What should we work on\?/);
  const box = failing.view.host.querySelector<HTMLTextAreaElement>('textarea')!;
  await typeArea(box, 'Hello');
  await click(failing.view.host.querySelector('button[aria-label="Send"]'));
  assert.equal(sent.length, 0);
  assert.match(String(toasts.at(-1)?.[0]), /Could not open the Home Chat: no harness/);
  assert.equal(failing.view.host.querySelector<HTMLTextAreaElement>('textarea')!.value, 'Hello');
  await failing.view.unmount();
});

test("the starters lead with the bot's template, three at most", () => {
  assert.deepEqual(starters(bot()), ['What can you help me with?', 'What needs my attention today?', 'Remember something for me']);
  const fromTemplate = starters(bot({ settings: { ...bot().settings, template: 'pr-review' } }));
  assert.deepEqual(fromTemplate, ['Start on pull request review', 'What can you help me with?', 'What needs my attention today?']);
  assert.equal(starters(bot({ settings: { ...bot().settings, template: 'gone' } })).length, 3);
});

test('the Home Chat fills the Chat tab, with one line while items need the owner, and an error when it cannot open', async (t) => {
  reset();
  const home = [{ chatId: 'h1', role: 'home' as const, item: null, at: 1, kind: 'codex' }];
  const one = await page(t, { ok: true, dir: '/tmp', bots: [bot({ chats: home, counts: { ...bot().counts, needs_you: 1 } })] });
  assert.match(one.view.host.textContent ?? '', /chat h1/);
  assert.equal(one.view.host.querySelector('textarea'), null);
  assert.match(one.view.host.textContent ?? '', /An item needs you/);
  await click(byText(one.view.host, 'Review'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'home' });
  await one.view.unmount();

  const many = await page(t, { ok: true, dir: '/tmp', bots: [bot({ chats: home, counts: { ...bot().counts, needs_you: 3 } })] });
  assert.match(many.view.host.textContent ?? '', /Items need you/);
  await many.view.unmount();

  const none = await page(t, { ok: true, dir: '/tmp', bots: [bot({ chats: home })] });
  assert.doesNotMatch(none.view.host.textContent ?? '', /need you/);
  await none.view.unmount();

  openThreadImpl = async () => {
    throw new Error('the chat is gone');
  };
  const broken = await page(t, { ok: true, dir: '/tmp', bots: [bot({ chats: home })] });
  await flush();
  assert.match(broken.view.host.textContent ?? '', /the chat is gone/);
  assert.doesNotMatch(broken.view.host.textContent ?? '', /chat h1/);
  await broken.view.unmount();
});

test("the header's New chat opens a side chat, and one that fails stays put", async (t) => {
  reset();
  const ok = await page(
    t,
    { ok: true, dir: '/tmp', bots: [bot()] },
    { openChat: async () => ({ chatId: 's1', created: true }) },
    { name: 'bots', tab: 'memory' },
  );
  await click(ok.view.host.querySelector('button[aria-label="New chat"]'));
  assert.deepEqual((ok.native.callsTo('molly.openChat')[0] as any).slice(0, 2), ['b1', 'side']);
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chats', chatId: 's1' });
  await click(byText(ok.view.host, 'Chat'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'b1', tab: 'chat' });
  await ok.view.unmount();

  reset();
  const failing = await page(
    t,
    { ok: true, dir: '/tmp', bots: [bot()] },
    {
      openChat: async () => {
        throw new Error('busy');
      },
    },
  );
  await click(failing.view.host.querySelector('button[aria-label="New chat"]'));
  assert.equal(navigations.length, 0);
  assert.match(String(toasts.at(-1)?.[0]), /Could not open a new chat: busy/);
  assert.equal(failing.view.host.querySelector<HTMLButtonElement>('button[aria-label="New chat"]')!.disabled, false);
  await failing.view.unmount();
});

test('a chat opens where it belongs: the Home Chat in the Chat tab, any other in Chats', () => {
  const b = bot();
  assert.deepEqual(chatRoute(b, { chatId: 'h1', role: 'home' }), { name: 'bots', botId: 'b1', tab: 'chat' });
  assert.deepEqual(chatRoute(b, { chatId: 'w1', role: 'worker' }), { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'w1' });
  assert.deepEqual(chatRoute(b, { chatId: 'x', role: null }), { name: 'bots', botId: 'b1', tab: 'chats', chatId: 'x' });
});

/** A promise the test settles. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test('a starter keeps what was typed: it moves to the Home Chat composer, and the starter ignores clicks while it sends', async (t) => {
  reset();
  const open = deferred<{ chatId: string; created: boolean }>();
  const { native, view } = await page(t, { ok: true, dir: '/tmp', bots: [bot()] }, { openChat: () => open.promise });
  await typeArea(view.host.querySelector('textarea'), 'Draft words');
  await click(byText(view.host, 'What can you help me with?'));
  // still sending: the starter stays focusable but marked, and a second click opens nothing more
  const starter = byText(view.host, 'What can you help me with?');
  assert.equal(starter.getAttribute('aria-disabled'), 'true');
  assert.equal(starter.hasAttribute('disabled'), false);
  await click(starter);
  assert.equal(native.callsTo('molly.openChat').length, 1);
  await act(async () => open.resolve({ chatId: 'c1', created: true }));
  await flush();
  assert.deepEqual(sent, [['c1', 'What can you help me with?', { steer: false, human: true, typed: false }]]);
  assert.deepEqual(givenBack, [['c1', 'Draft words']]);
  assert.match(view.host.textContent ?? '', /chat c1/);
  await view.unmount();
});

test('a Home Chat main opens on its own (a hand-off, another bot) takes the greeting’s place and keeps what was typed', async (t) => {
  reset();
  let state: MollyState = { ok: true, dir: '/tmp', bots: [bot()] };
  const native = useFakeNative(t, { molly: { state: async () => state, onChanged: () => () => undefined } });
  await refreshMolly();
  const view = await render(h(BotsRoute, { route: { name: 'bots' } }));
  await typeArea(view.host.querySelector('textarea'), 'half a thought');
  state = { ok: true, dir: '/tmp', bots: [bot({ chats: [{ chatId: 'h1', role: 'home', item: null, at: 1, kind: 'codex' }] })] };
  await act(async () => {
    await refreshMolly();
  });
  await flush();
  assert.match(view.host.textContent ?? '', /chat h1/);
  assert.deepEqual(givenBack, [['h1', 'half a thought']]);
  assert.equal(native.callsTo('molly.openChat').length, 0);
  await view.unmount();

  // an empty box gives nothing back
  reset();
  const quiet = await page(t, state);
  assert.deepEqual(givenBack, []);
  await quiet.view.unmount();
});

test('a view that lists the Home Chat while it is still opening neither puts the sent words back nor sends them twice', async (t) => {
  reset();
  let state: MollyState = { ok: true, dir: '/tmp', bots: [bot()] };
  const open = deferred<{ chatId: string; created: boolean }>();
  useFakeNative(t, { molly: { state: async () => state, onChanged: () => () => undefined, openChat: () => open.promise } });
  await refreshMolly();
  const view = await render(h(BotsRoute, { route: { name: 'bots' } }));
  const box = view.host.querySelector<HTMLTextAreaElement>('textarea')!;
  await typeArea(box, 'Fix the test');
  await press(box, 'Enter');
  // main made the Home Chat and said so before its first-run turn was queued and openChat returned
  state = { ok: true, dir: '/tmp', bots: [bot({ chats: [{ chatId: 'c1', role: 'home', item: null, at: 1, kind: 'codex' }] })] };
  await act(async () => {
    await refreshMolly();
  });
  await flush();
  assert.match(view.host.textContent ?? '', /chat c1/);
  await act(async () => open.resolve({ chatId: 'c1', created: true }));
  await flush();
  assert.deepEqual(givenBack, []);
  assert.deepEqual(sent, [['c1', 'Fix the test', { steer: false, human: true, typed: true }]]);
  await view.unmount();
});

test('a New chat still opening when the person moves to another bot neither pulls them back nor holds that bot up', async (t) => {
  reset();
  const open = deferred<{ chatId: string; created: boolean }>();
  const { view } = await page(
    t,
    { ok: true, dir: '/tmp', bots: [bot(), bot({ id: 'b2', name: 'Scout' })] },
    { openChat: () => open.promise },
  );
  await click(view.host.querySelector('button[aria-label="New chat"]'));
  assert.equal(view.host.querySelector<HTMLButtonElement>('button[aria-label="New chat"]')!.disabled, true);
  await view.rerender(h(BotsRoute, { route: { name: 'bots', botId: 'b2' } }));
  assert.match(view.host.textContent ?? '', /Scout/);
  assert.equal(view.host.querySelector<HTMLButtonElement>('button[aria-label="New chat"]')!.disabled, false);
  await act(async () => open.resolve({ chatId: 's1', created: true }));
  await flush();
  assert.deepEqual(navigations, []);
  await view.unmount();
});
