// The one rule for the harness a new chat starts on, wherever it starts (this Mac, a machine, the phone): what it asks for, what runs when that can't, and what is said about it. Each place only says what can run there.

import { parseKind } from './harnessKind.mjs';

/** The first-tier harnesses, by id; Codex first, the one a basic harness falls back to first. */
const FIRST_TIER = ['codex', 'claude'];
const isFirstTier = (/** @type {unknown} */ k) => FIRST_TIER.includes(/** @type {string} */ (k));

/** The basic harness id a kind names ('opencode' for 'acp:opencode'), or null for Codex and Claude Code. @param {string} kind */
export const basicIdOf = (kind) => parseKind(kind)?.basic ?? null;

/** The agent id a machine names a kind by: 'claude' and 'codex' as they are, 'acp:kimi' as 'kimi'. @param {string} kind */
export const agentIdOf = (kind) => basicIdOf(kind) ?? kind;

/** The kind a machine's agent id names: 'claude' and 'codex' as they are, 'kimi' as 'acp:kimi'. @param {string} id */
export const kindOfAgent = (id) => (isFirstTier(id) || basicIdOf(id) ? id : `acp:${id}`);

/**
 * What a new chat asks for: a harness picked for this draft, else the last used one while new chats follow it, else the saved default.
 * @param {{ pick?: string | null, last?: string | null, followLast: boolean, saved: string }} o
 */
export const wantedKind = (o) => o.pick || (o.followLast && o.last) || o.saved;

/**
 * Where new chats start, as the prefs say: the saved default, the last used harness, and whether new chats follow it (an older prefs file has no mode: it follows).
 * @param {any} prefs
 * @param {string} saved the saved default, already read (shared/defaultHarness.mjs savedHarnessKind)
 */
export function startPrefsOf(prefs, saved) {
  const p = prefs && typeof prefs === 'object' ? prefs : {};
  const last = typeof p.lastHarness === 'string' ? p.lastHarness : null;
  const picks = p.hostPicks && typeof p.hostPicks === 'object' ? p.hostPicks : {};
  /** @type {Record<string, string>} */
  const machines = {};
  for (const [id, pick] of Object.entries(picks)) if (typeof pick?.agent === 'string') machines[id] = pick.agent;
  return { saved, last, followLast: p.newChatStart !== 'default', machines };
}

/**
 * The saved first-tier harness while it can run, else the other one when it can (or is still being looked for while the saved one isn't).
 * @param {'codex' | 'claude'} want @param {import('./harnessStart.d.mts').StartInput} input
 */
function firstTierFor(want, { usable, pending }) {
  const other = /** @type {'codex' | 'claude'} */ (FIRST_TIER.find((h) => h !== want));
  if (usable[want]) return want;
  return usable[other] || (pending[other] && !pending[want]) ? other : want;
}

/** What the rule picks for `input.saved` alone: the asked-for harness while it can run, else its stand-in. @param {import('./harnessStart.d.mts').StartInput} input */
function resolveOne(input) {
  const { saved, usable, basics } = input;
  const admitted = basics.filter((b) => b.state === 'admitted');
  const anyFirstTier = usable.codex || usable.claude;
  const basicId = basicIdOf(saved);
  const firstTier = firstTierFor(/** @type {'codex' | 'claude'} */ (basicId ? FIRST_TIER[0] : saved), input);
  // nothing first-tier can run: the first admitted basic harness can
  const lastResort = !anyFirstTier && admitted[0] ? `acp:${admitted[0].id}` : firstTier;
  if (basicId) {
    const own = basics.find((b) => b.id === basicId);
    if (own?.state === 'admitted') return { saved, kind: saved, firstTier, fallback: null };
    // one still being checked may yet come up: kept while nothing else can run, as a first-tier one being looked for is
    if (own?.state === 'checking' && !anyFirstTier && !admitted.length) return { saved, kind: saved, firstTier, fallback: null };
    const kind = anyFirstTier ? firstTier : lastResort;
    return { saved, kind, firstTier, fallback: own ? /** @type {any} */ (own.state) : 'missing' };
  }
  // one still being looked for (Claude Code detecting, Codex connecting) may yet come up: it is being checked
  const fallback = input.pending[/** @type {'codex' | 'claude'} */ (saved)]
    ? 'checking'
    : (input.why?.[/** @type {'codex' | 'claude'} */ (saved)] ?? 'unusable');
  return { saved, kind: lastResort, firstTier, fallback: lastResort === saved ? null : fallback };
}

/**
 * What the next new chat starts on. A basic harness runs while it is admitted; one that isn't falls back to Codex or Claude Code, with the reason it fell back.
 * With neither of those usable, the first admitted basic harness runs instead. `orElse` is the saved default when `input.saved`
 * came from memory (the last used): a remembered one that can't run gives way to it first, while it can run, saying why.
 * @param {import('./harnessStart.d.mts').StartInput} input
 * @param {string | null} [orElse]
 * @returns {import('./harnessStart.d.mts').StartResult}
 */
export function resolveStart(input, orElse = null) {
  const d = resolveOne(input);
  const why = startBlocked(input, d);
  if (!orElse || orElse === input.saved || (d.kind === input.saved && !why)) return d;
  const own = resolveOne({ ...input, saved: orElse });
  if (own.kind !== orElse || startBlocked({ ...input, saved: orElse }, own)) return d;
  return { saved: input.saved, kind: orElse, firstTier: own.firstTier, fallback: d.fallback ?? why };
}

/**
 * Why nothing can start the chat, or null when what resolveStart picked can run, or may: it is being looked for, or the
 * place is still settling what it has (`input.settling`: Codex not started yet, the basic harnesses not listed yet).
 * The reason is the asked-for harness's own.
 * @param {import('./harnessStart.d.mts').StartInput} input @param {import('./harnessStart.d.mts').StartResult} d
 * @returns {import('./harnessStart.d.mts').StartFallback | null}
 */
export function startBlocked(input, d) {
  if (input.settling) return null;
  const basic = basicIdOf(d.kind);
  const kindState = basic ? input.basics.find((b) => b.id === basic)?.state : null;
  if (basic ? kindState === 'admitted' || kindState === 'checking' : input.usable[d.kind] || input.pending[d.kind]) return null;
  const savedBasic = basicIdOf(d.saved);
  if (savedBasic) return /** @type {any} */ (input.basics.find((b) => b.id === savedBasic)?.state) ?? 'missing';
  return input.why?.[/** @type {'codex' | 'claude'} */ (d.saved)] ?? 'unusable';
}

/**
 * What a place with per-harness rows can run, in resolveStart's terms: a machine's agents (ready, signin, missing, or signin while it is checked) and the phone's list of what this Mac can run.
 * A first-tier harness the rows do not list is missing; a basic one is listed in the rows' order.
 * @param {{ kind: string, state: 'ready' | 'signin' | 'missing' | 'checking' }[]} rows
 * @returns {Omit<import('./harnessStart.d.mts').StartInput, 'saved'>}
 */
export function rowsStartInput(rows) {
  const row = (/** @type {string} */ k) => rows.find((r) => r.kind === k);
  /** @type {any} */
  const usable = {};
  /** @type {any} */
  const pending = {};
  /** @type {any} */
  const why = {};
  for (const k of FIRST_TIER) {
    const r = row(k);
    usable[k] = r?.state === 'ready';
    pending[k] = r?.state === 'checking';
    if (!usable[k]) why[k] = r?.state === 'signin' ? 'signin' : r?.state === 'checking' ? 'checking' : 'missing';
  }
  const basics = rows
    .filter((r) => !isFirstTier(r.kind))
    .map((r) => ({ id: agentIdOf(r.kind), state: r.state === 'ready' ? 'admitted' : r.state }));
  return { usable, pending, why, basics };
}

/** @type {Record<import('./harnessStart.d.mts').StartFallback, string>} */
const FALLBACK_TEXT = {
  missing: 'isn’t installed',
  // true whether it never signed in or its sign-in lapsed (#2034: a new install read "Codex is signed out")
  signin: 'isn’t signed in',
  checking: 'is being checked',
  unsupported: 'can’t run in MoPilot',
  off: 'is turned off',
  unusable: 'can’t run right now',
};

/**
 * What the new-chat page says about where the chat starts, or null when it starts on what it asked for: the stand-in
 * ("opencode isn’t signed in; new chats start in Codex"), or that nothing can run ("Codex isn’t signed in on mini; no agent is ready there").
 * `place` names a machine (null: this Mac), said after the reason.
 * @param {Pick<import('./harnessStart.d.mts').StartResult, 'saved' | 'kind' | 'fallback'>} d
 * @param {(kind: string) => string} label
 * @param {{ blocked?: import('./harnessStart.d.mts').StartFallback | null, place?: string | null }} [o]
 */
export function startNote(d, label, o = {}) {
  const on = o.place ? ` on ${o.place}` : '';
  if (o.blocked) return `${label(d.saved)} ${FALLBACK_TEXT[o.blocked]}${on}; no agent is ready ${o.place ? 'there' : 'on this Mac'}`;
  if (!d.fallback) return null;
  return `${label(d.saved)} ${FALLBACK_TEXT[d.fallback]}${on}; new chats start in ${label(d.kind)}`;
}

/** An agent as New chat lists it: this Mac's by kind ('codex', 'acp:kimi'), a machine's by its agent id ('codex', 'kimi'), with the machine's state when it said one. */
/** @typedef {{ id: string, unavailable?: boolean, state?: 'ready' | 'signin' | 'missing', checking?: boolean }} Listed */

/** What the computer can run, as the rule reads it: this Mac lists only what can run; a machine says each agent's state.
 * @returns {{ kind: string, state: 'ready' | 'signin' | 'missing' | 'checking' }}
 */
const rowOf = (/** @type {Listed} */ h) => ({
  kind: kindOfAgent(h.id),
  state: h.checking && h.state === 'signin' ? 'checking' : (h.state ?? (h.unavailable ? 'missing' : 'ready')),
});

/**
 * The agent id New chat starts on, or '' when nothing on the computer can run. `start` is where the Mac's prefs start a
 * new chat (null from an older Mac: its first ready agent is the default, as before); `pick` is the agent picked on the
 * screen (a kind), `remembered` the agent the last chat started on this computer from the phone used.
 * @param {{ listed: readonly Listed[], remote: boolean, host: string, pick: string | null, remembered: string | null, start: import('./harnessStart.d.mts').StartPrefs | null }} o
 */
export function startHarnessFromList(o) {
  const rows = o.listed.map(rowOf);
  const saved = o.start?.saved ?? rows.find((r) => r.state === 'ready')?.kind ?? rows[0]?.kind;
  if (!saved) return '';
  // the phone's own memory of this computer first, then the Mac's: its last agent on that machine, or its last used here
  const macLast = (o.remote && o.start?.machines[o.host]) || o.start?.last;
  const last = o.remembered ?? macLast ?? null;
  const want = wantedKind({ pick: o.pick, last: last && kindOfAgent(last), followLast: o.start?.followLast ?? true, saved });
  const input = { saved: want, ...rowsStartInput(rows) };
  // with no pick of its own, a remembered agent that can't run gives way to the saved default first, as in the app
  const d = resolveStart(input, o.pick ? null : saved);
  if (startBlocked(input, d)) return '';
  return o.remote ? agentIdOf(d.kind) : d.kind;
}
