// Read one predicted user prompt for a completed Codex turn: Codex's own prediction where it has one, else a thread sample.
const { clock } = require('../platform/ports/clock.cjs');
const { noteIgnored } = require('../ignored.cjs');

const PREDICT =
  'Predict the next message the user is likely to type in this conversation. Output only a short, editable prompt in the user’s language and voice. Return an empty response if there is no clear follow-up. Do not answer the user or use tools.';
/** How long a prediction may take, from the request to its answer or its `thread/prediction/updated`. */
const WAIT_MS = 8000;
/** The answer a Codex gives for a method it doesn't know (-32600 "unknown variant") or hasn't built yet (-32601). */
const unknownMethod = (error) => error?.code === -32601 || (error?.code === -32600 && /unknown variant/.test(String(error.message)));
const UNSUPPORTED = Symbol('unsupported');
/** The results that end a prediction; any other update leaves it waiting. */
const FINAL = new Set(['completed', 'failed']);

/**
 * Codex's native predictions (`thread/prediction/request`) in flight on one app-server, each waiting for the
 * `thread/prediction/updated` of its thread and turn. A Codex without the method is asked once per process.
 */
class CodexPredictions {
  constructor() {
    /** @type {Map<string, (result: unknown) => void>} */
    this.waiting = new Map();
    /** this process answered that it has no native prediction: thread/sample is used until it exits */
    this.unsupported = false;
  }

  /** @returns {{ result: Promise<unknown>, cancel: () => void }} the notification's result, or null on timeout, exit or cancel */
  wait(threadId, turnId) {
    const key = `${threadId}\u0000${turnId}`;
    // an earlier wait for the same turn yields to this one
    this.waiting.get(key)?.(null);
    /** @type {(value: unknown) => void} */
    let resolve;
    const result = new Promise((r) => (resolve = r));
    /** @param {unknown} value */
    const done = (value) => {
      clock.clearTimeout(timer);
      if (this.waiting.get(key) === done) this.waiting.delete(key);
      resolve(value);
    };
    this.waiting.set(key, done);
    const timer = clock.setTimeout(() => done(null), WAIT_MS);
    return { result, cancel: () => done(null) };
  }

  /** A `thread/prediction/updated` notification: its final result settles the wait for its thread and turn, if any. */
  updated(params) {
    if (!FINAL.has(params?.result?.type)) return;
    this.waiting.get(`${params.threadId}\u0000${params.sourceTurnId}`)?.(params.result);
  }

  /** The app-server exited: no prediction is coming, and its replacement may have the method. */
  clear() {
    for (const done of [...this.waiting.values()]) done(null);
    this.unsupported = false;
  }
}

/** @param {InstanceType<typeof import('./codex.cjs').CodexAdapter>} codex @returns {Promise<string | null | typeof UNSUPPORTED>} */
async function predict(codex, threadId, turnId) {
  const predictions = codex.predictions;
  const pending = predictions.wait(threadId, turnId);
  try {
    await codex.request('thread/prediction/request', { threadId, sourceTurnId: turnId }, { timeoutMs: WAIT_MS, background: true });
  } catch (error) {
    pending.cancel();
    if (unknownMethod(error)) {
      predictions.unsupported = true;
      return UNSUPPORTED;
    }
    noteIgnored('request a Codex composer prediction', error);
    return null;
  }
  const result = /** @type {any} */ (await pending.result);
  return result?.type === 'completed' && typeof result.text === 'string' ? result.text : null;
}

/** @param {InstanceType<typeof import('./codex.cjs').CodexAdapter>} codex */
async function samplePromptSuggestion(codex, threadId, turnId) {
  if (!codex?.request || codex.isolation?.applies({ threadId })) return null;
  // a Codex known to have no prediction of its own is sampled at once
  if (codex.predictions && !codex.predictions.unsupported) {
    const native = await predict(codex, threadId, turnId);
    if (native !== UNSUPPORTED) return native;
  }
  try {
    const result = await codex.request(
      'thread/sample',
      { threadId, expectedTurnId: turnId, prompt: PREDICT, disableMcp: true },
      { timeoutMs: WAIT_MS, background: true },
    );
    return result?.sourceTurnId === turnId && typeof result.text === 'string' ? result.text : null;
  } catch (error) {
    noteIgnored('read a Codex composer prediction', error);
    return null;
  }
}

module.exports = { CodexPredictions, samplePromptSuggestion };
