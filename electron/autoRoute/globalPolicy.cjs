// When Global Auto moves a chat to another harness: on its first turn to the best-scoring one, later only when another
// harness leads by a clear margin for two turns in a row (or the current one keeps failing), and never twice in a row;
// at once off one that can't take the turn or is billed worse, as subscriptions are used before pay per use.
/** How far ahead another harness must score before a chat's first turn moves it (advantage over the benchmark average). */
const FIRST_MARGIN = 0.02;
/** How far ahead another harness must score before a running chat moves. */
const SWITCH_MARGIN = 0.06;
/** How many turns in a row that lead must hold. */
const LEAD_TURNS = 2;
/** How many turns a chat stays on a harness Global Auto moved it to before it may move again. */
const COOLDOWN_TURNS = 4;
/** How many failed turns in a row let a chat move on any lead, past the margin. */
const FAILURE_TURNS = 2;

/** How a harness's login is paid for, the best for the user first (orchestration/autoHarness.cjs billingOf's tiers). */
const BILLING = ['subscription', 'unknown', 'payPerUse'];
/** How a reason names each billing. */
const BILLING_WORDS = { subscription: 'a subscription', unknown: 'a login whose billing MoPilot can’t see', payPerUse: 'pay per use' };
/** Why no other harness takes a turn the chat's own can't, when "subscriptions only" left out every one that could. */
const ONLY_PLANS = 'only harnesses billed per use could take it, and automatic switching may use only subscriptions (Settings → General)';

/**
 * The harnesses a Global Auto turn may run on, by how each is billed: subscriptions are used up before anything billed
 * per use, as start_session's harness "auto" does. Of the harnesses that can take the turn now, only those of the best
 * billing go on to be scored; under "subscriptions only" (shared/limitPolicy.mjs, the default) another harness that isn't
 * a subscription never does, while the chat's own still may. `leave` says why the chat's own harness is out: it can't
 * take the turn now (not available, signed out, or out of usage or credits), or another is billed better. `nowhere` says why no other
 * harness takes it when none is left: none can, or the setting left out every one that could.
 * @template {{ kind: string, billing: string }} C
 * @param {C[]} fit the harnesses that can take the turn now, each with its billing tier
 * @param {string} current the chat's harness now
 * @param {boolean} paid whether automatic switching may move a chat onto pay per use or billing MoPilot can't see
 * @returns {{ candidates: C[], leave: string | null, nowhere?: string }}
 */
function byBilling(fit, current, paid) {
  const rank = (/** @type {C} */ c) => (BILLING.includes(c.billing) ? BILLING.indexOf(c.billing) : BILLING.length);
  const allowed = fit.filter((c) => c.kind === current || paid || c.billing === 'subscription');
  const best = Math.min(...allowed.map(rank));
  const candidates = allowed.filter((c) => rank(c) === best);
  const own = fit.find((c) => c.kind === current);
  if (!own)
    return {
      candidates,
      leave: `${current} can’t take this turn now (not available, signed out, or out of usage or credits)`,
      nowhere: fit.length ? ONLY_PLANS : 'no other harness can take it',
    };
  if (candidates.includes(own)) return { candidates, leave: null };
  const words = (/** @type {string} */ b) => (Object.hasOwn(BILLING_WORDS, b) ? BILLING_WORDS[b] : 'billing not known');
  return { candidates, leave: `${current} runs on ${words(own.billing)}, and ${words(candidates[0].billing)} goes first` };
}

/**
 * @param {object} o
 * @param {number} o.turns the chat's Auto turns so far (0: its first)
 * @param {string} o.current the chat's harness now
 * @param {{ kind: string, score: number }[]} o.scores highest first
 * @param {{ kind: string, count: number } | null} o.lead another harness's lead over the turns before
 * @param {number | null} o.lastSwitch the turn Global Auto last moved the chat on
 * @param {number} [o.failures] failed turns in a row
 * @param {string | null} [o.leave] why the chat's own harness is out (byBilling): the best of the rest takes the turn at
 *   once, without waiting for a lead or a cooldown
 * @param {string} [o.nowhere] why no other harness takes it when none is left (byBilling)
 * @returns {{ target: string | null, lead: { kind: string, count: number } | null, reason: string }}
 */
function decideHarness({ turns, current, scores, lead, lastSwitch, failures = 0, leave = null, nowhere = 'no other harness can take it' }) {
  const best = scores[0];
  if (leave)
    return best
      ? { target: best.kind, lead: null, reason: `${leave}; ${best.kind} takes it.` }
      : { target: null, lead: null, reason: `${leave}, but ${nowhere}.` };
  if (!best) return { target: null, lead: null, reason: 'No harness here has published results to compare.' };
  const mine = scores.find((s) => s.kind === current) ?? null;
  if (best.kind === current) return { target: null, lead: null, reason: `${current} scores best for this request.` };
  const margin = mine ? best.score - mine.score : Number.POSITIVE_INFINITY;
  if (turns === 0)
    return margin >= FIRST_MARGIN
      ? { target: best.kind, lead: null, reason: `${best.kind} scores best for this request.` }
      : { target: null, lead: null, reason: `${current} stays: no harness scores clearly better for this request.` };
  const cooling = lastSwitch != null && turns - lastSwitch < COOLDOWN_TURNS;
  if (failures >= FAILURE_TURNS && margin > 0 && !cooling)
    return { target: best.kind, lead: null, reason: `${current} failed ${failures} turns in a row; ${best.kind} scores higher.` };
  if (margin < SWITCH_MARGIN) return { target: null, lead: null, reason: `${current} stays: no harness leads by a clear margin.` };
  const count = lead?.kind === best.kind ? lead.count + 1 : 1;
  if (count < LEAD_TURNS || cooling)
    return { target: null, lead: { kind: best.kind, count }, reason: `${current} stays: ${best.kind} leads, waiting to confirm.` };
  return { target: best.kind, lead: null, reason: `${best.kind} has scored clearly higher for ${count} turns.` };
}

module.exports = { decideHarness, byBilling, FIRST_MARGIN, SWITCH_MARGIN, LEAD_TURNS, COOLDOWN_TURNS, FAILURE_TURNS };
