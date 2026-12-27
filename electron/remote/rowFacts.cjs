// What a phone's list row says beside its chat's state (chats.recent, both additive): what a waiting chat asks, in its card's own words, and when its running turn began.
'use strict';
const { noteIgnored } = require('../ignored.cjs');
const { changesCards } = require('./sessionView.cjs');
const { plainQuestion } = require('../../shared/questionText.mjs');
const { prefixUnits } = require('../../shared/textPrefix.mjs');

/** A row has two lines at most, so a longer text is cut here. */
const ASK_MAX = 160;
/** The title every command card has: the command itself says more. */
const COMMAND = 'Run this command?';
/** The part of a command card's detail that says what a lasting permission would cover, not what runs now. */
const PREFIX = 'Permanent command prefix: ';

const firstLine = (/** @type {unknown} */ text) =>
  (typeof text === 'string' ? text : '')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith(PREFIX)) ?? '';

/** A card as one line: the command it would run, the question it asks, else what it is called; null for a card with no words. @param {any} card */
function askLine(card) {
  const command = card?.title === COMMAND ? firstLine(card.detail) : '';
  // a question is the agent's own words, whose Markdown marks a list row does not draw
  const question = firstLine(card?.questions?.[0]?.question);
  const text = command ? `Run ${command}?` : question ? plainQuestion(question) : firstLine(card?.title);
  if (!text) return null;
  return text.length > ASK_MAX ? `${prefixUnits(text, ASK_MAX - 1).trimEnd()}…` : text;
}

const pending = (/** @type {unknown} */ id) => String(id).startsWith('pending-');

class RowFacts {
  /** @param {{ cardsOf: (chatId: string) => Promise<any[]>, late: () => void }} o `late`: words came after the list that wanted them had gone */
  constructor(o) {
    this.o = o;
    /** @type {Map<string, { id: string, at: number }>} the turns this app began itself; the start of any other is not known */
    this.turns = new Map();
    /** @type {Map<string, { text: string | null }>} what each chat asks, until its cards change */
    this.asks = new Map();
    /** @type {Map<string, Promise<void>>} */
    this.reading = new Map();
  }

  /** A change to a chat's SessionState. @param {string} chatId @param {Record<string, any>} patch @param {number} now */
  note(chatId, patch, now) {
    if (changesCards(patch) || Object.hasOwn(patch, 'turn')) {
      this.asks.delete(chatId);
      this.reading.delete(chatId);
    }
    const over = patch.turn === 'idle' || patch.turn === 'crashed' || patch.activeTurn === null;
    if (over) return void this.turns.delete(chatId);
    const id = patch.activeTurn?.id;
    if (typeof id !== 'string') return;
    const held = this.turns.get(chatId);
    if (held?.id === id) return;
    if (pending(id)) return void this.turns.set(chatId, { id, at: now });
    // the harness names the turn that was waiting for its name; any other name is a turn this app did not see begin
    if (held && pending(held.id)) held.id = id;
    else this.turns.delete(chatId);
  }

  /** When the chat's running turn began (epoch ms), undefined when that is not known. @param {string} chatId */
  since(chatId) {
    return this.turns.get(chatId)?.at;
  }

  /** @param {string} chatId */
  #read(chatId) {
    const reading = Promise.resolve()
      .then(() => this.o.cardsOf(chatId))
      .then(
        (cards) => cards.map(askLine).find((line) => line !== null) ?? null,
        (error) => {
          noteIgnored('read what a waiting chat asks', error);
          return null;
        },
      )
      .then((text) => {
        // the cards changed while they were read: these words are of the card before
        if (this.reading.get(chatId) !== reading) return;
        this.reading.delete(chatId);
        this.asks.set(chatId, { text });
      });
    this.reading.set(chatId, reading);
    return reading;
  }

  /**
   * What each of the chats asks, held no longer than `ms`: words that come later are kept and told with `late`, so the next
   * list has them. @param {string[]} chatIds @param {number} ms @returns {Promise<Map<string, string>>}
   */
  async asksWithin(chatIds, ms) {
    const missing = chatIds.filter((id) => !this.asks.has(id));
    if (missing.length) {
      const all = Promise.all(missing.map((id) => this.reading.get(id) ?? this.#read(id))).then(() => true);
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timer;
      const inTime = await Promise.race([all, new Promise((resolve) => (timer = setTimeout(resolve, ms, false)))]);
      clearTimeout(timer);
      if (!inTime) void all.then(() => missing.some((id) => this.asks.get(id)?.text) && this.o.late());
    }
    /** @type {Map<string, string>} */
    const out = new Map();
    for (const id of chatIds) {
      const text = this.asks.get(id)?.text;
      if (text) out.set(id, text);
    }
    return out;
  }
}

module.exports = { RowFacts, askLine };
