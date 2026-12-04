// The rebuilt chat screen behind the phone UI flag (plan R4): the same chat, with steps as items (a run as one activity group, a lone step as its own button), the header's line with the agent, place and state, a soft top edge and an identifier a device test reads; classic draws none of it.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { act, createElement, createRoot, flush } from './support/phone/component-kit';
import { withOutbox } from './support/phone/outbox-kit';
import { fakeDraft } from './support/phone/drafts';

// variable paths keep React Native's types out of the root program
const base = '../mobile/src';
const { bindChatFlag, chatV2 } = await import(`${base}/ui/chatFlag`);
const { Thread } = await import(`${base}/screens/Thread`);
const { MessageBubble, ToolRun } = await import(`${base}/components/MessageBubble`);
const { ChatHeader } = await import(`${base}/components/ChatHeader`);
const { MacLinkProvider } = await import(`${base}/macLink`);
const { ownedRequest } = await import(`${base}/remote/client`);

const mounted: { root: any; host: HTMLElement }[] = [];
afterEach(async () => {
  bindChatFlag(() => false);
  for (const m of mounted.splice(0)) {
    await act(async () => m.root.unmount());
    m.host.remove();
  }
});
async function render(node: any) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(node));
  await flush();
  await flush();
  return host;
}
const labels = (host: HTMLElement) => [...host.querySelectorAll('[aria-label]')].map((n) => n.getAttribute('aria-label')!);
const byId = (host: HTMLElement, id: string) => host.querySelector(`[data-testid="${id}"], [testid="${id}"]`);

const steps = [
  { key: 'a', role: 'step', text: 'Ran npm test' },
  { key: 'b', role: 'step', text: 'Ran ls' },
];

test('the flag is off until the entry binds it', () => {
  assert.equal(chatV2(), false);
  bindChatFlag(() => true);
  assert.equal(chatV2(), true);
});

test('a run of steps is the activity group under the flag, and the classic line without it', async () => {
  const classic = await render(createElement(ToolRun, { steps, summary: 'Ran 2 commands', running: false }));
  assert.equal(byId(classic, 'activity-v2'), null);
  bindChatFlag(() => true);
  const v2 = await render(createElement(ToolRun, { steps, summary: 'Ran 2 commands', running: false }));
  assert.ok(byId(v2, 'activity-v2'));
  assert.ok(labels(v2).includes('Ran 2 commands'));
});

test('a lone step is the step button, with where it worked; other quiet lines keep the classic row', async () => {
  bindChatFlag(() => true);
  const lone = await render(createElement(MessageBubble, { id: 'a', role: 'step', text: 'Clicked', surface: 'chrome' }));
  assert.ok(labels(lone).includes('Clicked, in Chrome'));
  assert.match(lone.textContent!, /Clicked · Chrome/);
  const live = await render(createElement(MessageBubble, { id: 'b', role: 'live', text: 'Ran npm test', state: 'running' }));
  assert.ok(labels(live).includes('Ran npm test'));
  const activity = await render(createElement(MessageBubble, { id: 'c', role: 'activity', text: 'Compacted' }));
  assert.ok(labels(activity).includes('Activity: Compacted'));
});

const runtime = () => {
  const value: any = {
    snapshot: () => ({ selectedPair: 'p', generation: 1, outbox: [] }),
    onEvent: () => () => undefined,
    request: async (method: string) =>
      method === 'chat.follow'
        ? {
            rev: 1,
            feedSeq: 0,
            session: { turnStatus: 'completed', cards: [] },
            itemsShape: 'items',
            history: [{ role: 'user', text: 'Hello there' }],
            items: [],
          }
        : method === 'options.get'
          ? { harnessId: 'codex', harness: 'Codex' }
          : {},
  };
  withOutbox(value);
  return value;
};
const thread = (extra: object = {}) =>
  createElement(Thread, { runtime: runtime(), chatId: 'c', back: () => undefined, drafts: fakeDraft(''), ...extra });

test('the new chat screen says the agent once, the computer and the project under the title, opens where it runs, and has no computer button', async () => {
  bindChatFlag(() => true);
  let opened = 0;
  const host = await render(thread({ title: 'Fix the test', subtitle: 'Codex · dev-repo', where: () => (opened += 1) }));
  assert.ok(byId(host, 'thread-v2'));
  assert.ok(byId(host, 'edge-fade-top-v2'));
  const line = byId(host, 'header-line-v2')!;
  assert.equal(line.textContent, 'Codex · Computer · dev-repo●');
  const button = line.querySelector('button')!;
  assert.match(button.getAttribute('aria-label')!, /dev-repo\. Runs on Computer, (Offline|Connected|Available)/);
  assert.equal(labels(host).filter((l) => /^Runs on /.test(l)).length, 0, 'no separate computer button');
  await act(async () => button.click());
  assert.equal(opened, 1);
});

test('without a place the header names the computer, and a header with no way to open it does nothing on a tap', async () => {
  bindChatFlag(() => true);
  const host = await render(thread());
  const button = byId(host, 'header-line-v2')!.querySelector('button')!;
  assert.match(button.textContent!, /^(Codex · )?Computer●$/);
  await act(async () => button.click());
});

const machines = [
  { id: 'local', name: 'Studio Mac', line: 'Online', status: 'online' },
  { id: 'h1', name: 'build-box', line: 'Online', status: 'online' },
];
/** The header of a machine's chat, with the paired Mac connected or gone. */
async function machineHeader(phase: string, hostId: string | null = 'h1') {
  const host = runtime();
  host.request = async (method: string) =>
    method === 'machine.hello'
      ? { capabilities: { methods: ['machines.list'], machines: true } }
      : method === 'machines.list'
        ? { machines }
        : {};
  const state = { phase, selectedPair: 'p', pairs: [{ pairId: 'p', name: 'Studio Mac' }], presence: {} };
  return render(
    createElement(
      MacLinkProvider,
      { state, runtime: host },
      createElement(ChatHeader, {
        request: ownedRequest(host),
        chatId: 'c',
        title: 'T',
        back: () => undefined,
        hostId: hostId ?? undefined,
        controls: { harness: { id: 'acp:agy', label: 'Antigravity' }, harnesses: [], methods: {} },
        reload: () => undefined,
      }),
    ),
  );
}

test("a machine's chat names its agent and machine under the title, and still says it runs there while the Mac is gone", async () => {
  bindChatFlag(() => true);
  const on = await machineHeader('online');
  const line = byId(on, 'header-line-v2')!.querySelector('button')!;
  assert.equal(line.textContent, 'Antigravity · build-box●');
  assert.match(line.getAttribute('aria-label')!, /Runs on build-box$/);
  const off = await machineHeader('offline');
  assert.match(byId(off, 'header-line-v2')!.textContent!, /^Antigravity · Running on .* · Your Mac is offline●$/);
});

test('the dot is green while the computer is there and grey while it is not', async () => {
  bindChatFlag(() => true);
  const dot = (host: HTMLElement) => {
    const marks = [...byId(host, 'header-line-v2')!.querySelectorAll('[data-style]')] as HTMLElement[];
    return JSON.parse(marks.at(-1)!.dataset.style!).color as string;
  };
  const there = await machineHeader('online', null);
  const gone = await machineHeader('offline', null);
  assert.match(byId(there, 'header-line-v2')!.textContent!, /Studio Mac●/);
  assert.notEqual(dot(there), dot(gone));
  const unlisted = await machineHeader('online', 'h9');
  assert.match(byId(unlisted, 'header-line-v2')!.textContent!, /^Antigravity●$/);
});

test('while the agent works somewhere the line says where, after the agent and computer; classic says only where', async () => {
  const props = {
    request: ownedRequest(runtime()),
    chatId: 'c',
    back: () => undefined,
    subtitle: 'Codex · dev-repo',
    working: 'github.com',
    controls: null,
    reload: () => undefined,
  };
  const classic = await render(createElement(ChatHeader, props));
  assert.match(classic.textContent!, /github\.com/);
  assert.equal(classic.textContent!.includes('dev-repo'), false);
  bindChatFlag(() => true);
  const v2 = await render(createElement(ChatHeader, props));
  assert.equal(byId(v2, 'header-line-v2')!.textContent, 'Codex · Computer · github.com●');
});

test("the classic header's computer button says whether the computer is there", async () => {
  for (const [phase, words] of [
    ['online', /^Runs on Studio Mac, Connected$/],
    ['offline', /^Runs on Studio Mac, (Offline|Available)$/],
  ] as const) {
    const host = await machineHeader(phase, null);
    assert.match(host.querySelector('button[aria-label^="Runs on Studio Mac"]')!.getAttribute('aria-label')!, words);
  }
});

test('classic draws no identifier, no fade and its computer button', async () => {
  const host = await render(thread({ subtitle: 'dev-repo' }));
  assert.equal(byId(host, 'thread-v2'), null);
  assert.equal(byId(host, 'edge-fade-top-v2'), null);
  assert.equal(byId(host, 'header-line-v2'), null);
  assert.ok(labels(host).some((l) => /^Runs on /.test(l)));
});

test('a sub-session names its agent and computer, then its parent as one piece, even when the parent title has a dot in it', async () => {
  bindChatFlag(() => true);
  const host = await render(
    createElement(ChatHeader, {
      request: ownedRequest(runtime()),
      chatId: 'c',
      back: () => undefined,
      subtitle: 'Sub-session of Plan · build',
      controls: { harness: { id: 'codex', label: 'Codex' }, harnesses: [], methods: {} },
      reload: () => undefined,
    }),
  );
  assert.equal(byId(host, 'header-line-v2')!.textContent, 'Codex · Computer · Sub-session of Plan · build●');
});
