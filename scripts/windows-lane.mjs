// The release's Windows lane result as commit status `e2e-windows`: posted on the commit built by .github/workflows/release.yml job e2e-windows, read by the release train (scripts/release-train.mjs). docs/release-train.md#the-windows-lane
//   GH_TOKEN=… SOURCE_REPO=owner/name SHA=<full id> TARGET_URL=<run> node scripts/windows-lane.mjs post pending|success|failure|<other>
// Dependency-free: the release job runs it right after npm ci, the sweep from a checkout with no installed packages.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATUS_CREATORS, creatorLogin } from '../shared/statusTrust.mjs';

export const WINDOWS_LANE_CONTEXT = 'e2e-windows';
/** RELEASE_WINDOWS_GATE's value that makes the train hold a build to the lane; anything else leaves it advisory. */
export const GATE_ON = 'on';

/**
 * The status for the lane step's outcome: `pending` as it starts, then the step's `steps.<id>.outcome`. Anything but a
 * pass or a failure (skipped after a failed install, cancelled) did not finish, which is an error, not a pass.
 * @param {string} outcome
 * @returns {{ state: 'pending' | 'success' | 'failure' | 'error', description: string }}
 */
export function laneStatus(outcome) {
  if (outcome === 'pending')
    return { state: 'pending', description: 'Running the core journeys and the terminal performance guard on Windows' };
  if (outcome === 'success')
    return { state: 'success', description: 'Passed: the core journeys and the terminal performance guard on Windows' };
  if (outcome === 'failure')
    return { state: 'failure', description: 'Failed: a core journey or the terminal performance guard on Windows' };
  return { state: 'error', description: `Did not finish (${outcome || 'unknown'}): the Windows lane` };
}

/**
 * Post the lane's status on `sha`. Retries a network error or a 5xx twice; a refusal (a token without Commit statuses
 * write) is not retried.
 * @param {{ token: string, repo: string, sha: string, outcome: string, targetUrl?: string, api?: string,
 *   fetchImpl?: typeof fetch, wait?: (ms: number) => Promise<void> }} input
 */
export async function postLane({
  token,
  repo,
  sha,
  outcome,
  targetUrl,
  api = 'https://api.github.com',
  fetchImpl = fetch,
  wait = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  if (!token) throw new Error('GH_TOKEN is not set');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`Not a repository: ${repo}`);
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`Not a full commit id: ${sha}`);
  const body = JSON.stringify({ context: WINDOWS_LANE_CONTEXT, ...laneStatus(outcome), ...(targetUrl ? { target_url: targetUrl } : {}) });
  /** @param {number} attempt @returns {Promise<string>} */
  const post = async (attempt) => {
    /** @type {Response | null} */
    let res = null;
    /** @type {Error | null} */
    let error = null;
    try {
      res = await fetchImpl(`${api}/repos/${repo}/statuses/${sha}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/vnd.github+json',
          'content-type': 'application/json',
          'x-github-api-version': '2022-11-28',
        },
        body,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (e) {
      error = /** @type {Error} */ (e);
    }
    if (res?.status === 201) return laneStatus(outcome).state;
    const failure = error ?? new Error(`Commit status returned HTTP ${res?.status}`);
    if ((res && res.status < 500) || attempt === 3) throw failure;
    await wait(attempt * 5_000);
    return post(attempt + 1);
  };
  return post(1);
}

/** The most pages of a commit's statuses read: past this the lane reads as missing. */
export const MOST_PAGES = 10;

/**
 * The lane's latest result on `sha`, as the train reads it: GitHub lists a commit's statuses newest first, 100 a page, and
 * only one the CI App posted counts (shared/statusTrust.mjs STATUS_CREATORS), whatever its state. Unlike a merge check's
 * reading, nobody else's pending counts either, so nobody else can pass, fail or hold a build.
 * @param {(args: string[]) => string} gh
 * @param {string} repo
 * @param {string} sha
 * @returns {'passed' | 'failed' | 'pending' | 'missing'}
 */
export function readLane(gh, repo, sha) {
  for (let page = 1; page <= MOST_PAGES; page++) {
    const statuses = JSON.parse(gh(['api', `repos/${repo}/commits/${sha}/statuses?per_page=100&page=${page}`]));
    if (!Array.isArray(statuses)) throw new Error(`Unreadable statuses for ${sha}`);
    const lane = statuses.find(
      (s) => s?.context === WINDOWS_LANE_CONTEXT && typeof s.state === 'string' && STATUS_CREATORS.includes(creatorLogin(s.creator)),
    );
    if (lane) return lane.state === 'success' ? 'passed' : lane.state === 'pending' ? 'pending' : 'failed';
    if (statuses.length < 100) break;
  }
  return 'missing';
}

/** CLI boundary: `post <outcome>` from the release job's environment. */
export async function main(args = process.argv.slice(2), env = process.env, deps = {}) {
  if (args[0] !== 'post' || args.length !== 2) throw new Error('Usage: node scripts/windows-lane.mjs post <outcome>');
  const state = await postLane({
    token: env.GH_TOKEN ?? '',
    repo: env.SOURCE_REPO ?? '',
    sha: env.SHA ?? '',
    outcome: args[1],
    targetUrl: env.TARGET_URL,
    // Actions sets it: github.com's API, or a stand-in's in a test
    ...(env.GITHUB_API_URL ? { api: env.GITHUB_API_URL } : {}),
    ...deps,
  });
  console.log(`${WINDOWS_LANE_CONTEXT} at ${env.SHA}: ${state}`);
  return state;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    console.error(`::error::${/** @type {Error} */ (error).message}`);
    process.exitCode = 1;
  }
}
