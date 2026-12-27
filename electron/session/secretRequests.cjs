// The request_secret cards: one masked question per call, answered only by the window that types into it. A new message
// declines what waits, and a name the person declined isn't asked for again until the chat's next turn.
'use strict';

/**
 * @param {object} o
 * @param {{ find(chatId: string, name: string): any, save(chatId: string, name: string, value: string): any, use(id: string): any }} o.vault
 * @param {() => { ask(chatId: string, kind: string, params: object, o: { signal: AbortSignal | null }): Promise<any> & { id?: string }, answer(id: string, result: unknown): boolean } | undefined} o.broker
 * @param {(chatId: string) => string} o.harnessOf
 */
function createSecretRequests({ vault, broker, harnessOf }) {
  /** @type {Map<string, { chatId: string, name: string, given?: { name: string, path: string } }>} */
  const waiting = new Map();
  /** @type {Map<string, Set<string>>} */
  const declined = new Map();

  return {
    /** What the tool call gets: the saved name and file, or null when the person didn't give it. */
    async request(
      /** @type {string} */ chatId,
      /** @type {string} */ name,
      /** @type {string} */ reason,
      /** @type {AbortSignal | null} */ signal,
    ) {
      // one name in either case (platform/secretVault.cjs)
      const asked = name.toLowerCase();
      if (declined.get(chatId)?.has(asked)) return null;
      const cards = broker();
      if (!cards) return null;
      const saved = !!vault.find(chatId, name);
      const answer = cards.ask(chatId, 'secretRequest', { harness: harnessOf(chatId), name, reason, saved }, { signal });
      const id = /** @type {string} */ (answer.id);
      /** @type {{ chatId: string, name: string, given?: { name: string, path: string } }} */
      const entry = { chatId, name };
      waiting.set(id, entry);
      try {
        const result = await answer;
        if (entry.given) return entry.given;
        // an answer that carries no value (Decline, a new message, another window's generic reply) is a no
        if (result !== null) declined.set(chatId, (declined.get(chatId) ?? new Set()).add(asked));
        return null;
      } finally {
        waiting.delete(id);
      }
    },
    /** The card's Save (`value`), Use saved (no value) or Decline (null). Throws when the value can't be kept. */
    answer(/** @type {string} */ id, /** @type {{ value?: string } | null} */ reply) {
      const entry = waiting.get(id);
      if (!entry) return false;
      if (reply) {
        const value = reply.value;
        const old = vault.find(entry.chatId, entry.name);
        const given = value ? vault.save(entry.chatId, entry.name, value) : old && vault.use(old.id);
        if (!given) return false;
        entry.given = { name: given.name, path: given.path };
      }
      broker()?.answer(id, { decision: reply ? 'allow' : 'decline' });
      return true;
    },
    /** The person sent a new message instead of answering: the chat's cards are declined. */
    declinePending(/** @type {string} */ chatId) {
      for (const [id, entry] of waiting) if (entry.chatId === chatId) broker()?.answer(id, { decision: 'decline' });
    },
    /** A new turn began: what was declined may be asked again. */
    turnStarted: (/** @type {string} */ chatId) => void declined.delete(chatId),
  };
}

module.exports = { createSecretRequests };
