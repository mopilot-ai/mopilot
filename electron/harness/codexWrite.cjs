// A reply from a hidden, read-only Codex thread on the chat's own server (as its title helper), so text for the user is written by the chat's own account; null for a chat kept apart or when it does not answer.
const { noteIgnored } = require('../ignored.cjs');
const { within } = require('./autoTitle.cjs');

const GIT_TEXT = 'You write git commit messages and pull request text. Reply with the text only.';

/**
 * The cheapest model the account lists, by list price; without a price, one whose name says it is small. Null (the
 * default model) when there is none or the list cannot be read.
 * @param {any} codex @returns {Promise<string | null>}
 */
async function smallModel(codex) {
  try {
    const ids = ((await codex.info()).models ?? []).map((/** @type {any} */ m) => m.model);
    const { priceFor } = await import('../../shared/host/prices.mjs');
    const { modelLadder, sizeClass } = await import('../../shared/autoRoute.mjs');
    const priced = ids.flatMap((/** @type {string} */ id) => {
      const price = priceFor(id);
      return price ? [{ id, cost: price.input + price.output }] : [];
    });
    if (priced.length) return priced.sort((/** @type {any} */ a, /** @type {any} */ b) => a.cost - b.cost)[0].id;
    const [low] = modelLadder(ids);
    return low && sizeClass(low) < 2 ? low : null;
  } catch (error) {
    noteIgnored('pick a small Codex model', error);
    return null;
  }
}

/**
 * @param {any} codex the CodexAdapter
 * @param {string} threadId @param {string} prompt @param {number} ms
 * @param {string} [instructions] what the hidden thread is told it writes
 * @param {boolean} [small] run on the account's cheapest model rather than the user's default
 * @returns {Promise<string | null>}
 */
async function codexWrite(codex, threadId, prompt, ms, instructions = GIT_TEXT, small = false) {
  if (codex.isolation.applies({ threadId })) return null;
  let helper = null;
  let done = false;
  const release = (/** @type {string} */ id) =>
    codex
      .request('thread/unsubscribe', { threadId: id })
      .catch((/** @type {unknown} */ e) => noteIgnored('release the writing helper thread', e));
  try {
    const reply = await within(
      (async () => {
        const model = small ? await smallModel(codex) : null;
        const pick = model ? { model } : {};
        const r = await codex.request(
          'thread/start',
          {
            cwd: codex.meta.get(threadId)?.cwd,
            ephemeral: true,
            approvalPolicy: 'never',
            sandbox: 'read-only',
            developerInstructions: instructions,
            ...pick,
          },
          { helper: true },
        );
        if (done) return void release(r.thread.id);
        helper = r.thread.id;
        return codex.helperTurn(helper, { input: [{ type: 'text', text: prompt, text_elements: [] }], effort: 'low', ...pick }, ms);
      })(),
      ms,
    );
    return typeof reply === 'string' ? reply : null;
  } finally {
    done = true;
    if (helper) release(helper);
  }
}

module.exports = { codexWrite };
