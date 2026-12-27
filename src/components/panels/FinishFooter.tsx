// The Changes pane's footer for a chat on this Mac: the message field (empty means it is written from the diff), the one finish button and the pull request form with its text written for the user.
import type { ReactNode } from 'react';
import { native } from '../../lib/native';
import { useStore } from '../../store/core';
import type { DiffFile } from '../diff/DiffView';
import { usePrMonitor, type PrMonitorApi } from '../thread/usePrMonitor';
import type { CommitDraft } from './commitDrafts';
import { FinishButton } from './FinishButton';
import { PrCreateForm } from './PrCreateForm';
import { useFinish } from './useFinish';
import { conflictsSentence } from '../../../shared/gitUnmerged.mjs';

/** The chat and folder the button finishes for. */
export type FinishTarget = { chatId: string; cwd: string; api?: PrMonitorApi };

export function FinishFooter({
  target,
  field,
  draft,
  picked,
  listed,
  some,
  conflicts,
  commit,
  committing,
  done,
}: {
  target: FinishTarget;
  field: (placeholder: string, enter: () => void) => ReactNode;
  draft: CommitDraft;
  picked: DiffFile[];
  listed: number;
  some: boolean;
  conflicts: number;
  commit: (message: string) => Promise<{ ok: boolean; stdout: string; stderr: string; refused?: true } | null>;
  committing: boolean;
  done: () => void;
}) {
  const api = target.api ?? native.prMonitor;
  const monitor = usePrMonitor(target.chatId, api);
  const open = monitor.state?.pr?.state === 'OPEN' ? monitor.state : null;
  // the agent may commit, push or open the pull request itself: the standing is read again as a turn starts and ends
  const turns = useStore((s) => `${s.runtime[target.chatId]?.turns.length ?? 0} ${s.runtime[target.chatId]?.activeTurnId ?? ''}`);
  const finish = useFinish({
    chatId: target.chatId,
    cwd: target.cwd,
    api,
    pr: open?.pr ? { url: open.url, head: open.pr.headRefName } : null,
    message: draft.message,
    setMessage: draft.setMessage,
    picked,
    conflicts,
    version: JSON.stringify([picked.map((f) => f.path), listed, turns]),
    commit,
    done,
  });
  // everything is committed: no message to ask for, and nothing at all once no step is left
  const clean = !listed && !conflicts;
  if (clean && !finish.choice.primary && !finish.steps.length && !finish.failure && !finish.creating) return null;
  return (
    <div className="cp-commit">
      {!clean &&
        field('Commit message · empty: written for you', () => {
          // Enter commits the message that was typed; an empty field is written only by the button
          if (draft.message.trim()) void finish.run(finish.choice.primary === 'commitPush' ? 'commitPush' : 'commit');
        })}
      <FinishButton
        finish={{ ...finish, busy: finish.busy || committing }}
        listed={listed}
        some={some}
        blocked={conflicts > 0 ? conflictsSentence(conflicts) : undefined}
      />
      {finish.creating && (
        <PrCreateForm
          chatId={target.chatId}
          api={api}
          onClose={() => finish.setCreating(false)}
          write={() => api.finishWrite(target.chatId, target.cwd, 'pr')}
        />
      )}
    </div>
  );
}
