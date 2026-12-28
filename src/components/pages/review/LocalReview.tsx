// Local uncommitted, branch, commit and custom-target review controls.

import { useEffect, useState } from 'react';
import { useStore, toast } from '../../../store/core';
import { startReview } from '../../../store/actions';
import { currentCwdForNewChat } from '../../../store/projects';
import { errorText, ignoring } from '../../../lib/ignored';
import { native } from '../../../lib/native';
import type { GitProblem } from '../../../lib/native/git';
import { basename } from '../../../lib/paths';
import { GitPullRequestArrow, GitBranch, GitCommitHorizontal, FileDiff, MessageSquareText, Spinner, GitMerge } from '../../ui/icons';
import type { ReviewTarget } from '../../../protocol/v2/ReviewTarget';

/* Review of local changes (uncommitted / branch / commit / custom) */
export function LocalReview() {
  useStore((s) => s.newChatProjectId);
  const cwd = currentCwdForNewChat();
  const [target, setTarget] = useState<'uncommittedChanges' | 'baseBranch' | 'commit' | 'custom'>('uncommittedChanges');
  // null until git answered for the folder shown
  const [branches, setBranches] = useState<string[] | null>(null);
  const [base, setBase] = useState('main');
  const [commits, setCommits] = useState<{ sha: string; title: string }[] | null>(null);
  const [commit, setCommit] = useState('');
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  // why there are no changes to pick from: the folder is gone, is not a Git repository, or git failed
  const [folder, setFolder] = useState<{ is: 'ok' } | GitProblem | { is: 'unread'; why: string }>({ is: 'ok' });
  useEffect(() => {
    // the folder can change while git answers: only the current one's branches and commits show
    let live = true;
    setBranches(null);
    setCommits(null);
    setCommit('');
    setFolder({ is: 'ok' });
    const failed = (error: unknown) => {
      ignoring("read the folder's branches and commits for a review")(error);
      if (live) setFolder({ is: 'unread', why: errorText(error) });
    };
    native.git
      .info(cwd)
      .then(async (g) => {
        if (!live) return;
        setBranches(g?.branches ?? []);
        // only a branch the list shows may be reviewed against
        setBase(g?.branches.find((b) => b === 'main') ?? g?.branches.find((b) => b === 'master') ?? g?.branches[0] ?? '');
        if (g) return;
        const why = await native.git.problem(cwd);
        if (live && why) setFolder(why);
      })
      .catch(failed);
    native.git.run(cwd, ['log', '--format=%H%x09%s', '-n', '20']).then((r) => {
      if (!live) return;
      const list = r.stdout
        .split('\n')
        .filter(Boolean)
        .map((l) => {
          const [sha, ...t] = l.split('\t');
          return { sha, title: t.join('\t') };
        });
      setCommits(list);
      setCommit(list[0]?.sha ?? '');
    }, failed);
    return () => {
      live = false;
    };
  }, [cwd]);
  // why this pick can't start, said instead of starting a review of nothing
  const elsewise = 'Pick a project folder on the new chat page, or use custom instructions.';
  const problem =
    target === 'custom'
      ? null
      : folder.is === 'gone'
        ? `${basename(cwd)} isn’t there any more. ${elsewise}`
        : folder.is === 'plain'
          ? `${basename(cwd)} isn’t a Git repository. ${elsewise}`
          : folder.is === 'failed'
            ? `Git failed in ${basename(cwd)}: ${folder.why}`
            : folder.is === 'unread'
              ? `Couldn’t read ${basename(cwd)}: ${folder.why}`
              : target === 'commit' && commits?.length === 0
                ? 'This folder has no commits yet.'
                : target === 'baseBranch' && branches?.length === 0
                  ? 'This folder has no branches yet.'
                  : null;
  // nothing to pick from until git answered
  const waiting = !problem && ((target === 'commit' && !commits) || (target === 'baseBranch' && !branches));
  const start = async () => {
    setBusy(true);
    try {
      const t: ReviewTarget =
        target === 'uncommittedChanges'
          ? { type: 'uncommittedChanges' }
          : target === 'baseBranch'
            ? { type: 'baseBranch', branch: base }
            : target === 'commit'
              ? { type: 'commit', sha: commit, title: commits!.find((c) => c.sha === commit)!.title }
              : { type: 'custom', instructions: custom };
      await startReview(null, t);
    } catch (e) {
      toast(errorText(e), 'error');
    }
    setBusy(false);
  };
  const options = [
    {
      id: 'uncommittedChanges',
      icon: <FileDiff size={18} />,
      title: 'Uncommitted changes',
      desc: 'Staged, unstaged and untracked changes',
    },
    { id: 'baseBranch', icon: <GitBranch size={18} />, title: 'Against a base branch', desc: 'The diff between this branch and another' },
    { id: 'commit', icon: <GitCommitHorizontal size={18} />, title: 'A commit', desc: 'The changes introduced by one commit' },
    {
      id: 'custom',
      icon: <MessageSquareText size={18} />,
      title: 'Custom instructions',
      desc: 'Tell the reviewer exactly what to look for',
    },
  ] as const;
  return (
    <div className="local-review">
      <span className="sched-empty-icon">
        <GitMerge size={30} strokeWidth={1.4} />
      </span>
      <div className="sched-empty-title">Review changes</div>
      <div className="sched-empty-sub">Pick a pull request on the left, or review local changes in {basename(cwd)}.</div>
      <div className="review-options">
        {options.map((o) => (
          <button key={o.id} className={`review-option ${target === o.id ? 'on' : ''}`} onClick={() => setTarget(o.id)}>
            <span className="review-option-icon">{o.icon}</span>
            <span className="review-option-title">{o.title}</span>
            <span className="review-option-desc">{o.desc}</span>
          </button>
        ))}
      </div>
      {target === 'baseBranch' && (
        <select className="text-input" value={base} onChange={(e) => setBase(e.target.value)}>
          {branches?.map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
      )}
      {target === 'commit' && (
        <select className="text-input" value={commit} onChange={(e) => setCommit(e.target.value)}>
          {commits?.map((c) => (
            <option key={c.sha} value={c.sha}>
              {c.sha.slice(0, 7)} {c.title}
            </option>
          ))}
        </select>
      )}
      {target === 'custom' && (
        <textarea
          className="text-area"
          rows={4}
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          placeholder="Review the auth middleware for security issues"
        />
      )}
      {problem && (
        <div className="sched-empty-sub" role="alert">
          {problem}
        </div>
      )}
      <button className="btn primary sm" disabled={busy || !!problem || waiting || (target === 'custom' && !custom.trim())} onClick={start}>
        {busy ? <Spinner size={13} /> : <GitPullRequestArrow size={14} />} Start review
      </button>
    </div>
  );
}
