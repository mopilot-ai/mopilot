// The branch's recent commits under its row in the Changes section: a commit graph, each commit's refs, author and age, and its id to copy.
import { useEffect, useMemo, useState } from 'react';
import { native } from '../../lib/native';
import { LOG_ARGS, layoutGraph, logFailure, parseLog, type GraphRow } from '../../lib/commitGraph';
import { blameAge } from '../../lib/gitBlame';
import { copyText } from '../../session/clipboard';

/** How many commits the history shows: the recent ones, not the whole log. */
export const HISTORY_LIMIT = 50;
const LANE = 10;
const ROW = 22;
const x = (lane: number) => lane * LANE + LANE / 2;

/** The graph cell of one row: the lanes passing by, the commit's own line in and out, and its dot. */
function GraphCell({ row, width, incoming }: { row: GraphRow; width: number; incoming: boolean }) {
  const mid = ROW / 2;
  return (
    <svg className="commit-graph" width={width} height={ROW} aria-hidden="true">
      {row.through.map((lane) => (
        <line key={`t${lane}`} x1={x(lane)} y1={0} x2={x(lane)} y2={ROW} />
      ))}
      {incoming && <line x1={x(row.lane)} y1={0} x2={x(row.lane)} y2={mid} />}
      {row.joining.map((lane) => (
        <path key={`j${lane}`} d={`M${x(lane)} 0 C${x(lane)} ${mid} ${x(row.lane)} 0 ${x(row.lane)} ${mid}`} fill="none" />
      ))}
      {row.parents.map((parent, k) => {
        const to = x(row.parentLanes[k]);
        return <path key={parent} d={`M${x(row.lane)} ${mid} C${x(row.lane)} ${ROW} ${to} ${mid} ${to} ${ROW}`} fill="none" />;
      })}
      <circle cx={x(row.lane)} cy={mid} r={3} className={row.parents.length > 1 ? 'merge' : ''} />
    </svg>
  );
}

/** `version`: a change that may have moved the branch (a commit, a pull), so the log is read again. */
export function CommitHistory({ cwd, version, now = Date.now() }: { cwd: string; version: unknown; now?: number }) {
  const [log, setLog] = useState<{ cwd: string; rows: GraphRow[] } | { cwd: string; error: string } | null>(null);
  // read again for a new folder or a change that may have moved the branch
  const request = useMemo(() => ({ cwd, version }), [cwd, version]);
  useEffect(() => {
    let alive = true;
    const { cwd } = request;
    native.git.run(cwd, LOG_ARGS(HISTORY_LIMIT)).then(
      (r) => {
        if (!alive) return;
        setLog(r.ok ? { cwd, rows: layoutGraph(parseLog(r.stdout)) } : { cwd, error: logFailure(r) });
      },
      () => alive && setLog({ cwd, error: 'Could not read the history' }),
    );
    return () => {
      alive = false;
    };
  }, [request]);
  const shown = log?.cwd === cwd ? log : null;
  const rows = shown && 'rows' in shown ? shown.rows : [];
  const width = useMemo(
    () => (Math.max(0, ...rows.flatMap((r) => [r.lane, ...r.through, ...r.joining, ...r.parentLanes])) + 1) * LANE,
    [rows],
  );
  // a commit some newer commit leads to has a line coming in from above
  const incoming = useMemo(() => {
    const seen = new Set<string>();
    return rows.map((r) => {
      const has = seen.has(r.sha);
      for (const p of r.parents) seen.add(p);
      return has;
    });
  }, [rows]);
  if (!shown) return null;
  if ('error' in shown) return <div className="commit-history-empty">{shown.error}</div>;
  return (
    <ol className="commit-history" aria-label="Recent commits">
      {rows.map((r, i) => (
        <li key={r.sha} className="commit-row">
          <GraphCell row={r} width={width} incoming={incoming[i]} />
          <button
            type="button"
            className="commit-main"
            title={`${r.subject}\n${r.sha}\nClick to copy the commit id`}
            onClick={() => copyText(r.sha, 'Commit id copied')}
          >
            {r.refs.map((ref) => (
              <span key={ref} className="commit-ref">
                {ref}
              </span>
            ))}
            <span className="commit-subject">{r.subject}</span>
          </button>
          <span className="commit-meta">
            {r.sha.slice(0, 7)} · {r.author} · {blameAge(r.time, now)}
          </span>
        </li>
      ))}
    </ol>
  );
}
