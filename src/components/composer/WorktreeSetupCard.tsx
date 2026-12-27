// The line above a worktree chat's composer about its setup script: running, failed (with output and Retry), or skipped for want of approval.
import { useRef, useState } from 'react';
import { useStore } from '../../store/core';
import { useFlag } from '../../lib/flags';
import { useFolderHere } from '../../lib/chatMachine';
import { native } from '../../lib/native';
import { noteIgnored } from '../../lib/ignored';
import { isUnder } from '../../lib/paths';
import { useEffectOn } from '../../lib/effects';
import { dismissSetup, lastLines, retrySetup, runWorktreeScript, useWorktreeScripts } from '../../store/worktreeScripts';
import { Spinner, TriangleAlert, X } from '../ui/icons';

/** The worktree under `cwd` whose setup script was skipped, with its project, until it is run or dismissed. */
function useSkippedSetup(cwd: string, on: boolean, turn: string | null) {
  const [found, setFound] = useState<{ cwd: string; dir: string; repo: string } | null>(null);
  // how often the card was cleared: a look that began before that answers with the record it removed
  const clears = useRef(0);
  // a send into a folder that was deleted restores the worktree in main: each new turn looks again
  useEffectOn([cwd, on, turn], () => {
    let live = true;
    const at = clears.current;
    if (on && cwd)
      native.git
        .worktreeInfo(cwd)
        .then(async (wt) => {
          const repo = wt ? await native.env.skippedSetup(wt.path) : null;
          if (live && at === clears.current) setFound(wt && repo ? { cwd, dir: wt.path, repo } : null);
        })
        .catch((e) => noteIgnored('look for a skipped setup script', e));
    return () => {
      live = false;
    };
  });
  const skipped = found?.cwd === cwd ? found : null;
  const clear = () => {
    clears.current += 1;
    setFound(null);
    if (skipped) native.env.clearSkippedSetup(skipped.dir).catch((e) => noteIgnored('forget a skipped setup script', e));
  };
  return [skipped, clear] as const;
}

export function WorktreeSetupCard({ threadId }: { threadId: string }) {
  const on = useFlag('shared.worktrees.flow');
  // a machine's chat has no worktree of this computer's
  const cwd = useFolderHere(threadId, useStore((s) => s.threads[threadId]?.cwd) ?? '');
  const runs = useWorktreeScripts((s) => s.runs);
  const dir = Object.keys(runs).find((d) => isUnder(cwd, d));
  const run = dir ? runs[dir] : undefined;
  const turn = useStore((s) => s.runtime?.[threadId]?.activeTurnId ?? null);
  const [skipped, clearSkipped] = useSkippedSetup(cwd, on, turn);
  const [open, setOpen] = useState(false);
  if (!on) return null;
  if (dir && run) {
    const failed = run.failed !== null;
    const title = failed ? `Setup script failed (exit ${run.failed})` : 'Running setup script…';
    return (
      <div className="fa-banner setup-banner" role={failed ? 'alert' : 'status'} aria-label={title}>
        {failed ? <TriangleAlert size={16} strokeWidth={1.8} className="fa-icon" aria-hidden="true" /> : <Spinner size={14} />}
        <div className="fa-text">
          <div className="fa-title">{title}</div>
          {run.output && <pre className="setup-output">{lastLines(run.output, open ? 200 : failed ? 1 : 3)}</pre>}
        </div>
        {failed && (
          <>
            <button type="button" className="btn-pill" onClick={() => setOpen(!open)}>
              {open ? 'Hide output' : 'Show output'}
            </button>
            <button type="button" className="btn-pill" onClick={() => void retrySetup(dir)}>
              Retry
            </button>
            <button type="button" className="icon-btn xs" aria-label="Dismiss" onClick={() => dismissSetup(dir)}>
              <X size={14} />
            </button>
          </>
        )}
      </div>
    );
  }
  if (!skipped) return null;
  const title = 'Setup script skipped: not approved yet.';
  return (
    <div className="fa-banner setup-banner" role="status" aria-label={title}>
      <TriangleAlert size={16} strokeWidth={1.8} className="fa-icon" aria-hidden="true" />
      <div className="fa-text">
        <div className="fa-title">{title}</div>
      </div>
      <button
        type="button"
        className="btn-pill"
        // the record goes only once the script runs: declining here keeps the card
        onClick={() => void runWorktreeScript('setup', skipped.repo, skipped.dir).then((r) => r.ran && clearSkipped())}
      >
        Review
      </button>
      <button type="button" className="icon-btn xs" aria-label="Dismiss" onClick={clearSkipped}>
        <X size={14} />
      </button>
    </div>
  );
}
