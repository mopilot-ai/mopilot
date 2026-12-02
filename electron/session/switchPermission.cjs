// A switch keeps the chat's permission: the target's row at the same level, else the nearest lower one (never a riskier one), and a lowered row is said.
// The level comes from the chat's live session (what its composer shows), else its saved choice; a basic harness's from the anchor of its current mode.
const { acpModeControl, isAgentMode } = require('../../shared/acpMode.mjs');
const { parseKind } = require('../../shared/harnessKind.mjs');
const { appPermission } = require('../../shared/permissionMenu.mjs');
const { carryRow, loweredNote } = require('../../shared/permissionCarry.mjs');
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

/**
 * What a switch of the chat from its current segment `seg` to `harness` carries: `into(prepared)` puts a basic target's prepared session on the
 * chat's row (or the nearest lower one), and `config` is the saved permission a first-tier target's chat gets; both are nothing for a chat on no row.
 * @param {any} r the SwitchRunner
 */
function carried(r, chatId, seg, harness) {
  const row = currentRow(r, chatId, seg);
  const basic = parseKind(harness)?.basic;
  return {
    config: row && !basic ? { permission: row } : {},
    into: async (/** @type {any} */ prepared) => row && basic && enterRow(r, basic, row, prepared),
  };
}

module.exports = { currentRow, enterRow, carried };
