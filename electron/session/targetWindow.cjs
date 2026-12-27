// The context window of the model a harness switch goes to, tokens, from what MoPilot already knows (design §05 budget): what main
// measured for the chat's earlier session on it, what any chat measured for that model, and a basic harness's own model list.
// null when nobody knows the model (the handoff then guesses by harness: shared/handoff.mjs targetWindow).
const { noteIgnored } = require('../ignored.cjs');

/** The most a basic harness's model list may take to answer: a switch does not wait for a server that is slow to start. */
const CATALOG_MS = 2500;

/**
 * @param {() => { service: { get: (owner: string) => any }, store?: { windowFor: (harness: string, model: string) => number | null } } | null} context
 * @returns {(chatId: string, harness: string, model: string | null, prev: { kind: string, nativeId: string } | null) => number | null}
 */
function windowFromContext(context) {
  return (chatId, harness, model, prev) => {
    const ctx = context();
    if (prev) {
      for (const native of [prev.nativeId, `${prev.kind}:${prev.nativeId}`]) {
        const snap = ctx?.service?.get(JSON.stringify([chatId, harness, native]));
        if (snap?.window > 0 && (!model || !snap.model || snap.model === model)) return snap.window;
      }
    }
    // a chat that never ran there: the window another chat measured for the same model
    return model ? (ctx?.store?.windowFor(harness, model) ?? null) : null;
  };
}

/**
 * The target's window by every source: the context service's, then (a basic harness whose server lists its models) that list.
 * @param {object} o
 * @param {ReturnType<typeof windowFromContext>} o.measured
 * @param {((harness: string) => Promise<{ id: string, context: number | null }[]> | null) | undefined} [o.catalog] the harness's model list, or null when it has none
 * @param {number} [o.timeoutMs]
 * @returns {(chatId: string, harness: string, model: string | null, prev: any) => Promise<number | null>}
 */
function targetWindowOf({ measured, catalog, timeoutMs = CATALOG_MS }) {
  return async (chatId, harness, model, prev) => {
    const known = measured(chatId, harness, model, prev);
    if (known || !model || !catalog) return known;
    try {
      const listing = catalog(harness);
      if (!listing) return null;
      let timer;
      const models = await Promise.race([
        listing,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(null), timeoutMs);
        }),
      ]).finally(() => clearTimeout(timer));
      const hit = Array.isArray(models) ? models.find((m) => m.id === model) : null;
      return hit?.context > 0 ? hit.context : null;
    } catch (error) {
      noteIgnored("read a basic harness's model list for a handoff", error);
      return null;
    }
  };
}

module.exports = { windowFromContext, targetWindowOf };
