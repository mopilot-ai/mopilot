// The pull request page's files: what changed and by how much, then the diff, read the first time the tab shows and again after a push.
import { useEffect, useMemo, useState } from 'react';
import { parseUnifiedDiff, InlineDiff } from '../../diff/DiffView';
import { Spinner } from '../../ui/icons';
import { pluralize } from '../../../lib/format';
import type { PullRequestPage } from '../../../lib/native/codePages';
import { usePrDiff } from './usePrPage';
import styles from './prPage.module.css';

export function PrFiles({ page, shown }: { page: PullRequestPage; shown: boolean }) {
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (shown) setOpened(true);
  }, [shown]);
  const diff = usePrDiff(page.url, page.head, opened);
  const files = useMemo(() => (diff.text === null ? null : parseUnifiedDiff(diff.text)), [diff.text]);
  if (!shown) return null;
  if (!page.changedFiles) return <p className={styles.empty}>No changes</p>;
  return (
    <div>
      <p className={styles.summary}>
        {pluralize(page.changedFiles, 'file')} ·{' '}
        <span className="diff-stat">
          <span className="plus">+{page.additions}</span> <span className="minus">−{page.deletions}</span>
        </span>
      </p>
      {files ? (
        <div className="pr-files">
          {files.map((f) => (
            <InlineDiff key={f.path} file={f} maxHeight={600} />
          ))}
        </div>
      ) : (
        <>
          <ul className={styles.list} aria-label="Changed files">
            {page.files.map((f) => (
              <li key={f.path} className={styles.row}>
                <span className={styles.name}>{f.path}</span>
                <span className="diff-stat">
                  <span className="plus">+{f.additions}</span> <span className="minus">−{f.deletions}</span>
                </span>
              </li>
            ))}
          </ul>
          {page.changedFiles > page.files.length && (
            <p className={styles.empty}>
              Showing {page.files.length} of {page.changedFiles} files.
            </p>
          )}
          {diff.error ? (
            <div className={styles.stale} role="alert">
              <span>{diff.error.error}</span>
              <button type="button" className="btn-pill" onClick={diff.retry}>
                Retry
              </button>
            </div>
          ) : (
            <div className="center-pad">
              <Spinner size={16} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
