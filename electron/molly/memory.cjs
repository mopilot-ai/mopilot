// A bot's memory as the app keeps it honest: MEMORY.md is the bot's own file, so the last copy read is compared with it and any fact removed another way is put back and recorded; forgetting one is a tool call that keeps the line for Undo, and the history is in the store where the bot cannot rewrite it.

const { factOf, factsOf, forgetFact, missingFacts, putBackFact } = require('../../shared/molly/memory.mjs');
const { readMemory, writeMemory, readSoul, writeSoul } = require('./home.cjs');

/** @param {{ store: any, fsOps: any, folderOf: (bot: any) => string }} o */
function createBotMemory({ store, fsOps, folderOf }) {
  /** MEMORY.md as it is now, after putting back facts the bot removed any other way. */
  function reconcile(bot) {
    const folder = folderOf(bot);
    const current = readMemory(fsOps, folder) ?? '';
    const previous = store.memory.snapshot(bot.id);
    let text = current;
    if (previous !== null) {
      const missing = missingFacts(previous, current);
      if (missing.length) {
        for (const line of missing) {
          text = putBackFact(text, line);
          store.memory.add(bot.id, { action: 'restore', fact: line });
        }
        writeMemory(fsOps, folder, text);
      }
    }
    if (text !== previous) store.memory.saveSnapshot(bot.id, text);
    return text;
  }

  return {
    /** The memory a turn loads: the file, reconciled with the last copy. */
    read(bot) {
      return reconcile(bot);
    },
    /** The facts as lines, for the window. */
    facts(bot) {
      return factsOf(reconcile(bot));
    },
    /** Removes the line holding `fact`; records it so Undo can put it back. Returns the history entry. */
    forget(bot, fact) {
      const folder = folderOf(bot);
      const text = reconcile(bot);
      const out = forgetFact(text, fact);
      if (!out.removed) throw Object.assign(new Error(`No memory line holds "${String(fact ?? '').trim()}".`), { code: 'not_found' });
      writeMemory(fsOps, folder, out.text);
      store.memory.saveSnapshot(bot.id, out.text);
      return store.memory.add(bot.id, { action: 'forget', fact: out.removed, lineIndex: out.index });
    },
    /** Puts back one forgotten line; only an entry still not undone can be undone, once. */
    undo(bot, id) {
      const entry = store.memory.get(bot.id, id);
      if (!entry || entry.action !== 'forget')
        throw Object.assign(new Error('That memory change cannot be undone.'), { code: 'not_found' });
      if (entry.undoneAt !== null) throw Object.assign(new Error('That memory change was already undone.'), { code: 'already' });
      const folder = folderOf(bot);
      const text = putBackFact(reconcile(bot), entry.fact, entry.lineIndex);
      writeMemory(fsOps, folder, text);
      store.memory.saveSnapshot(bot.id, text);
      return store.memory.undo(bot.id, id);
    },
    history(bot, limit = 50) {
      return store.memory.list(bot.id, limit);
    },
    readSoul(bot) {
      return readSoul(fsOps, folderOf(bot)) ?? '';
    },
    writeSoul(bot, text) {
      const clean = String(text ?? '').trim();
      if (!clean) throw new Error('A SOUL.md needs words.');
      writeSoul(fsOps, folderOf(bot), `${clean}\n`);
      return clean;
    },
    factOf,
  };
}

module.exports = { createBotMemory };
