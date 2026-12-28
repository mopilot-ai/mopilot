// Settings > Resources on screen (rows, sum, End and its question, leftovers), the low disk or memory line and the machine's warning.
// the bridge calls' types: loaded so that the changed-line check sees the two files
import '../src/lib/native/resources.ts';
import '../src/lib/native/terminals.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import { act, createElement } from 'react';
import { render, click, flush } from './support/shell-chrome-kit.ts';
import { mockSource } from './support/stubs.ts';

const calls: unknown[][] = [];
const note =
  (...head: unknown[]) =>
  (...args: unknown[]) => {
    calls.push([...head, ...args]);
  };
const state: any = { threads: { c1: { id: 'c1', name: 'Alpha' }, c2: { id: 'c2', name: 'Beta' } }, prefs: {}, home: '/h' };
const useStore = Object.assign((pick: (s: any) => unknown) => pick(state), { getState: () => state });
mockSource('src/store/core.ts', {
  useStore,
  get: () => state,
  threadTitle: (t: any) => t?.name ?? 'Chat',
  toast: note('toast'),
  toastFailure: (what: string) => (e: unknown) => calls.push(['toast', what, String(e)]),
});
mockSource('src/store/panes.ts', { navigate: note('navigate') });
mockSource('src/store/paneTabPins.ts', { closeByHand: note('closePane') });
mockSource('src/store/stop.ts', { interrupt: async (id: string) => (calls.push(['interrupt', id]), true) });
mockSource('src/store/browserDuplicate.ts', { browserDuplication: { paneOf: (id: number) => (id === 5 ? 'pane-5' : null) } });
mockSource('src/store/openChatFolders.ts', { openChatFolders: async () => [] });
mockSource('src/components/pages/settings/EstimatedCost.tsx', {
  harnessLabel: (id: string) => (id === 'claude' ? 'Claude Code' : 'Codex'),
});

const usage = (mb: number) => ({ bytes: mb * 1e6, cpu: 1, processes: 1 });
let sample: any = { agents: [], terminals: [], tabs: [] };
let health: any = { freeDisk: 1e9, memoryCritical: false };
let hostHealth: () => Promise<any> = async () => ({ freeDisk: 1e12, memoryCritical: true });
let leftovers = async () => ({ downloads: 2000, logs: 0 });
let shown = true;
let clear = async () => {
  calls.push(['clearStopped']);
};
let unused = async () => [
  { blocker: null, bytes: 3000 },
  { blocker: 'inUse', bytes: 9 },
];
/** what main answers to the next Ends, then true; and what a terminal's End said it was told */
let answers: unknown[] = [];
const told: unknown[] = [];
const { installNative } = await import('../src/lib/native.ts');
installNative({
  platform: 'darwin',
  resources: {
    sample: async () => sample,
    endAgent: async (id: string) => (calls.push(['endAgent', id]), answers.shift() ?? true),
    endTerminal: async (key: string, running: boolean) => {
      calls.push(['endTerminal', key]);
      told.push(running);
      if (key === 'bad') throw new Error('no');
      return answers.shift() ?? true;
    },
    leftovers: () => leftovers(),
    reveal: async (kind: string) => (calls.push(['reveal', kind]), shown),
    health: async () => health,
  },
  git: { worktreeCleanupList: async () => unused() },
  host: { health: () => hostHealth() },
  terminals: { stoppedBytes: async () => 10, clearStopped: () => clear() },
} as never);
const { Resources } = await import('../src/components/pages/settings/Resources.tsx');
const { LowResourceLine } = await import('../src/components/sidebar/LowResourceLine.tsx');
const low = await import('../src/lib/lowResources.ts');

const button = (host: Element, label: string) => host.querySelector(`[aria-label="${label}"]`);
const dialogButton = (host: Element, text: string) =>
  [...host.querySelectorAll('[role="alertdialog"] button')].find((b) => b.textContent === text);

test('rows sorted by memory with their sum, and End asks only when something is running', async () => {
  sample = {
    agents: [
      { id: 'claude:c1', harness: 'claude', chats: ['c1'], turn: true, background: false, usage: usage(100) },
      { id: 'codex', harness: 'codex', chats: [], turn: false, background: false, usage: usage(300) },
    ],
    terminals: [
      { key: 'wc1:t', id: 't', running: true, cwd: '/w/app', command: 'node', usage: usage(5) },
      { key: 'bad', id: 'b', running: false, cwd: '/w/app', command: '', usage: null },
    ],
    tabs: [
      { pageId: 5, title: 'Docs', usage: usage(50) },
      { pageId: 6, title: 'Elsewhere', usage: usage(1) },
    ],
  };
  const v = await render(createElement(Resources));
  await flush();
  const text = v.host.textContent!;
  assert.ok(text.includes('Running · 456 MB'));
  assert.ok(text.indexOf('Codex chats') < text.indexOf('Alpha') && text.indexOf('Alpha') < text.indexOf('Docs'));
  // another window's tab has no End here
  assert.equal(button(v.host, 'End Elsewhere'), null);
  await click(button(v.host, 'End Alpha'));
  assert.equal(calls.length, 0);
  await click(dialogButton(v.host, 'Cancel'));
  assert.equal(v.host.querySelector('[role="alertdialog"]'), null);
  await click(button(v.host, 'End Alpha'));
  await click(dialogButton(v.host, 'End'));
  assert.deepEqual(calls.splice(0), [
    ['interrupt', 'c1'],
    ['endAgent', 'claude:c1'],
  ]);
  await click(button(v.host, 'End Codex chats'));
  await click(button(v.host, 'End Docs'));
  assert.deepEqual(calls.splice(0), [
    ['endAgent', 'codex'],
    ['closePane', 'pane-5'],
  ]);
  assert.ok(text.includes('Running node'));
  const terminals = v.host.querySelectorAll('[aria-label="End Terminal · app"]');
  await click(terminals[0]);
  assert.ok(v.host.textContent!.includes('A command is running'));
  await click(dialogButton(v.host, 'End'));
  await click(terminals[1]);
  assert.deepEqual(calls.splice(0), [
    ['endTerminal', 'wc1:t'],
    ['endTerminal', 'bad'],
    ['toast', "Couldn't end it", 'Error: no'],
  ]);
  await v.unmount();
});

test('leftovers are measured once and each opens its cleanup', async () => {
  sample = { agents: [], terminals: [], tabs: [] };
  const v = await render(createElement(Resources));
  await flush();
  const text = v.host.textContent!;
  assert.ok(text.includes('Nothing is running.'));
  assert.ok(text.includes('3 KB') && text.includes('2 KB') && text.includes('10 bytes'));
  for (const label of ['Review unused worktrees', 'Clear saved terminal lines', 'Show old downloads', 'Show logs'])
    await click(button(v.host, label));
  assert.deepEqual(calls.splice(0), [
    ['navigate', { name: 'settings', section: 'git' }],
    ['clearStopped'],
    ['reveal', 'downloads'],
    ['reveal', 'logs'],
  ]);
  assert.ok(v.host.textContent!.includes('0 bytes'));
  // main answers false for a folder that is not there: said, not silent
  shown = false;
  await click(button(v.host, 'Show old downloads'));
  await flush();
  assert.deepEqual(calls.splice(0), [
    ['reveal', 'downloads'],
    ['toast', 'There’s nothing there to show.'],
  ]);
  shown = true;
  await v.unmount();
});

test('worktrees that cannot be measured say so', async () => {
  unused = async () => {
    throw new Error('git');
  };
  const v = await render(createElement(Resources));
  await flush();
  assert.ok(v.host.textContent!.includes('Couldn’t measure'));
  await v.unmount();
  // leftovers main cannot read stay unmeasured rather than read as nothing
  leftovers = async () => {
    throw new Error('no');
  };
  const w = await render(createElement(Resources));
  await flush();
  assert.ok(w.host.textContent!.includes('Measuring…'));
  await w.unmount();
});

test('the low line opens Resources, and once dismissed stays away for the day', async () => {
  window.localStorage.clear();
  health = { freeDisk: 1e9, memoryCritical: true };
  const v = await render(createElement(LowResourceLine));
  await flush();
  assert.ok(v.host.textContent!.includes('Low on disk space'));
  await click(v.host.querySelector('.low-resource-open'));
  assert.deepEqual(calls.splice(0), [['navigate', { name: 'settings', section: 'about', tab: 'resources' }]]);
  await click(button(v.host, 'Dismiss'));
  assert.ok(v.host.textContent!.includes('Low on memory'));
  await click(button(v.host, 'Dismiss'));
  assert.equal(v.host.textContent, '');
  await v.unmount();
  const again = await render(createElement(LowResourceLine));
  await flush();
  assert.equal(again.host.textContent, '');
  await again.unmount();
});

test('a line whose cause passed does not come back the same day, and a broken store is no dismissal', () => {
  window.localStorage.clear();
  assert.equal(low.nextLow(['disk'], null), 'disk');
  assert.equal(low.nextLow(['disk'], 'disk'), 'disk');
  assert.equal(low.nextLow([], 'disk'), null);
  assert.equal(low.nextLow(['disk'], null), null);
  window.localStorage.setItem('mopilot.lowResources', 'not json');
  assert.equal(low.nextLow(['disk'], null), 'disk');
  window.localStorage.setItem('mopilot.lowResources', 'null');
  assert.equal(low.nextLow(['memory'], null), 'memory');
  const real = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: () => null,
      setItem: () => {
        throw new Error('full');
      },
    },
  });
  low.dismissLow('disk');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: real });
});

function Probe({ id }: { id: string | null }) {
  return createElement('span', null, low.useMachineWarning(id) ?? 'fine');
}

test('this Mac is read every minute; a machine, asked over the network, every five', async () => {
  const every: unknown[] = [];
  const real = globalThis.setInterval;
  globalThis.setInterval = ((run: () => void, ms: number) => (every.push(ms), real(run, ms))) as typeof setInterval;
  try {
    const here = await render(createElement(LowResourceLine));
    const there = await render(createElement(Probe, { id: 'ssh:c' }));
    assert.deepEqual(every, [60_000, 300_000]);
    await there.unmount();
    await here.unmount();
  } finally {
    globalThis.setInterval = real;
  }
});

test('a machine says it is low; an older Host or no machine says nothing', async () => {
  const v = await render(createElement(Probe, { id: 'ssh:a' }));
  await flush();
  assert.equal(v.host.textContent, 'Low on memory');
  hostHealth = async () => {
    throw new Error('older');
  };
  await v.rerender(createElement(Probe, { id: 'ssh:b' }));
  await act(async () => {});
  await flush();
  assert.equal(v.host.textContent, 'fine');
  await v.rerender(createElement(Probe, { id: null }));
  assert.equal(v.host.textContent, 'fine');
  await v.unmount();
});

test('the question says what would be cut off, and nothing about a turn that is not running', async () => {
  const agent = (id: string, more: object) => ({ id, harness: 'claude', chats: [id], turn: false, background: false, ...more });
  sample = {
    agents: [agent('c1', { background: true, usage: usage(2) }), agent('c2', { temporary: true, usage: usage(1) })],
    terminals: [],
    tabs: [],
  };
  const v = await render(createElement(Resources));
  await flush();
  for (const [label, said] of [
    ['End Alpha', 'background commands'],
    ['End Beta', 'temporary chat'],
  ]) {
    await click(button(v.host, label));
    const asked = v.host.querySelector('[role="alertdialog"]')!.textContent!;
    assert.ok(asked.includes(said) && !asked.includes('A turn is running'), asked);
    await click(dialogButton(v.host, 'Cancel'));
  }
  assert.equal(calls.length, 0);
  await v.unmount();
});

test('lines that could not be cleared keep their size and say so', async () => {
  sample = { agents: [], terminals: [], tabs: [] };
  clear = async () => Promise.reject(new Error('disk'));
  leftovers = async () => ({ downloads: 2000, logs: 0 });
  const v = await render(createElement(Resources));
  await flush();
  await click(button(v.host, 'Clear saved terminal lines'));
  await flush();
  assert.deepEqual(calls.splice(0), [['toast', "Couldn't clear the saved lines", 'Error: disk']]);
  assert.ok(v.host.textContent!.includes('10 bytes'));
  await v.unmount();
});

test('End on a row that looked idle asks with what main says runs now, and stops no turn unasked', async () => {
  const idle = { id: 'claude:c1', harness: 'claude', chats: ['c1'], turn: false, background: false, usage: usage(2) };
  sample = {
    agents: [idle],
    terminals: [{ key: 'wc1:t', id: 't', running: false, cwd: '/w/app', command: '', usage: usage(1) }],
    tabs: [],
  };
  answers = [{ ...idle, turn: true, chats: ['c1', 'c2'] }, true, { running: true, command: 'npm' }, true];
  calls.length = 0;
  const v = await render(createElement(Resources));
  await flush();
  await click(button(v.host, 'End Alpha'));
  await flush();
  assert.ok(v.host.querySelector('[role="alertdialog"]')!.textContent!.includes('A turn is running'));
  assert.deepEqual(calls.splice(0), [['endAgent', 'claude:c1']]);
  await click(dialogButton(v.host, 'End'));
  await flush();
  assert.deepEqual(calls.splice(0), [
    ['interrupt', 'c1'],
    ['interrupt', 'c2'],
    ['endAgent', 'claude:c1'],
  ]);
  assert.equal(v.host.querySelector('[role="alertdialog"]'), null);
  await click(button(v.host, 'End Terminal · app'));
  await flush();
  assert.ok(v.host.querySelector('[role="alertdialog"]')!.textContent!.includes('A command is running'));
  await click(dialogButton(v.host, 'End'));
  await flush();
  assert.deepEqual(told.splice(0).slice(-2), [false, true]);
  assert.equal(v.host.querySelector('[role="alertdialog"]'), null);
  await v.unmount();
});

test('the question names Remote Control, a voice conversation and a chat that cannot be reopened', async () => {
  const agent = (id: string, more: object) => ({ id, harness: 'claude', chats: [id], turn: false, background: false, ...more });
  sample = {
    agents: [
      agent('c1', { remote: 'off', voice: true, usage: usage(2) }),
      agent('c2', { remote: 'until-message', forgets: true, usage: usage(1) }),
    ],
    terminals: [],
    tabs: [],
  };
  const v = await render(createElement(Resources));
  await flush();
  for (const [label, said] of [
    ['End Alpha', ['voice conversation', 'Remote Control turns off']],
    ['End Beta', ['can’t reopen chats', 'Remote Control disconnects until your next message']],
  ] as const) {
    await click(button(v.host, label));
    const asked = v.host.querySelector('[role="alertdialog"]')!.textContent!;
    for (const words of said) assert.ok(asked.includes(words), asked);
    await click(dialogButton(v.host, 'Cancel'));
  }
  await v.unmount();
});

test('an agent of MoMo’s chats is named MoMo, once', async () => {
  state.momoChats = { m1: {}, m2: {} };
  sample = {
    agents: [{ id: 'acp:x', harness: 'codex', chats: ['m1', 'm2'], turn: false, background: false, usage: usage(1) }],
    terminals: [],
    tabs: [],
  };
  const v = await render(createElement(Resources));
  await flush();
  assert.ok(button(v.host, 'End MoMo'));
  state.momoChats = undefined;
  await v.unmount();
});
