// Reading a repository's commits and branches for the Changes pane, and what one commit or branch comparison is measured from, over any git runner (this Mac's and a machine's Host run the same code).
import { branchComparisonBase } from './gitComparisonBase.mjs';

/** @typedef {(args: string[]) => Promise<{ ok: boolean, stdout: string, stderr?: string, code?: number | string, cut?: boolean }>} GitRead */

/** The commits one page lists. */
export const COMMIT_PAGE = 50;
/** The most branches one answer lists. */
export const MAX_REFS = 5000;
/** The most of a commit's message that is kept. */
const MAX_MESSAGE = 20_000;
/** The commits whose message matches that one read of a search takes: small enough that no runner cuts it. */
const SEARCHED = 2000;
const SHA = /^[0-9a-f]{4,64}$/i;
// with log.showSignature set, git would print the signature's text into the records
const LOG = ['log', '--no-show-signature'];
const ROW = '--format=%H%x00%h%x00%P%x00%at%x00%s';

/** @param {unknown} v whether `v` is a commit id (whole or short) */
export const validSha = (v) => typeof v === 'string' && SHA.test(v);
/** @param {unknown} v whether `v` is a whole branch ref, never an option or a range */
export const validRef = (v) =>
  typeof v === 'string' && v.length <= 1024 && /^refs\/(?:heads|remotes)\/[^\s\0~^:?*[\\]+$/.test(v) && !v.includes('..');

/** @param {GitRead} git @param {string[]} args */
async function must(git, args) {
  const r = await git(args);
  if (!r.ok && !r.cut) throw new Error(r.stderr?.trim().split('\n')[0] || 'Could not read the repository');
  return r.stdout;
}

/** @param {string} out `-z` records of ROW @param {boolean} own whether they are the branch's own */
function rowsOf(out, own) {
  const fields = out.split('\0');
  const rows = [];
  for (let i = 0; i + 4 < fields.length; i += 5) {
    const [sha, short, parents, at, subject] = fields.slice(i, i + 5);
    rows.push({ sha, short, subject, at: Number(at), own, merge: parents.includes(' ') });
  }
  return rows;
}

/** @param {GitRead} git @param {string} q */
async function findCommits(git, q) {
  const needle = q.toLowerCase();
  const found = [];
  // git matches whole messages, so it is asked on until enough subjects hold the words or there is nothing older
  for (let skip = 0; found.length < COMMIT_PAGE; skip += SEARCHED) {
    const out = await must(git, [
      ...LOG,
      '-z',
      ROW,
      '--regexp-ignore-case',
      '--fixed-strings',
      `--grep=${q}`,
      `--skip=${skip}`,
      `--max-count=${SEARCHED}`,
      'HEAD',
      '--',
    ]);
    const rows = rowsOf(out, false);
    found.push(...rows.filter((c) => c.subject.toLowerCase().includes(needle)));
    if (rows.length < SEARCHED) break;
  }
  if (validSha(q)) {
    const rev = await git(['rev-parse', '--verify', '--quiet', `${q}^{commit}`]);
    if (rev.ok) {
      const [named] = rowsOf(await must(git, [...LOG, '-z', ROW, '--max-count=1', rev.stdout.trim(), '--']), false);
      return [named, ...found.filter((c) => c.sha !== named.sha)];
    }
  }
  return found;
}

/**
 * The commits of the checked-out branch, newest first: its own (since it left its base) first, then older ones a page at a time. With `query`, the commits whose subject holds it or whose id it is.
 * @param {GitRead} git @param {{ skip?: number, query?: string }} [o]
 */
export async function listCommits(git, { skip = 0, query = '' } = {}) {
  const head = await git(['rev-parse', '--verify', '--quiet', 'HEAD']);
  if (!head.ok) return { commits: [], more: false };
  const q = query.trim();
  if (q) return { commits: (await findCommits(git, q)).slice(0, COMMIT_PAGE), more: false };
  const base = await branchComparisonBase(git);
  const from = base && base !== 'HEAD' ? base : null;
  const own = from ? Number((await must(git, ['rev-list', '--count', `${from}..HEAD`, '--'])).trim()) : 0;
  if (skip < own) {
    const out = await must(git, [...LOG, '-z', ROW, `--skip=${skip}`, `--max-count=${COMMIT_PAGE}`, `${from}..HEAD`, '--']);
    // the base itself is always there after them
    return { commits: rowsOf(out, true), more: true };
  }
  // with no commit of its own the whole history is one list
  const range = own ? /** @type {string} */ (from) : 'HEAD';
  const out = await must(git, [...LOG, '-z', ROW, `--skip=${skip - own}`, `--max-count=${COMMIT_PAGE + 1}`, range, '--']);
  const rows = rowsOf(out, false);
  return { commits: rows.slice(0, COMMIT_PAGE), more: rows.length > COMMIT_PAGE };
}

/** The local and remote branches other than the checked-out one, latest commit first. @param {GitRead} git */
export async function listRefs(git) {
  const current = await git(['symbolic-ref', '--quiet', 'HEAD']);
  const out = await must(git, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%00%(symref)', 'refs/heads', 'refs/remotes']);
  const refs = [];
  for (const line of out.split('\n')) {
    const [ref, symref] = line.split('\0');
    // origin/HEAD only points at another branch
    if (!validRef(ref) || symref || ref === current.stdout.trim()) continue;
    const remote = ref.startsWith('refs/remotes/');
    refs.push({ ref, name: ref.slice(remote ? 'refs/remotes/'.length : 'refs/heads/'.length), remote });
    if (refs.length === MAX_REFS) break;
  }
  return { refs };
}

/**
 * What one commit's change is measured from (its first parent; the empty tree for a first commit), with its message; null for a commit the repository does not have.
 * @param {GitRead} git @param {string} sha
 */
export async function commitTarget(git, sha) {
  if (!validSha(sha)) return null;
  const r = await git([...LOG, '--max-count=1', '--format=%H%x00%h%x00%P%x00%at%x00%an%x00%B', sha, '--']);
  if (!r.ok) return null;
  const [full, short, parents, at, author, message] = r.stdout.split('\0');
  const [first, second] = parents.split(' ');
  // asked of git, so SHA-1 and SHA-256 repositories both work
  const from = first || (await must(git, ['hash-object', '-t', 'tree', '--', '/dev/null'])).trim();
  const [subject, ...body] = message.slice(0, MAX_MESSAGE).split('\n');
  return { from, info: { sha: full, short, subject, body: body.join('\n').trim(), author, at: Number(at), merge: !!second } };
}

/**
 * Where the checked-out branch left `ref`: `{ from }`; `{ gone }` for a branch that is no longer there; `{ unrelated }` when the two share no history.
 * @param {GitRead} git @param {string} ref
 */
export async function compareTarget(git, ref) {
  if (!validRef(ref) || !(await git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).ok) return { gone: true };
  const base = await git(['merge-base', 'HEAD', ref]);
  return base.ok ? { from: base.stdout.trim() } : { unrelated: true };
}
