// A review thread's own actions on the pull request page: reply to it, and resolve or reopen it.
import { useCallback, useState } from 'react';
import { Spinner } from '../../ui/icons';
import type { PrActionApi } from './usePrAction';
import styles from './prPage.module.css';

interface Draft {
  body: string;
  open: boolean;
}
type Change = (now: Draft | undefined) => Draft | undefined;

/** Replies being typed, by thread. The page holds them, so looking at another tab loses none. */
export function useReplyDrafts() {
  const [byThread, setByThread] = useState<Record<string, Draft | undefined>>({});
  const change = useCallback((thread: string, next: Change) => setByThread((all) => ({ ...all, [thread]: next(all[thread]) })), []);
  return { byThread, change };
}
export type ReplyDrafts = ReturnType<typeof useReplyDrafts>;

interface Props {
  thread: string;
  resolved: boolean;
  api: PrActionApi;
  drafts: ReplyDrafts;
}

export function PrThreadActions({ thread, resolved, api, drafts }: Props) {
  const { body, open } = drafts.byThread[thread] ?? { body: '', open: false };
  const edit = (next: Partial<Draft>) => drafts.change(thread, (now) => ({ body: '', open: false, ...now, ...next }));
  const mine = (what: string) => api.busy === `${what}:${thread}`;
  return (
    <div className={styles.threadActions}>
      {open ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!body.trim()) return;
            void api.run(`reply:${thread}`, { type: 'reply', thread, body }).then((ok) => {
              // what was typed while GitHub answered was not sent, so it stays
              if (ok) drafts.change(thread, (now) => (now?.body === body ? undefined : now));
            });
          }}
        >
          <textarea className={styles.field} aria-label="Reply" rows={2} value={body} onChange={(e) => edit({ body: e.target.value })} />
          <div className={styles.actions}>
            <button type="submit" className="btn primary sm" disabled={!body.trim() || api.busy !== null}>
              {mine('reply') ? <Spinner size={13} /> : 'Reply'}
            </button>
            <button type="button" className="btn-pill" onClick={() => edit({ open: false })}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className={styles.actions}>
          <button type="button" className="btn-pill" onClick={() => edit({ open: true })}>
            Reply
          </button>
          <button
            type="button"
            className="btn-pill"
            disabled={api.busy !== null}
            onClick={() => void api.run(`resolve:${thread}`, { type: 'resolve', thread, resolved: !resolved })}
          >
            {mine('resolve') ? <Spinner size={13} /> : resolved ? 'Reopen' : 'Resolve'}
          </button>
        </div>
      )}
    </div>
  );
}
