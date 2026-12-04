// A switch keeps the chat's permission: the target's row at the same level, else the nearest lower one (never a riskier one), and a lowered row is said.
// The row is held to the machine's ceiling when it has one (a Host's `permissionMax`).
// The level comes from the chat's live session (what its composer shows), else its saved choice; a basic harness's from the anchor of its current mode.
const { acpModeControl, isAgentMode } = require('../../shared/acpMode.mjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { appPermission } = require('../../shared/permissionMenu.mjs');
const { carryRow, loweredNote, cappedNote, SHORT } = require('../../shared/permissionCarry.mjs');
const { withinCeiling } = require('../../shared/host/policy.mjs');
const { segmentKey } = require('../platform/segmentOwner.cjs');
const { noteIgnored } = require('../ignored.cjs');

/** The permission row each computer-use anchor stands for. */
const ROW_OF_ANCHOR = { readOnly: 'read-only', ask: 'default', auto: 'auto-review', full: 'full-access' };
const LADDER = new Set(Object.values(ROW_OF_ANCHOR));
const onLadder = (/** @type {unknown} */ p) => (typeof p === 'string' && LADDER.has(p) ? p : null);

/**
 * The permission row the chat is on in its current segment `seg`, or null when it stands on none (an agent's own mode, plan).
 * @param {any} r the SwitchRunner
 * @param {string} chatId
 * @param {{ kind: string, nativeId: string }} seg
 */
function currentRow(r, chatId, seg) {
  const basic = parseKind(seg.kind)?.basic;
  if (!basic) {
    const live = onLadder(appPermission(r.sessions?.get(chatId)?.permission));
    return live ?? onLadder(appPermission(r.chats.record(chatId).meta?.config?.permission ?? r.prefs().permission));
  }
  const control = acpModeControl(r.acpHost?.chats.get(segmentKey(seg.kind, seg.nativeId))?.state);
  const q = r.acpQuirks.describe(basic);
  if (!control?.current || isAgentMode(q?.agentModes, control.current)) return null;
  return onLadder(ROW_OF_ANCHOR[r.acpQuirks.anchorOf(q, control.current)]);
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
    .map((m) => ({ id: m.id, permission: ROW_OF_ANCHOR[r.acpQuirks.anchorOf(q, m.id)] }));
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
  const landed = current && Object.hasOwn(q?.anchors ?? {}, current) ? ROW_OF_ANCHOR[r.acpQuirks.anchorOf(q, current)] : null;
  if (landed && withinCeiling(landed, max)) return null;
  return `${q?.label ?? basic} has no mode within this machine's limit (${SHORT[max]})`;
}

/**
 * What a switch of the chat from its current segment `seg` to `harness` carries, each held to the ceiling as it is read at that moment: `into(prepared)` puts a basic target's prepared session on the
 * chat's row (or the nearest lower one) and answers why it cannot stand within the ceiling, or null; `config()` is the saved permission a first-tier target's chat gets. Both are nothing for a chat on no row.
 * @param {any} r the SwitchRunner
 */
function carried(r, chatId, seg, harness) {
  const saved = currentRow(r, chatId, seg);
  const basic = parseKind(harness)?.basic;
  // a Host's owner may have lowered the ceiling since the chat's row was set (a held switch settles with a later send)
  const rowNow = () => {
    const max = ceilingOf(r);
    if (!saved || !max || withinCeiling(saved, max)) return saved;
    r.toast('info', cappedNote(saved, max), null);
    return max;
  };
  return {
    config: () => {
      const row = basic ? null : rowNow();
      return row ? { permission: row } : {};
    },
    into: async (/** @type {any} */ prepared, /** @type {unknown} */ origin) => {
      const row = basic && rowNow();
      if (row) await enterRow(r, /** @type {string} */ (basic), row, prepared);
      const over = basic ? overCeiling(r, basic, prepared) : null;
      if (over) r.toast('error', over, origin);
      return over;
    },
  };
}

module.exports = { currentRow, enterRow, carried, overCeiling };
