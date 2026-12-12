// Queued messages remain visible above approval cards (ComposerArea) and ExitPlanMode lets users fold queued follow-ups back into planning.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { mockStore, autoMock, stubComponent, render, resetStore, moduleCalls, impl, callsTo, settle } from './support/thread-kit.ts';

mockStore();
const { fileChangeToDiff, parseUnifiedDiff } = await import('../src/lib/diff.ts');
autoMock('src/components/diff/DiffView.tsx', 'diff', { InlineDiff: stubComponent('InlineDiff'), fileChangeToDiff, parseUnifiedDiff });
autoMock('src/components/ui/Popover.tsx', 'popover', await import('./support/thread-approvals-popover.ts'));
autoMock('src/components/composer/Composer.tsx', 'composer', { Composer: stubComponent('Composer') });
autoMock('src/components/composer/QueuedList.tsx', 'queue', {
  QueuedList: ({ threadId }: { threadId: string }) => h('div', { className: 'queued-list-stub' }, `queue:${threadId}`),
});
autoMock('src/components/thread/AcpQuestions.tsx', 'acpQ', { AcpQuestions: () => null });
autoMock('src/components/thread/WorkingIn.tsx', 'work', { WorkingInStack: () => null });
autoMock('src/components/thread/ElsewhereNotice.tsx', 'else', { ElsewhereNotice: () => null });
autoMock('src/components/browser/ClaudeInChromeNote.tsx', 'chrome', { ClaudeInChromeNote: () => null });
autoMock('src/components/harness/codex/PluginConsent.tsx', 'consent', { CodexConsentNotice: () => null });
autoMock('src/components/tasks/TaskPolling.tsx', 'tasks', { TaskPolling: () => null });
autoMock('src/components/thread/PrMonitorAlerts.tsx', 'pr', { PrMonitorAlerts: () => null });
autoMock('src/components/thread/StatusStrip.tsx', 'status', { StatusStrip: () => null });
autoMock('src/components/thread/FallbackBanner.tsx', 'fb', { FallbackBanner: () => null });
autoMock('src/components/thread/DockedQuestions.tsx', 'dock', { DockedQuestions: () => null });
autoMock('src/components/thread/HarnessDownNotice.tsx', 'down', { HarnessDownNotice: () => null, useDownHarness: () => null });
autoMock('src/components/momo/useMomoChat.ts', 'momo', { useMomoChat: () => false });

const { useSessions } = await import('../src/store/session/useSession.ts');
const { EMPTY_SESSION } = await import('../src/store/session/sessionState.ts');
const { ComposerArea } = await import('../src/components/thread/ComposerArea.tsx');
const { Approvals } = await import('../src/components/thread/Approvals.tsx');
const { ClaudeToolApproval } = await import('../src/components/thread/approvals/toolCards.tsx');

const T = 'claude:plan-ui';
const q = (id: string, text: string, extra: Record<string, unknown> = {}) => ({
  id,
  text,
  attachments: [],
  opts: { plan: true, human: true },
  ...extra,
});

beforeEach(() => {
  resetStore();
  useSessions.setState({ sessions: {} });
  moduleCalls.length = 0;
  for (const k of Object.keys(impl)) delete impl[k];
  impl['store:chatHarnessLabel'] = () => 'Claude Code';
  impl['store:chatOf'] = (id: string) => id;
  impl['store:removeQueued'] = async () => true;
});
afterEach(() => {
  document.body.innerHTML = '';
});

test('ComposerArea keeps QueuedList visible above approvals while an approval card is open', async () => {
  useSessions.setState({
    sessions: {
      [T]: {
        ...EMPTY_SESSION,
        rev: 1,
        approvals: [{ id: 'cperm-1', method: 'claude/toolApproval', params: { toolName: 'ExitPlanMode', input: {} } }],
        queue: [q('q1', 'also support OAuth') as any],
      },
    },
  });
  const v = await render(h(ComposerArea, { threadId: T, cwd: '/repo', inPane: false, readOnly: false, composer: true, hasApproval: true }));
  assert.equal(v.$('.queued-list-stub')?.textContent, `queue:${T}`);
  await v.unmount();
});

test('ExitPlanMode card offers Keep planning with queued and folds eligible plan follow-ups into the denial reason once taken', async () => {
  const removed: string[] = [];
  impl['store:removeQueued'] = async (_tid: string, id: string) => (removed.push(id), true);
  useSessions.setState({
    sessions: {
      [T]: {
        ...EMPTY_SESSION,
        rev: 1,
        approvals: [{ id: 'cperm-2', method: 'claude/toolApproval', params: { toolName: 'ExitPlanMode', input: {} } }],
        queue: [
          q('q1', 'also support OAuth') as any,
          q('q2', 'skip legacy v1') as any,
          // attachment-bearing, non-plan, compaction, steered and non-user queued items are left in the queue
          q('q3', 'with screenshot', { attachments: [{ kind: 'image', path: '/a.png' }] }) as any,
          q('q4', 'peer note', { peer: { messageId: 'p1', sourceChatId: 'other' } }) as any,
          q('q5', 'implement now', { opts: { plan: false, human: true } }) as any,
          q('q6', 'compact', { opts: { plan: true, human: true, compact: { args: 'compact' } } }) as any,
          q('q7', 'already steered', { steered: true }) as any,
          q('q8', 'goal', { opts: { plan: true, human: true, goal: 'ship' } }) as any,
          q('q9', '   ') as any,
          q('q10', 'pending start', { pendingStart: true }) as any,
          q('q11', 'waiting', { waitingFor: 'host' }) as any,
          { id: 'q12', text: 'no opts', attachments: [], opts: undefined } as any,
        ],
      },
    },
  });
  const v = await render(h(Approvals, { threadId: T, cwd: '/repo' }));
  const btn = v.$$('button').find((b) => b.textContent?.includes('Keep planning with queued'));
  assert.ok(btn, 'Keep planning with queued button is shown');
  assert.match(v.host.textContent!, /2 queued messages wait until after this plan/);
  await settle(() => btn!.click());
  // the rows wait until main takes the denial; an answer main drops must not lose their text
  assert.deepEqual(removed, []);
  const calls = callsTo('store:resolveRequest');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0][1], { decision: 'decline', reason: 'also support OAuth\n\nskip legacy v1' });
  assert.equal(typeof calls[0][2], 'function', 'removal waits for the accepted answer');
  calls[0][2]();
  await settle();
  assert.deepEqual(removed, ['q1', 'q2']);
  await v.unmount();
});

test('ExitPlanMode reads no queue without a thread or a session queue', async () => {
  const req = {
    id: 'cperm-null',
    method: 'claude/toolApproval',
    params: { toolName: 'ExitPlanMode', input: {} },
    threadId: null,
    receivedAt: 0,
  } as any;
  const direct = await render(h(ClaudeToolApproval, { req, cwd: '/repo' }));
  assert.equal(direct.host.textContent?.includes('Keep planning with queued'), false);
  await direct.unmount();

  useSessions.setState({
    sessions: {
      [T]: {
        ...EMPTY_SESSION,
        rev: 1,
        queue: undefined,
        approvals: [{ id: 'cperm-null-q', method: 'claude/toolApproval', params: { toolName: 'ExitPlanMode', input: {} } }],
      } as any,
    },
  });
  const empty = await render(h(Approvals, { threadId: T, cwd: '/repo' }));
  assert.equal(empty.host.textContent?.includes('Keep planning with queued'), false);
  await empty.unmount();
});

test('ExitPlanMode hides Keep planning with queued when no eligible user text messages are queued', async () => {
  useSessions.setState({
    sessions: {
      [T]: {
        ...EMPTY_SESSION,
        rev: 1,
        approvals: [{ id: 'cperm-3', method: 'claude/toolApproval', params: { toolName: 'ExitPlanMode', input: {} } }],
        queue: [q('q13', 'implement it', { opts: { plan: false, human: true } }) as any],
      },
    },
  });
  const v = await render(h(Approvals, { threadId: T, cwd: '/repo' }));
  assert.equal(
    v.$$('button').some((b) => b.textContent?.includes('Keep planning with queued')),
    false,
  );
  await v.unmount();
});
