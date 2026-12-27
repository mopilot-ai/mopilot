// The first bot every person gets (Molly), made once on an open store, on the harness picked for a new bot or else the default harness for new chats.
const { savedHarnessKind } = require('../../shared/defaultHarness.mjs');

/** The first bot every person gets. */
const FIRST = Object.freeze({ name: 'Molly', purpose: 'Your coding work, delegated.' });

/** The store setting that says a person has had a bot: set once, never cleared, so deleting the last bot never makes another. */
const FIRST_MADE = 'first:made';

/** Whether the first bot is still to be made: none exists and none was ever made. @param {any} s an open store */
const firstIsDue = (s) => !s.setting.get(FIRST_MADE) && s.bots.list().length === 0;

/**
 * Makes the first bot when the store holds none and none was ever made. The new-chat model goes with it only on the default harness: it names
 * that harness's model, which another harness doesn't have.
 * @param {{ bots: { list(): any[] }, setting: { get(key: string): string | null, set(key: string, value: string): void } }} s an open store
 * @param {{ createBot: (input: object) => unknown, prefs: () => any, onError: (e: Error) => void }} o
 * @param {string} [harness] the harness picked for it; the default harness for new chats when none was
 * @returns {any[]} the bots
 */
function ensureFirstBot(s, { createBot, prefs, onError }, harness) {
  if (!firstIsDue(s)) {
    // a store that already has bots counts as made
    if (s.bots.list().length && !s.setting.get(FIRST_MADE)) s.setting.set(FIRST_MADE, '1');
    return s.bots.list();
  }
  try {
    const fallback = savedHarnessKind(prefs());
    const on = harness || fallback;
    createBot({
      ...FIRST,
      harness: on,
      model: on === fallback ? (prefs()?.model ?? null) : null,
      permission: prefs()?.permission || 'default',
    });
  } catch (e) {
    // a named bot that cannot be made leaves an empty list; the page offers another try
    onError(/** @type {Error} */ (e));
  }
  return s.bots.list();
}

module.exports = { FIRST, FIRST_MADE, firstIsDue, ensureFirstBot };
