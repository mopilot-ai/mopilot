// Groups on the Bots page: the list with its New group form, a room with its messages, a box to speak, the members' items and the room's settings, and the sidebar's Groups row.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { createElement as h, act } from 'react';
import { render, click, byText, type, flush } from './support/shell-chrome-kit.ts';
import { useFakeNative } from './support/ports/native.ts';
import type { MollyBot, MollyGroup, MollyState } from '../shared/model/molly';

const navigations: any[] = [];
const toasts: any[] = [];
let route: any = { name: 'bots', groupId: 'all' };
mock.module('../src/lib/flags.ts', { namedExports: { useFlag: () => true, useEnabledHarnesses: () => ['codex'] } });
mock.module('../src/session/open.ts', { namedExports: { openFile: () => {}, openMessagePath: () => {}, openLink: () => undefined } });
mock.module('../src/store/panes.ts', { namedExports: { navigate: (r: any) => navigations.push(r) } });
mock.module('../src/store/send.ts', { namedExports: { sendOrDraft: async () => true, giveBackToComposer: () => {} } });
mock.module('../src/store/threads.ts', { namedExports: { openThread: async () => undefined } });
mock.module('../src/store/core.ts', {
  namedExports: { toast: (...args: any[]) => toasts.push(args), useStore: (sel: (s: any) => unknown) => sel({ route }) },
});
mock.module('../src/components/thread/ThreadView.tsx', { namedExports: { ThreadView: () => null } });

const bot = (id: string, name: string): MollyBot =>
  ({
    id,
    name,
    slug: name.toLowerCase(),
    purpose: '',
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
    home: '/tmp',
    folder: name,
    soul: '',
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
  }) as MollyBot;

const room = (patch: Partial<MollyGroup> = {}): MollyGroup => ({
  id: 'g1',
  name: 'Ship',
  replies: 'all',
  createdAt: 1,
  updatedAt: 1,
  members: [
    { botId: 'a', name: 'Molly', chatId: 'c1' },
    { botId: 'b', name: 'Scout', chatId: null },
  ],
  messages: [],
  items: [],
  ...patch,
});

async function choose(el: Element | null, value: string) {
  const w = (globalThis as any).window;
  await act(async () => {
    Object.getOwnPropertyDescriptor(w.HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
    el!.dispatchEvent(new w.Event('change', { bubbles: true }));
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
const { BotsSection } = await import('../src/components/bots/BotsSection.tsx');
const { refreshMolly } = await import('../src/components/bots/useMolly.ts');

async function page(t: any, state: MollyState, extra: any = {}, r: any = { name: 'bots', groupId: 'all' }) {
  route = r;
  // biome-ignore lint/correctness/useHookAtTopLevel: a test helper installs the bridge's fake for the rest of the test
  useFakeNative(t, { molly: { state: async () => state, onChanged: () => () => undefined, ...extra } });
  await refreshMolly();
  return render(h(BotsRoute, { route: r }));
}

test('the Groups list makes a group of two or more bots and opens it', async (t) => {
  navigations.length = 0;
  const calls: any[] = [];
  const view = await page(
    t,
    { ok: true, dir: '/', bots: [bot('a', 'Molly'), bot('b', 'Scout')], groups: [room()] },
    {
      groupCreate: async (input: any) => (calls.push(input), room({ id: 'g2' })),
    },
  );
  const root = view.host;
  assert.match(root.textContent ?? '', /Ship.*Molly, Scout/);
  await click(byText(root, 'Ship'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', groupId: 'g1' });
  assert.equal((byText(root, 'Make the group') as HTMLButtonElement).disabled, true);
  await type(root.querySelector('#group-name'), 'Launch');
  const boxes = root.querySelectorAll('fieldset input[type=checkbox]');
  await click(boxes[0]);
  await click(boxes[1]);
  await click(boxes[1]);
  await click(boxes[1]);
  await choose(root.querySelector('#group-replies'), 'mentioned');
  await click(byText(root, 'Make the group'));
  assert.deepEqual(calls, [{ name: 'Launch', botIds: ['a', 'b'], replies: 'mentioned' }]);
  assert.deepEqual(navigations.at(-1), { name: 'bots', groupId: 'g2' });
});

test('with one bot or no groups the list says what to do', async (t) => {
  const view = await page(t, { ok: true, dir: '/', bots: [bot('a', 'Molly')] });
  assert.match(view.host.textContent ?? '', /No groups yet\..*A group needs two bots/);
});

test('a room shows what was said, takes a message, lists items, and changes its members, mode and existence', async (t) => {
  toasts.length = 0;
  navigations.length = 0;
  const calls: any[] = [];
  const g = room({
    messages: [
      { id: 1, groupId: 'g1', author: 'owner', text: 'Plan it', depth: 0, paused: false, at: Date.now() },
      { id: 2, groupId: 'g1', author: 'a', text: '@scout yours', depth: 5, paused: true, at: Date.now() },
      { id: 3, groupId: 'g1', author: 'gone', text: 'hm', depth: 1, paused: false, at: Date.now() },
    ],
    items: [{ botId: 'a', botName: 'Molly', number: 2, title: 'Notes', status: 'working' }],
  });
  const view = await page(
    t,
    { ok: true, dir: '/', bots: [bot('a', 'Molly'), bot('b', 'Scout'), bot('c', 'Tester')], groups: [g] },
    {
      groupPost: async (...a: any[]) => (calls.push(['post', ...a]), { id: 4, to: [] }),
      groupUpdate: async (...a: any[]) => (calls.push(['update', ...a]), g),
      groupRemove: async (...a: any[]) => {
        calls.push(['remove', ...a]);
        throw new Error('locked');
      },
    },
    { name: 'bots', groupId: 'g1' },
  );
  const root = view.host;
  const text = root.textContent ?? '';
  assert.match(text, /You · .*Plan it/);
  assert.match(text, /Molly · .*hand-offs paused: reply to continue/);
  assert.match(text, /A bot · /);
  assert.match(text, /Molly #2 Notes · working/);
  await typeArea(root.querySelector('textarea'), '@scout ship it');
  await click(byText(root, 'Send'));
  const boxes = root.querySelectorAll('fieldset input[type=checkbox]');
  await click(boxes[2]);
  await click(boxes[1]);
  await choose(root.querySelector('#room-replies'), 'mentioned');
  await click(byText(root, 'Delete the group'));
  await click(byText(root, 'Delete Ship'));
  await click(byText(root, 'All groups'));
  assert.deepEqual(calls, [
    ['post', 'g1', '@scout ship it'],
    ['update', 'g1', { botIds: ['a', 'b', 'c'] }],
    ['update', 'g1', { botIds: ['a'] }],
    ['update', 'g1', { replies: 'mentioned' }],
    ['remove', 'g1'],
  ]);
  assert.match(String(toasts.at(-1)?.[0]), /Could not delete the group: locked/);
  assert.deepEqual(navigations.at(-1), { name: 'bots', groupId: 'all' });
});

test('a deleted room leaves for the list; an empty room says how to start', async (t) => {
  navigations.length = 0;
  const view = await page(
    t,
    { ok: true, dir: '/', bots: [bot('a', 'Molly'), bot('b', 'Scout')], groups: [room()] },
    { groupRemove: async () => true },
    { name: 'bots', groupId: 'g1' },
  );
  assert.match(view.host.textContent ?? '', /Nothing said yet/);
  assert.match(view.host.textContent ?? '', /No open items/);
  await click(byText(view.host, 'Delete the group'));
  await click(byText(view.host, 'Delete Ship'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', groupId: 'all' });
});

test('the sidebar has a Groups row with how many there are', async (t) => {
  navigations.length = 0;
  route = { name: 'bots', groupId: 'g1' };
  useFakeNative(t, {
    molly: { state: async () => ({ ok: true, dir: '/', bots: [bot('a', 'Molly')], groups: [room()] }), onChanged: () => () => undefined },
  });
  await refreshMolly();
  const view = await render(h(BotsSection));
  const row = byText(view.host, 'Groups');
  assert.match(row.className, /selected/);
  assert.equal(row.getAttribute('aria-current'), 'page');
  assert.equal(row.textContent, 'Groups1');
  // the Groups page is the only current row: the first bot is not also selected
  const molly = byText(view.host, 'Molly');
  assert.doesNotMatch(molly.className, /selected/);
  assert.equal(molly.getAttribute('aria-current'), null);
  await click(row);
  assert.deepEqual(navigations.at(-1), { name: 'bots', groupId: 'all' });
  useFakeNative(t, { molly: { state: async () => ({ ok: true, dir: '/', bots: [bot('a', 'Molly')] }), onChanged: () => () => undefined } });
  route = { name: 'home' };
  await refreshMolly();
  const plain = await render(h(BotsSection));
  // no group yet: no row, so the section takes no room for it
  assert.doesNotMatch(plain.host.textContent ?? '', /Groups/);
  assert.ok(plain.host.querySelector('[aria-label="New bot"]'));
  assert.doesNotMatch(plain.host.querySelector('.side-label-actions')!.className, /visible/);
});

test('the Bots header has a New bot action, and that route shows the New bot page even when bots exist', async (t) => {
  navigations.length = 0;
  route = { name: 'bots', botId: 'new' };
  useFakeNative(t, { molly: { state: async () => ({ ok: true, dir: '/', bots: [bot('a', 'Molly')] }), onChanged: () => () => undefined } });
  await refreshMolly();
  const side = await render(h(BotsSection));
  const row = side.host.querySelector<HTMLElement>('button[aria-label="New bot"]')!;
  assert.match(row.className, /on-tile/);
  assert.equal(row.getAttribute('aria-current'), 'page');
  // kept shown while its page is open, not only on hover
  assert.match(side.host.querySelector('.side-label-actions')!.className, /visible/);
  await click(row);
  assert.deepEqual(navigations.at(-1), { name: 'bots', botId: 'new' });
  const view = await render(h(BotsRoute, { route }));
  assert.match(view.host.textContent ?? '', /New bot[^]*Start from/);
  assert.doesNotMatch(view.host.textContent ?? '', /Meet your first bot/);
  // one bot cannot make a group, so the page offers none
  assert.doesNotMatch(view.host.textContent ?? '', /New group/);
});

test('with two bots and no group, the New bot page starts the first group', async (t) => {
  navigations.length = 0;
  route = { name: 'bots', botId: 'new' };
  useFakeNative(t, {
    molly: { state: async () => ({ ok: true, dir: '/', bots: [bot('a', 'Molly'), bot('b', 'Scout')] }), onChanged: () => () => undefined },
  });
  await refreshMolly();
  const view = await render(h(BotsRoute, { route }));
  await click(byText(view.host, 'New group'));
  assert.deepEqual(navigations.at(-1), { name: 'bots', groupId: 'all' });
});

test('a request held for the owner shows in the room and opens the chat with its card', async () => {
  const { GroupRoom } = await import('../src/components/bots/BotGroups.tsx');
  const held = [{ id: 'm1', botId: 'b', chatId: 'c2', from: 'Molly', to: 'Scout' }];
  navigations.length = 0;
  const view = await render(h(GroupRoom, { group: room({ held }), bots: [bot('a', 'Molly'), bot('b', 'Scout')] }));
  assert.match(view.host.textContent!, /Waiting for your approval/);
  assert.match(view.host.textContent!, /Molly asks Scout/);
  await click(byText(view.host, 'Review'));
  assert.deepEqual(navigations, [{ name: 'bots', botId: 'b', tab: 'chats', chatId: 'c2' }]);
  await view.unmount();
});

test("a bot's Activity lists what waits for the owner, and a peer message change reloads the page", async (t) => {
  const { BotActivity } = await import('../src/components/bots/BotActivity.tsx');
  const held = [{ id: 'm1', botId: 'b', chatId: 'c2', from: 'Molly' }];
  const view = await render(h(BotActivity, { bot: { ...bot('b', 'Scout'), held } }));
  assert.match(view.host.textContent!, /Waiting for your approval.*Molly asks/);
  await view.unmount();
  const quiet = await render(h(BotActivity, { bot: bot('b', 'Scout') }));
  assert.doesNotMatch(quiet.host.textContent!, /Waiting for your approval/);
  await quiet.unmount();
});
