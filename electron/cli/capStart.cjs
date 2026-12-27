// Starts the chat a `chat new` asks for with its own access, decided in main before the chat's first message can run: never Full access, never above this computer's ceiling for a phone (electron/remote/permissionCap.cjs refuses a phone; a script's chat gets the highest allowed row instead). The user's own defaults are never touched.
const { parseKind } = require('../../shared/harnessKind.mjs');
const { PERMISSION_ORDER, PERMISSION_LABEL } = require('../../shared/permissionMenu.mjs');
const { effectivePermission } = require('../../shared/effectivePermission.mjs');
const { noteIgnored, messageOf } = require('../ignored.cjs');
const { CliError } = require('./policy.cjs');
const { parseParams } = require('../../shared/remote/schema.mjs');

/** The rows in order, as plain names (a ceiling read from elsewhere may be any string). */
const ORDER = /** @type {string[]} */ (PERMISSION_ORDER);
/** The highest row a script's chat may have, whatever the ceiling says: Full access is the user's own to give. */
const TOP = ORDER.indexOf('auto-review');

/** The highest row allowed under `ceiling` (an unknown ceiling allows the lowest). @param {string} ceiling */
const highest = (ceiling) => ORDER[Math.min(TOP, Math.max(0, ORDER.indexOf(ceiling)))];

/**
 * The row a chat started from here gets: the user's own default when it is allowed, else the highest allowed. An agent over
 * ACP gets the highest allowed row as its cap: its live session keeps a lower mode of its own and is set to the highest
 * known one below the cap, or the start is refused (electron/harness/acp/linkedSettings.cjs).
 * @param {{ harness: string, prefs: Record<string, any>, ceiling: string }} o
 * @returns {string}
 */
function accessRow({ harness, prefs, ceiling }) {
  const kind = parseKind(harness);
  if (!kind || kind.family === 'terminal') throw new CliError('bad_args', `${harness} is not a harness a chat can start on.`);
  const top = highest(ceiling);
  if (kind.family === 'acp') return top;
  const own = effectivePermission(null, prefs.permission);
  // Plan mode is not a row: it carries no more than the row it sits above
  if (own === 'plan') return own;
  const at = ORDER.indexOf(own);
  return at >= 0 && at <= ORDER.indexOf(top) ? own : top;
}

/**
 * The start `chat new` runs: the chat made with its own access (the remote service's own `start`, which takes no `cap` from a client),
 * and removed again when it can't be started with it, so no half-made chat is left in the sidebar.
 * @param {object} o
 * @param {() => { usable: (harness: string) => Promise<boolean>, start: (p: any) => Promise<any> } | null | undefined} o.ops the Chrome panel's operations
 * @param {() => Record<string, any>} o.prefs the user's saved preferences (read only)
 * @param {() => string} o.ceiling the computer's ceiling
 * @param {(chatId: string) => Promise<unknown>} o.remove deletes a chat
 * @returns {(params: Record<string, unknown>) => Promise<Record<string, unknown>>}
 */
function cappedStart({ ops, prefs, ceiling, remove }) {
  return async (sent) => {
    // read as the remote API reads a start (its lists default to none, a message must say something); the access a script names is not the chat's
    /** @type {Record<string, unknown>} */
    let params;
    try {
      const { permission: _named, ...rest } = /** @type {Record<string, unknown>} */ (parseParams('chat.start', sent));
      params = rest;
    } catch (error) {
      // it throws only for what was sent
      throw new CliError('bad_args', messageOf(error));
    }
    const harness = String(params.harness);
    const row = accessRow({ harness, prefs: prefs(), ceiling: ceiling() });
    const service = ops();
    if (!service) throw new CliError('starting', 'MoPilot is still starting. Try again in a moment.');
    if (!(await service.usable(harness))) throw new CliError('failed', "That harness can't start a chat now.");
    /** @type {string | null} */
    let chatId = null;
    let got = row;
    try {
      const result = await service.start({
        ...params,
        cap: { permission: row, created: (/** @type {string} */ id) => (chatId = id), got: (/** @type {string} */ r) => (got = r) },
      });
      const started = typeof result === 'string' ? { chatId: result } : result;
      return { ...started, access: PERMISSION_LABEL[/** @type {keyof typeof PERMISSION_LABEL} */ (got)] };
    } catch (error) {
      // the chat made for it is taken away again, and the start says why in the words of the refusal
      if (chatId) await Promise.resolve(remove(chatId)).catch((e) => noteIgnored('remove a chat the command line could not start', e));
      const refused = /** @type {{ code?: unknown }} */ (error)?.code === 'permission_unknown';
      throw new CliError(
        refused ? 'permission_unknown' : 'failed',
        refused ? `${harness} has no mode MoPilot can limit, so start this chat in the app.` : messageOf(error),
      );
    }
  };
}

module.exports = { cappedStart, accessRow, highest };
