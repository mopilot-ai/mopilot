// Which chats have something in a window's message box right now, as each window says: main's answer to "is anyone writing in this chat" for what must not interrupt a person (a compaction of an idle chat). The windows tell it at once, not after a draft is saved.

/**
 * A window that is open and has not said what its boxes hold counts as writing in every chat: it may be restoring a draft.
 * A window that went away takes its answer with it, and with no window open no one is writing.
 * @param {() => string[]} leases the pages open now (platform/speechWindows.cjs)
 */
function createComposerActivity(leases) {
  /** @type {Map<string, Set<string>>} window lease → the chats whose box is not empty */
  const answers = new Map();
  return {
    /** The window's full answer: every chat whose box has words, files, audio or a quote. @param {string} owner @param {unknown} chatIds */
    report(owner, chatIds) {
      if (!Array.isArray(chatIds)) throw new Error('Invalid composer activity');
      answers.set(owner, new Set(chatIds.filter((id) => typeof id === 'string')));
    },
    /** The window went away. @param {string} owner */
    close(owner) {
      answers.delete(owner);
    },
    /** @param {string} chatId */
    typing(chatId) {
      for (const owner of leases()) if (answers.get(owner)?.has(chatId) ?? true) return true;
      return false;
    },
  };
}

module.exports = { createComposerActivity };
