// The pull request page's own actions under its status strip: review (approve, request changes, comment), mark ready, and merge with the one question that names the branch and the method. Each is the user's click, with progress and GitHub's reason when refused.
import { useEffect, useState } from 'react';
import { Spinner } from '../../ui/icons';
import { native } from '../../../lib/native';
import { errorText } from '../../../lib/ignored';
import { METHOD_WORDS, mergeQuestion, movedWords, offered } from '../../../lib/prActions';
import type { MergeMethod, MergeOptions, PullRequestPage } from '../../../lib/native/codePages';
import type { PrActionApi } from './usePrAction';
import styles from './prPage.module.css';

type Verdict = 'approve' | 'changes' | 'comment';
const VERDICTS: [Verdict, string][] = [
  ['approve', 'Approve'],
  ['changes', 'Request changes'],
  ['comment', 'Comment'],
];

interface ReviewProps {
  page: PullRequestPage;
  api: PrActionApi;
  /** the words typed, kept by the page's actions so closing the panel to look at new commits loses nothing */
  body: string;
  setBody: (body: string) => void;
  onClose: () => void;
}

function ReviewPanel({ page, api, body, setBody, onClose }: ReviewProps) {
  const [verdict, setVerdict] = useState<Verdict>('approve');
  // the commits on the page when the panel was opened are the ones an approval is of
  const [head] = useState(page.head);
  const moved = verdict === 'approve' && page.head !== head;
  const needsText = verdict !== 'approve' && !body.trim();
  return (
    <form
      className={styles.panel}
      aria-label="Review"
      onSubmit={(e) => {
        e.preventDefault();
        if (needsText || moved) return;
        void api.run('review', { type: 'review', verdict, body, head }).then((ok) => {
          if (!ok) return;
          setBody('');
          onClose();
        });
      }}
    >
      <div className="segmented" role="radiogroup" aria-label="Verdict">
        {VERDICTS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={verdict === id}
            className={verdict === id ? 'on' : ''}
            onClick={() => setVerdict(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <textarea
        className={styles.field}
        aria-label="Review comment"
        placeholder={verdict === 'approve' ? 'Leave a comment (optional)' : 'Say what you found'}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
      />
      {moved && (
        <p className={styles.empty} role="alert">
          {movedWords('approve')}
        </p>
      )}
      <div className={styles.actions}>
        <button type="submit" className="btn primary sm" disabled={needsText || moved || api.busy !== null}>
          {api.busy === 'review' ? <Spinner size={13} /> : 'Submit review'}
        </button>
        <button
          type="button"
          className="btn-pill"
          onClick={() => {
            setBody('');
            onClose();
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function MergePanel({ page, api, onClose }: { page: PullRequestPage; api: PrActionApi; onClose: () => void }) {
  const [options, setOptions] = useState<MergeOptions | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [method, setMethod] = useState<MergeMethod | null>(null);
  const [auto, setAuto] = useState(false);
  // the question is about the commits on the page when it was opened; the page refreshes by itself
  const [head] = useState(page.head);
  const moved = page.head !== head;
  useEffect(() => {
    let alive = true;
    native.codePages
      .mergeOptions(page.url)
      .then(
        (r) => (r.ok ? r : { ok: false as const, error: r.error }),
        (e) => ({ ok: false as const, error: errorText(e) }),
      )
      .then((r) => {
        if (!alive) return;
        if (!r.ok) return setProblem(r.error);
        setOptions(r.options);
        setMethod(r.options.default);
        if (!r.options.default) setProblem('This repository allows no merge method. Change its settings on GitHub.');
      });
    return () => {
      alive = false;
    };
  }, [page.url]);
  return (
    <div className={styles.panel} role="group" aria-label="Merge">
      {problem && (
        <p className={styles.empty} role="alert">
          {problem}
        </p>
      )}
      {options && method && (
        <>
          <p className={styles.question}>{mergeQuestion(page, method, auto)}</p>
          <div className="segmented" role="radiogroup" aria-label="Merge method">
            {options.methods.map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={method === m}
                className={method === m ? 'on' : ''}
                onClick={() => setMethod(m)}
              >
                {METHOD_WORDS[m]}
              </button>
            ))}
          </div>
          {options.auto && (
            <label className={styles.check}>
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Merge when checks pass
            </label>
          )}
        </>
      )}
      {moved && (
        <p className={styles.empty} role="alert">
          {movedWords('merge')}
        </p>
      )}
      <div className={styles.actions}>
        {options && method && (
          <button
            type="button"
            className="btn primary sm"
            disabled={moved || api.busy !== null}
            onClick={() => void api.run('merge', { type: 'merge', method, head, auto }).then((ok) => ok && onClose())}
          >
            {api.busy === 'merge' ? <Spinner size={13} /> : auto ? 'Merge when ready' : 'Merge'}
          </button>
        )}
        <button type="button" className="btn-pill" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function PrActions({ page, api }: { page: PullRequestPage; api: PrActionApi }) {
  const [panel, setPanel] = useState<'review' | 'merge' | null>(null);
  const [reviewBody, setReviewBody] = useState('');
  const can = offered(page);
  const toggle = (p: 'review' | 'merge') => setPanel((now) => (now === p ? null : p));
  // a merged or closed pull request offers nothing here, but what a thread's action was refused for still shows
  if (!can.review && !api.said) return null;
  return (
    <div className={styles.actionBar}>
      {can.review && (
        <div className={styles.actions}>
          <button type="button" className="btn-pill" aria-expanded={panel === 'review'} onClick={() => toggle('review')}>
            Review
          </button>
          {can.ready && (
            <button
              type="button"
              className="btn-pill"
              disabled={api.busy !== null}
              onClick={() => void api.run('ready', { type: 'ready' })}
            >
              {api.busy === 'ready' ? <Spinner size={13} /> : 'Ready for review'}
            </button>
          )}
          {can.merge && (
            <button type="button" className="btn-pill" aria-expanded={panel === 'merge'} onClick={() => toggle('merge')}>
              Merge…
            </button>
          )}
        </div>
      )}
      {panel === 'review' && can.review && (
        <ReviewPanel page={page} api={api} body={reviewBody} setBody={setReviewBody} onClose={() => setPanel(null)} />
      )}
      {panel === 'merge' && can.merge && <MergePanel page={page} api={api} onClose={() => setPanel(null)} />}
      {api.said && (
        <p className={styles.said} role={api.said.ok ? 'status' : 'alert'} data-ok={api.said.ok}>
          {api.said.text}{' '}
          <button type="button" className={styles.linkish} onClick={api.dismiss}>
            Dismiss
          </button>
        </p>
      )}
    </div>
  );
}
