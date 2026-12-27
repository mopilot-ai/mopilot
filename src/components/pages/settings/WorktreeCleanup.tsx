// Settings → Git with the worktree flow on: the worktrees, what deleting each would lose, and deleting the picked ones after a confirm (a second one when local work goes with them).
import { Group, Row } from './Controls';
import { ConsequenceConfirm } from './ConsequenceConfirm';
import { RefreshCw, Spinner } from '../../ui/icons';
import { useEffectOn } from '../../../lib/effects';
import { basename } from '../../../lib/paths';
import { formatBytes } from '../../../lib/browserDownloads';
import { followCleanups } from '../../../lib/worktreeCleanups';
import { openFile } from '../../../session/open';
import type { CleanupRow } from '../../../lib/native/git';
import {
  backToConfirm,
  blockerText,
  closeStep,
  confirmDelete,
  deleteAnyway,
  dropCleaned,
  loadCleanup,
  lossesText,
  reviewSelected,
  selectSafe,
  toggleRow,
  useWorktreeCleanup,
  worktreeName,
  type CleanupStep,
  type ListedRow,
} from '../../../store/worktreeCleanup';

/** A row as the dialogs name it: the project folder and the branch, so two projects' like-named branches differ. */
const label = (r: ListedRow | CleanupRow) => `${basename(r.path)} · ${worktreeName(r)}`;
const count = (n: number) => `${n} ${n === 1 ? 'worktree' : 'worktrees'}`;

/** How long ago a worktree was made, in the largest whole unit. */
export function age(createdAt: number, now = Date.now()) {
  const hours = Math.floor(Math.max(0, now - createdAt) / 3_600_000);
  return hours < 1 ? 'new' : hours < 24 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

export function WorktreeCleanup({ root }: { root: string }) {
  const { rows, error, selected, step, deleting } = useWorktreeCleanup();
  useEffectOn([root], () => {
    void loadCleanup(root);
  });
  useEffectOn([], () => followCleanups(dropCleaned, false));
  const total = (rows ?? []).reduce((n, r) => n + r.bytes, 0);
  const title = rows?.length ? `${count(rows.length)} · ${formatBytes(total)}` : rows && !error ? 'No worktrees yet' : 'Worktrees';
  return (
    <>
      <Group
        title={title}
        action={
          <button className="icon-btn" onClick={() => void loadCleanup(root)} title="Refresh" disabled={!!deleting}>
            <RefreshCw size={14} />
          </button>
        }
      >
        {!rows && (
          <div className="settings-pad wt-checking" role="status">
            <Spinner size={14} /> Checking worktrees…
          </div>
        )}
        {error && (
          <div className="config-warning" role="alert">
            Couldn't list the worktrees: {error}{' '}
            <button className="btn-pill soft" onClick={() => void loadCleanup(root)}>
              Retry
            </button>
          </div>
        )}
        {rows?.length === 0 && !error && (
          <div className="settings-pad center-text settings-row-desc">Worktrees created by MoPilot will appear here</div>
        )}
        {rows?.map((row) => (
          <WorktreeRow key={row.path} row={row} picked={selected.includes(row.path)} busy={!!deleting} />
        ))}
        {!!rows?.length && (
          <div className="wt-actions">
            <button className="btn-pill soft" onClick={selectSafe} disabled={!!deleting}>
              Select all safe
            </button>
            <span style={{ flex: 1 }} />
            {deleting ? (
              <span className="wt-checking" role="status">
                <Spinner size={14} /> Deleting {deleting.at} of {deleting.total}…
              </span>
            ) : (
              <button className="btn-pill" onClick={() => void reviewSelected()} disabled={!selected.length}>
                {selected.length ? `Delete ${count(selected.length)}…` : 'Delete…'}
              </button>
            )}
          </div>
        )}
      </Group>
      {step && <Step step={step} />}
    </>
  );
}

function WorktreeRow({ row, picked, busy }: { row: ListedRow; picked: boolean; busy: boolean }) {
  const blocked = blockerText(row);
  const size = `${row.truncated ? 'over ' : ''}${formatBytes(row.bytes)}`;
  return (
    <Row
      title={
        <label className="wt-pick">
          <input type="checkbox" checked={picked} disabled={busy || !!blocked} onChange={() => toggleRow(row.path)} />
          {label(row)}
        </label>
      }
      desc={
        <>
          <span className={blocked || row.losses.length ? 'wt-evidence' : undefined}>
            {blocked ?? (lossesText(row) || 'Nothing to lose')}
          </span>
          {` · ${size} · ${age(row.createdAt)} · ${row.path}`}
        </>
      }
    >
      <button className="btn-pill" onClick={() => openFile(row.path)}>
        Open
      </button>
    </Row>
  );
}

function Step({ step }: { step: CleanupStep }) {
  if (step.kind === 'confirm')
    return (
      <ConsequenceConfirm
        title={`Delete ${count(step.rows.length)}?`}
        lines={[...step.rows.map((r) => [label(r), lossesText(r)].filter(Boolean).join(': ')), 'Branches are kept.']}
        action="Delete"
        onConfirm={confirmDelete}
        onCancel={closeStep}
      />
    );
  if (step.kind === 'lose')
    return (
      <ConsequenceConfirm
        title="Local work will be lost"
        lines={step.rows.filter((r) => r.losses.length).map((r) => `${label(r)}: ${lossesText(r)}`)}
        action="Delete anyway"
        cancel="Back"
        onConfirm={deleteAnyway}
        onCancel={backToConfirm}
      />
    );
  return (
    <ConsequenceConfirm
      title="Cleanup script failed"
      lines={step.rows.map(({ row, code }) =>
        [
          `${label(row)} wasn't deleted ${code === null ? '(its cleanup script couldn’t be read)' : `(exit ${code})`}.`,
          row.losses.length ? `Would lose: ${lossesText(row)}` : '',
        ]
          .filter(Boolean)
          .join(' '),
      )}
      action="Delete anyway"
      onConfirm={deleteAnyway}
      onCancel={closeStep}
    />
  );
}
