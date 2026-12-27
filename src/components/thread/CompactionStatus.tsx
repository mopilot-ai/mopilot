// The compaction row while it has not finished: running, with the size of the context it works on, or failed, with Retry; and the one place a chat's finished compaction rows read their sizes from. A finished compaction is the divider in its turn (BlockItems.tsx), the same on every harness that reports one.
import { createContext, useContext, useRef, type ReactNode } from 'react';
import { toastFailure } from '../../store/core';
import { compactThread } from '../../store/actions';
import { useSession } from '../../store/session/useSession';
import { useContextSnapshot } from '../../session/useContextSnapshot';
import { useCompacting } from '../context/useCompacting';
import { formatTokens } from '../../lib/format';
import { Minimize2, Spinner } from '../ui/icons';
import { CompactionLine } from './CompactionLine';
import type { CompactionFact } from '../../../shared/contextSnapshot.mjs';

const NONE: readonly CompactionFact[] = [];
const Facts = createContext<readonly CompactionFact[]>(NONE);

/** What main kept of the chat's compactions (sizes, who started them), as its rows read them. */
export const useCompactionFacts = () => useContext(Facts);

const sameFacts = (a: readonly CompactionFact[], b: readonly CompactionFact[]) =>
  a.length === b.length &&
  a.every(
    (f, i) => f.id === b[i].id && f.saved === b[i].saved && f.before === b[i].before && f.after === b[i].after && f.auto === b[i].auto,
  );

/**
 * The chat's compaction facts for every row under it, from one subscription to its context snapshot however many rows it
 * has. The list keeps its identity until a fact changes, so a token count moving on does not redraw the rows.
 */
export function CompactionFacts({ threadId, children }: { threadId: string; children: ReactNode }) {
  const facts = useContextSnapshot(threadId, 'compaction-rows')?.compactions ?? NONE;
  const kept = useRef(facts);
  if (!sameFacts(kept.current, facts)) kept.current = facts;
  return <Facts.Provider value={kept.current}>{children}</Facts.Provider>;
}

export function CompactionStatus({ threadId, readOnly }: { threadId: string; readOnly: boolean }) {
  const ss = useSession(threadId);
  const used = useContextSnapshot(threadId, 'compaction-row')?.used ?? null;
  const running = useCompacting(threadId);
  if (!running && ss.compaction !== 'failed') return null;
  return (
    <div className="compaction-divider" role="status" data-compaction-state={running ? 'running' : 'failed'}>
      <CompactionLine
        icon={running ? <Spinner size={12} /> : <Minimize2 size={12} />}
        label={running ? 'Compacting context' : 'Compaction failed'}
        sizes={running && used ? `${formatTokens(used)} tokens` : null}
        action={
          !running && !readOnly ? (
            <button
              type="button"
              className="compaction-toggle"
              onClick={() => void compactThread(threadId).catch(toastFailure("Couldn't compact"))}
            >
              Retry
            </button>
          ) : null
        }
      />
    </div>
  );
}
