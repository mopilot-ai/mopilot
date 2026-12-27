// The Changes pane's one button to finish: its label follows the branch's standing (Commit, Commit and push, Push, Create PR, Pull, View PR), the other choices sit in its menu, each step shows its progress, and a failed hook or a rejected push says what to do next.
import { FINISH_LABEL } from '../../../shared/finishFlow.mjs';
import { native } from '../../lib/native';
import { toast } from '../../store/core';
import { Menu, MenuItem, useAnchor } from '../ui/Popover';
import { Check, ChevronDown, GitCommitHorizontal, Spinner, X } from '../ui/icons';
import styles from './finishButton.module.css';
import { PUSH_REJECTED } from './finishRuns';
import type { useFinish } from './useFinish';

type Finish = ReturnType<typeof useFinish>;

/** The button's words: the action's, with how many of the listed files a commit takes when some are unticked. */
export function finishLabel(action: string | null, count: number, listed: number, some: boolean): string {
  const base = FINISH_LABEL[action ?? 'commit'];
  return some && (action === 'commit' || action === 'commitPush' || action === null) ? `${base} ${count} of ${listed}` : base;
}

export function FinishButton({
  finish,
  listed,
  some,
  blocked,
  hint,
}: {
  finish: Finish;
  listed: number;
  some: boolean;
  /** why the commit waits (a conflict), when it does */
  blocked?: string;
  hint?: string;
}) {
  const menu = useAnchor();
  const { primary, menu: others } = finish.choice;
  const act = (action: string) => {
    if (action !== 'viewPr') void finish.run(action);
    else if (finish.prUrl) native.shell.openExternal(finish.prUrl).catch(() => toast('Couldn’t open the link', 'error'));
  };
  const fix = finish.failure?.kind === 'fix' ? finish.failure : null;
  // files in conflict are changes, so what waits is always a commit
  const waiting = finish.busy || primary === null || !!blocked;
  return (
    <>
      {finish.newBranch !== null && (
        <label className={styles.branch} title={`On ${finish.branch}. The commit goes on a new branch named from its message.`}>
          <input
            type="checkbox"
            checked={finish.newBranch}
            disabled={finish.busy}
            onChange={(e) => finish.setNewBranch(e.target.checked)}
          />
          On {finish.branch}: commit on a new branch
        </label>
      )}
      <div className={styles.row}>
        <button
          type="button"
          className={`btn primary sm ${styles.main}`}
          disabled={waiting}
          title={blocked ?? hint}
          onClick={() => primary && act(primary)}
        >
          <GitCommitHorizontal size={14} /> {finishLabel(primary, finish.count, listed, some)}
        </button>
        {others.length > 0 && (
          <>
            <button
              type="button"
              ref={menu.ref}
              className={`btn primary sm ${styles.more}`}
              aria-label="More ways to finish"
              aria-expanded={menu.open}
              disabled={finish.busy}
              onClick={menu.toggle}
            >
              <ChevronDown size={14} />
            </button>
            <Menu anchor={menu.anchor} open={menu.open} onClose={menu.close} placement="top-end" width={200}>
              {others.map((a) => (
                <MenuItem
                  key={a}
                  disabled={!!blocked && (a === 'commit' || a === 'commitPush')}
                  onSelect={() => {
                    menu.close();
                    act(a);
                  }}
                >
                  {finishLabel(a, finish.count, listed, some)}
                </MenuItem>
              ))}
            </Menu>
          </>
        )}
      </div>
      {finish.steps.length > 0 && (
        <ol className={styles.steps} aria-label="Progress" aria-live="polite">
          {finish.steps.map((s) => (
            <li key={s.id} className={`${styles.step} ${s.state === 'fail' ? styles.fail : ''}`}>
              {s.state === 'run' ? <Spinner size={12} /> : s.state === 'done' ? <Check size={12} /> : <X size={12} />}
              {s.label}
            </li>
          ))}
        </ol>
      )}
      {fix !== null && (
        <div className={styles.card} role="alert">
          <strong>{fix.title}</strong>
          <pre className={styles.output}>{fix.output}</pre>
          <div className={styles.actions}>
            <button type="button" className="link-btn" onClick={finish.dismiss}>
              Dismiss
            </button>
            <button type="button" className="btn-pill" onClick={() => void finish.fixInChat(fix.message)}>
              Fix in chat
            </button>
          </div>
        </div>
      )}
      {finish.failure?.kind === 'rejected' && (
        <div className={styles.card} role="alert">
          <span>{PUSH_REJECTED}</span>
          <div className={styles.actions}>
            <button type="button" className="link-btn" onClick={finish.dismiss}>
              Dismiss
            </button>
            <button type="button" className="btn-pill" disabled={finish.busy} onClick={() => void finish.run('pull')}>
              Pull
            </button>
          </div>
        </div>
      )}
      {finish.failure?.kind === 'error' && (
        <div className={styles.card} role="alert">
          <span>{finish.failure.text}</span>
        </div>
      )}
    </>
  );
}
