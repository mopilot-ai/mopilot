// A pull request's review threads as GitHub's GraphQL answers them: the query and its defensive reader, shared by the Changes pane (src/lib/prReviewThreads.ts) and main's pull request page (electron/platform/codeHost/github/page.cjs).

/** What the pane reads of a PR: its head commit (a new comment is made on it) and its first 100 threads. */
export const REVIEW_THREADS_QUERY =
  'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){' +
  'headRefOid reviewThreads(first:100){pageInfo{hasNextPage} nodes{id isResolved isOutdated path line diffSide ' +
  'comments(first:30){pageInfo{hasNextPage} nodes{id author{login} body url}}}}}}}';

const record = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const text = (v) => (typeof v === 'string' ? v : null);

function commentOf(raw) {
  const c = record(raw);
  const id = text(c?.id);
  const body = text(c?.body);
  if (!c || !id || body === null) return null;
  return {
    id,
    author: text(record(c.author)?.login) ?? 'ghost',
    body,
    url: text(c.url) ?? '',
  };
}

function threadOf(raw) {
  const t = record(raw);
  const id = text(t?.id);
  const path = text(t?.path);
  if (!t || !id || !path) return null;
  const nodes = record(t.comments)?.nodes;
  if (!Array.isArray(nodes)) return null;
  const comments = nodes.map(commentOf).filter((c) => !!c);
  if (!comments.length) return null;
  return {
    id,
    path,
    line: Number.isInteger(t.line) && t.line > 0 ? t.line : null,
    side: t.diffSide === 'LEFT' ? 'L' : 'R',
    resolved: t.isResolved === true,
    outdated: t.isOutdated === true,
    comments,
  };
}

/**
 * GitHub's answer to REVIEW_THREADS_QUERY: the PR's head commit and its threads with at least one readable comment,
 * a thread it can't read left out. An answer without the pull request (an error, a renamed repository) throws, so the
 * pane says the comments couldn't be read rather than that there are none.
 */
export function parseReviewThreads(json) {
  const pr = record(record(record(record(json)?.data)?.repository)?.pullRequest);
  if (!pr) throw new Error('GitHub did not send this pull request’s review comments');
  const connection = record(pr.reviewThreads);
  const nodes = connection?.nodes;
  if (!Array.isArray(nodes) || typeof record(connection?.pageInfo)?.hasNextPage !== 'boolean')
    throw new Error('GitHub sent incomplete review comments. Try again.');
  const threads = nodes.map(threadOf).filter((t) => !!t);
  const limited =
    record(connection?.pageInfo)?.hasNextPage === true ||
    threads.length !== nodes.length ||
    nodes.some((t) => record(record(record(t)?.comments)?.pageInfo)?.hasNextPage !== false);
  return { head: text(pr.headRefOid), threads, limited };
}
