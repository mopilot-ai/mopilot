// The Chats home in the states a small account never shows: quiet chats and small projects behind their folds, a sub-chat that waits, the filter by computer, and a phone out of space.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, click, createElement, createRoot, flush } from './support/phone/component-kit';
import { withLayout } from './support/phone/home-layout';
import { scripted } from './support/phone/m3';

const at = (name: string) => import(`../mobile/src/${name}`);
const { ChatList } = await at('screens/ChatList');
const { Home } = await at('screens/Home');
const { useHomeView } = await at('components/HomeOverlay');
const { useHomeFolds } = await at('useHomeFolds');
const { MobileApp } = await at('MobileApp');
const { NO_ROOM_LINE } = await at('relayRefused');
const ByProject = withLayout(ChatList, useHomeFolds, 'project');

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});
async function draw(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await flush();
  return host;
}
const DAY = 86_400_000;
const NOW = Date.now();
const chat = (id: string, project: string, more: object = {}) => ({
  id,
  title: id,
  state: 'idle',
  at: NOW,
  project,
  projectId: `p-${project}`,
  ...more,
});
const rows = (host: HTMLElement) =>
  [...host.querySelectorAll('button[aria-label^="Open chat"]')].map((b) => b.getAttribute('aria-label')!.replace('Open chat ', ''));

test('chats still for days wait behind Quiet, and projects of one idle chat behind Other projects, each a tap away', async () => {
  const chats = [
    chat('Busy', 'P1', { state: 'running' }),
    chat('Old one', 'P1', { at: NOW - 9 * DAY }),
    chat('Old two', 'P1', { at: NOW - 10 * DAY }),
    ...['P2', 'P3', 'P4', 'P5', 'P6'].map((p, i) => chat(`Work ${p}`, p, { state: 'running', at: NOW - i })),
    chat('Small seven', 'P7', { at: NOW - DAY }),
    chat('Small eight', 'P8', { at: NOW - DAY - 1 }),
  ];
  const host = await draw(createElement(ByProject, { chats, failed: false, busy: false, open: () => {} }));
  const first = rows(host);
  assert.equal(first.includes('Old one') || first.includes('Small seven'), false);
  await click('Quiet (2) in P1');
  assert.deepEqual(rows(host).slice(0, 3), ['Busy', 'Old one', 'Old two']);
  await click('Quiet (2) in P1');
  assert.deepEqual(rows(host), first);
  await click('Other projects (2)');
  assert.deepEqual(rows(host).slice(-2), ['Small seven', 'Small eight']);
  await click('Other projects (2)');
  assert.deepEqual(rows(host), first);
});

test('Review beside Needs input starts with the first chat that waits', async () => {
  const reviewed: string[] = [];
  const chats = [chat('First', 'App', { state: 'waiting' }), chat('Second', 'Web', { state: 'waiting' })];
  await draw(createElement(ByProject, { chats, failed: false, busy: false, open: () => {}, review: (id: string) => reviewed.push(id) }));
  await click('Review');
  assert.deepEqual(reviewed, ['First']);
});

test('a chat whose sub-chat waits opens that sub-chat; one that waits itself opens itself', async () => {
  const opened: string[] = [];
  const chats = [
    chat('Parent', 'App'),
    chat('Child', 'App', { state: 'waiting', parentId: 'Parent' }),
    chat('Asks', 'App', { state: 'waiting' }),
    chat('Helper', 'App', { state: 'waiting', parentId: 'Asks' }),
  ];
  const host = await draw(createElement(ByProject, { chats, failed: false, busy: false, open: (id: string) => opened.push(id) }));
  await click('Open chat Parent');
  await click('Open chat Asks');
  assert.deepEqual(opened, ['Child', 'Asks']);
  const fold = [...host.querySelectorAll('button')].find((b) => /^1 sub-chat/.test(b.getAttribute('aria-label') ?? ''))!;
  await act(async () => fold.click());
  assert.ok(rows(host).some((title) => title === 'Child' || title === 'Helper'));
  await act(async () => fold.click());
  assert.deepEqual(rows(host).sort(), ['Asks', 'Parent']);
});

test('the computer chosen in the view menu is named under the title, and a tap shows all of them again', async () => {
  const chosen: (string | null)[] = [];
  const computers = [
    { id: 'local', name: 'Studio Mac' },
    { id: 'h1', name: 'Build box' },
  ];
  const Chooses = ({ computer }: { computer: string | null }) => {
    useHomeView({
      layout: 'project',
      chooseLayout() {},
      computers,
      computer,
      chooseComputer: (id: string | null) => chosen.push(id),
    } as any);
    return null;
  };
  const home = (computer: string | null) => draw(createElement(Home, null, createElement(Chooses, { computer })));
  assert.doesNotMatch((await home(null)).textContent!, /Build box/);
  assert.match((await home('h1')).textContent!, /Build box/);
  await click('Show all computers');
  assert.deepEqual(chosen, [null]);
});

test('a phone out of space says so on a card with the way to Settings, in place of the bare error', async () => {
  const snapshot = {
    phase: 'online',
    generation: 1,
    user: { id: 'u', email: 'dana@example.com' },
    pairs: [{ pairId: 'p', macId: 'm', name: 'Studio Mac' }],
    selectedPair: 'p',
    safetyNumber: null,
    pendingPair: false,
  };
  const app = async (error: string | null) => {
    const s = scripted((m) => (m === 'chats.recent' ? { chats: [] } : undefined), { ...snapshot, error });
    s.runtime.start = async () => {};
    return draw(createElement(MobileApp, { runtime: s.runtime }));
  };
  const usual = await app('Some other trouble');
  assert.match(usual.textContent!, /Some other trouble/);
  assert.doesNotMatch(usual.textContent!, /out of space/);
  const full = await app(NO_ROOM_LINE);
  assert.match(full.querySelector('[role="alert"]')!.textContent!, /This iPhone is out of space\.MoPilot can't save new messages\./);
  assert.equal(full.textContent!.includes(NO_ROOM_LINE), false);
  await click('Open Settings');
  assert.equal((globalThis as any).__phoneOpenedSettings, true);
});
