// MCP Apps in main: a successful tool call with a page is copied when it completes (the call, its answer and the page), and each window's card draws from that copy.
const { LIMITS, answerStrings, callSig, pageOf, stableJson, succeeded } = require('../../shared/mcpApps.mjs');
const { Calls } = require('./calls.cjs');
const { noteIgnored } = require('../ignored.cjs');

/** How long a gateway answer waits for its item. */
const CLAIM_MS = 5 * 60_000;
const QUEUE_MAX = 200;

/**
 * @typedef {{ chatId: string, key: string, epoch: number, tool: any, args: unknown, answer: unknown, body: string }} Answered
 */

class McpApps {
  /**
   * @param {{ store: InstanceType<typeof import('./store.cjs').CardStore>, pages: InstanceType<typeof import('./page.cjs').Pages>,
   *   sources: { gateway: any, claude: any, codex: any }, enabled: () => boolean, changed: (chatId: string) => void,
   *   chat: { ref: (chatId: string) => any, remote: (chatId: string) => boolean, subagent: (chatId: string, callId: string, thread?: string) => boolean,
   *     permission: (chatId: string) => string | null }, now?: () => number }} o
   */
  constructor({ store, pages, sources, enabled, changed, chat, now = Date.now }) {
    this.store = store;
    this.pages = pages;
    this.sources = sources;
    this.enabled = enabled;
    this.changed = changed;
    this.chat = chat;
    this.now = now;
    this.calls = new Calls({ connect: (chatId, card) => this.#connect(chatId, card), permission: chat.permission, now });
    /** @type {(Answered & { at: number })[]} gateway answers whose item has not completed yet, oldest first */
    this.queue = [];
    /** @type {Map<string, unknown>} Claude Code's structured content by tool_use id */
    this.structured = new Map();
  }

  /** The gateway answered a tool that has a page. */
  answered(/** @type {Answered} */ entry) {
    if (!this.enabled()) return;
    this.queue.push({ ...entry, at: this.now() });
    if (this.queue.length > QUEUE_MAX) this.queue.shift();
  }

  noteStructured(/** @type {string} */ callId, /** @type {unknown} */ value) {
    if (!this.enabled() || value === null || typeof value !== 'object') return;
    this.structured.set(callId, value);
    if (this.structured.size > QUEUE_MAX) this.structured.delete(/** @type {string} */ (this.structured.keys().next().value));
  }

  /** The chat's turn ended: an answer no item claimed is never claimed by a later call. */
  turnEnded(/** @type {string} */ chatId) {
    this.queue = this.queue.filter((e) => e.chatId !== chatId);
  }

  /** The queued gateway answer whose own text the item carries: equal arguments first, then the oldest. */
  #claim(/** @type {string} */ chatId, /** @type {any} */ item) {
    this.queue = this.queue.filter((e) => e.at > this.now() - CLAIM_MS);
    if (!this.queue.length) return null;
    const text = answerStrings(item);
    const fits = this.queue.filter((e) => e.chatId === chatId && text.includes(e.body));
    const args = stableJson(item.arguments ?? {});
    const entry = fits.find((e) => stableJson(e.args) === args) ?? fits[0];
    if (!entry) return null;
    this.queue = this.queue.filter((e) => e !== entry);
    return entry;
  }

  /**
   * One completed item: if it is a successful call of a tool with a page, its page is read now and the card saved.
   * Never throws: a transcript is the same with or without a card.
   */
  async observe(/** @type {string} */ chatId, /** @type {string} */ turnId, /** @type {any} */ item, /** @type {string=} */ thread) {
    try {
      if (!this.enabled() || typeof item?.id !== 'string' || !succeeded(item)) return;
      // claimed before anything is awaited, so two identical calls pair in the order they ran
      const claimed = this.#claim(chatId, item);
      if (!claimed && item.type !== 'mcpToolCall') return;
      if (this.chat.remote(chatId) || this.chat.subagent(chatId, item.id, thread)) return;
      const structured = this.structured.get(item.id);
      this.structured.delete(item.id);
      let found;
      if (claimed) found = this.sources.gateway.found(claimed);
      else {
        const ref = this.chat.ref(chatId);
        const source = ref?.kind === 'claude' ? this.sources.claude : ref?.kind === 'codex' ? this.sources.codex : null;
        found = source && (await source.found(item, ref, structured, chatId));
      }
      if (!found) return;
      const { read, ...rest } = found;
      /** @type {ReturnType<typeof pageOf>} */
      let page = null;
      try {
        page = pageOf(await read(), found.uri);
        // another kind of resource is no card at all
        if (!page) return;
      } catch (error) {
        noteIgnored("read an MCP app's page", error);
      }
      const card = {
        ...rest,
        turnId: String(turnId),
        callId: item.id,
        sig: callSig(item),
        csp: page?.csp ?? '',
        border: page?.border ?? true,
      };
      if (this.store.put(chatId, card, page?.html ?? null)) this.changed(chatId);
    } catch (error) {
      noteIgnored("save a tool call's card", error);
    }
  }

  #connect(/** @type {string} */ chatId, /** @type {any} */ card) {
    const { kind } = card.source;
    if (kind === 'gateway') return this.sources.gateway.reach(chatId, card);
    const ref = this.chat.ref(chatId);
    // the chat moved to another agent: the server this card knows is not the one that agent would reach
    return ref?.kind === kind ? this.sources[/** @type {'claude' | 'codex'} */ (kind)].reach(chatId, card, ref) : Promise.resolve(null);
  }

  /** The chat's cards, as the transcript needs them: which rows have one. */
  list(/** @type {string} */ chatId) {
    if (!this.enabled()) return [];
    return this.store.list(chatId).map((c) => ({ turnId: c.turnId, callId: c.callId, sig: c.sig, server: c.server }));
  }

  #card(/** @type {unknown} */ chatId, /** @type {unknown} */ turnId, /** @type {unknown} */ callId) {
    if (!this.enabled() || typeof chatId !== 'string' || typeof turnId !== 'string' || typeof callId !== 'string') return null;
    return this.store.find(chatId, turnId, callId);
  }

  /** A card comes into view: a fresh address for its saved page, and what the page is told. */
  async open(/** @type {string} */ chatId, /** @type {string} */ turnId, /** @type {string} */ callId, /** @type {number} */ owner) {
    const card = this.#card(chatId, turnId, callId);
    const html = card && this.store.page(chatId, card);
    if (!card || html === null) return { ok: false };
    let serverResources = false;
    try {
      serverResources = (await this.#connect(chatId, card))?.serverResources === true;
    } catch (error) {
      noteIgnored("look for an MCP app's server", error);
    }
    const url = this.pages.mount(html, card.csp, owner);
    return {
      ok: true,
      url,
      server: card.server,
      border: card.border,
      tool: card.tool,
      arguments: card.arguments,
      result: card.result,
      serverResources,
    };
  }

  close(/** @type {unknown} */ url) {
    this.pages.release(url);
  }

  /** "Try again" on a card whose page could not be read. */
  async retry(/** @type {string} */ chatId, /** @type {string} */ turnId, /** @type {string} */ callId) {
    const card = this.#card(chatId, turnId, callId);
    if (!card) return { ok: false };
    if (card.html !== null && this.store.page(chatId, card) !== null) return { ok: true };
    try {
      const server = await this.#connect(chatId, card);
      if (!server) return { ok: false, gone: true };
      const page = pageOf(await server.read(card.uri), card.uri);
      const { html: _html, bytes: _bytes, pageBytes: _pageBytes, ...rest } = card;
      if (!page || !this.store.put(chatId, { ...rest, csp: page.csp, border: page.border }, page.html)) return { ok: false };
      this.changed(chatId);
      return { ok: true };
    } catch (error) {
      noteIgnored("read an MCP app's page again", error);
      return { ok: false };
    }
  }

  read(/** @type {string} */ chatId, /** @type {string} */ turnId, /** @type {string} */ callId, /** @type {unknown} */ uri) {
    const card = this.#card(chatId, turnId, callId);
    return card ? this.calls.read(chatId, card, uri) : Promise.resolve({ ok: false, gone: true });
  }

  call(
    /** @type {string} */ chatId,
    /** @type {string} */ turnId,
    /** @type {string} */ callId,
    /** @type {unknown} */ name,
    /** @type {unknown} */ args,
    /** @type {number} */ owner,
  ) {
    const card = this.#card(chatId, turnId, callId);
    return card ? this.calls.call(chatId, card, name, args, owner) : Promise.resolve({ ok: false, gone: true });
  }

  answer(/** @type {unknown} */ id, /** @type {unknown} */ choice) {
    return this.calls.answer(id, choice);
  }

  withdraw(/** @type {unknown} */ id) {
    this.calls.withdraw(id);
  }

  releaseOwner(/** @type {number} */ owner) {
    this.calls.releaseOwner(owner);
  }

  /** The chat was deleted. */
  forget(/** @type {string} */ chatId) {
    this.turnEnded(chatId);
    this.store.forget(chatId);
  }
}

module.exports = { McpApps, CLAIM_MS, LIMITS };
