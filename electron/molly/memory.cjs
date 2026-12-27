// A bot's memory as the app keeps it honest: MEMORY.md is the bot's own file, so the last copy read is compared with it and any fact removed another way is put back and recorded; forgetting one is a tool call that keeps the line for Undo, and the history is in the store where the bot cannot rewrite it.

const { factOf, factsOf, forgetFact, missingFacts, putBackFact, factLine } = require('../../shared/molly/memory.mjs');
const { cleanLine } = require('../../shared/molly/items.mjs');
const { readMemory, writeMemory, readSoul, writeSoul } = require('./home.cjs');

/** The most a remembered fact may hold, like the other one-line texts. */
const FACT_MAX = 300;

/** @param {{ store: any, fsOps: any, folderOf: (bot: any) => string, now?: () => number }} o */
function createBotMemory({ store, fsOps, folderOf, now = Date.now }) {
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
    if (text !== previous) {
      // a fact the bot wrote with its file tool is recorded in History as remembered, like one it added with bot_memory_add
      if (previous !== null) {
        const had = new Set(previous.split('\n').map((l) => l.trim()));
        for (const line of text.split('\n')) {
          const fact = factOf(line);
          if (fact && !had.has(line.trim())) store.memory.add(bot.id, { action: 'remember', fact: line });
        }
      }
      store.memory.saveSnapshot(bot.id, text);
    }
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
    /**
     * Remembers one fact: the app writes the dated line (newest first), so the bot needs no approval to edit its file, and
     * records it in History. A fact already remembered is not written twice.
     */
    add(bot, fact) {
      const words = cleanLine(fact, FACT_MAX);
      if (!words) throw Object.assign(new Error('A memory fact needs words.'), { code: 'bad_fact' });
      const folder = folderOf(bot);
      const text = reconcile(bot);
      const same = factsOf(text).find((f) => f?.text.toLowerCase() === words.toLowerCase());
      if (same) return { added: false, fact: same.text };
      const line = factLine(words, now());
      const lines = text.split('\n');
      const first = lines.findIndex((l) => factOf(l));
      const out = (
        first < 0
          ? [...lines.filter((l, i) => !(i === lines.length - 1 && l === '')), line, '']
          : [...lines.slice(0, first), line, ...lines.slice(first)]
      ).join('\n');
      writeMemory(fsOps, folder, out);
      const entry = store.memory.add(bot.id, { action: 'remember', fact: line, lineIndex: first < 0 ? lines.length : first });
      store.memory.saveSnapshot(bot.id, out);
      return { added: true, fact: words, entry };
    },
    /**
     * Reads MEMORY.md and SOUL.md again after a turn: true when either differs from the last copy (the bot edited a file),
     * so the page is told to read again.
     */
    refresh(bot) {
      const beforeMemory = store.memory.snapshot(bot.id);
      const memoryNow = reconcile(bot);
      const key = `soul:copy:${bot.id}`;
      const soulNow = readSoul(fsOps, folderOf(bot)) ?? '';
      const soulChanged = (store.setting.get(key) ?? soulNow) !== soulNow;
      store.setting.set(key, soulNow);
      return memoryNow !== beforeMemory || soulChanged;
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
