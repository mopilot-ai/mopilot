// Who last changed each line of a file, read from `git blame --porcelain` for the Files pane's blame gutter.

/** One line's last change: the commit, its author and when; `uncommitted` for a line not yet committed. */
export type BlameLine = { sha: string; author: string; time: number; summary: string; uncommitted: boolean };

const ZERO = /^0{40}$|^0{64}$/;
const HEADER = /^([0-9a-f]{40}|[0-9a-f]{64}) \d+ (\d+)(?: \d+)?$/;

/**
 * The lines of `git blame --porcelain` output, in file order (1-based line `n` is index `n - 1`). A commit's
 * author and summary are given once, on its first line; later lines of the same commit reuse them.
 */
export function parseBlame(porcelain: string): BlameLine[] {
  const commits = new Map<string, { author: string; time: number; summary: string }>();
  const out: BlameLine[] = [];
  let current: { sha: string; line: number } | null = null;
  for (const row of porcelain.split('\n')) {
    const header = HEADER.exec(row);
    if (header && !current) {
      current = { sha: header[1], line: Number(header[2]) };
      if (!commits.has(current.sha)) commits.set(current.sha, { author: '', time: 0, summary: '' });
      continue;
    }
    if (!current) continue;
    const info = commits.get(current.sha)!;
    if (row.startsWith('\t')) {
      out[current.line - 1] = { sha: current.sha, ...info, uncommitted: ZERO.test(current.sha) };
      current = null;
    } else if (row.startsWith('author ')) info.author = row.slice(7);
    else if (row.startsWith('author-time ')) info.time = Number(row.slice(12)) * 1000;
    else if (row.startsWith('summary ')) info.summary = row.slice(8);
  }
  return out;
}

/** The gutter's short form of a line's change: the abbreviated commit and its author, or "Not committed yet". */
export function blameLabel(b: BlameLine | undefined): string {
  if (!b) return '';
  if (b.uncommitted) return 'Not committed yet';
  return `${b.sha.slice(0, 7)} ${b.author}`;
}

/** How long ago `time` was, in the gutter's few characters ("3d", "5mo"); `now` for tests. */
export function blameAge(time: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - time) / 1000));
  const units: [number, string][] = [
    [31_536_000, 'y'],
    [2_592_000, 'mo'],
    [604_800, 'w'],
    [86_400, 'd'],
    [3_600, 'h'],
    [60, 'm'],
  ];
  for (const [size, unit] of units) if (s >= size) return `${Math.floor(s / size)}${unit}`;
  return 'now';
}

/** Why blame has no lines, in words, from what git said (never git's own text). */
export function blameFailure(answer: { stderr: string }): string {
  const gitSaid = answer.stderr;
  if (/not a git repository/i.test(gitSaid)) return 'Not in a git repository';
  // a file git has never committed
  if (/no such path|has no commits|does not have any commits/i.test(gitSaid)) return 'No history for this file yet';
  return 'Could not read the file’s history';
}
