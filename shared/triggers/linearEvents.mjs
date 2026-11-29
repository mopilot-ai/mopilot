// A Linear trigger's current events through the user's own API key: open issues assigned to me, or issues in a named state (of a team, or mine). Pure over a `query`, so the app polls it with the key it keeps encrypted.
import { shown } from '../quotedTask.mjs';

/** How many issues one look reads: the most recently updated. */
export const LIMIT = 100;

const QUERY = `query($filter: IssueFilter) { issues(first: ${LIMIT}, orderBy: updatedAt, filter: $filter) { nodes { id identifier title url description state { name type } team { key } } } }`;

/**
 * @typedef {(query: string, variables?: Record<string, unknown>) => Promise<{ ok: true, data: any } | { ok: false, error: string, reason?: string }>} Query
 * @typedef {import('../trigger.mjs').TriggerEvent} TriggerEvent
 * @typedef {import('./githubEvents.mjs').Look} Look
 */

/** What Linear's own refusals become (linearSource.cjs says them in words already). @param {{ error: string, reason?: string }} r @returns {Look} */
const problem = (r) => ({
  ok: false,
  reason: r.reason === 'sign-in' || r.reason === 'rate-limited' ? r.reason : 'failed',
  error: r.error,
});

/**
 * The trigger's events now, newest first.
 * @param {Query} query
 * @param {NonNullable<ReturnType<typeof import('../trigger.mjs').triggerOf>>} t
 * @returns {Promise<Look>}
 */
export async function linearEvents(query, t) {
  /** @type {Record<string, unknown>} */
  const filter = {};
  if (t.team) filter.team = { key: { eq: t.team } };
  if (t.kind === 'linear.issue-assigned' || t.mine) filter.assignee = { isMe: { eq: true } };
  if (t.kind === 'linear.issue-assigned') filter.state = { type: { nin: ['completed', 'canceled'] } };
  else filter.state = { name: { eqIgnoreCase: t.state } };
  const r = await query(QUERY, { filter });
  if (!r.ok) return problem(r);
  const nodes = r.data?.issues?.nodes;
  if (!Array.isArray(nodes)) return { ok: false, reason: 'failed', error: 'Linear answered without its issues. MoPilot tries again.' };
  /** @type {TriggerEvent[]} */
  const events = [];
  for (const i of nodes) {
    if (!i || typeof i.id !== 'string' || typeof i.identifier !== 'string' || typeof i.title !== 'string') continue;
    // the run's context links only to Linear's own pages
    if (typeof i.url !== 'string' || !/^https:\/\/linear\.app\//.test(i.url)) continue;
    const state = typeof i.state?.name === 'string' ? i.state.name : '';
    const assigned = t.kind === 'linear.issue-assigned';
    events.push({
      // an issue fires once per watch for an assignment, and once for each state it enters
      key: assigned ? `linear.assigned:${i.id}` : `linear.state:${i.id}:${state.toLowerCase()}`,
      source: 'linear',
      what: assigned ? `Linear issue ${i.identifier} is assigned to you` : `Linear issue ${i.identifier} moved to “${shown(state)}”`,
      title: shown(i.title).replace(/\s+/g, ' ').trim(),
      url: i.url,
      body: typeof i.description === 'string' ? i.description : '',
    });
  }
  return { ok: true, events, complete: nodes.length < LIMIT };
}
