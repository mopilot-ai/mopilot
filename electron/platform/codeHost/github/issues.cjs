// The GitHub provider's side of the Issues page: the signed-in account's open issues (assigned to it, opened by it, or mentioning it) and one issue with its comments, through GitHub CLI, in the page's host-neutral shape.
const { ghRefusal, parsed, record, str, count, list, login, link, refuse } = require('./answers.cjs');
const { lastComments } = require('../../issueComments.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */

const GH_MS = 30_000;
/** Marks only add to rows that are ready, so nothing waits for them longer than this. */
const MARKS_MS = 5000;
/** The most recently updated this many: the page says when there are more. */
const LIMIT = 50;
const SCOPES = {
  assigned: '--assignee=@me',
  created: '--author=@me',
  mentioned: '--mentions=@me',
};
const ROW = 'number,title,url,repository,updatedAt,labels,state';
const ONE = 'number,title,url,updatedAt,labels,state,stateReason,author,body,comments';
const REASONS = {
  COMPLETED: 'Completed',
  NOT_PLANNED: 'Not planned',
  DUPLICATE: 'Duplicate',
};
/** What marks a list's issues in one read: whether an open issue blocks each, and its sub-issues' count. */
const MARKS = 'blockedBy(first:50){nodes{state}} subIssuesSummary{total completed}';
const PULL_URL = /^https:\/\/github\.com\/[^/\s?#]+\/[^/\s?#]+\/pull\/[1-9]\d{0,9}$/i;
const ISSUE_URL = /^https:\/\/github\.com\/([^/\s?#]+\/[^/\s?#]+)\/issues\/([1-9]\d{0,9})$/i;

const labelsOf = (/** @type {unknown} */ v) =>
  list(v).flatMap((l) =>
    str(l.name)
      ? [
          {
            name: String(l.name),
            color: /^[0-9a-f]{6}$/i.test(String(l.color)) ? String(l.color) : null,
          },
        ]
      : [],
  );

/** One issue as a row, or null for an answer without what a row needs. */
function rowOf(/** @type {any} */ i) {
  const found = typeof i?.url === 'string' ? ISSUE_URL.exec(i.url) : null;
  if (!found || !str(i.title)) return null;
  const repo = str(record(i.repository)?.nameWithOwner) ?? found[1];
  return {
    url: String(i.url),
    ref: `${repo} #${found[2]}`,
    repo,
    title: String(i.title),
    state: str(i.state)?.toLowerCase() ?? '',
    labels: labelsOf(i.labels),
    updatedAt: str(i.updatedAt),
    dueDate: null,
    blocked: false,
    group: repo,
    closeReason: null,
    subIssues: null,
  };
}

/**
 * The account's open issues in `scope`, newest update first.
 * @param {Run} run
 * @param {string} cwd
 * @param {unknown} scope
 */
async function listIssues(run, cwd, scope) {
  const flag = SCOPES[/** @type {keyof typeof SCOPES} */ (scope)];
  if (!flag) return refuse('failed', 'Choose which issues to list.');
  const args = ['search', 'issues', '--state=open', flag, '--sort=updated', '--limit', String(LIMIT), '--json', ROW];
  const r = await run('gh', args, { cwd, timeout: GH_MS });
  if (!r.ok) return ghRefusal(r, 'gh search issues', 'these issues');
  const found = parsed(r.stdout, 'read gh search issues output');
  if (!Array.isArray(found)) return refuse('failed', 'GitHub returned incomplete issue data. Try again.');
  const issues = /** @type {NonNullable<ReturnType<typeof rowOf>>[]} */ (found.map(rowOf).filter(Boolean));
  const marks = await listMarks(run, cwd, issues);
  return {
    ok: /** @type {const} */ (true),
    issues: issues.map((row, n) => ({
      ...row,
      blocked: marks[n]?.blocked ?? false,
      subIssues: marks[n]?.subIssues ?? null,
    })),
    more: found.length >= LIMIT,
  };
}

/**
 * One read for the whole list: each issue's blocked mark and sub-issue count, in the rows' order. A read that fails or
 * comes back odd marks nothing, as the page only adds to a row; an issue GitHub cannot resolve leaves its own gap.
 * @param {Run} run
 * @param {string} cwd
 * @param {{ repo: string, url: string }[]} rows
 * @returns {Promise<({ blocked: boolean, subIssues: { done: number, total: number } | null } | null)[]>}
 */
async function listMarks(run, cwd, rows) {
  if (!rows.length) return [];
  const args = ['api', 'graphql'];
  const vars = rows.map((row, n) => `$o${n}:String!,$n${n}:String!,$i${n}:Int!`).join(',');
  const body = rows.map((_, n) => `m${n}:repository(owner:$o${n},name:$n${n}){issue(number:$i${n}){${MARKS}}}`).join(' ');
  args.push('-f', `query=query(${vars}){${body}}`);
  rows.forEach((row, n) => {
    const [owner, name] = row.repo.split('/');
    args.push('-f', `o${n}=${owner}`, '-f', `n${n}=${name}`, '-F', `i${n}=${/(\d+)$/.exec(row.url)?.[1]}`);
  });
  // gh exits non-zero when one issue cannot be resolved but still prints the others
  const r = await run('gh', args, { cwd, timeout: MARKS_MS });
  const data = record((r.stdout ? parsed(r.stdout, 'read gh issue marks') : null)?.data);
  return rows.map((_, n) => {
    const issue = record(record(data?.[`m${n}`])?.issue);
    if (!issue) return null;
    const summary = record(issue.subIssuesSummary);
    const total = count(summary?.total);
    return {
      blocked: list(record(issue.blockedBy)?.nodes).some((x) => str(x.state)?.toUpperCase() === 'OPEN'),
      subIssues: total ? { done: Math.min(count(summary?.completed), total), total } : null,
    };
  });
}

/**
 * The issue at `url` with its text and comments.
 * @param {Run} run
 * @param {string} cwd
 * @param {unknown} url
 */
async function readIssuePage(run, cwd, url) {
  const named = typeof url === 'string' ? ISSUE_URL.exec(url) : null;
  if (!named) return refuse('not_found', 'Enter a GitHub issue link.');
  const view = run('gh', ['issue', 'view', named[0], '--json', ONE], { cwd, timeout: GH_MS });
  // asked for beside the issue, by its link alone: the page waits for the slower of the two, not for one after the other
  const marks = listMarks(run, cwd, [{ repo: named[1], url: named[0] }]);
  const r = await view;
  if (!r.ok) return ghRefusal(r, 'gh issue view', 'this issue');
  const i = parsed(r.stdout, 'read gh issue view output');
  // gh answers a pull request's number too, with its own /pull/ link: the window opens that page instead
  if (typeof i?.url === 'string' && PULL_URL.test(i.url)) return { ok: /** @type {const} */ (true), pullRequest: i.url };
  const row = rowOf(i);
  if (!row) return refuse('failed', 'GitHub returned incomplete issue data. Try again.');
  const closed = row.state === 'closed';
  const [mark] = await marks;
  const all = list(i.comments).map((c, n) => ({
    id: str(c.id) ?? `comment-${n}`,
    author: login(c.author),
    body: typeof c.body === 'string' ? c.body : '',
    at: str(c.createdAt),
    url: link(c.url),
  }));
  const { comments, moreComments } = lastComments(all);
  return {
    ok: /** @type {const} */ (true),
    issue: {
      ...row,
      blocked: mark?.blocked ?? false,
      subIssues: mark?.subIssues ?? null,
      closeReason: closed ? (REASONS[/** @type {keyof typeof REASONS} */ (str(i.stateReason) ?? '')] ?? null) : null,
      author: login(i.author),
      body: typeof i.body === 'string' ? i.body : '',
      comments,
      moreComments,
      commentsNote: null,
    },
  };
}

module.exports = { listIssues, readIssuePage, LIMIT };
