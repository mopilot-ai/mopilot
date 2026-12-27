// The GitHub pull request page's actions, each the signed-in user's own click run through GitHub CLI: a review, mark ready, merge (pinned to the head the page showed), reply to or resolve a review thread. A refusal carries GitHub's reason in plain words.
const { githubPullRequestUrl } = require('../../../../shared/pullRequest.mjs');
const { refuse, ghRefusal, parsed, record, str } = require('./answers.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */

const GH_MS = 60_000;
const MAX_BODY = 65_536;
/** A GraphQL node id, which goes to GitHub as a value and never into a query's text. */
const NODE_ID = /^[\w=-]{4,200}$/;
const SHA = /^[0-9a-f]{7,64}$/i;
const VERDICTS = { approve: '--approve', changes: '--request-changes', comment: '--comment' };
const METHODS = {
  squash: { flag: '--squash', field: 'squashMergeAllowed', word: 'squash' },
  merge: { flag: '--merge', field: 'mergeCommitAllowed', word: 'merge commit' },
  rebase: { flag: '--rebase', field: 'rebaseMergeAllowed', word: 'rebase' },
};
const DEFAULTS = { SQUASH: 'squash', MERGE: 'merge', REBASE: 'rebase' };
const REPLY_MUTATION =
  'mutation($thread:ID!,$body:String!){addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$thread,body:$body}){comment{id}}}';
const RESOLVE_MUTATION = 'mutation($thread:ID!){resolveReviewThread(input:{threadId:$thread}){thread{id}}}';
const UNRESOLVE_MUTATION = 'mutation($thread:ID!){unresolveReviewThread(input:{threadId:$thread}){thread{id}}}';
const HEAD_MOVED = 'The pull request has new commits since you opened this page. Look at them, then merge again.';
const HEAD_MOVED_APPROVE = 'The pull request has new commits since you opened this page. Look at them, then approve again.';
/** The merge states in which GitHub can merge already, where `gh pr merge --auto` drops --auto and merges at once. */
const MERGES_NOW = ['CLEAN', 'HAS_HOOKS', 'UNSTABLE'];
const WOULD_MERGE_NOW = "These checks aren't required, so GitHub would merge right away.";

/** The sentence GitHub gave: gh's "GraphQL:" and "(operation)" wrapping and its exit lines taken off. */
function reasonOf(/** @type {{ stderr: string, stdout: string }} */ r) {
  const said = `${r.stderr}\n${r.stdout}`
    .split('\n')
    .map((l) =>
      l
        .replace(/^(GraphQL:|X\s|!\s|✗\s)\s*/, '')
        .replace(/\s*\(\w+\)\s*$/, '')
        .trim(),
    )
    .filter((l) => l && !/^(Usage|Run |To see|Try )/i.test(l))[0];
  return said ? said.slice(0, 300) : '';
}

/** Why GitHub or gh refused an action, in words for the window. */
function actionRefusal(/** @type {any} */ r, /** @type {string} */ what) {
  const known = ghRefusal(r, what);
  if (known.reason !== 'failed') return known;
  const reason = reasonOf(r);
  if (/head branch was modified|expected head|head (sha|commit|ref)[^.\n]*match/i.test(`${r.stderr}${r.stdout}`))
    return refuse('failed', HEAD_MOVED);
  return refuse('failed', reason ? `GitHub said: ${reason}` : known.error);
}

/**
 * The merge methods the repository allows, its default, and whether it can merge when checks pass.
 * @param {Run} run @param {string} cwd @param {unknown} url
 */
async function readMergeOptions(run, cwd, url) {
  const canonical = githubPullRequestUrl(url);
  if (!canonical) return refuse('not_found', 'Enter a GitHub pull request link.');
  const repo = new URL(canonical).pathname.split('/').slice(1, 3).join('/');
  const fields = [...Object.values(METHODS).map((m) => m.field), 'viewerDefaultMergeMethod', 'autoMergeAllowed'].join(',');
  const r = await run('gh', ['repo', 'view', repo, '--json', fields], { cwd, timeout: GH_MS });
  if (!r.ok) return actionRefusal(r, 'gh repo view');
  const info = record(parsed(r.stdout, 'read gh repo view output'));
  if (!info) return refuse('failed', 'GitHub returned incomplete repository data. Try again.');
  const methods = /** @type {('squash' | 'merge' | 'rebase')[]} */ (
    Object.entries(METHODS)
      .filter(([, m]) => info[m.field] === true)
      .map(([name]) => name)
  );
  const preferred = DEFAULTS[/** @type {keyof typeof DEFAULTS} */ (info.viewerDefaultMergeMethod)];
  return {
    ok: /** @type {const} */ (true),
    options: {
      methods,
      default: methods.find((m) => m === preferred) ?? methods[0] ?? null,
      auto: info.autoMergeAllowed === true,
    },
  };
}

/** The head commit and merge state GitHub has now, or why they could not be read. @param {Run} run @param {string} cwd @param {string} url */
async function currentHead(run, cwd, url) {
  const r = await run('gh', ['pr', 'view', url, '--json', 'headRefOid,mergeStateStatus'], { cwd, timeout: GH_MS });
  if (!r.ok) return actionRefusal(r, 'gh pr view');
  const pr = record(parsed(r.stdout, 'read gh pr view head'));
  const head = str(pr?.headRefOid);
  return head
    ? { ok: /** @type {const} */ (true), head, mergeState: str(pr?.mergeStateStatus) }
    : refuse('failed', 'GitHub returned incomplete pull request data. Try again.');
}

/**
 * What a merge command that succeeded did. It exits 0 also when it only joined a merge queue, so the state is read back,
 * and a merge is claimed only when GitHub says MERGED.
 * @param {Run} run @param {string} cwd @param {string} url @param {boolean} auto
 */
async function mergeOutcome(run, cwd, url, auto) {
  const r = await run('gh', ['pr', 'view', url, '--json', 'state'], { cwd, timeout: GH_MS });
  const state = r.ok ? str(record(parsed(r.stdout, 'read gh pr view state'))?.state) : null;
  if (state === 'MERGED') return 'merged';
  if (auto) return 'auto';
  return state ? 'queued' : 'sent';
}

/** @param {Run} run @param {string} cwd @param {string} url @param {any} a */
async function merge(run, cwd, url, a) {
  const method = Object.hasOwn(METHODS, a.method) ? METHODS[/** @type {keyof typeof METHODS} */ (a.method)] : null;
  if (!method || !SHA.test(String(a.head))) return refuse('failed', 'This merge request is incomplete. Reload the page.');
  const options = await readMergeOptions(run, cwd, url);
  if (!options.ok) return options;
  if (!options.options.methods.includes(a.method))
    return refuse('failed', `This repository does not allow a ${method.word} merge. Pick another method.`);
  if (a.auto === true && !options.options.auto) return refuse('failed', 'This repository does not allow merging when checks pass.');
  const now = await currentHead(run, cwd, url);
  if (!now.ok) return now;
  if (now.head.toLowerCase() !== String(a.head).toLowerCase()) return refuse('failed', HEAD_MOVED);
  if (a.auto === true && MERGES_NOW.includes(now.mergeState ?? '')) return refuse('failed', WOULD_MERGE_NOW);
  const args = ['pr', 'merge', url, method.flag, '--match-head-commit', a.head, ...(a.auto === true ? ['--auto'] : [])];
  const r = await run('gh', args, { cwd, timeout: GH_MS });
  if (!r.ok) return actionRefusal(r, 'gh pr merge');
  return { ok: /** @type {const} */ (true), done: await mergeOutcome(run, cwd, url, a.auto === true) };
}

/** @param {Run} run @param {string} cwd @param {string} url @param {any} a */
async function review(run, cwd, url, a) {
  const body = typeof a.body === 'string' ? a.body.trim() : '';
  if (!Object.hasOwn(VERDICTS, a.verdict) || body.length > MAX_BODY) return refuse('failed', 'This review is incomplete. Reload the page.');
  if (a.verdict !== 'approve' && !body) return refuse('failed', 'Say why: a review that asks for changes or comments needs text.');
  const flag = VERDICTS[/** @type {keyof typeof VERDICTS} */ (a.verdict)];
  // an approval is of the commits the person saw: gh cannot pin it, so the head is compared just before
  if (a.verdict === 'approve') {
    if (!SHA.test(String(a.head))) return refuse('failed', 'This review is incomplete. Reload the page.');
    const now = await currentHead(run, cwd, url);
    if (!now.ok) return now;
    if (now.head.toLowerCase() !== String(a.head).toLowerCase()) return refuse('failed', HEAD_MOVED_APPROVE);
  }
  const r = await run('gh', ['pr', 'review', url, flag, ...(body ? ['--body', body] : [])], { cwd, timeout: GH_MS });
  return r.ok ? { ok: /** @type {const} */ (true), done: a.verdict } : actionRefusal(r, 'gh pr review');
}

/** @param {Run} run @param {string} cwd @param {string} query @param {Record<string, string>} vars */
async function graphql(run, cwd, query, vars) {
  const args = ['api', 'graphql', '-f', `query=${query}`, ...Object.entries(vars).flatMap(([k, v]) => ['-f', `${k}=${v}`])];
  const r = await run('gh', args, { cwd, timeout: GH_MS });
  if (!r.ok) return actionRefusal(r, 'gh api graphql');
  // GraphQL answers a refused mutation with 200 and `errors`
  const errors = record(parsed(r.stdout, 'read gh api graphql output'))?.errors;
  if (Array.isArray(errors) && errors.length)
    return refuse('failed', `GitHub said: ${str(record(errors[0])?.message) ?? 'it refused this'}`.slice(0, 320));
  return { ok: /** @type {const} */ (true), done: 'done' };
}

/**
 * Run one action on the pull request at `url`: `{ type: 'review', verdict, body, head }`, `{ type: 'ready' }`,
 * `{ type: 'merge', method, head, auto }`, `{ type: 'reply', thread, body }` or `{ type: 'resolve', thread, resolved }`.
 * @param {Run} run
 * @param {string} cwd
 * @param {unknown} url
 * @param {unknown} action
 */
async function actOnPullRequest(run, cwd, url, action) {
  const canonical = githubPullRequestUrl(url);
  if (!canonical) return refuse('not_found', 'Enter a GitHub pull request link.');
  const a = record(action) ?? {};
  switch (a.type) {
    case 'review':
      return review(run, cwd, canonical, a);
    case 'ready': {
      const r = await run('gh', ['pr', 'ready', canonical], { cwd, timeout: GH_MS });
      return r.ok ? { ok: /** @type {const} */ (true), done: 'ready' } : actionRefusal(r, 'gh pr ready');
    }
    case 'merge':
      return merge(run, cwd, canonical, a);
    case 'reply': {
      const body = typeof a.body === 'string' ? a.body.trim() : '';
      if (!NODE_ID.test(String(a.thread)) || !body || body.length > MAX_BODY) return refuse('failed', 'Write a reply first.');
      return graphql(run, cwd, REPLY_MUTATION, { thread: a.thread, body });
    }
    case 'resolve':
      if (!NODE_ID.test(String(a.thread))) return refuse('failed', 'This thread is no longer on the page. Reload it.');
      return graphql(run, cwd, a.resolved === false ? UNRESOLVE_MUTATION : RESOLVE_MUTATION, { thread: a.thread });
    default:
      return refuse('unsupported', 'MoPilot does not know this action.');
  }
}

module.exports = { actOnPullRequest, readMergeOptions, actionRefusal, reasonOf, HEAD_MOVED };
