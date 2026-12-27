// The Changes pane's commit box and per-file ticks, and the commit itself: every change, or only the ticked files (the draft is commitDrafts.ts's).
import { useRef, useState } from 'react';
import { commitFailure } from '../../lib/commitFiles';
import { busyField, isEnter } from '../../lib/focus';
import { errorText } from '../../lib/ignored';
import { toast } from '../../store/core';
import { conflictsSentence } from '../../../shared/gitUnmerged.mjs';
import type { DiffFile } from '../diff/DiffView';
import { GitCommitHorizontal } from '../ui/icons';
import type { CommitDraft } from './commitDrafts';
import { FinishFooter, type FinishTarget } from './FinishFooter';

/** A file the commit names, as the diff lists it. */
export type CommitFile = { path: string; oldPath?: string; isCopy?: boolean; isDeleted?: boolean };
/** Commits every change (`files` null) or only those files: this Mac's git, or a machine's Host. */
export type RunCommit = (
  message: string,
  files: CommitFile[] | null,
) => Promise<{ ok: boolean; stdout: string; stderr: string; refused?: true; warning?: string }>;

const NO_FILES: readonly string[] = [];

/** A file's tick in the file list: whether the next commit takes it. */
export function CommitPick({ draft, path, conflicted = false }: { draft: CommitDraft; path: string; conflicted?: boolean }) {
  return (
    <input
      type="checkbox"
      className="cp-file-pick"
      checked={!conflicted && draft.included(path)}
      disabled={conflicted}
      title={conflicted ? 'Resolve this conflict before committing it' : undefined}
      onChange={() => draft.toggle(path)}
      aria-label={`Include ${path} in the commit`}
    />
  );
}

/** What a commit takes as things stand: the listed files still ticked, how many, and whether some are left out. A path listed twice (a file turned into a link: its deletion and its addition) is one file, with one tick. */
function taken(files: DiffFile[], draft: CommitDraft, hidden: number) {
  const picked = files.filter((f) => draft.included(f.path));
  const count = new Set(picked.map((f) => f.path)).size;
  // a file the pane hides is left out, so the commit names the ones it takes
  const listed = new Set(files.map((f) => f.path)).size + hidden;
  // an unticked file no longer listed (reverted since) still keeps the commit to the ticked files
  return { picked, count, listed, some: count < listed || draft.anyLeft() };
}

/**
 * The message field and Commit button under the file list. With some files unticked the button says how many it
 * commits, and the rest stay uncommitted as they are. `live` says whether the pane still shows this repository when
 * git answers; `done` reads it again.
 */
export function CommitBox({
  commit: runCommit,
  files,
  draft,
  conflicted = NO_FILES,
  live,
  done,
  finish,
  commitOnly,
  hidden = 0,
}: {
  commit: RunCommit;
  files: DiffFile[];
  draft: CommitDraft;
  /** the paths in conflict: git commits none while one is, so none is ticked or counted, and Commit waits and says so */
  conflicted?: readonly string[];
  live: () => boolean;
  done: () => void;
  /** this Mac's chat: the one button that follows the branch's standing (FinishFooter.tsx); absent, Commit alone */
  finish?: FinishTarget;
  /** why Commit stands alone here, when the button does not know the steps after it (a machine's chat) */
  commitOnly?: string;
  /** changed files the pane does not show: they are not committed */
  hidden?: number;
}) {
  const [committing, setCommitting] = useState(false);
  const pending = useRef(false);
  const conflicts = conflicted.length;
  const commitable = files.filter((f) => !conflicted.includes(f.path));
  const { picked, count, listed, some } = taken(commitable, draft, hidden);
  const latest = useRef({ commitable, conflicts, hidden });
  latest.current = { commitable, conflicts, hidden };
  /**
   * Commits `message` (the ticked files, or every change); null when it was refused or threw (the user was told). As a
   * step of the finish button's run (`inRun`) its answer counts wherever the person looks by then, and the run says a failure.
   */
  const commitWith = async (message: string, inRun = false) => {
    if (pending.current || !message.trim()) return null;
    if (latest.current.conflicts > 0) {
      toast(`${conflictsSentence(latest.current.conflicts)}.`, 'error');
      return null;
    }
    // the ticks as they are now: a file unticked while a message was being written stays out, also when this pane is gone
    const now = taken(latest.current.commitable, draft, latest.current.hidden);
    if (!now.count) return null;
    pending.current = true;
    setCommitting(true);
    let outcome: Awaited<ReturnType<typeof runCommit>> | null = null;
    try {
      const result = await runCommit(
        message,
        now.some ? now.picked.map(({ path, oldPath, isCopy, isDeleted }) => ({ path, oldPath, isCopy, isDeleted })) : null,
      );
      if (!inRun && !live()) return null;
      outcome = result;
      if (result.ok) {
        if (result.warning) toast(result.warning, 'info');
        else toast(now.some ? `Committed ${now.count === 1 ? '1 file' : `${now.count} files`}` : 'Committed changes', 'success');
        draft.used(message);
      } else if (!inRun) toast(commitFailure(result), 'error');
    } catch (error) {
      if (inRun || live()) toast(errorText(error), 'error');
    } finally {
      pending.current = false;
      setCommitting(false);
      done();
    }
    return outcome;
  };
  const commit = () => void commitWith(draft.message);
  const field = (placeholder: string, enter: () => void) => (
    <input
      className="text-input"
      placeholder={placeholder}
      value={draft.message}
      {...busyField(committing)}
      onChange={(e) => draft.setMessage(e.target.value)}
      onKeyDown={(e) => isEnter(e) && enter()}
    />
  );
  if (finish)
    return (
      <FinishFooter
        target={finish}
        field={field}
        draft={draft}
        picked={picked}
        listed={listed}
        some={some}
        conflicts={conflicts}
        commit={(message) => commitWith(message, true)}
        committing={committing}
        done={done}
      />
    );
  return (
    <div className="cp-commit">
      {field('Commit message', commit)}
      <button
        className="btn primary sm"
        disabled={committing || !draft.message.trim() || !count || conflicts > 0}
        title={conflicts > 0 ? conflictsSentence(conflicts) : commitOnly}
        onClick={commit}
      >
        <GitCommitHorizontal size={14} /> {some ? `Commit ${count} of ${listed}` : 'Commit'}
      </button>
    </div>
  );
}
