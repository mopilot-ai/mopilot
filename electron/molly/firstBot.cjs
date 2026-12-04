// The first bot every person gets (Molly), made once on an open store, on the harness picked for a new bot or else the default harness for new chats.
const { savedHarnessKind } = require('../../shared/defaultHarness.mjs');

/** The first bot every person gets. */
const FIRST = Object.freeze({ name: 'Molly', purpose: 'Your coding work, delegated.' });

/**
 * Makes the first bot when the store holds none. The new-chat model goes with it only on the default harness: it names
 * that harness's model, which another harness doesn't have.
 * @param {{ bots: { list(): any[] } }} s an open store
 * @param {{ createBot: (input: object) => unknown, prefs: () => any, onError: (e: Error) => void }} o
 * @param {string} [harness] the harness picked for it; the default harness for new chats when none was
 * @returns {any[]} the bots
 */
function ensureFirstBot(s, { createBot, prefs, onError }, harness) {
  if (s.bots.list().length) return s.bots.list();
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

module.exports = { FIRST, ensureFirstBot };
