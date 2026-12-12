// A switch keeps the chat's permission: the target's row at the same level, else the nearest lower one (never a riskier one), and a lowered row is said.
// The row is held to the machine's ceiling when it has one (a Host's `permissionMax`).
// The level comes from the chat's live session (what its composer shows), else its saved choice; a basic harness's from the anchor of its current mode.
const { acpModeControl, isAgentMode, anchoredRows, rowOfMode, ROW_OF_ANCHOR } = require('../../shared/acpMode.mjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { appPermission } = require('../../shared/permissionMenu.mjs');
const { carryRow, loweredNote, cappedNote, SHORT } = require('../../shared/permissionCarry.mjs');
const { switchAccess, resolveAccess, autoAccess, accessHeldSay } = require('../../shared/switchAccess.mjs');
const { withinCeiling } = require('../../shared/host/policy.mjs');
const { segmentKey } = require('../platform/segmentOwner.cjs');
const { noteIgnored, messageOf } = require('../ignored.cjs');

/** @type {Set<string>} */
const LADDER = new Set(Object.values(ROW_OF_ANCHOR));
/** The mode id a basic harness names its plan mode by. */
const PLAN_ID = 'plan';
const onLadder = (/** @type {unknown} */ p) => (typeof p === 'string' && LADDER.has(p) ? p : null);
/** Every row of the ladder, as a first-tier target (Codex, Claude Code) has them all. */
const ALL_ROWS = [...LADDER].map((id) => ({ id, permission: id }));
/** The flag that keeps a switch from widening access (#6336 A1). */
const KEEPS_ACCESS = 'chat.switchKeepsAccess';

/**
 * The permission row the chat is on in its current segment `seg`, or null when it stands on none (an agent's own mode, plan).
 * @param {any} r the SwitchRunner
 * @param {string} chatId
 * @param {{ kind: string, nativeId: string }} seg
 */
function currentRow(r, chatId, seg) {
  const basic = parseKind(seg.kind)?.basic;
  const keeps = r.flag(KEEPS_ACCESS);
  if (!basic) {
    const live = appPermission(r.sessions?.get(chatId)?.permission);
    // a chat in Plan is in Plan: its saved row (what it returns to after the plan) is not what it may do now
    if (keeps && live === 'plan') return 'plan';
    const saved = appPermission(r.chats.record(chatId).meta?.config?.permission ?? r.prefs().permission);
    return onLadder(live) ?? (keeps && saved === 'plan' ? 'plan' : onLadder(saved));
  }
  const control = acpModeControl(r.acpHost?.chats.get(segmentKey(seg.kind, seg.nativeId))?.state);
  const q = r.acpQuirks.describe(basic);
  if (keeps && control?.current === PLAN_ID && isAgentMode(q?.agentModes, PLAN_ID)) return 'plan';
  if (!control?.current || isAgentMode(q?.agentModes, control.current)) return null;
  return onLadder(rowOfMode(q?.anchors, control.current));
}

/**
 * Put a basic harness's prepared session on the permission row `row` or the nearest lower one it has; a refusal is said and the session keeps its mode.
 * @param {any} r the SwitchRunner
 * @param {string} basic the target's harness id
 * @param {string} row the chat's permission row
 * @param {{ chat?: any }} prepared
 */
async function enterRow(r, basic, row, prepared) {
  const chat = prepared.chat;
  const control = acpModeControl(chat?.state);
  if (!control) return;
  const q = r.acpQuirks.describe(basic);
  const rows = control.options
    .filter((m) => !isAgentMode(q?.agentModes, m.id))
    .map((m) => ({ id: m.id, permission: rowOfMode(q?.anchors, m.id) }));
  const best = carryRow(row, rows);
  if (!best) return;
  if (best.lowered) r.toast('info', loweredNote(row, best.permission, q?.label ?? basic), null);
  const now = rows.find((m) => m.id === control.current);
  if (best.id === control.current || now?.permission === best.permission) return;
  try {
    if (control.via === 'mode') await r.acpHost.setMode(chat.key, best.id);
    else await r.acpHost.setConfigOption(chat.key, control.configId, best.id);
  } catch (error) {
    noteIgnored('carry the permission onto the basic session', error);
  }
}

/**
 * A basic target's modes that stand for a row, its own plan mode when it has one, and what it truly lands on when no
 * row applies (its current mode's real anchor, named even when that mode is excluded from `rows` as the agent's own).
 * @param {any} r the SwitchRunner
 * @param {string} basic the target's harness id
 * @param {ReturnType<typeof acpModeControl>} control
 */
function targetModes(r, basic, control) {
  const q = r.acpQuirks.describe(basic);
  const rows = anchoredRows(control?.options ?? [], q?.anchors, q?.agentModes);
  const planId = control?.options.some((m) => m.id === PLAN_ID) ? PLAN_ID : null;
  const landing = control?.current ? { permission: rowOfMode(q?.anchors, control.current) } : null;
  return { rows, planId, landing };
}

/**
 * Put a basic target's prepared session on the mode `id` (a decision's pick), unless it is there already. A failure
 * here is the switch's own: #6336 A1 means the chat never lands on a riskier mode than the decision named, so a mode
 * that didn't take fails the switch rather than leaving the chat on whatever it landed on.
 * @param {any} r the SwitchRunner
 * @param {{ chat?: any }} prepared
 * @param {string} id
 * @param {string} label the target's name, for the refusal
 * @returns {Promise<string | null>} why it failed, or null
 */
async function setModeId(r, prepared, id, label) {
  const chat = prepared.chat;
  const control = acpModeControl(chat?.state);
  if (!control || control.current === id) return null;
  try {
    if (control.via === 'mode') await r.acpHost.setMode(chat.key, id);
    else await r.acpHost.setConfigOption(chat.key, control.configId, id);
    return null;
  } catch (error) {
    noteIgnored('carry the access onto the basic session', error);
    return `Couldn't set ${label}'s access (${messageOf(error)}).`;
  }
}

/** The machine's ceiling now (a Host's `permissionMax`), read live: the owner may lower it at any moment of a switch. @param {any} r the SwitchRunner */
const ceilingOf = (r) => r.prefs().permissionMax;

/**
 * Why a basic harness's session cannot stand within the ceiling, or null when it does. A mode the agent has not anchored to a row, and a session with no mode control, are as risky as Full access.
 * @param {any} r the SwitchRunner
 * @param {string} basic the target's harness id
 * @param {{ chat?: any }} prepared
 */
function overCeiling(r, basic, prepared) {
  const max = ceilingOf(r);
  if (!max || withinCeiling('full-access', max)) return null;
  const current = acpModeControl(prepared.chat?.state)?.current;
  const q = r.acpQuirks.describe(basic);
  const landed = current && Object.hasOwn(q?.anchors ?? {}, current) ? rowOfMode(q?.anchors, current) : null;
  if (landed && withinCeiling(landed, max)) return null;
  return `${q?.label ?? basic} has no mode within this machine's limit (${SHORT[max]})`;
}

/**
 * What a switch of the chat from its current segment `seg` to `harness` carries, each held to the ceiling as it is read at that moment: `into(prepared)` puts a basic target's prepared session on the
 * chat's row (or the nearest lower one) and answers why it cannot stand within the ceiling, or null; `config()` is the saved permission a first-tier target's chat gets. Both are nothing for a chat on no row.
 * @param {any} r the SwitchRunner
 * @param {boolean} [auto] a switch with nobody to tap (limitContinue.cjs, fallbackMoves.cjs): resolves a decision itself
 *   (autoAccess, never the user's tap) and, finding no safe row, holds with a distinct "Couldn't move to…" refusal
 *   instead of asking — fallbackMoves.cjs reads that back (isAccessHeld) to skip the step without resting the target.
 */
function carried(r, chatId, seg, harness, tapped, auto = false) {
  const saved = currentRow(r, chatId, seg);
  const basic = parseKind(harness)?.basic;
  const keeps = r.flag(KEEPS_ACCESS);
  const labels = { label: r.label(harness), fromLabel: r.label(seg.kind) };
  // a Host's owner may have lowered the ceiling since the chat's row was set (a held switch settles with a later send)
  const rowNow = () => {
    const max = ceilingOf(r);
    if (!saved || saved === 'plan' || !max || withinCeiling(saved, max)) return saved;
    r.toast('info', cappedNote(saved, max), null);
    return max;
  };
  /** What a first-tier target does with the chat's access; it has every row and its own Plan. */
  const tierDecision = () => switchAccess({ from: rowNow(), rows: ALL_ROWS, planId: PLAN_ID, ...labels });
  /** @param {ReturnType<typeof switchAccess>} d */
  const resolve = (d) => (auto ? autoAccess(d) : resolveAccess(d, tapped));
  /** The refusal to switch, in words, or null when the switch may go on. @param {ReturnType<typeof switchAccess>} d */
  const refusal = (d) => {
    if (resolve(d).go || !('say' in d)) return null;
    if (!auto) return `${d.say} Staying on ${labels.fromLabel}.`;
    const body = d.say.startsWith(labels.label) ? `it${d.say.slice(labels.label.length)}` : d.say;
    return accessHeldSay(labels.label, body.replace(/\s*This chat is .*$/, ''));
  };
  return {
    /** Before anything starts: why a first-tier target may not take the chat's access, or null. */
    refuse: () => (keeps && !basic ? refusal(tierDecision()) : null),
    config: () => {
      if (basic) return {};
      if (!keeps) {
        const row = rowNow();
        return row ? { permission: row } : {};
      }
      const d = tierDecision();
      const res = resolve(d);
      if (d.kind === 'plan') {
        // Plan carries; what the chat returns to after the plan is never Full access that was not asked about
        const base = onLadder(appPermission(r.chats.record(chatId).meta?.config?.planBasePermission));
        return { permission: PLAN_ID, ...(base ? { planBasePermission: base === 'full-access' ? 'default' : base } : {}) };
      }
      return res.permission ? { permission: res.permission } : {};
    },
    into: async (/** @type {any} */ prepared, /** @type {unknown} */ origin) => {
      // an isolated (MoMo) chat's mode is pinned at session creation and never moves (electron/harness/acp/isolation.cjs
      // guardSetting): #6336 A1's own carrying never applies to it, same as a flag-off switch's enterRow below
      if (keeps && basic && !r.isolated(chatId)) {
        const { rows, planId, landing } = targetModes(r, basic, acpModeControl(prepared.chat?.state));
        const d = switchAccess({ from: rowNow(), rows, planId, landing, ...labels });
        const no = refusal(d);
        if (no) {
          r.toast('error', no, origin);
          return no;
        }
        const res = resolve(d);
        if ((d.kind === 'carry' || d.kind === 'plan') && d.note) r.toast('info', d.note, null);
        if (res.id) {
          const failed = await setModeId(r, prepared, res.id, labels.label);
          if (failed) {
            r.toast('error', failed, origin);
            return failed;
          }
        }
      } else {
        const row = basic && rowNow();
        if (row) await enterRow(r, /** @type {string} */ (basic), row, prepared);
      }
      const over = basic ? overCeiling(r, basic, prepared) : null;
      if (over) r.toast('error', over, origin);
      return over;
    },
  };
}

module.exports = { currentRow, enterRow, carried, overCeiling, targetModes };
