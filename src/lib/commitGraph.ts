// A branch's recent commits with the lanes of a commit graph, read from `git log` for the Changes pane's history.

export type LogCommit = { sha: string; parents: string[]; author: string; time: number; subject: string; refs: string[] };
/** A commit row: its lane, the lanes passing through it, and where its parents' lanes go. */
export type GraphRow = LogCommit & {
  lane: number;
  /** lanes with a line through this row (another branch passing by) */
  through: number[];
  /** other lanes that were waiting for this commit and end here (a fork point, a merged branch rejoining its base) */
  joining: number[];
  /** the lane each parent continues in, in parent order */
  parentLanes: number[];
};

/** Each commit's fields as `git log` prints them, every one ended by a NUL (a subject can hold any other character). */
const FIELDS = 6;
/**
 * The `git log` arguments whose output `parseLog` reads. A user's git config must not change that output: no signature
 * lines (log.showSignature), no color.
 */
export const LOG_ARGS = (limit: number) => [
  'log',
  `--max-count=${limit}`,
  '--topo-order',
  '--decorate=short',
  '--no-show-signature',
  '--no-color',
  '--format=%H%x00%P%x00%an%x00%at%x00%D%x00%s%x00',
];

export function parseLog(out: string): LogCommit[] {
  const fields = out.split('\0');
  const records: string[][] = [];
  for (let i = 0; i + FIELDS <= fields.length; i += FIELDS) records.push(fields.slice(i, i + FIELDS));
  return records.flatMap(([rawSha, parents, author, at, refs, subject]) => {
    // git ends each record with a newline, which starts the next one's first field
    const sha = rawSha.trim();
    if (!/^[0-9a-f]{40,64}$/.test(sha)) return [];
    return [
      {
        sha,
        parents: parents ? parents.split(' ').filter(Boolean) : [],
        author,
        time: Number(at) * 1000 || 0,
        subject,
        refs: refs
          ? refs
              .split(', ')
              .map((x) => x.replace(/^HEAD -> /, ''))
              .filter(Boolean)
          : [],
      },
    ];
  });
}

/**
 * Lanes for commits in topological order: each open lane waits for the commit it leads to. A commit takes the first
 * lane waiting for it (or a new one), its first parent continues that lane, and each further parent takes a lane of
 * its own unless one already waits for it.
 */
export function layoutGraph(commits: LogCommit[]): GraphRow[] {
  const lanes: (string | null)[] = [];
  const rows: GraphRow[] = [];
  for (const c of commits) {
    let lane = lanes.indexOf(c.sha);
    if (lane === -1) {
      lane = lanes.indexOf(null);
      if (lane === -1) lane = lanes.push(null) - 1;
    }
    // other lanes waiting for this same commit join it here
    const joining: number[] = [];
    for (let i = 0; i < lanes.length; i++)
      if (i !== lane && lanes[i] === c.sha) {
        lanes[i] = null;
        joining.push(i);
      }
    const through = lanes.flatMap((s, i) => (s && i !== lane ? [i] : []));
    const parentLanes: number[] = [];
    c.parents.forEach((p, k) => {
      if (k === 0) {
        lanes[lane] = p;
        parentLanes.push(lane);
        return;
      }
      let at = lanes.indexOf(p);
      if (at === -1) {
        at = lanes.indexOf(null);
        if (at === -1) at = lanes.push(null) - 1;
        lanes[at] = p;
      }
      parentLanes.push(at);
    });
    if (!c.parents.length) lanes[lane] = null;
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    rows.push({ ...c, lane, through, joining, parentLanes });
  }
  return rows;
}

/** Why the history is empty, in words, from what git said (never git's own text). */
export function logFailure(answer: { stderr: string }): string {
  const gitSaid = answer.stderr;
  return /does not have any commits/i.test(gitSaid) ? 'No commits yet' : 'Could not read the history';
}
