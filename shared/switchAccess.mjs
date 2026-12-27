// What access a chat keeps when it switches harness (#6336 A1): never wider than it had unless the user taps a choice that names the new level.
// Plan stands where Read-only does. Full access asks before it carries. A target with no equally safe mode keeps the chat on its current agent.
// An unknown current row (an agent's own unanchored mode) is never a free pass: it reads as Ask, the floor a fresh chat starts on, never the target's own default.
// Main (the switch that enforces it), the window (the sheet and chip that say it) and the phone read this one function, so they cannot disagree.
import { carryRow, SHORT } from './permissionCarry.mjs';
import { PERMISSION_LABEL } from './permissionMenu.mjs';

/** How much each row lets the agent do without asking; Plan reads and plans only, so it ranks with Read-only (shared/host/policy.mjs). */
const RANK = { plan: 0, 'read-only': 0, default: 1, 'auto-review': 2, 'full-access': 3 };
/** What the agent may do on a row, as the choice that names it says it. */
export const MAY = {
  'read-only': 'let it only read',
  default: 'ask before each edit',
  'auto-review': 'let it run safe actions on its own',
  'full-access': 'let it run everything without asking',
};

/** How much a row lets the agent do (0 is the safest), or null for a mode that is not a row of the ladder. @param {unknown} permission */
export const accessRank = (permission) => (typeof permission === 'string' && Object.hasOwn(RANK, permission) ? RANK[permission] : null);

const name = (/** @type {string} */ p) => (p === 'plan' ? 'Plan' : SHORT[p]);

/**
 * The choices of a decision that needs one. The first is always the default: stay on the current agent. Every id names
 * what it would apply (`allow-<permission>`), never a position: `resolveAccess` is always given a freshly computed
 * decision, never a cached one from when the sheet opened, so a tap for a choice access no longer offers simply isn't
 * found there (the stale-tap safety) rather than landing on whatever now sits at that same position.
 * @param {string} fromLabel
 * @param {{ id: string, permission: string }[]} options the target's rows the user may pick, safest first
 * @param {string} ownLabel
 * @param {string | null} [landingPermission] what the target's own mode truly does, when no row applies to it
 */
function choices(fromLabel, options, ownLabel = '', landingPermission = null) {
  const stay = { id: 'stay', label: `Stay on ${fromLabel}`, rowId: null, permission: null };
  // a target with no mode to set as a row: named by what its own mode truly does, when that's known
  if (!options.length) {
    const does = landingPermission && MAY[landingPermission];
    return [
      stay,
      {
        id: `allow-own-${landingPermission ?? 'rules'}`,
        label: does ? `Switch; ${ownLabel} will ${does}` : `Switch; ${ownLabel} uses its own access rules`,
        rowId: null,
        permission: landingPermission,
      },
    ];
  }
  return [
    stay,
    ...options.map((o) => ({
      id: `allow-${o.permission}`,
      label: `Switch, and ${MAY[o.permission]}`,
      rowId: o.id,
      permission: o.permission,
    })),
  ];
}

/**
 * What the switch does with the chat's access.
 * @param {object} i
 * @param {string | null | undefined} i.from the chat's row now: "plan", "read-only", "default", "auto-review", "full-access"; anything else (an agent's own unanchored mode, or not known yet) reads as "default" — its real risk isn't known, so it is never a free pass to whatever the target lands on
 * @param {{ id: string, permission: string }[]} i.rows the target's modes that are rows of the ladder, each on the row it stands for
 * @param {string | null | undefined} [i.planId] the target's own plan mode, null when it has none
 * @param {{ permission: string | null } | null} [i.landing] what the target's own mode truly does when no row applies to it (names the no-row choice); null when not known
 * @param {string} i.label the target's name
 * @param {string} i.fromLabel the current agent's name
 * @returns {{ kind: 'carry' | 'plan', id: string | null, permission: string, lowered: boolean, line: string, note: string | null }
 *   | { kind: 'ask' | 'blocked', say: string, line: string, choices: { id: string, label: string, rowId: string | null, permission: string | null }[] }}
 */
export function switchAccess(i) {
  const from = accessRank(i.from) === null ? 'default' : /** @type {string} */ (i.from);
  const rows = i.rows
    .filter((r) => accessRank(r.permission) !== null)
    .sort((a, b) => /** @type {number} */ (accessRank(a.permission)) - /** @type {number} */ (accessRank(b.permission)));
  const blocked = (/** @type {string} */ why, /** @type {{ id: string, permission: string }[]} */ options) => ({
    kind: /** @type {const} */ ('blocked'),
    say: `${why} This chat is ${name(from)} now.`,
    line: `${why} Stays on ${i.fromLabel} unless you pick a level`,
    choices: choices(i.fromLabel, options, i.label, i.landing?.permission ?? null),
  });
  if (from === 'plan') {
    if (i.planId) return { kind: 'plan', id: i.planId, permission: 'plan', lowered: false, line: 'Plan stays on', note: null };
    const ro = rows.find((r) => r.permission === 'read-only');
    if (ro)
      return {
        kind: 'carry',
        id: ro.id,
        permission: 'read-only',
        lowered: false,
        line: 'Access Read-only',
        note: `${i.label} has no plan mode; using Read-only`,
      };
    return blocked(`${i.label} has no plan mode.`, rows.slice(0, 1));
  }
  const want = from;
  const best = carryRow(want, rows);
  if (!best) return blocked(`${i.label} has no ${name(want)} mode or safer.`, rows.slice(0, 1));
  if (want === 'full-access' && best.permission === 'full-access') {
    const lower = carryRow('auto-review', rows);
    return {
      kind: 'ask',
      say: `This chat has Full access. ${i.label} gets it only if you say so.`,
      line: `Full access: ${i.label} gets it only if you say so`,
      choices: choices(i.fromLabel, [best, ...(lower ? [lower] : [])], i.label).map((c) =>
        c.id === 'allow-full-access' ? { ...c, label: 'Switch, and keep Full access' } : c,
      ),
    };
  }
  const lowered = best.lowered;
  return {
    kind: 'carry',
    id: best.id,
    permission: best.permission,
    lowered,
    line: lowered ? `Access ${name(best.permission)} (was ${name(want)})` : `Access stays ${name(best.permission)}`,
    note: lowered ? `${name(want)} isn't on ${i.label}; using ${name(best.permission)}` : null,
  };
}

/**
 * The row to apply, given the user's tap on a decision's choices; `go: false` keeps the chat on its current agent (no
 * tap, "stay" and a tap that is no choice of this decision are all that). Always call this with a decision computed
 * fresh at the moment the switch settles, not one cached from when the sheet opened: every choice id names what it
 * would apply, so a tap for a choice the chat's access no longer offers simply isn't found, rather than landing on a
 * different permission that now happens to sit at the same spot.
 * @param {ReturnType<typeof switchAccess>} decision
 * @param {string | null | undefined} tapped the choice id the user tapped, if any
 * @returns {{ go: boolean, id: string | null, permission: string | null }}
 */
export function resolveAccess(decision, tapped) {
  if (decision.kind === 'carry' || decision.kind === 'plan') return { go: true, id: decision.id, permission: decision.permission };
  const c = decision.choices.find((x) => x.id === tapped && x.id !== 'stay');
  return c ? { go: true, id: c.rowId, permission: c.permission } : { go: false, id: null, permission: null };
}

/**
 * What an automatic switch (nobody to tap: #6336 A1 review) does with a decision: a "carry"/"plan" row as always, the
 * lower row of an "ask" decision (never the same-or-riskier row it would otherwise ask about, unless `keepFull`: the
 * user said Full access may go along when a switch moves by itself), and nothing of a "blocked" one — every one of its
 * choices would widen, so it holds (`held: true`) rather than ask or silently widen.
 * @param {ReturnType<typeof switchAccess>} decision
 * @param {{ keepFull?: boolean }} [o]
 * @returns {{ go: boolean, id: string | null, permission: string | null, held: boolean }}
 */
export function autoAccess(decision, { keepFull = false } = {}) {
  if (decision.kind === 'carry' || decision.kind === 'plan')
    return { go: true, id: decision.id, permission: decision.permission, held: false };
  if (decision.kind === 'ask') {
    const same = keepFull ? decision.choices.find((c) => c.id === 'allow-full-access') : null;
    const lower = same ?? decision.choices.find((c) => c.id !== 'stay' && c.id !== 'allow-full-access');
    if (lower) return { go: true, id: lower.rowId, permission: lower.permission, held: false };
  }
  return { go: false, id: null, permission: null, held: true };
}

/**
 * The words a switch leaves where the user will find them later when it lowers Full access, or null when it did not. The row is
 * called what the composer's permission menu calls it. They tell what the switch did, not what the chat is on, so they stay true
 * once the user raises the chat again.
 * @param {string | null | undefined} from the chat's row before the switch @param {string | null | undefined} to the row it lands on
 */
export function loweredFullSay(from, to) {
  if (from !== 'full-access' || typeof to !== 'string' || to === 'full-access' || !Object.hasOwn(PERMISSION_LABEL, to)) return null;
  return `Full access lowered to ${PERMISSION_LABEL[/** @type {keyof typeof PERMISSION_LABEL} */ (to)]}`;
}

/** The mark every `accessHeldSay` message starts with: an automatic switch builds no other text this way. */
const HELD_MARK = "Couldn't move to ";

/** What an automatic switch says when it holds: `say` is the decision's own reason, without its "This chat is X now" tail. @param {string} label @param {string} say */
export const accessHeldSay = (label, say) => `${HELD_MARK}${label}: ${say}`;

/** Whether `error` is that held reason, as opposed to the agent's own failure (electron/session/fallbackMoves.cjs: never rests the target for it). @param {unknown} error */
export const isAccessHeld = (error) => typeof error === 'string' && error.startsWith(HELD_MARK);
