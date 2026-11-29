// A GitHub trigger's current events through GitHub CLI (argv only, the signed-in account's `@me`): failed checks on my open pull requests, reviews requested from me, issues assigned to me or carrying a label. Pure over a `run`, so the app's code-host provider and a Host poll alike.
import { shown } from '../quotedTask.mjs';

/** One gh call's limit. */
export const GH_MS = 30_000;
/** How many pull requests or issues one look reads (one search call): the most recently updated, so a new watch sees nearly all that match. */
export const LIMIT = 100;
/** How many of my pull requests a look reads the checks of (one gh call each). */
export const CHECKED_PRS = 10;

/** Before any check ran on GitHub: a time at or before it is no time. */
const SOME_TIME = Date.UTC(2000, 0, 1);
/** What a search reads of each pull request or issue. */
const FIELDS = 'number,title,url,repository,body';
/** Check conclusions and status states that mean a failure. */
const FAILED = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR']);

/**
 * @typedef {(cmd: string, args: string[], opts: { cwd: string, timeout: number }) => Promise<{ ok: boolean, stdout: string, stderr: string }>} Run
 * @typedef {import('../trigger.mjs').TriggerEvent} TriggerEvent
 * @typedef {{ ok: true, events: TriggerEvent[], complete?: boolean } | { ok: false, reason: 'sign-in' | 'rate-limited' | 'unavailable' | 'failed', error: string }} Look
 * `complete`: the look read every item that matches (fewer than its limit, none unreadable), so one it missed is gone.
 */

/**
 * Why a gh call failed, in words for the Scheduled page.
 * @param {{ stdout: string, stderr: string }} r
 * @returns {Extract<Look, { ok: false }>}
 */
export function ghProblem(r) {
  const said = `${r.stderr}\n${r.stdout}`;
  if (/rate limit|HTTP 429|abuse detection/i.test(said))
    return { ok: false, reason: 'rate-limited', error: 'GitHub is limiting requests right now. MoPilot looks again in a few minutes.' };
  if (/gh auth login|not logged in|authentication required|bad credentials|HTTP 401|token .*(expired|revoked)/i.test(said))
    return {
      ok: false,
      reason: 'sign-in',
      error: 'GitHub CLI isn’t signed in, or its sign-in was revoked. Run `gh auth login` in a terminal.',
    };
  if (/ENOENT|command not found|executable file not found|is not recognized/i.test(said))
    return { ok: false, reason: 'unavailable', error: 'GitHub CLI (gh) isn’t installed. Install it, then run `gh auth login`.' };
  return { ok: false, reason: 'failed', error: 'GitHub CLI couldn’t look for events. MoPilot tries again.' };
}

/** A JSON answer, or null. @param {string} text */
function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The search items gh answered that carry what an event needs. @param {unknown[]} list */
const items = (list) =>
  list.filter(
    (/** @type {any} */ i) =>
      i &&
      Number.isSafeInteger(i.number) &&
      typeof i.title === 'string' &&
      typeof i.url === 'string' &&
      /^https:\/\//.test(i.url) &&
      typeof i.repository?.nameWithOwner === 'string',
  );

/** One line as GitHub shows it. @param {string} s */
const line = (s) => shown(s).replace(/\s+/g, ' ').trim();

/**
 * The trigger's events now, newest first.
 * @param {Run} run
 * @param {NonNullable<ReturnType<typeof import('../trigger.mjs').triggerOf>>} t
 * @param {{ cwd: string }} o where gh runs (any folder: every call names its repository or searches the account)
 * @returns {Promise<Look>}
 */
export async function githubEvents(run, t, { cwd }) {
  const gh = (/** @type {string[]} */ args) => run('gh', args, { cwd, timeout: GH_MS });
  const repo = t.repo ? ['--repo', t.repo] : [];
  const search = async (/** @type {'prs' | 'issues'} */ what, /** @type {string[]} */ filter, /** @type {number} */ limit) => {
    const r = await gh([
      'search',
      what,
      ...filter,
      ...repo,
      '--state',
      'open',
      '--sort',
      'updated',
      '--limit',
      String(limit),
      '--json',
      FIELDS,
    ]);
    if (!r.ok) return ghProblem(r);
    const list = parsed(r.stdout);
    if (!Array.isArray(list)) return ghProblem({ stdout: '', stderr: '' });
    return { ok: /** @type {const} */ (true), list: items(list), complete: list.length < limit };
  };
  if (t.kind === 'github.check-failed') return failedChecks(gh, await search('prs', ['--author', '@me'], CHECKED_PRS));
  const filter =
    t.kind === 'github.review-requested'
      ? ['--review-requested', '@me']
      : t.kind === 'github.issue-assigned'
        ? ['--assignee', '@me']
        : ['--label', String(t.label)];
  const found = await search(t.kind === 'github.review-requested' ? 'prs' : 'issues', filter, LIMIT);
  if (!found.ok) return found;
  return {
    ok: true,
    complete: found.complete,
    events: found.list.map((/** @type {any} */ i) => {
      const where = `#${i.number} in ${i.repository.nameWithOwner}`;
      const what =
        t.kind === 'github.review-requested'
          ? `Your review was requested on pull request ${where}`
          : t.kind === 'github.issue-assigned'
            ? `Issue ${where} is assigned to you`
            : `Issue ${where} has the label “${t.label}”`;
      const label = t.kind === 'github.issue-labeled' ? `${String(t.label).toLowerCase()}:` : '';
      return {
        key: `${t.kind}:${label}${i.url.toLowerCase()}`,
        source: /** @type {const} */ ('github'),
        what,
        title: line(i.title),
        url: i.url,
        body: typeof i.body === 'string' ? i.body : '',
      };
    }),
  };
}

/**
 * My pull requests whose head commit has a failed check: one event per pull request and head, so a new push that fails
 * again is a new event and a rerun of the same head is not.
 * @param {(args: string[]) => Promise<{ ok: boolean, stdout: string, stderr: string }>} gh
 * @param {{ ok: true, list: any[], complete: boolean } | Extract<Look, { ok: false }>} found
 * @returns {Promise<Look>}
 */
async function failedChecks(gh, found) {
  if (!found.ok) return found;
  /** @type {TriggerEvent[]} */
  const events = [];
  for (const pr of found.list) {
    const r = await gh(['pr', 'view', pr.url, '--json', 'headRefOid,statusCheckRollup']);
    if (!r.ok) {
      const problem = ghProblem(r);
      // the account can't be read at all: say so; one pull request that can't be read is skipped
      if (problem.reason !== 'failed') return problem;
      continue;
    }
    const view = parsed(r.stdout);
    const head = typeof view?.headRefOid === 'string' && /^[0-9a-f]{7,64}$/i.test(view.headRefOid) ? view.headRefOid.toLowerCase() : null;
    if (!head || !Array.isArray(view.statusCheckRollup)) continue;
    const failed = view.statusCheckRollup.filter((/** @type {any} */ c) => FAILED.has(c?.conclusion) || FAILED.has(c?.state));
    if (!failed.length) continue;
    const names = failed.map((/** @type {any} */ c) => {
      const name = line(String(c.name ?? c.context ?? 'a check'));
      const link = typeof c.detailsUrl === 'string' ? c.detailsUrl : typeof c.targetUrl === 'string' ? c.targetUrl : '';
      return `- ${name}${/^https:\/\//.test(link) ? ` (${link})` : ''}`;
    });
    // when the failure happened: its checks' latest end (a status's start), so one from before the watch is not new
    // (GitHub writes a time it doesn't have as the year 1: such a check is undated)
    const times = failed.map((/** @type {any} */ c) => Date.parse(c.completedAt || c.startedAt || '')).filter((t) => t > SOME_TIME);
    events.push({
      ...(times.length ? { at: Math.max(...times) } : {}),
      key: `github.check-failed:${pr.url.toLowerCase()}@${head}`,
      source: 'github',
      what: `Checks failed on pull request #${pr.number} in ${pr.repository.nameWithOwner} at ${head.slice(0, 7)}`,
      title: line(pr.title),
      url: pr.url,
      body: `Failed checks:\n${names.join('\n')}`,
    });
  }
  // never whole: a rerun of a head that failed leaves the list while it runs, and failing again is not a new event
  return { ok: true, events, complete: false };
}
