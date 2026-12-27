// The pull request page (behind `shared.codeHost.pages`): header, the status strip that says where it stands and what moves it forward, and Conversation / Checks / Files, read through the link's code host.
import { useState } from 'react';
import { CircleCheck, CircleDot, CircleX, CircleAlert, ExternalLink, GitBranch, RefreshCw, Spinner } from '../../ui/icons';
import { openLink } from '../../../session/open';
import { relativeTime } from '../../../lib/format';
import {
  checkSummary,
  fixChecksRequest,
  pageStatus,
  reviewRequest,
  addressRequest,
  runningChecks,
  unresolvedCount,
  type Tone,
} from '../../../lib/prPage';
import type { PageRefusal, PullRequestPage } from '../../../lib/native/codePages';
import { startRepoChat, useChatStarting } from './prChat';
import { usePrPage } from './usePrPage';
import { usePrAction } from './usePrAction';
import { PrActions } from './PrActions';
import { PrConversation } from './PrConversation';
import { useReplyDrafts } from './PrThreadActions';
import { PrChecks } from './PrChecks';
import { PrFiles } from './PrFiles';
import styles from './prPage.module.css';

const STATE_WORDS = { open: 'Open', draft: 'Draft', merged: 'Merged', closed: 'Closed' } as const;
const TONE_ICON: Record<Tone, typeof CircleCheck> = { success: CircleCheck, warning: CircleDot, danger: CircleX, neutral: CircleDot };

/** Why the page can't be shown, with the one thing to do about it. */
export function PageProblem({ error, url, retry }: { error: PageRefusal; url: string; retry: () => void }) {
  return (
    <div className={styles.problem} role="alert">
      <CircleAlert size={18} />
      <p>{error.error}</p>
      <div className={styles.actions}>
        {error.reason !== 'unsupported' && (
          <button type="button" className="btn-pill" onClick={retry}>
            Retry
          </button>
        )}
        <button type="button" className="btn-pill" onClick={() => openLink(url)}>
          Open in browser <ExternalLink size={12} />
        </button>
      </div>
    </div>
  );
}

function Skeleton() {
  return (
    <div className={styles.skeleton} role="status" aria-label="Loading pull request">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="skeleton-row">
          <span className="sk a" />
          <span className="sk b" />
        </div>
      ))}
    </div>
  );
}

function StatusStrip({ page }: { page: PullRequestPage }) {
  const fixing = useChatStarting(fixChecksRequest(page));
  const reviewing = useChatStarting(reviewRequest(page));
  const status = pageStatus(page);
  const running = runningChecks(page.checks) > 0 && page.state !== 'merged' && page.state !== 'closed';
  const Icon = TONE_ICON[status.tone];
  return (
    <div className={styles.strip} data-tone={status.tone} role="group" aria-label="Pull request status">
      {running && status.tone === 'warning' ? <Spinner size={15} /> : <Icon size={15} />}
      <span className={styles.stripLabel} role="status">
        {status.label}
      </span>
      <div className={styles.actions}>
        {status.canFixChecks && (
          <button
            type="button"
            className="btn-pill"
            disabled={fixing}
            aria-busy={fixing}
            onClick={() => void startRepoChat(page.repo, fixChecksRequest(page))}
          >
            {fixing && <Spinner size={13} />} {fixing ? 'Starting…' : 'Fix checks'}
          </button>
        )}
        <button
          type="button"
          className="btn primary sm"
          disabled={reviewing}
          aria-busy={reviewing}
          onClick={() => void startRepoChat(page.repo, reviewRequest(page))}
        >
          {reviewing && <Spinner size={13} />} {reviewing ? 'Starting…' : 'Review in new chat'}
        </button>
      </div>
    </div>
  );
}

export function PrPage({ url }: { url: string }) {
  const { page, error, loading, reload } = usePrPage(url);
  const api = usePrAction(url, reload);
  const drafts = useReplyDrafts();
  const [tab, setTab] = useState<'conversation' | 'checks' | 'files'>('conversation');
  if (!page) return <div className={styles.page}>{error ? <PageProblem error={error} url={url} retry={reload} /> : <Skeleton />}</div>;
  const summary = checkSummary(page);
  const talk = page.comments.length + unresolvedCount(page);
  const open = page.state === 'open' || page.state === 'draft';
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div className={styles.heading}>
          <h1 className={styles.title}>
            {page.title} <span className={styles.num}>#{page.number}</span>
          </h1>
          <button type="button" className="icon-btn" aria-label="Refresh" aria-busy={loading} onClick={reload}>
            {loading ? <Spinner size={15} /> : <RefreshCw size={15} />}
          </button>
          <button type="button" className="btn-pill" onClick={() => openLink(page.webUrl)}>
            Open on GitHub <ExternalLink size={12} />
          </button>
        </div>
        <div className={styles.meta}>
          <span className={styles.state} data-state={page.state}>
            {STATE_WORDS[page.state]}
          </span>
          <span>{page.repo}</span>
          <span className={styles.branch}>
            <GitBranch size={12} /> {page.headRefName} → {page.baseRefName}
          </span>
          <span>@{page.author}</span>
          <span className="diff-stat">
            <span className="plus">+{page.additions}</span> <span className="minus">−{page.deletions}</span>
          </span>
          {page.updatedAt && <span>Updated {relativeTime(Date.parse(page.updatedAt) / 1000)}</span>}
        </div>
      </header>
      {error && (
        <div className={styles.stale} role="alert">
          <span>Couldn’t refresh: {error.error}</span>
          <button type="button" className="btn-pill" onClick={reload}>
            Retry
          </button>
        </div>
      )}
      <StatusStrip page={page} />
      <PrActions page={page} api={api} />
      <div className="segmented tabs-seg" role="tablist" aria-label="Pull request sections">
        {(
          [
            ['conversation', 'Conversation', talk || null],
            ['checks', 'Checks', summary.failed ? `${summary.failed} ✕` : summary.total || null],
            ['files', 'Files', page.changedFiles || null],
          ] as const
        ).map(([id, label, n]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'on' : ''}
            onClick={() => setTab(id)}
          >
            {label}
            {n !== null && <span className={styles.count}>{n}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === 'conversation' && (
          <PrConversation
            api={api}
            drafts={drafts}
            page={page}
            address={open ? () => void startRepoChat(page.repo, addressRequest(page)) : null}
          />
        )}
        {tab === 'checks' && <PrChecks checks={page.checks} />}
        <PrFiles page={page} shown={tab === 'files'} />
      </div>
    </div>
  );
}
