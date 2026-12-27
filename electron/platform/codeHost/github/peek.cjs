// The hover card on a link to a GitHub pull request or issue: its title, state, author, labels and check totals through GitHub CLI, kept a few minutes. A link the signed-in account cannot read answers `not_found`, and the window shows nothing.
const { refuse, ghRefusal, parsed, record, str, list } = require('./answers.cjs');
const { peekTarget } = require('../../../../shared/linkPeek.mjs');
const { createAnswerCache } = require('../answerCache.cjs');

/** @typedef {import('../../prCreate.cjs').Run} Run */

const GH_MS = 20_000;
const KEEP_MS = 5 * 60_000;
const FIELDS = {
  pull: 'title,state,isDraft,author,labels,statusCheckRollup',
  issue: 'title,state,stateReason,author,labels',
};
const cache = createAnswerCache({ max: 200, ttl: KEEP_MS });

/** Passed, failed and running totals of a status rollup. */
function checkTotals(/** @type {any[]} */ rollup) {
  const t = { total: 0, passed: 0, failed: 0, running: 0 };
  for (const c of rollup) {
    t.total++;
    const state = (str(c.state) ?? str(c.conclusion) ?? '').toLowerCase();
    if (c.__typename !== 'StatusContext' && str(c.status) && str(c.status)?.toLowerCase() !== 'completed') t.running++;
    else if (['pending', 'expected'].includes(state)) t.running++;
    else if (['success', 'neutral', 'skipped'].includes(state)) t.passed++;
    else t.failed++;
  }
  return t;
}

/** @param {Run} run @param {string} cwd @param {NonNullable<ReturnType<typeof peekTarget>>} t */
async function read(run, cwd, t) {
  const cmd = t.kind === 'pull' ? 'pr' : 'issue';
  const r = await run('gh', [cmd, 'view', t.url, '--json', FIELDS[t.kind]], { cwd, timeout: GH_MS });
  if (!r.ok) return ghRefusal(r, `gh ${cmd} view`, 'this link');
  const raw = record(parsed(r.stdout, `read gh ${cmd} view output`));
  const title = str(raw?.title);
  const state = str(raw?.state)?.toLowerCase();
  if (!raw || !title || !state) return refuse('failed', 'GitHub returned incomplete data.');
  return {
    ok: /** @type {const} */ (true),
    peek: {
      kind: t.kind,
      repo: t.repo,
      number: t.number,
      title,
      state: t.kind === 'pull' && raw.isDraft === true && state === 'open' ? 'draft' : state,
      reason: str(raw.stateReason)?.toLowerCase().replace(/_/g, ' ') ?? null,
      author: str(record(raw.author)?.login),
      labels: list(raw.labels)
        .filter((l) => str(l.name))
        .slice(0, 8)
        .map((l) => ({ name: String(l.name), color: /^[0-9a-f]{6}$/i.test(String(l.color)) ? String(l.color) : null })),
      checks: t.kind === 'pull' && Array.isArray(raw.statusCheckRollup) ? checkTotals(list(raw.statusCheckRollup)) : null,
    },
  };
}

/**
 * The card's facts for `url`, from the cache while fresh. A failed read is asked again next time.
 * @param {Run} run
 * @param {string} cwd
 * @param {unknown} url
 */
async function readLinkPeek(run, cwd, url) {
  const t = peekTarget(url);
  if (!t) return refuse('unsupported', 'No card for this link.');
  const answer = await cache
    .get(t.url.toLowerCase(), async () => {
      const a = await read(run, cwd, t);
      // only an answer is kept: a signed-out or rate-limited moment must not hide the card for minutes
      if (!a.ok && a.reason !== 'not_found') throw Object.assign(new Error(a.error), { refusal: a });
      return a;
    })
    .catch((/** @type {any} */ e) => e.refusal ?? refuse('failed', 'GitHub did not answer.'));
  return answer;
}

module.exports = { readLinkPeek, peekTarget, checkTotals, clearPeekCache: () => cache.clear() };
