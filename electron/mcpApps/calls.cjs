// What a card may do on its server: which calls run, which ask the person in the card's own bar, and which never run. Main decides from the saved card; the page names only a tool and its arguments.
const crypto = require('node:crypto');
const { LIMITS, stableJson } = require('../../shared/mcpApps.mjs');
const { Gone } = require('./sources.cjs');
const { prefixUnits } = require('../../shared/textPrefix.mjs');
const { noteIgnored } = require('../ignored.cjs');

const PER_MINUTE = 30;

/**
 * One call's verdict, in this order: a deny rule, a plan or read-only chat, an ask rule, then an allow rule, Full access
 * or an earlier "Allow for this card". Everything else asks.
 * @param {{ deny: boolean, ask: boolean, allow: boolean, limited: boolean, readOnly: boolean, fullAccess: boolean, granted: boolean }} c
 *   limited: the chat plans or is read-only
 * @returns {'blocked' | 'limited' | 'ask-each' | 'run' | 'ask'}
 */
function verdict({ deny, ask, allow, limited, readOnly, fullAccess, granted }) {
  if (deny) return 'blocked';
  if (limited && !readOnly) return 'limited';
  if (ask) return 'ask-each';
  return allow || fullAccess || granted ? 'run' : 'ask';
}

const REFUSED = {
  blocked: 'A rule blocks this tool',
  limited: 'This chat is read-only, so a card can’t run this tool',
  denied: 'The user did not allow this',
};

/** The whole of what an answer runs, one argument a line: the page picks their order, so none may be cut off. */
const shownArguments = (/** @type {object} */ input) =>
  `{${Object.entries(JSON.parse(JSON.stringify(input)))
    .map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`)
    .join(',\n')}}`;
const gone = () => ({ ok: false, gone: true });
const no = (/** @type {string} */ error) => ({ ok: false, error });

class Calls {
  /**
   * @param {{ connect: (chatId: string, card: any) => Promise<any>,
   *   permission: (chatId: string) => string | null, now?: () => number }} o
   *   permission: the chat's mode: 'plan', 'read-only', 'full-access', ... or null when it can't be read
   */
  constructor({ connect, permission, now = Date.now }) {
    this.connect = connect;
    this.permission = permission;
    this.now = now;
    /** @type {Set<string>} card and tool: allowed for this card, for this run of the app */
    this.granted = new Set();
    /** @type {Set<string>} card and tool: the person said no, for this run of the app */
    this.denied = new Set();
    /** @type {Set<string>} cards with a call running or waiting for an answer */
    this.busy = new Set();
    /** @type {Map<string, number[]>} each card's calls in the last minute */
    this.recent = new Map();
    /** @type {Map<string, { key: string, owner: number, chatId: string, card: any, name: string, args: any, each: boolean }>} */
    this.asking = new Map();
    /** @type {Map<number, number>} how often each window has closed or loaded again */
    this.reloads = new Map();
  }

  #key(/** @type {string} */ chatId, /** @type {any} */ card) {
    return `${chatId}\n${card.turnId}\n${card.callId}`;
  }

  #spend(/** @type {string} */ key) {
    const from = this.now() - 60_000;
    const kept = (this.recent.get(key) ?? []).filter((t) => t > from);
    if (kept.length >= PER_MINUTE) return false;
    this.recent.set(key, [...kept, this.now()]);
    return true;
  }

  /** The server and the tool as they are now, and what the rules say. */
  async #judge(/** @type {string} */ chatId, /** @type {any} */ card, /** @type {string} */ name) {
    const server = await this.connect(chatId, card);
    if (!server) throw new Gone();
    const tool = server.tool(name);
    if (!tool?.app) return { server, decision: /** @type {const} */ ('unknown') };
    const rules = await server.rules(name);
    const mode = this.permission(chatId);
    const decision = verdict({
      ...rules,
      readOnly: tool.readOnly,
      limited: mode === 'plan' || mode === 'read-only',
      fullAccess: mode === 'full-access',
      granted: this.granted.has(`${this.#key(chatId, card)}\n${name}`),
    });
    return { server, decision };
  }

  async #answered(/** @type {() => Promise<any>} */ work) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof Gone) return gone();
      noteIgnored("answer an MCP app's request", error);
      return no(prefixUnits(String(/** @type {any} */ (error)?.message ?? error), 500));
    }
  }

  /** A page's tools/call from the window `owner`: its result, or a question for the card to show. */
  async call(
    /** @type {string} */ chatId,
    /** @type {any} */ card,
    /** @type {unknown} */ name,
    /** @type {unknown} */ args,
    /** @type {number} */ owner,
  ) {
    if (typeof name !== 'string' || !name || name.length > 256) return no('No such tool');
    const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    if (stableJson(input).length > LIMITS.result) return no('The arguments are too large');
    const key = this.#key(chatId, card);
    if (this.denied.has(`${key}\n${name}`)) return no(REFUSED.denied);
    if (this.busy.has(key)) return no('This card is already running a tool');
    if (!this.#spend(key)) return no('This card asked too often; try again in a minute');
    this.busy.add(key);
    const reloads = this.reloads.get(owner);
    let waiting = false;
    try {
      return await this.#answered(async () => {
        const { server, decision } = await this.#judge(chatId, card, name);
        if (decision === 'unknown') return no('No such tool');
        if (decision === 'blocked' || decision === 'limited') return no(REFUSED[decision]);
        if (decision === 'run') return { ok: true, result: await server.call(name, input, new AbortController().signal) };
        // the window went while the rules were read: nobody is left to ask
        if (this.reloads.get(owner) !== reloads) return no('That question is closed');
        const id = crypto.randomUUID();
        this.asking.set(id, { key, owner, chatId, card, name, args: input, each: decision === 'ask-each' });
        waiting = true;
        return {
          ok: true,
          question: {
            id,
            tool: name,
            server: card.server,
            arguments: shownArguments(input),
            // a rule that asks is asked every time
            forCard: decision !== 'ask-each',
          },
        };
      });
    } finally {
      if (!waiting) this.busy.delete(key);
    }
  }

  /** The person's click on the card's question: 'once', 'card' or 'deny'. An approved call finishes even if the card is gone. */
  async answer(/** @type {unknown} */ id, /** @type {unknown} */ choice) {
    const q = typeof id === 'string' ? this.asking.get(id) : undefined;
    if (!q) return no('That question is closed');
    this.asking.delete(/** @type {string} */ (id));
    const mine = `${q.key}\n${q.name}`;
    try {
      if (choice !== 'once' && choice !== 'card') {
        this.denied.add(mine);
        return no(REFUSED.denied);
      }
      return await this.#answered(async () => {
        // the rules, the chat's mode and the server may have changed while the question was up
        const { server, decision } = await this.#judge(q.chatId, q.card, q.name);
        if (decision === 'unknown') return no('No such tool');
        if (decision === 'blocked' || decision === 'limited') return no(REFUSED[decision]);
        if (choice === 'card' && !q.each) this.granted.add(mine);
        return { ok: true, result: await server.call(q.name, q.args, new AbortController().signal) };
      });
    } finally {
      this.busy.delete(q.key);
    }
  }

  /** The card went away with its question unanswered: nothing runs, and nothing is remembered. */
  withdraw(/** @type {unknown} */ id) {
    const q = typeof id === 'string' ? this.asking.get(id) : undefined;
    if (!q) return;
    this.asking.delete(/** @type {string} */ (id));
    this.busy.delete(q.key);
  }

  /** A window closed or loaded again: the bars that showed its questions are gone. */
  releaseOwner(/** @type {number} */ owner) {
    this.reloads.set(owner, (this.reloads.get(owner) ?? 0) + 1);
    for (const [id, q] of this.asking) if (q.owner === owner) this.withdraw(id);
  }

  /** A page's resources/read, from its own server only. */
  async read(/** @type {string} */ chatId, /** @type {any} */ card, /** @type {unknown} */ uri) {
    if (typeof uri !== 'string' || !uri || uri.length > LIMITS.uri) return no('No such resource');
    if (!this.#spend(this.#key(chatId, card))) return no('This card asked too often; try again in a minute');
    return this.#answered(async () => {
      const server = await this.connect(chatId, card);
      if (!server) throw new Gone();
      const contents = await server.read(uri);
      if (!Array.isArray(contents)) return no('No such resource');
      if (JSON.stringify(contents).length > LIMITS.resourceRead) return no('The resource is too large');
      return { ok: true, result: { contents } };
    });
  }
}

module.exports = { Calls, verdict, PER_MINUTE };
