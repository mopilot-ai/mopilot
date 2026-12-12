// The pull request page's checks: failing first, then running, each with how it ended and its run's page.
import { CircleCheck, CircleDot, CircleX, CircleSlash, ExternalLink, Spinner } from '../../ui/icons';
import { openLink } from '../../../session/open';
import { formatDuration } from '../../../lib/format';
import { withKeys } from '../../../lib/listKeys';
import { checkWords, orderedChecks } from '../../../lib/prPage';
import type { PageCheck } from '../../../lib/native/codePages';
import styles from './prPage.module.css';

const ICON = {
  failed: CircleX,
  passed: CircleCheck,
  neutral: CircleSlash,
  pending: CircleDot,
};

export function PrChecks({ checks }: { checks: PageCheck[] }) {
  if (!checks.length) return <p className={styles.empty}>No checks</p>;
  return (
    <ul className={styles.list} aria-label="Checks">
      {withKeys(orderedChecks(checks), ({ check }) => JSON.stringify([check.name, check.url])).map(({ key, item: { check, outcome } }) => {
        const Icon = ICON[outcome];
        const inner = (
          <>
            {outcome === 'pending' && check.status === 'in_progress' ? <Spinner size={15} /> : <Icon size={15} />}
            <span className={styles.name}>{check.name}</span>
            <span className={styles.words}>{checkWords(check, formatDuration)}</span>
          </>
        );
        return (
          <li key={key} data-outcome={outcome}>
            {check.url ? (
              <button type="button" className={styles.row} onClick={() => openLink(check.url as string)}>
                {inner}
                <ExternalLink size={12} />
              </button>
            ) : (
              <div className={styles.row}>{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
