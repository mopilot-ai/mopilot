// The approval card for a chat that sets, changes or removes a scheduled task's "Only run if" command: the whole command in monospace, wrapped and never cut, above the other details, because it will run by itself as the person, outside any sandbox.
import { useRef } from 'react';
import { useWindowListener } from '../../../lib/effects';
import type { SageApprovalAnswer, SageApprovalParams } from '../../../lib/native';
import { SquareTerminal } from '../../ui/icons';
import { approvalKey, approvesOnEnter, cardOwnsKey, isTypingTarget } from '../approvalLogic';
import { useSourceLabel, answerSageCard, AllowSplit, humanClick } from './shared';

/** What the card asks, by what the call does to the task's check. */
function question(agent: string, change: SageApprovalParams['change'], name: string): string {
  if (change === 'folder') return `Allow ${agent} to run the check of “${name}” elsewhere?`;
  if (change === 'remove') return `Allow ${agent} to remove the check from “${name}”?`;
  if (change === 'change') return `Allow ${agent} to change the check of “${name}”?`;
  return `Allow ${agent} to run this before each run of “${name}”?`;
}

/** The folder a card names: none is the home folder, where a task with no folder runs. */
const folderText = (folder?: string) => folder || 'your home folder';

/** scheduleGate (any harness): Enter allows, Esc denies; only a person's input counts. */
export function ScheduleGateCard({ id, threadId, params }: { id: string; threadId: string; params: SageApprovalParams }) {
  const agent = useSourceLabel(threadId, params);
  const root = useRef<HTMLDivElement>(null);
  const answer = (r: SageApprovalAnswer) => answerSageCard(id, r);
  const allow = () => answer({ decision: 'allow', scope: 'once' });
  const deny = () => answer({ decision: 'deny' });
  useWindowListener('keydown', (e) => {
    if (isTypingTarget(e.target as HTMLElement | null) || document.querySelector('.popover-layer') || !cardOwnsKey(e, root.current)) return;
    const k = approvalKey(e, { choices: 1, destructive: false });
    if (k?.type === 'deny') {
      e.preventDefault();
      deny();
    } else if (k?.type === 'choose' || approvesOnEnter(e)) {
      e.preventDefault();
      allow();
    }
  });
  const removing = params.change === 'remove';
  return (
    <div ref={root} className="approval-card sage-approval" data-kind="scheduleGate">
      <div className="approval-top">
        <div className="approval-kind">
          <SquareTerminal size={18} strokeWidth={1.6} />
          <span>Only run if</span>
        </div>
        <div className="approval-message">{question(agent, params.change, params.taskName ?? 'this task')}</div>
        {/* the folder is part of what is allowed: always on the card, before the command */}
        {removing ? null : (
          <p className="sage-access-hint sage-gate-folder" data-testid="schedule-gate-folder">
            In {folderText(params.cwd)}
            {params.previousCwd !== undefined ? <span>, was in {folderText(params.previousCwd)}</span> : null}
          </p>
        )}
        <pre className="sage-gate-command" data-testid="schedule-gate-command">
          {removing ? params.previous : params.command}
        </pre>
        {params.change === 'change' && params.previous ? (
          <>
            <p className="sage-access-hint">Now</p>
            <pre className="sage-gate-command" data-testid="schedule-gate-previous">
              {params.previous}
            </pre>
          </>
        ) : null}
        {removing ? null : <p className="sage-access-hint">Runs by itself before each scheduled run, with your access.</p>}
      </div>
      <div className="approval-foot">
        <button className="ap-btn deny" onClick={humanClick(deny)}>
          Deny <kbd>Esc</kbd>
        </button>
        <AllowSplit human label="Allow" kbd="⏎" onAllow={allow} />
      </div>
    </div>
  );
}
