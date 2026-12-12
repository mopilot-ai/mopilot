// The pull request page's conversation: the description, who reviewed or was asked, comments and review verdicts oldest first, and the inline threads by file with resolved ones folded.
import { HostMarkdown } from './HostMarkdown';
import { openLink } from '../../../session/open';
import { relativeTime } from '../../../lib/format';
import { threadsByFile, unresolvedCount } from '../../../lib/prPage';
import type { PageComment, PageReviewer, PullRequestPage } from '../../../lib/native/codePages';
import type { ReviewThread } from '../../../../shared/prReviewThreads.mjs';
import styles from './prPage.module.css';

const VERDICT: Record<PageComment['kind'], string> = {
  comment: 'commented',
  commented: 'reviewed',
  approved: 'approved',
  changes: 'requested changes',
};
const REVIEWER: Record<PageReviewer['state'], string> = {
  approved: 'approved',
  changes: 'requested changes',
  commented: 'commented',
  requested: 'review requested',
};

const when = (at: string | null) => (at ? ` · ${relativeTime(Date.parse(at) / 1000)}` : '');

function Thread({ thread }: { thread: ReviewThread }) {
  const place = thread.line === null ? 'outdated' : `line ${thread.line}`;
  const body = thread.comments.map((c) => (
    <div key={c.id} className={styles.reply}>
      <div className={styles.who}>
        <strong>{c.author}</strong>
        {c.url && (
          <button type="button" className={styles.linkish} onClick={() => openLink(c.url)}>
            View
          </button>
        )}
      </div>
      <HostMarkdown text={c.body} />
    </div>
  ));
  return thread.resolved ? (
    <details className={styles.thread}>
      <summary>
        Resolved · {place} · {thread.comments[0].author}
      </summary>
      {body}
    </details>
  ) : (
    <div className={styles.thread}>
      <div className={styles.place}>{place}</div>
      {body}
    </div>
  );
}

export function PrConversation({ page, address }: { page: PullRequestPage; address: (() => void) | null }) {
  const unresolved = unresolvedCount(page);
  return (
    <div className={styles.conversation}>
      {page.reviewers.length > 0 && (
        <ul className={styles.reviewers} aria-label="Reviewers">
          {page.reviewers.map((r) => (
            <li key={r.login} data-state={r.state}>
              <strong>{r.login}</strong> {REVIEWER[r.state]}
            </li>
          ))}
        </ul>
      )}
      <section aria-label="Description" className={styles.card}>
        {page.body.trim() ? <HostMarkdown text={page.body} /> : <p className={styles.empty}>No description</p>}
      </section>
      {page.comments.map((c) => (
        <article key={c.id} className={styles.card} data-kind={c.kind}>
          <div className={styles.who}>
            <strong>{c.author}</strong> {VERDICT[c.kind]}
            {when(c.at)}
          </div>
          {c.body.trim() && <HostMarkdown text={c.body} />}
        </article>
      ))}
      {page.threadsError && (
        <p className={styles.empty} role="alert">
          Couldn’t read the review comments: {page.threadsError}
        </p>
      )}
      {(page.threads.length > 0 || page.threadsLimited) && (
        <section aria-label="Review comments">
          <div className={styles.sectionHead}>
            <h2>Review comments{unresolved ? ` · ${unresolved} unresolved` : ''}</h2>
            {unresolved > 0 && address && (
              <button type="button" className="btn-pill" onClick={address}>
                Address in new chat
              </button>
            )}
          </div>
          {threadsByFile(page.threads).map((file) => (
            <div key={file.path} className={styles.fileThreads}>
              <div className={styles.path}>{file.path}</div>
              {file.threads.map((t) => (
                <Thread key={t.id} thread={t} />
              ))}
            </div>
          ))}
          {page.threadsLimited && <p className={styles.empty}>More comments are on GitHub.</p>}
        </section>
      )}
      {!page.comments.length && !page.threads.length && !page.threadsLimited && !page.threadsError && (
        <p className={styles.empty}>No comments yet</p>
      )}
    </div>
  );
}
