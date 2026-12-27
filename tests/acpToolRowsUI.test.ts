// A basic harness's tool rows read as Claude Code's (core/crates/translate, src/components/thread/items): the same call from
// a Claude Code transcript and from an ACP agent's (opencode's own shapes: its exit code in rawOutput.metadata, its
// todowrite and websearch filed under `other`, a bare completion update) render the same row text, both read back on the
// real core. The row components are real; the modules they draw with are stand-ins.
import { test, mock, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
// Side-effect import: installs the happy-dom globals (a named, unused import gets stripped by lint fixes).
import './support/dom.ts';
import { useSyncExternalStore, createElement as h } from 'react';
import { iconStubs, mockSource, taggedIcon, stubStore } from './support/stubs.ts';
import { installNativeStub } from './support/ports/native.ts';

(globalThis as any).requestAnimationFrame = (fn: Function) => {
  fn();
  return 1;
};

const fixture: any = {
  state: {},
  listeners: new Set<Function>(),
  calls: [] as any[],
  subscribe(fn: Function) {
    fixture.listeners.add(fn);
    return () => fixture.listeners.delete(fn);
  },
  update(patch: any) {
    fixture.state = { ...fixture.state, ...patch };
    for (const fn of fixture.listeners) fn();
  },
};

let retryError: Error | null = null;
const record =
  (name: string) =>
  (...a: any[]) => {
    fixture.calls.push([name, ...a]);
  };
// Items is real; the modules it draws with are stand-ins
mock.module('../src/lib/paths.ts', {
  namedExports: {
    absPath: (p: string) => p,
    fileName: (p: string) => p,
    relPath: (p: string) => p,
    basename: (p: string) => String(p).split('/').pop(),
  },
});
mock.module('../src/lib/platform.ts', { namedExports: { isWin: false } });
mock.module('../src/session/harness/skillPath.ts', { namedExports: { useSkillPath: () => null, useSkillFile: () => null } });
mock.module('../src/session/openSkill.ts', { namedExports: { openSkill: () => {}, openSkillClick: () => {} } });
mock.module('../src/session/open.ts', {
  namedExports: { openFile: () => {}, openMessagePath: () => {}, openMessageLink: record('openMessageLink'), openLink: record('openLink') },
});
mock.module('../src/components/ui/Presence.tsx', { namedExports: { Collapse: ({ open, children }: any) => (open ? children : null) } });
mock.module('../src/components/markdown/Markdown.tsx', {
  namedExports: {
    Markdown: ({ text }: any) => h('div', null, text),
    CodeBlock: ({ code, lang }: any) => h('pre', { 'data-lang': lang }, code),
  },
});
mock.module('../src/session/clipboard.ts', { namedExports: { copyText: () => {} } });
mock.module('../src/components/thread/arrival.tsx', { namedExports: { useSmoothText: (t: string) => t } });
mock.module('../src/components/thread/PlanCard.tsx', { namedExports: { PlanCard: () => null } });
mock.module('../src/components/tasks/TaskEventCard.tsx', { namedExports: { TaskEventCard: () => null } });
mock.module('../src/components/tasks/SessionsCount.tsx', { namedExports: { InlineCounts: () => null, StatusCounts: () => null } });
mock.module('../src/components/thread/ReviewCard.tsx', { namedExports: { ReviewCard: () => null } });
mock.module('../src/components/thread/items/AllowFullAccess.tsx', { namedExports: { AllowFullAccess: () => null } });
mock.module('../src/components/thread/ScheduledTaskCard.tsx', { namedExports: { ScheduledTaskCard: () => null } });
// These cases exercise native control steps only; linked-session cards have their own full UI matrix.
mock.module('../src/components/thread/TaskProposalCard.tsx', {
  namedExports: { TaskProposalCard: () => null, TurnSuggestions: () => null },
});
mock.module('../src/components/thread/RunningCommand.tsx', {
  namedExports: { RunningCommand: ({ label, children }: any) => h('div', { className: 'running' }, label, children) },
});
mock.module('../src/components/thread/ClaudeActivity.tsx', {
  namedExports: {
    ClaudeActivity: ({ label, children }: any) => h('div', { className: 'claude-activity' }, label, children),
  },
});
mock.module('../src/components/ui/ImageLightbox.tsx', {
  namedExports: { ZoomableImage: (p: any) => h('img', { className: p.className, src: p.src, alt: p.alt, title: p.title }) },
});
mock.module('../src/components/diff/DiffView.tsx', {
  namedExports: { fileChangeToDiff: (c: any) => ({ added: 1, removed: 0, path: c.path }), InlineDiff: () => null },
});
installNativeStub({
  fs: { readImageDataUrl: async () => null },
  codex: { restart: async () => record('restartCodex')() },
  availability: {
    retry: async () => {
      record('availabilityRetry')();
      if (retryError) throw retryError;
    },
  },
});
stubStore(
  {
    useStore: Object.assign((s: any) => s(useSyncExternalStore(fixture.subscribe, () => fixture.state)), { getState: () => fixture.state }),
    openSubThread: record('openSubThread'),
    navigate: record('navigate'),
    toggleTasksPane: record('toggleTasksPane'),
    // a problem note's Try again and Restart Codex
    sendMessage: async (...a: any[]) => record('sendMessage')(...a),
    connect: record('connect'),
    limitNoteAction: () => ({ label: 'Continue', run: () => {} }),
    toastFailure: (what: string) => (e: Error) => record('toastFailure')(what, e.message),
    // the thread's session card (TaskProposalCard) imports these
    sendOrDraft: record('sendOrDraft'),
    toast: record('toast'),
  },
  {
    'src/store/panes.ts': { openAgentPage: record('openAgentPage') },
  },
);
mock.module('../src/harness/codexTranslate.ts', { namedExports: { compactionLabel: () => '', spawnedThreads: () => [] } });
mockSource('src/components/ui/icons.tsx', iconStubs(taggedIcon));
const react = await import('react');
const { act, createElement } = react;
const { createRoot } = await import('react-dom/client');
const Items = {
  ...(await import('../src/components/thread/Items.tsx')),
  ...(await import('../src/components/thread/items/stepModel.ts')),
  ...(await import('../src/components/thread/items/presentation.tsx')),
  ...(await import('../src/components/thread/items/StepGroups.tsx')),
  ...(await import('../src/components/thread/items/StepRow.tsx')),
};

const require = createRequire(import.meta.url);
const { buildAcpTurns } = require('../electron/harness/items/acpTranslator.cjs');
const { buildTurns } = await import('./support/claude-translate.ts');

let root: ReturnType<typeof createRoot> | null = null;
let container: HTMLElement | null = null;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  container?.remove();
});

/** The row text of each step of `items`, as the thread draws them. */
async function rows(items: any[]): Promise<string[]> {
  const steps = items.flatMap((item) => Items.itemSteps(item));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root!.render(createElement('div', null, ...steps.map((step, i) => createElement(Items.StepRow, { key: i, step, cwd: '/w' })))),
  );
  return [...container.querySelectorAll('.step-text')].map((e) => e.textContent ?? '');
}

const T0 = Date.parse('2026-11-30T10:00:00.000Z');
const iso = (ms: number) => new Date(T0 + ms).toISOString();
let n = 0;
const claudeUser = (content: any, at: number) => ({
  type: 'user',
  uuid: `u${++n}`,
  timestamp: iso(at),
  message: { role: 'user', content },
  parent_tool_use_id: null,
});
const claudeCall = (id: string, name: string, input: any, at: number) => ({
  type: 'assistant',
  uuid: `a${++n}`,
  timestamp: iso(at),
  message: { id: `m${n}`, content: [{ type: 'tool_use', id, name, input }] },
  parent_tool_use_id: null,
});
const claudeResult = (id: string, content: string, at: number, isError = false) =>
  claudeUser([{ type: 'tool_result', tool_use_id: id, content, is_error: isError }], at);
const toolItems = (turn: any) =>
  turn.items.filter((i: any) => !['userMessage', 'agentMessage', 'reasoning', 'statusNote'].includes(i.type));

/** One ACP update record, at `at` ms into the turn. */
const acp = (update: any, at: number) => ({ t: 'update', turnId: 't', update, at: T0 + at });
const acpTurn = (records: any[]) =>
  buildAcpTurns(
    [
      { t: 'user', turnId: 't', user: { id: 'u', content: [{ type: 'text', text: 'go' }] }, at: T0 },
      ...records,
      { t: 'end', turnId: 't', stopReason: 'end_turn', at: T0 + 60_000 },
    ],
    'acp:opencode:x',
    '/w',
  )[0];

test('a command reads the same on opencode as on Claude Code: its run time and its real exit code', async () => {
  const [claude] = buildTurns(
    [
      claudeUser('go', 0),
      claudeCall('b1', 'Bash', { command: 'npm test' }, 1_000),
      claudeResult('b1', 'ok', 3_000),
      claudeCall('b2', 'Bash', { command: 'false' }, 4_000),
      claudeResult('b2', 'Exit code 2\nboom', 5_000, true),
    ],
    'claude:x',
    '/w',
  );
  // opencode: a pending call with no input, the running update with it, and a completion that repeats nothing; the
  // shell's code is in the completion's metadata (a nonzero exit is still a completed call)
  const opencode = acpTurn([
    acp(
      { sessionUpdate: 'tool_call', toolCallId: 'b1', name: 'bash', title: 'bash', kind: 'execute', status: 'pending', rawInput: {} },
      1_000,
    ),
    acp(
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'b1',
        status: 'in_progress',
        kind: 'execute',
        title: 'npm test',
        rawInput: { command: 'npm test' },
      },
      1_100,
    ),
    acp(
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'b1',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'ok' } }],
        rawOutput: { metadata: { exit: 0 } },
      },
      3_000,
    ),
    acp(
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'b2',
        name: 'bash',
        title: 'false',
        kind: 'execute',
        status: 'pending',
        rawInput: { command: 'false' },
      },
      4_000,
    ),
    acp(
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'b2',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'boom' } }],
        rawOutput: { metadata: { exit: 2 } },
      },
      5_000,
    ),
  ]);
  const shown = await rows(toolItems(claude));
  assert.deepEqual(shown, ['Ran npm test · 2s', 'Ran false · exit 2 · 1s']);
  assert.deepEqual(await rows(toolItems(opencode)), shown);
});

test('a failure that names no exit code says so on either harness, rather than a made-up one', async () => {
  const [claude] = buildTurns(
    [claudeUser('go', 0), claudeCall('b', 'Bash', { command: 'make' }, 1_000), claudeResult('b', 'no such target', 2_000, true)],
    'claude:x',
    '/w',
  );
  const agent = acpTurn([
    acp(
      { sessionUpdate: 'tool_call', toolCallId: 'b', title: 'make', kind: 'execute', status: 'in_progress', rawInput: { command: 'make' } },
      1_000,
    ),
    acp(
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'b',
        status: 'failed',
        content: [{ type: 'content', content: { type: 'text', text: 'no such target' } }],
      },
      2_000,
    ),
  ]);
  const shown = await rows(toolItems(claude));
  assert.deepEqual(shown, ['Ran make · exit code unknown · 1s']);
  assert.deepEqual(await rows(toolItems(agent)), shown);
});

test('a web search and a page fetch keep their web rows to the end, as Claude Code’s do', async () => {
  const [claude] = buildTurns(
    [
      claudeUser('go', 0),
      claudeCall('s', 'WebSearch', { query: 'acp spec' }, 1_000),
      claudeResult('s', 'results', 2_000),
      claudeCall('f', 'WebFetch', { url: 'https://example.com/a' }, 3_000),
      claudeResult('f', 'page', 4_000),
    ],
    'claude:x',
    '/w',
  );
  const opencode = acpTurn([
    acp(
      {
        sessionUpdate: 'tool_call',
        toolCallId: 's',
        name: 'websearch',
        title: 'websearch',
        kind: 'other',
        status: 'pending',
        rawInput: {},
      },
      1_000,
    ),
    acp(
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 's',
        status: 'in_progress',
        kind: 'other',
        title: 'websearch',
        rawInput: { query: 'acp spec' },
      },
      1_100,
    ),
    acp(
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 's',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'results' } }],
      },
      2_000,
    ),
    acp(
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'f',
        name: 'webfetch',
        title: 'webfetch',
        kind: 'fetch',
        status: 'pending',
        rawInput: { url: 'https://example.com/a' },
      },
      3_000,
    ),
    acp(
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'f',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'page' } }],
      },
      4_000,
    ),
  ]);
  const shown = await rows(toolItems(claude));
  assert.deepEqual(shown, ['Searched the web for acp spec', 'Opened example.com']);
  assert.deepEqual(await rows(toolItems(opencode)), shown);
});

test('a to-do list is the turn’s plan and no row, on opencode as with Claude Code’s TodoWrite', async () => {
  const todos = [
    { content: 'Read the spec', status: 'completed' },
    { content: 'Fix the rows', status: 'in_progress' },
  ];
  const [claude] = buildTurns(
    [claudeUser('go', 0), claudeCall('td', 'TodoWrite', { todos }, 1_000), claudeResult('td', 'ok', 1_100)],
    'claude:x',
    '/w',
  );
  const opencode = acpTurn([
    acp(
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'td',
        name: 'todowrite',
        title: 'todowrite',
        kind: 'other',
        status: 'pending',
        rawInput: {},
      },
      1_000,
    ),
    acp(
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'td',
        status: 'in_progress',
        kind: 'other',
        title: 'todowrite',
        rawInput: { todos },
      },
      1_050,
    ),
    acp(
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'td',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: '1 of 2 done' } }],
      },
      1_100,
    ),
  ]);
  assert.deepEqual(toolItems(opencode), toolItems(claude));
  assert.deepEqual(toolItems(opencode), []);
  assert.deepEqual(opencode.plan.steps, claude.plan.steps);
  assert.deepEqual(opencode.plan.steps, [
    { step: 'Read the spec', status: 'completed' },
    { step: 'Fix the rows', status: 'inProgress' },
  ]);
});
