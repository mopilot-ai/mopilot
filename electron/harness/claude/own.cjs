// A Claude chat's own pick (its model, effort and login) as main keeps it from the windows' pushes (harness/claude/adapter.cjs setOwn), moving the login before a turn when the pick is held back, and the subscription login an Auto chat runs on.
const { noteIgnored } = require('../../ignored.cjs');
const { autoModeOf, prefersSubscription } = require('../../../shared/autoRoute.mjs');

/** adapter -> chats whose latest turn came in Auto before the chat saved its mode (a new chat's first message carries it) */
const autoTurns = new WeakMap();

/** A turn starts: whether it came in Auto, for a chat whose saved mode has not arrived yet. */
function noteAutoTurn(adapter, chatId, opts) {
  if (!autoTurns.has(adapter)) autoTurns.set(adapter, new Set());
  if (autoModeOf({ autoRoute: opts?.autoMode })) autoTurns.get(adapter).add(chatId);
  else autoTurns.get(adapter).delete(chatId);
}

/** Whether the chat is in Auto: its saved mode (null once turned off), else the one its latest turn carried. */
function claudeInAuto(adapter, chatId) {
  const saved = adapter.savedSettings(chatId) ?? {};
  return 'autoRoute' in saved ? !!autoModeOf(saved) : !!autoTurns.get(adapter)?.has(chatId);
}

/**
 * The subscription login an Auto chat runs on in place of pay-per-use billing (Settings → General, on by default), or
 * null when it keeps the billing Claude Code is set to (adapter.policy: identity/contract/switch.cjs autoPlanLogin).
 * @param {any} adapter the ClaudeAdapter
 * @param {string} chatId
 * @returns {string | null}
 */
function claudePlanLogin(adapter, chatId) {
  // a chat whose model is picked by hand, or the preference off: nothing to read
  if (!prefersSubscription(adapter.prefs()) || !claudeInAuto(adapter, chatId)) return null;
  // the user's own provider (a key setting that is not paid per use) also chooses the models: Auto never leaves it
  if (adapter.api.keyMode?.() && !adapter.api.autoPlanPaid?.()) return null;
  return adapter.policy.autoPlanLogin({
    on: true,
    auto: true,
    keyPaid: !!adapter.api.autoPlanPaid?.(),
    pick: adapter.pickOf(chatId),
    view: adapter.api.accounts(),
    marks: adapter.marks,
    now: adapter.clock(),
  });
}

const str = (/** @type {unknown} */ v) => (typeof v === 'string' && v ? v : null);

/**
 * `own` over what the chat had: a field it names replaces (null clears), a field it leaves out stays. A window that hasn't
 * read the chat's model yet (a reload) sends only its login, so the chat keeps its model (#2304).
 * @param {{ model: string | null, effort: string | null, account: string | null } | undefined} was
 * @param {Record<string, unknown>} own
 */
function mergeOwn(was, own) {
  const pick = (/** @type {'model' | 'effort' | 'account'} */ k) => (k in own ? str(own[k]) : (was?.[k] ?? null));
  return { model: pick('model'), effort: pick('effort'), account: pick('account') };
}

/** A known model receipt or explicit clear can change auto-mode support on the chat's current live native process. */
function setClaudeOwn(adapter, chatId, own) {
  if (typeof chatId !== 'string' || !chatId) return false;
  const permission = adapter.settings(chatId, {}).permission;
  let changed;
  if (!own || typeof own !== 'object') changed = adapter.own.delete(chatId);
  else {
    adapter.own.set(chatId, mergeOwn(adapter.own.get(chatId), own));
    changed = true;
  }
  if (changed && permission !== adapter.settings(chatId, {}).permission)
    adapter.permissionChanged(chatId).catch((error) => noteIgnored('apply the chat model permission capability', error));
  return changed;
}

/**
 * Before a turn: when the login the chat runs on is held back (a limit seen, a lapse marked), the chat moves to the
 * login of its lane with the most left and keeps that pick, so the next turns stay there rather than following the
 * figures back and forth. With nowhere to go the turn runs on its pick and reports the limit itself (limited).
 * @param {any} adapter the ClaudeAdapter, with its switch policy (adapter.policy: identity/contract/switch.cjs, which a harness is not
 *   to import)
 * @param {string} chatId
 * @param {string} key the chat's native session
 */
function claudePreflight(adapter, chatId, key) {
  const { decideClaudeSwitch, claudeLoginFor } = adapter.policy;
  const now = adapter.clock();
  // an Auto chat on a subscription login runs on one that is signed in and not at its limit: nothing to move
  if (claudePlanLogin(adapter, chatId)) return;
  const view = adapter.api.accounts();
  const account = adapter.accountOf(chatId);
  if (claudeLoginFor(adapter.pickOf(chatId), view, adapter.marks, now) === account) return;
  const d = decideClaudeSwitch({
    account,
    reason: adapter.marks.get(account)?.expired ? 'expired' : 'limit',
    view,
    marks: adapter.marks.snapshot(),
    now,
    recent: adapter.recent.get(chatId) ?? [],
    ephemeral: !!adapter.sessions.get(key)?.ephemeral,
    keyMode: !!adapter.api.keyMode?.(),
  });
  adapter.recent.set(chatId, d.recent);
  if (d.action === 'switch') applyClaudeSwitch(adapter, chatId, key, account, d, now);
}

/**
 * The chat's pick becomes the login decideClaudeSwitch chose, and windows are told, with the note, where it went.
 * @param {any} adapter the ClaudeAdapter
 * @param {string} chatId
 * @param {string} key
 * @param {string} account the login the chat leaves
 * @param {{ to?: string, note?: string }} d a 'switch' decision
 * @param {number} now ms
 */
function applyClaudeSwitch(adapter, chatId, key, account, d, now) {
  const own = adapter.own.get(chatId);
  adapter.own.set(chatId, { model: own?.model ?? null, effort: own?.effort ?? null, account: /** @type {string} */ (d.to) });
  const note = {
    id: `account-${now}`,
    kind: 'account',
    text: /** @type {string} */ (d.note),
    turnId: adapter.lastTurn.get(chatId) ?? null,
    turn: 0,
    at: now,
  };
  try {
    adapter.moved(chatId, { account: d.to, note });
  } catch (error) {
    // a listener error must not stop the accountSwitched event below
    noteIgnored("record a Claude Code chat's new login", error);
  }
  adapter.emit({ kind: 'accountSwitched', key, chatId, from: account, to: d.to, note });
}

module.exports = { mergeOwn, setClaudeOwn, claudePreflight, applyClaudeSwitch, claudePlanLogin, claudeInAuto, noteAutoTurn };
