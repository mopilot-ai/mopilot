// The saved cards of MCP Apps, per chat, under <userData>/mcp-apps: an index of calls and their pages by content hash, private, capped, gone with the chat, and in memory only for a chat that is not kept.
const { fs } = require('../platform/ports/fs.cjs');
const path = require('node:path');
const crypto = require('node:crypto');
const { writePrivate, readJson } = require('../platform/fsutil.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { LIMITS } = require('../../shared/mcpApps.mjs');

const sha = (/** @type {string} */ text) => crypto.createHash('sha256').update(text).digest('hex');
const sizeOf = (/** @type {unknown} */ v) => Buffer.byteLength(JSON.stringify(v));

/** What a chat's cards take on disk: each card's record, and each page once however many cards share it. */
function held(/** @type {{ bytes: number, pageBytes: number, html: string | null }[]} */ cards) {
  const pages = new Map(cards.map((c) => [c.html, c.pageBytes]));
  return cards.reduce((sum, c) => sum + c.bytes, 0) + [...pages.values()].reduce((sum, bytes) => sum + bytes, 0);
}

/**
 * @typedef {{ turnId: string, callId: string, sig: string, server: string, tool: { name: string, description?: string, inputSchema?: unknown, annotations?: unknown },
 *   source: { kind: 'gateway' | 'claude' | 'codex', server: string, fingerprint: string }, uri: string, arguments: unknown,
 *   result: import('../../shared/mcpApps.mjs').AppResult, csp: string, border: boolean, html: string | null, bytes: number,
 *   pageBytes: number }} Card
 *   html: the page's hash; null when it could not be read (the card offers Try again)
 */

class CardStore {
  /**
   * @param {{ dir: string, isDeleted?: (chatId: string) => boolean, isEphemeral?: (chatId: string) => boolean, limits?: typeof LIMITS }} o
   */
  constructor({ dir, isDeleted = () => false, isEphemeral = () => false, limits = LIMITS }) {
    this.dir = dir;
    this.isDeleted = isDeleted;
    this.isEphemeral = isEphemeral;
    this.limits = limits;
    /** chats forgotten in this run: a capture that lands late writes nothing */
    this.gone = new Set();
    /** @type {Map<string, { cards: Card[], pages: Map<string, string> }>} chats that are not kept */
    this.memory = new Map();
  }

  #folder(/** @type {string} */ chatId) {
    return path.join(this.dir, sha(chatId).slice(0, 32));
  }

  /** @returns {Card[]} oldest first */
  list(/** @type {string} */ chatId) {
    const held = this.memory.get(chatId);
    if (held) return held.cards;
    const index = readJson(path.join(this.#folder(chatId), 'index.json'), null);
    return Array.isArray(index?.cards) ? index.cards : [];
  }

  find(/** @type {string} */ chatId, /** @type {string} */ turnId, /** @type {string} */ callId) {
    return this.list(chatId).find((c) => c.turnId === turnId && c.callId === callId) ?? null;
  }

  /** The saved page of a card, or null. */
  page(/** @type {string} */ chatId, /** @type {Card} */ card) {
    if (!card.html) return null;
    const held = this.memory.get(chatId);
    if (held) return held.pages.get(card.html) ?? null;
    try {
      return fs.readFileSync(path.join(this.#folder(chatId), `${card.html}.html`), 'utf8');
    } catch (error) {
      noteIgnored("read a saved card's page", error, ['ENOENT']);
      return null;
    }
  }

  /**
   * Keep one card (the same turn and call id replaces it). False when it is too large or its chat is gone.
   * @param {string} chatId @param {Omit<Card, 'html' | 'bytes' | 'pageBytes'>} card @param {string | null} html
   */
  put(chatId, card, html) {
    if (this.gone.has(chatId) || this.isDeleted(chatId)) return false;
    const size = sizeOf([card.arguments, card.result]);
    if (size > this.limits.result || (html !== null && Buffer.byteLength(html) > this.limits.html)) return false;
    const hash = html === null ? null : sha(html);
    const next = { ...card, html: hash, bytes: sizeOf(card), pageBytes: html === null ? 0 : Buffer.byteLength(html) };
    const cards = [...this.list(chatId).filter((c) => !(c.turnId === card.turnId && c.callId === card.callId)), next];
    while (cards.length > 1 && (cards.length > this.limits.cardsPerChat || held(cards) > this.limits.chatBytes)) cards.shift();
    const used = new Set(cards.map((c) => c.html));
    if (this.memory.has(chatId) || this.isEphemeral(chatId)) {
      const pages = this.memory.get(chatId)?.pages ?? new Map();
      if (hash !== null && html !== null) pages.set(hash, html);
      for (const key of pages.keys()) if (!used.has(key)) pages.delete(key);
      this.memory.set(chatId, { cards, pages });
      return true;
    }
    const folder = this.#folder(chatId);
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (hash !== null && html !== null) writePrivate(path.join(folder, `${hash}.html`), html);
    writePrivate(path.join(folder, 'index.json'), JSON.stringify({ v: 1, cards }));
    for (const name of fs.readdirSync(folder)) {
      if (name.endsWith('.html') && !used.has(name.slice(0, -5))) fs.rmSync(path.join(folder, name), { force: true });
    }
    return true;
  }

  /** The chat was deleted: its cards go, and none is written for it again. */
  forget(/** @type {string} */ chatId) {
    this.gone.add(chatId);
    this.memory.delete(chatId);
    fs.rmSync(this.#folder(chatId), { recursive: true, force: true });
  }
}

module.exports = { CardStore };
