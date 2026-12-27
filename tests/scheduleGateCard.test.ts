// The approval card of a chat that sets, changes or removes a scheduled task's "Only run if" command (src/components/thread/approvals/ScheduleGateCard.tsx), rendered in happy-dom: the whole command in monospace above the details, one allow, Esc denies.
// what can't be granted, extras, unchecking apps) and the takeover card (Approvals.tsx), and the
// permission onboarding card (ComputerPermissionCard.tsx). native.computer (IPC) and the store are
// mocked; only trusted input (a person's) answers a card.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { window } from './support/dom.ts';
import * as react from 'react';
import { iconStubs, mockSource, popoverStubs, taggedIcon, withStoreSlices } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';

const fx: any = {
  calls: [] as any[],
  approvals: [] as any[],
  pending: [] as any[],
  status: async () => ({ permissions: {} }),
  recheck: async () => true,
  requestPermission: async () => ({}),
  onChanged: undefined as any,
};

const f = fx;
const nul = () => null;
const stubs: Record<string, Record<string, unknown>> = {
  store: {
    useStore: (s: any) => s({ segments: {}, runtime: {} }),
    resolveRequest: () => {},
    interrupt: async () => {},
    sendOrDraft: async () => {},
    toastFailure: () => () => {},
    chatHarnessLabel: () => 'Claude Code',
    chatOf: (x: any) => x,
    toast: () => {},
  },
  'harness/copy.ts': { copy: (ns: string, key: string, vars: any) => `${ns}.${key}[${vars?.Harness ?? vars?.Permission ?? ''}]` },
  'components/ui/icons.tsx': iconStubs(taggedIcon),
  'lib/format.ts': { prettyCommand: (x: any) => String(x) },
  'lib/paths.ts': { relPath: (x: any) => x },
  'session/open.ts': { openLink: nul },
  'components/diff/DiffView.tsx': { InlineDiff: nul, fileChangeToDiff: nul },
  'components/ui/Popover.tsx': popoverStubs(),
  'harness/acpTranslate.ts': { permissionChoices: () => [], toolItem: nul },
  'store/session/useSession.ts': { useSession: () => ({ approvals: fx.approvals }) },
  'harness/approvalRequests.ts': { requestsOf: () => fx.pending },
  'harness/elicitation.ts': {
    elicitationAnswer: nul,
    nativeAppAnswer: nul,
    nativeAppApproval: nul,
    browserUseApproval: nul,
    browserUseAnswer: nul,
    allowsAllSites: () => false,
  },
  'harness/chromeApproval.ts': { chromeApproval: nul, chromeSuggestion: nul, chromeTabUrl: nul, chromeTool: nul },
  'harness/adapters/codexApi.ts': { codexApi: { configRequirementsRead: async () => null } },
  'session/harness/acp.ts': { acpLabelOf: (x: any) => x },
  'lib/focus.ts': { isEnter: (e: any) => e.key === 'Enter' },
  'components/thread/QuestionCard.tsx': { QuestionCard: () => react.createElement('div', { className: 'question-card' }, 'question') },
  'components/thread/approvals/autoSwitch.tsx': { AutoSwitchItem: nul },
};
const bridge: any = {
  computer: {
    answer: (...a: any[]) => (f.calls.push(['answer', ...a]), Promise.resolve(true)),
    status: (...a: any[]) => (f.calls.push(['status', ...a]), f.status()),
    recheck: (...a: any[]) => (f.calls.push(['recheck', ...a]), f.recheck(...a)),
    requestPermission: (...a: any[]) => (f.calls.push(['requestPermission', ...a]), f.requestPermission(...a)),
    openSettings: (...a: any[]) => (f.calls.push(['openSettings', ...a]), Promise.resolve(true)),
    get onChanged() {
      return f.onChanged;
    },
  },
};
installNativeStub(bridge); // the bridge the modules read, in the native port (src/lib/native.ts)
for (const [rel, exports] of Object.entries(withStoreSlices(stubs))) mockSource(`src/${rel}`, exports);
const { act, createElement } = react;
const { createRoot } = await import('react-dom/client');
const { Approvals } = await import('../src/components/thread/Approvals.tsx');

let root: any;
let container: HTMLElement;
async function render(el: any) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(el));
}
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = null;
  container?.remove();
  document.querySelectorAll('.popover-layer').forEach((n) => n.remove());
  fx.calls = [];
  fx.approvals = [];
  fx.pending = [];
  fx.onChanged = undefined;
  fx.status = async () => ({ permissions: {} });
  fx.recheck = async () => true;
  fx.requestPermission = async () => ({});
});

const trusted = <T extends Event>(e: T, value = true) => (Object.defineProperty(e, 'isTrusted', { value }), e);
async function click(el: Element | null | undefined, isTrusted = true) {
  assert.ok(el, 'element exists');
  await act(async () => {
    el!.dispatchEvent(trusted(new window.MouseEvent('click', { bubbles: true, cancelable: true }) as any, isTrusted));
  });
}
async function key(k: string, o: { target?: Element; isTrusted?: boolean } = {}) {
  const ev = trusted(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }) as any, o.isTrusted ?? true);
  await act(async () => {
    (o.target ?? document.body).dispatchEvent(ev);
  });
  return ev;
}
const button = (label: RegExp) => [...container.querySelectorAll('button')].find((b) => label.test(b.textContent ?? ''));
const answers = () => fx.calls.filter((c: any[]) => c[0] === 'answer').map((c: any[]) => c.slice(1));
const card = (params: any, id = 'sage-1') => ({ id, method: `sage/${params.kind}`, params });
const _flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

test('only-run-if card: the whole command in monospace above the details, for a set, a change and a removal; Allow is the only allow (Enter or 1), Esc denies', async () => {
  const long = `${'a'.repeat(200)} && ${'b'.repeat(200)}\nsecond line`;
  fx.approvals = [
    card({ kind: 'scheduleGate', harness: 'codex', change: 'set', command: long, taskName: 'Nightly', cwd: '/p/web' }, 'sage-3'),
  ];
  await render(createElement(Approvals, { threadId: 't1', cwd: '/p' }));
  assert.equal(container.querySelector('.approval-card')!.getAttribute('data-kind'), 'scheduleGate');
  assert.equal(container.querySelector('.approval-kind')!.textContent, 'Only run if');
  assert.equal(container.querySelector('.approval-message')!.textContent, 'Allow Codex to run this before each run of “Nightly”?');
  assert.equal(container.querySelector('[data-testid="schedule-gate-command"]')!.textContent, long, 'never cut');
  assert.equal(container.querySelector('[data-testid="schedule-gate-previous"]'), null);
  const hints = [...container.querySelectorAll('p.sage-access-hint')].map((p) => p.textContent);
  assert.equal(
    container.querySelector('[data-testid="schedule-gate-folder"]')!.textContent,
    'In /p/web',
    'the folder is always on the card, above the command',
  );
  assert.ok(
    container
      .querySelector('[data-testid="schedule-gate-folder"]')!
      .compareDocumentPosition(container.querySelector('[data-testid="schedule-gate-command"]')!) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
  assert.deepEqual(hints.slice(1), ['Runs by itself before each scheduled run, with your access.']);
  assert.deepEqual(
    [...container.querySelectorAll('button')].map((b) => b.textContent),
    ['Deny Esc', 'Allow ⏎'],
  );
  const input = document.createElement('input');
  document.body.append(input);
  await key('Enter', { target: input });
  input.remove();
  const layer = document.createElement('div');
  layer.className = 'popover-layer';
  document.body.append(layer);
  await key('Enter');
  layer.remove();
  await key('x');
  assert.deepEqual(answers(), []);
  await key('Enter');
  await key('1');
  await click(button(/^Allow/)!);
  assert.deepEqual(answers(), [
    ['sage-3', { decision: 'allow', scope: 'once' }],
    ['sage-3', { decision: 'allow', scope: 'once' }],
    ['sage-3', { decision: 'allow', scope: 'once' }],
  ]);
  await key('Escape');
  await click(button(/^Deny/));
  assert.deepEqual(answers().slice(3), [
    ['sage-3', { decision: 'deny' }],
    ['sage-3', { decision: 'deny' }],
  ]);

  fx.approvals = [
    card({ kind: 'scheduleGate', harness: 'codex', change: 'change', command: 'new', previous: 'old', taskName: 'Nightly' }, 'sage-4'),
  ];
  await render(createElement(Approvals, { threadId: 't1', cwd: '/p' }));
  assert.equal(container.querySelector('.approval-message')!.textContent, 'Allow Codex to change the check of “Nightly”?');
  assert.equal(container.querySelector('[data-testid="schedule-gate-command"]')!.textContent, 'new');
  assert.equal(container.querySelector('[data-testid="schedule-gate-previous"]')!.textContent, 'old');
  assert.equal(
    container.querySelector('[data-testid="schedule-gate-folder"]')!.textContent,
    'In your home folder',
    'a task with no folder runs in the home folder',
  );

  // a task that has a command moved to another folder: the command stays, the folder is old and new
  fx.approvals = [
    card(
      {
        kind: 'scheduleGate',
        harness: 'codex',
        change: 'folder',
        command: './check.sh',
        previous: './check.sh',
        taskName: 'Nightly',
        cwd: '/p/new',
        previousCwd: '/p/old',
      },
      'sage-6',
    ),
  ];
  await render(createElement(Approvals, { threadId: 't1', cwd: '/p' }));
  assert.equal(container.querySelector('.approval-message')!.textContent, 'Allow Codex to run the check of “Nightly” elsewhere?');
  assert.equal(container.querySelector('[data-testid="schedule-gate-folder"]')!.textContent, 'In /p/new, was in /p/old');
  assert.equal(container.querySelector('[data-testid="schedule-gate-command"]')!.textContent, './check.sh');
  assert.equal(container.querySelector('[data-testid="schedule-gate-previous"]'), null, 'the command did not change');

  fx.approvals = [card({ kind: 'scheduleGate', harness: 'codex', change: 'remove', command: '', previous: 'old' }, 'sage-5')];
  await render(createElement(Approvals, { threadId: 't1', cwd: '/p' }));
  assert.equal(container.querySelector('.approval-message')!.textContent, 'Allow Codex to remove the check from “this task”?');
  assert.equal(container.querySelector('[data-testid="schedule-gate-command"]')!.textContent, 'old', 'what is removed is shown');
  assert.deepEqual([...container.querySelectorAll('p.sage-access-hint')], []);
  assert.equal(container.querySelector('[data-testid="schedule-gate-folder"]'), null, 'a removal names no folder');
});
