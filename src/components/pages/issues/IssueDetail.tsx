// One issue on the Issues page: its name, state and labels, "Start in new chat", its text and comments; read when opened and on Refresh, a late answer for another issue dropped.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { CircleAlert, ExternalLink, RefreshCw, Spinner } from '../../ui/icons';
import { native } from '../../../lib/native';
import { openClone } from '../../../store/cloneDialog';
import { openLink } from '../../../session/open';
import { relativeTime } from '../../../lib/format';
import { dueOf } from '../../../lib/issuesPage';
import type { IssuePage, IssueRow, IssueSource, PageRefusal } from '../../../lib/native/codePages';
import { HostMarkdown } from '../pullRequest/HostMarkdown';
import { openPullRequestPage } from '../pullRequest/openPage';
import { thrown, useIssues } from './state';
import { folderProblem, startFromIssue, type Refusal } from './startIssue';
import styles from './issues.module.css';
import { createProject } from '../../../store/projects';
import { ignoring } from '../../../lib/ignored';

function useIssue(source: IssueSource, url: string) {
  const [state, setState] = useState<{ issue: IssuePage | null; error: PageRefusal | null; loading: boolean }>({
    issue: null,
    error: null,
    loading: true,
  });
  const newest = useRef(0);
  const load = useCallback(() => {
    const n = ++newest.current;
    setState((s) => ({ ...s, loading: true }));
    native.codePages
      .issue(source, url)
      .catch(thrown)
      .then((r) => {
        if (n !== newest.current) return;
        // a pull request's number: its own page opens, and this one is not asked for again
        if (r.ok && 'pullRequest' in r) {
          useIssues.setState({ selected: null });
          openPullRequestPage(r.pullRequest);
          return;
        }
        setState((s) => (r.ok ? { issue: r.issue, error: null, loading: false } : { issue: s.issue, error: r, loading: false }));
      });
  }, [source, url]);
  useEffect(() => {
    load();
    return () => void newest.current++;
  }, [load]);
  return { ...state, reload: load };
}

export function IssueDetail({ source, row }: { source: IssueSource; row: IssueRow }) {
  const { issue, error, loading, reload } = useIssue(source, row.url);
  const [starting, setStarting] = useState(false);
  const [refused, setRefused] = useState<(Refusal & { worktree: boolean }) | null>(null);
  const shownRow = issue ?? row;
  const due = dueOf(shownRow.dueDate);
  // what a refused start may clone
  const repo = source === 'github' ? shownRow.repo : null;
  const start = (worktree: boolean) => {
    setStarting(true);
    setRefused(null);
    // cannot reject: it answers why not
    void startFromIssue(source, shownRow, worktree).then((refusal) => {
      setStarting(false);
      setRefused(refusal && { ...refusal, worktree });
    });
  };
  // the fix the refusal asks for: add the checkout, then start as pressed
  const addFolder = async (worktree: boolean) => {
    const path = await native.dialog.openFolder().catch(ignoring('pick a folder for an issue'));
    if (!path) return;
    // a folder that wouldn't do is not saved as a project
    const why = await folderProblem(source, shownRow, path);
    if (why) return setRefused({ why, worktree, needsFolder: true });
    if (await createProject(path)) start(worktree);
  };
  return (
    <div className={styles.detail}>
      <header>
        <div className={styles.heading}>
          <h1 className={styles.title} dir="auto">
            {shownRow.title}
          </h1>
          <button type="button" className="icon-btn" aria-label="Refresh" aria-busy={loading} onClick={reload}>
            {loading ? <Spinner size={15} /> : <RefreshCw size={15} />}
          </button>
          <button type="button" className="btn-pill" onClick={() => openLink(row.url)}>
            Open <ExternalLink size={12} />
          </button>
        </div>
        <div className={styles.meta}>
          <span>{shownRow.ref}</span>
          {shownRow.state && <span className={styles.chip}>{shownRow.state}</span>}
          {shownRow.closeReason && <span className={styles.chip}>{shownRow.closeReason}</span>}
          {shownRow.blocked && <span className={`${styles.chip} ${styles.late}`}>Blocked</span>}
          {shownRow.subIssues && (
            <span>
              {shownRow.subIssues.done}/{shownRow.subIssues.total} sub-issues
            </span>
          )}
          {due && <span className={due.overdue ? styles.overdue : ''}>{due.text}</span>}
          {issue?.author && <span>@{issue.author}</span>}
          {shownRow.labels.map((label) => (
            <span
              key={label.name}
              className={label.color ? `${styles.chip} ${styles.tint}` : styles.chip}
              style={label.color ? ({ '--label': `#${label.color}` } as CSSProperties) : undefined}
            >
              {label.name}
            </span>
          ))}
          {shownRow.updatedAt && <span>Updated {relativeTime(Date.parse(shownRow.updatedAt) / 1000)}</span>}
        </div>
        <div className={styles.starts}>
          <button type="button" className="btn primary sm" disabled={starting} onClick={() => start(false)}>
            Start in new chat
          </button>
          <button type="button" className="btn sm" disabled={starting} onClick={() => start(true)}>
            Start in new worktree
          </button>
        </div>
        {refused && (
          <p className={styles.refused} role="alert">
            {refused.why}{' '}
            {refused.needsFolder && (
              <button type="button" className="btn-pill" onClick={() => void addFolder(refused.worktree)}>
                Add folder
              </button>
            )}{' '}
            {refused.needsFolder && repo && (
              <button type="button" className="btn-pill" onClick={() => openClone({ source: repo, then: () => start(refused.worktree) })}>
                Clone it
              </button>
            )}
          </p>
        )}
      </header>
      {error && (
        <div className={styles.problem} role="alert">
          <CircleAlert size={16} />
          <span>{error.error}</span>
          <button type="button" className="btn-pill" onClick={reload}>
            Retry
          </button>
        </div>
      )}
      {issue ? (
        <>
          <section className={styles.card} aria-label="Description">
            {issue.body.trim() ? (
              <div dir="auto">
                <HostMarkdown text={issue.body} />
              </div>
            ) : (
              <p className={styles.empty}>No description</p>
            )}
          </section>
          {issue.moreComments && <p className={styles.more}>Older comments aren’t shown</p>}
          {issue.commentsNote && <p className={styles.more}>{issue.commentsNote}</p>}
          {issue.comments.map((c) => (
            <article key={c.id} className={styles.card}>
              <div className={styles.who}>
                <strong dir="auto">{c.author}</strong>
                {c.at && ` · ${relativeTime(Date.parse(c.at) / 1000)}`}
              </div>
              <div dir="auto">
                <HostMarkdown text={c.body} />
              </div>
            </article>
          ))}
        </>
      ) : (
        !error && (
          <div className="center-pad" role="status" aria-label="Loading issue">
            <Spinner size={16} />
          </div>
        )
      )}
    </div>
  );
}
