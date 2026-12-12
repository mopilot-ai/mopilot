// Auto-route replay's candidate routers: what ran, today's SquillaRouter Auto, fixed baselines, scenario rules, and decisions from an outside router.
import { createRequire } from 'node:module';
import { EFFORT_SCALE, effortFor, modelLadder, sizeClass, tierModels } from '../../../shared/autoRoute.mjs';
import { KEEP_CHARS } from './transcripts.mjs';

const require = createRequire(import.meta.url);
const { decide, flagsFor } = require('../../../electron/autoRoute/squilla/policy.cjs');
const { routerInput } = require('../../../electron/autoRoute/squilla/router.cjs');
const { settleTier } = require('../../../electron/autoRoute/sticky.cjs');

/** @typedef {import('./transcripts.mjs').Turn} Turn */
/** @typedef {{ model: string | null, effort: string | null, tier?: string, ms?: number }} Pick */
/** @typedef {{ models: string[], efforts: string[] }} Setup a harness's models (as the Auto ladder reads them) and effort levels */
/** @typedef {{ name: string, route(turns: Turn[], setup: Setup): Promise<Pick[]> }} Router one session's turns in order to one pick each */

/** What the service reads of a chat (electron/autoRoute/service.cjs HISTORY_TURNS, ROUTE_HISTORY). */
const HISTORY_TURNS = 4;
const ROUTE_HISTORY = 5;

/**
 * The level in `offered` nearest `level` on the shared effort scale, a tie going to the higher one; null when none is offered.
 * @param {string} level @param {readonly string[]} offered
 */
export function nearestEffort(level, offered) {
  const want = EFFORT_SCALE.indexOf(level);
  /** @type {string | null} */
  let best = null;
  for (const e of offered) {
    const i = EFFORT_SCALE.indexOf(e);
    if (i < 0) continue;
    const d = Math.abs(i - want);
    const bestD = best === null ? Infinity : Math.abs(EFFORT_SCALE.indexOf(best) - want);
    if (d < bestD || (d === bestD && i > EFFORT_SCALE.indexOf(/** @type {string} */ (best)))) best = e;
  }
  return best;
}

/** The effort `steps` levels above `effort` that `offered` has, or the highest it has. */
function raiseEffort(/** @type {string | null} */ effort, /** @type {number} */ steps, /** @type {readonly string[]} */ offered) {
  const levels = offered.filter((e) => EFFORT_SCALE.includes(e)).sort((a, b) => EFFORT_SCALE.indexOf(a) - EFFORT_SCALE.indexOf(b));
  if (!levels.length) return null;
  // no effort, or one not offered, is below every level
  const at = levels.indexOf(/** @type {string} */ (effort));
  return levels[Math.min(levels.length - 1, Math.max(0, at + steps))];
}

/**
 * The ladder step of a size class: the step of exactly that class, else the nearest step above it, else the top step.
 * @param {string[]} ladder cheapest first @param {number} cls
 */
export function stepOf(ladder, cls) {
  return ladder.find((m) => sizeClass(m) >= cls) ?? ladder[ladder.length - 1] ?? null;
}

/** What ran: the baseline every other router is compared with. */
export const ownRouter = () =>
  /** @type {Router} */ ({ name: 'own', route: async (turns) => turns.map((t) => ({ model: t.model, effort: t.effort })) });

/**
 * One model class and effort for every turn.
 * @param {string} name @param {number} cls the size class (shared/autoRoute.mjs sizeClass) @param {string} effort
 */
export const fixedRouter = (name, cls, effort) =>
  /** @type {Router} */ ({
    name,
    route: async (turns, setup) => {
      const ladder = modelLadder(setup.models);
      return turns.map(() => ({ model: stepOf(ladder, cls), effort: nearestEffort(effort, setup.efforts) }));
    },
  });

/**
 * A loaded SquillaRouter runtime as the router the service calls (router.cjs createSquillaRouter `route`), without its
 * time limit: one RouteInput to one decision.
 * @param {{ predict(input: any, withIntent: boolean): Promise<any> }} runtime router.cjs loadRuntime's result
 */
export const untimedSquilla = (runtime) => ({
  route(/** @type {any} */ input) {
    const canonical = routerInput(input);
    return decide({
      text: canonical.current_request,
      activeTier: canonical.active_route_tier,
      contextTokens: canonical.context.context_tokens_est ?? 0,
      explicitControl: input.explicitControl ?? null,
      predict: (/** @type {boolean} */ withIntent) => runtime.predict(canonical, withIntent),
    });
  },
});

/**
 * Today's harness Auto, as electron/autoRoute/service.cjs runs it on each turn: the same router input from the chat's
 * last requests, answer, run time and routes, the cache-aware downgrade (sticky.cjs), the tier ladder (shared/autoRoute.mjs
 * tierModels) and thinking as effort. Differences: no time limit, no per-tier override from Settings, and one effort
 * list for the harness where the app reads each model's own. `ms` is how long the router took.
 * @param {{ route(input: any): Promise<any> }} router untimedSquilla's result, or any router with the same input
 * @param {() => number} [clock]
 */
export function squillaRouter(router, clock = () => performance.now()) {
  return /** @type {Router} */ ({
    name: 'squilla',
    async route(turns, setup) {
      const table = tierModels(setup.models);
      /** @type {Pick[]} */
      const picks = [];
      const m = {
        users: /** @type {string[]} */ ([]),
        answer: '',
        usage: {},
        routeHistory: /** @type {any[]} */ ([]),
        applied: /** @type {{ tier: string } | null} */ (null),
        down: /** @type {any} */ (null),
        failed: false,
      };
      for (const turn of turns) {
        if (!table) {
          picks.push({ model: null, effort: null });
          continue;
        }
        const started = clock();
        const decision = await router.route({
          currentRequest: turn.text,
          historyUser: m.users.slice(-HISTORY_TURNS),
          previousAnswer: m.answer,
          previousUsage: m.usage,
          routeHistory: m.routeHistory.slice(-ROUTE_HISTORY),
          activeTier: m.applied?.tier ?? null,
        });
        const ms = clock() - started;
        const settled = settleTier(m.applied ? { tier: m.applied.tier, down: m.down } : null, decision.tier, { failed: m.failed });
        const model = table[/** @type {'C0'} */ (settled.tier)];
        picks.push({ model, effort: effortFor(decision.thinking, setup.efforts), tier: settled.tier, ms });
        m.users = [...m.users, turn.text.slice(0, KEEP_CHARS)].slice(-HISTORY_TURNS);
        m.routeHistory = [...m.routeHistory, { tier: settled.tier, difficulty: decision.difficulty, margin: decision.margin }].slice(
          -ROUTE_HISTORY,
        );
        m.applied = { tier: settled.tier };
        m.down = settled.down;
        m.answer = turn.answer.slice(0, KEEP_CHARS);
        m.usage = { duration_ms: turn.durationMs ?? 0 };
        m.failed = turn.interrupted || turn.error;
      }
      return picks;
    },
  });
}

/**
 * Another router's picks with no model below a size class: the smallest fix to today's Auto (its tier choices, a floor).
 * @param {Pick[]} picks @param {Setup} setup @param {number} cls
 */
export function floorPicks(picks, setup, cls) {
  const ladder = modelLadder(setup.models);
  const floor = stepOf(ladder, cls);
  return picks.map((p) => (p.model && floor && sizeClass(p.model) < sizeClass(floor) ? { ...p, model: floor } : p));
}

/** A request that says the last answer was wrong or did not work. */
export const CORRECTION =
  /^(?:no\b|nope\b|wrong\b|that'?s not\b|not what\b|still\b|doesn'?t work|didn'?t work|it'?s (?:still )?broken|undo\b|revert\b|why did you\b|you (?:missed|forgot|broke)\b)|不对|错了|还是不/i;
/** Words that ask for planning, design or investigation rather than a step. */
const DEEP_WORK = /\b(?:plan|design|architect\w*|refactor\w*|migrat\w*|investigat\w*|root cause|audit|review|why)\b/i;
/** A request this long is treated as a task description, not a follow-up. */
const LONG_ASK = 800;
/** A request this short continues the turn before it. */
const FOLLOW_UP = 160;

/**
 * Scenario rules for a coding agent: the harness's standard model at medium effort by default; the large model at high
 * effort for planning, debugging, risky or long requests; a short follow-up keeps the previous turn's pick; a
 * correction or a stopped turn moves one model step and one effort level up. Never routes a request below standard.
 */
export const rulesRouter = () =>
  /** @type {Router} */ ({
    name: 'rules',
    async route(turns, setup) {
      const ladder = modelLadder(setup.models);
      const standard = stepOf(ladder, 2);
      const large = stepOf(ladder, 3);
      /** @type {Pick[]} */
      const picks = [];
      /** @type {Turn | null} */
      let before = null;
      for (const turn of turns) {
        const flags = flagsFor(turn.text, 0);
        const deep =
          flags.debug ||
          flags.high_risk ||
          flags.repo_arch ||
          flags.long_context ||
          turn.text.length >= LONG_ASK ||
          DEEP_WORK.test(turn.text);
        const last = picks[picks.length - 1];
        /** @type {Pick} */
        let pick = deep
          ? { model: large, effort: nearestEffort('high', setup.efforts) }
          : last && turn.text.length < FOLLOW_UP
            ? { model: last.model, effort: last.effort }
            : { model: standard, effort: nearestEffort('medium', setup.efforts) };
        if (before && (before.interrupted || CORRECTION.test(turn.text))) {
          const from = last && last.model && pick.model && sizeClass(last.model) > sizeClass(pick.model) ? last : pick;
          const at = from.model ? ladder.indexOf(from.model) : -1;
          pick = { model: ladder[Math.min(ladder.length - 1, at + 1)] ?? from.model, effort: raiseEffort(from.effort, 1, setup.efforts) };
        }
        picks.push(pick);
        before = turn;
      }
      return picks;
    },
  });

/**
 * Picks another router made from the exported turns (turns.jsonl), by turn id; a turn it has no line for gets none.
 * @param {string} name @param {Map<string, { model?: string | null, effort?: string | null }>} byId
 */
export const externalRouter = (name, byId) =>
  /** @type {Router} */ ({
    name,
    route: async (turns) =>
      turns.map((t) => {
        const d = byId.get(t.id);
        return { model: d?.model ?? null, effort: d?.effort ?? null };
      }),
  });
