// A linked ACP chat's first prompt inherits a known no-higher native permission mode; later user changes stay the chat's own.
const { latestAcpSessionRecords } = require('../../../shared/acpSessionRecords.mjs');
const { acpModeControl } = require('../../../shared/acpMode.mjs');

const RANK = { readOnly: 0, ask: 1, auto: 2, full: 3 };
const TIER = { plan: 'readOnly', 'read-only': 'readOnly', default: 'ask', 'auto-review': 'auto', 'full-access': 'full' };

const CANNOT = 'This harness cannot inherit the parent permission safely; choose another harness or change the child permission.';
/** The refusal: coded, so a caller that must not start such a chat (the command line's) can say so in its own words. */
const cannot = () => Object.assign(new Error(CANNOT), { code: 'permission_unknown' });

/**
 * Sets the highest known mode that is not above `permission` (a row) before the chat's first prompt.
 * @param {any} host @param {any} chat @param {string | undefined} permission @param {() => void} [current]
 * @returns {Promise<string | null>} the mode the session is in now (null when nothing was asked or the chat already has a prompt)
 */
async function applyLinkedPermission(host, chat, permission, current = () => undefined) {
  if (!permission) return null;
  const records = await host.items.readAsync(chat.key);
  host.assertChatCurrent(chat);
  current();
  // Recorded native choices own a chat after its first prompt; a parent's initial cap must not undo a user's later choice.
  if (latestAcpSessionRecords(records).some((r) => r.t === 'user')) return null;
  const control = acpModeControl(chat.state);
  if (!control) throw cannot();
  const anchors = host.quirksOf(chat.harness)?.anchors ?? {};
  const max = RANK[TIER[permission]];
  const candidates = control.options.filter((mode) => Object.hasOwn(anchors, mode.id) && RANK[anchors[mode.id]] <= max);
  candidates.sort((a, b) => RANK[anchors[b.id]] - RANK[anchors[a.id]]);
  const mode = candidates.find((m) => m.id === control.current) ?? candidates[0];
  if (!mode) throw cannot();
  if (mode.id === control.current) return mode.id;
  if (control.via === 'mode') await host.setMode(chat.key, mode.id);
  else await host.setConfigOption(chat.key, control.configId, mode.id);
  host.assertChatCurrent(chat);
  current();
  return mode.id;
}

module.exports = { applyLinkedPermission };
