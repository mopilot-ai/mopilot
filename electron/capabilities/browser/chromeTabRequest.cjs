// The agent's request for a tab in the user's Chrome (chrome_request_tab): it registers one request per chat, asks the extension to show its own page, and waits for the user's pick or no. Main never picks a tab and never learns about the others: an answer is one tab's id and a one-use grant the extension minted for the user's click, which this adopts into the chat's tab group (session.adopt, as a side-panel message's page is).
// It shows as the user's turn the way a sign-in does: a chat line, the strip above the composer (a view in the host's tab list) and the "needs you" notice. Every end (the user's answer, Stop, a harness switch, a deleted chat, the turn's end, a closed page, a lost connection) settles all three and closes the page.
const crypto = require('node:crypto');
const { ToolError } = require('../contract/registry.cjs');
const { noteIgnored, messageOf } = require('../../ignored.cjs');
const { TAB_REQUEST_CAPABILITY } = require('../../chrome-extension/src/protocol.mjs');
const { oneLine } = require('./hostUtil.cjs');
const { noteHandoff } = require('./handoffNotes.cjs');
const { raiseNeed, settleNeed } = require('../../session/needsYou.cjs');
const { encodeTabKey } = require('./hostTabKey.cjs');
const { chatsOf, siteOf, wiringOf } = require('./userTurn.cjs');
const { TAKEOVER_WAIT_MS } = require('../tools/takeoverWait.cjs');
const { withHeldTabs } = require('../../../shared/tabMentions.mjs');

/** How long a dropped connection is waited for before the request ends: one period of the extension's reconnect alarm (30 s, chrome-extension/src/background.mjs) and a moment to connect. */
const LOST_MS = 35_000;
/** How long a chat keeps a tab the user picked for a message they may not have sent yet: past the chat's own idle wait (CHAT_IDLE_MS, chromeHost.cjs). */
const PICKED_MS = 60 * 60_000;
/** What the strip, the notice and the chat line say while the request is open. */
const TITLE = 'Share a tab in Chrome';

const NOT_SHARED = "The user didn't share a tab. Carry on without one, or ask them in chat.";
/** What the agent reads when a request ended without a tab, by how it ended; any other end is ENDED. @type {Map<string, string>} */
const ANSWERS = new Map([
  ['declined', NOT_SHARED],
  ['closed', NOT_SHARED],
  ['replied', "The user answered in chat instead of sharing a tab. If you don't see their message yet, end your turn to read it."],
  ['timeout', "The user didn't answer in time and the request was closed. Carry on without a tab, or ask them in chat."],
]);
const ENDED = 'The request ended before the user answered.';
/** What a second request in a chat is told: the open one is the agent's, or the user's own for a message they are writing, which no agent's turn can wait for. */
const ASKED = 'A tab request is already open in this chat. Wait for the answer.';
const PICKING = 'The user is picking a Chrome tab for their next message. Carry on without it, or end your turn to get that message.';
/** Ends of the agent's turn and of its wait: the user's own pick is neither, so it goes on. */
const NOT_THE_USERS = new Set(['ended', 'stopped', 'replied']);

/** The tab a request ended with: Chrome's id and the browser host's, its title, site and address. @typedef {{ id: number, hostId: string, title: string, site: string, url: string }} PickedTab */
/** @typedef {'shared' | 'declined' | 'closed' | 'replied' | 'timeout' | 'stopped' | 'switched' | 'deleted' | 'ended' | 'lost' | 'failed' | 'gone'} ShareEnd */

class TabRequests {
  /**
   * @param {{ host: any, relay: any, lostMs?: number, waitMs?: number, titleOf?: (chatId: string) => string | null }} o
   *   host: the Chrome browser host (chromeHost.cjs), whose tabs and views these join; relay: the extension's channel;
   *   waitMs: how long the call waits for the user (under Codex's 15 minute tool limit, codexThreadContracts.cjs; Claude Code and ACP agents set none);
   *   titleOf: a chat's title, which the page names
   */
  constructor({ host, relay, lostMs = LOST_MS, waitMs = TAKEOVER_WAIT_MS, titleOf = () => null }) {
    this.waitMs = waitMs;
    this.host = host;
    this.relay = relay;
    this.titleOf = titleOf;
    this.lostMs = lostMs;
    /** @type {Map<string, any>} chat id -> its open request */
    this.open = new Map();
    /** @type {Map<string, Map<number, { at: number, held: string }>>} chat id -> the tabs its user picked for a message they have not sent yet: Chrome's id of each, when, and the id its chip names */
    this.picked = new Map();
    /** @type {WeakMap<object, Map<number, { at: number, held: string }>>} a message on its way to a harness -> what it took out of `picked` */
    this.going = new WeakMap();
    this.seq = 0;
  }

  /** Whether the connected extension can ask the user for a tab: the tool is shown only then. */
  capable() {
    return this.relay?.peer?.can?.(TAB_REQUEST_CAPABILITY) === true;
  }

  /** The chats with a request open. */
  chats() {
    return [...this.open.keys()];
  }

  /** The ids of a chat's request while the user is asked (a phone's waiting card names it). @param {string} chatId */
  waiting(chatId) {
    const r = this.open.get(chatId);
    return r?.shown ? [r.id] : [];
  }

  /** Whether `key` names a request's strip entry (the host's tab key for it). @param {string | null | undefined} key */
  owns(key) {
    return typeof key === 'string' && [...this.open.values()].some((r) => r.key === key);
  }

  /**
   * The strip's entries for a chat: the request as a tab held for the user (no page, no address), so the strip shows it like a hand-off.
   * @param {string} chatId @param {string} hostId
   */
  views(chatId, hostId) {
    const r = this.open.get(chatId);
    if (!r?.shown) return [];
    return [
      {
        tabId: r.key,
        tabKey: encodeTabKey(hostId, r.key),
        hostId,
        kind: 'tab',
        active: false,
        created: false,
        mark: null,
        takenOver: false,
        result: false,
        origin: null,
        access: null,
        signin: { reason: r.reason, credential: false, since: r.since, share: true },
        moved: false,
        device: null,
      },
    ];
  }

  /**
   * The tool call: asks the user for a tab, waits, and answers what happened (shared, declined or withdrawn).
   * @param {string} chatId @param {string} reason @param {{ signal?: AbortSignal | null }} ctx
   * @returns {Promise<string>}
   */
  async ask(chatId, reason, ctx) {
    const { how, tab } = await this.#request(chatId, { reason: oneLine(reason, 200), signal: ctx.signal, own: false });
    if (!tab) return ANSWERS.get(how) ?? ENDED;
    return `The user shared Chrome tab ${tab.id}: "${tab.title}" (${tab.site}). Keep its state: don't close it or leave the page unless asked.`;
  }

  /**
   * The user's own pick, from the composer (chromeTabPick.cjs): the same page and the same one-use grant, for a message they are writing. They asked, so
   * nothing is raised in the chat; no turn waits on it, so none ends it; and the message names the tab, so an agent's current tab stays its current one.
   * @param {string} chatId @returns {Promise<{ how: ShareEnd, tab?: PickedTab }>}
   */
  pick(chatId) {
    return this.#request(chatId, { reason: '', signal: null, own: true });
  }

  /** The user called their own pick off: its page closes. False when none is open (the agent's request ends in Chrome, or with its turn). @param {string} chatId */
  cancel(chatId) {
    const req = this.open.get(chatId);
    return !!req?.own && this.end(chatId, 'declined');
  }

  /**
   * One request, from asking Chrome to its end.
   * @param {string} chatId @param {{ reason: string, signal: AbortSignal | null | undefined, own: boolean }} o own: the user started it
   * @returns {Promise<{ how: ShareEnd, tab?: PickedTab }>}
   */
  async #request(chatId, { reason, signal, own }) {
    const other = this.open.get(chatId);
    if (other) throw new ToolError(other.own ? PICKING : ASKED, 'busy');
    const since = Date.now();
    const id = `share-${since}-${++this.seq}-${crypto.randomBytes(3).toString('hex')}`;
    /** @type {any} */
    const req = {
      id,
      key: `share_${id}`,
      chatId,
      own,
      reason,
      since,
      noteId: `handoff-${id}`,
      link: null,
      /** its page is open in Chrome */
      up: false,
      shown: false,
      finish: null,
      /** how it ended, once it has: nothing is shown after */
      over: null,
      withdrawn: false,
    };
    // taken before the first wait: a second call is refused as busy, never opened twice
    this.open.set(chatId, req);
    /** @type {ShareEnd} */
    let how = 'failed';
    try {
      // an end that comes meanwhile counts at once: Chrome may take many seconds to start, and a new request must not wait for that
      const early = new Promise((over) => {
        req.finish = (/** @type {any} */ outcome) => over((req.over ??= outcome));
      });
      const link = await Promise.race([this.#linkOf(req), early]);
      if (req.over) return { how: (how = req.over.how) };
      req.link = link;
      // listening before the extension is asked: its answer may follow its reply at once
      const waiting = this.#wait(req, signal);
      // it may end while Chrome is asked (Stop, a deleted chat): nothing is shown for a request that is over
      if (!req.over) {
        try {
          await this.#show(req, signal);
        } catch (error) {
          req.finish({ kind: 'ended', how: 'failed' });
          throw error;
        }
      }
      if (!req.over && !own) this.#raise(req, id, since);
      const outcome = await waiting;
      how = outcome.how;
      if (outcome.kind === 'answered') {
        // a tab that could not be taken is no share
        how = 'failed';
        const tab = await this.#adopt(req, outcome);
        how = 'shared';
        return { how, tab };
      }
      return { how };
    } finally {
      this.#settle(req, how);
    }
  }

  /** The request is shown: the chat's line, the "needs you" notice and the strip, the same user's turn a sign-in raises. @param {any} req @param {string} id @param {number} since */
  #raise(req, id, since) {
    req.hold = {
      site: 'Chrome',
      reason: req.reason,
      credential: false,
      since,
      where: 'chrome',
      share: true,
      title: TITLE,
      step: TITLE,
      shared: '',
    };
    noteHandoff(chatsOf(this.host), req.chatId, req.noteId, req.hold);
    raiseNeed(wiringOf(this.host), req.chatId, `mac-share:${id}`, req.hold);
    req.shown = true;
    this.host.emit(req.chatId);
  }

  /** The chat's connection. Asking for it may start Chrome: the user's own click may, an agent's call asks only while the extension is there and can do this. @param {any} req */
  async #linkOf({ chatId, own }) {
    const link = own || this.capable() ? (this.relay.link(chatId) ?? (await this.relay.connect(chatId))) : null;
    if (!link?.can(TAB_REQUEST_CAPABILITY))
      throw new ToolError("MoPilot's Chrome extension can't ask for a tab yet. Ask the user in chat to share it.", 'unsupported');
    return link;
  }

  /** Has the extension open its page. @param {any} req @param {AbortSignal | null | undefined} signal */
  async #show(req, signal) {
    signal?.throwIfAborted();
    try {
      await req.link.send('share.ask', [{ request: req.id, reason: req.reason, title: this.titleOf(req.chatId) }]);
      req.up = true;
    } catch (error) {
      noteIgnored('ask Chrome to show the request for a tab', error);
      throw new ToolError(`Chrome couldn't show the request: ${messageOf(error).replace(/^Chrome refused share\.ask: /, '')}`, 'failed');
    }
  }

  /**
   * Waits for how the request ends: the extension's answer, Stop (the signal) or any end() of this app, or a lost connection that did not come back.
   * @param {any} req @param {AbortSignal | null | undefined} signal
   * @returns {Promise<{ kind: 'answered' | 'ended', how: ShareEnd, id?: number, grant?: string }>}
   */
  #wait(req, signal) {
    return new Promise((resolve) => {
      /** @type {any} */
      let timer = null;
      let link = req.link;
      const cap = setTimeout(() => done({ kind: 'ended', how: 'timeout' }), this.waitMs);
      cap.unref?.();
      /** No dropped connection is waited for (any more). */
      const settled = () => {
        clearTimeout(timer);
        this.relay.off('peer', onPeer);
        this.relay.off('connected', onBack);
      };
      let ended = false;
      // the first end counts: a Stop after the user's pick takes nothing back
      const done = (/** @type {any} */ outcome) => {
        if (ended) return;
        ended = true;
        req.over = outcome;
        clearTimeout(cap);
        settled();
        link?.off('share', onShare);
        link?.off('closed', onClosed);
        signal?.removeEventListener('abort', onAbort);
        // at once: what ended the request (a released chat) may close the connection next
        if (outcome.kind === 'ended') this.#withdraw(req);
        resolve(outcome);
      };
      const onShare = (/** @type {any} */ e) => {
        if (e.request !== req.id) return;
        done(e.kind === 'answered' ? { kind: 'answered', how: 'shared', id: e.id, grant: e.grant } : { kind: 'ended', how: e.how });
      };
      const onAbort = () => done({ kind: 'ended', how: 'stopped' });
      // a dropped connection (the extension's worker restarting) is waited for: its page went with it, so a new one opens when it is back
      const onClosed = () => {
        link = null;
        req.up = false;
        timer = setTimeout(() => done({ kind: 'ended', how: 'lost' }), this.lostMs);
        timer.unref?.();
        this.relay.on('peer', onPeer);
        this.relay.on('connected', onBack);
      };
      // the extension is back (chromeExtension.cjs 'peer'): only then is the chat's connection opened, which nothing else does while its turn waits
      // here. Asking for it before would, after a few seconds, open a page in Chrome and so start a Chrome the user quit.
      const onPeer = () =>
        void this.relay
          .connect(req.chatId)
          .catch((/** @type {unknown} */ error) => noteIgnored('open the connection of a chat that asked for a tab', error));
      const onBack = (/** @type {string} */ chatId, /** @type {any} */ next) => {
        if (chatId !== req.chatId || !next.can(TAB_REQUEST_CAPABILITY)) return;
        settled();
        req.link = link = next;
        link.on('share', onShare);
        link.once('closed', onClosed);
        this.#show(req, signal).catch(() => done({ kind: 'ended', how: 'lost' }));
      };
      req.finish = done;
      link.on('share', onShare);
      link.once('closed', onClosed);
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** The chat a message starts takes a tab its window's draft holds for it (chromeTabDrafts.cjs takeDrafts). @param {string} chatId @param {{ id: number, from: string }} tab */
  async take(chatId, tab) {
    await this.#adopt({ chatId, own: true, link: this.relay.link(chatId) ?? (await this.relay.connect(chatId)) }, tab);
  }

  /** The user's pick: the extension's one-use grant, or the draft that holds the tab (`from`), takes it into the chat's group. */
  /** @param {any} req @param {{ id?: number, grant?: string, from?: string }} answer @returns {Promise<PickedTab>} */
  async #adopt(req, { id, grant, from }) {
    const { chatId } = req;
    const link = req.link;
    const wait = Math.max(1, Math.floor(link.commandMs - Math.min(1000, link.commandMs / 10)));
    // the extension checks the tab once more; one it refuses, and one that closed as it joined, is not this chat's
    const owned = await link
      .send('session.adopt', [{ id, grant, from, deadline: Date.now() + wait }])
      .catch((/** @type {unknown} */ error) => {
        noteIgnored('take the tab the user shared', error);
        return null;
      });
    const tab = owned && this.host.list(chatId).find((t) => t.backend.tabId === id && t.backend.membership === owned.membership);
    if (!tab)
      throw new ToolError("That tab changed while it was being shared, so you don't have it. Ask again if you still need it.", 'failed');
    const site = siteOf(tab);
    const title = oneLine(owned.title || site, 120);
    if (req.own) {
      const picked = this.picked.get(chatId) ?? new Map();
      this.picked.set(chatId, picked.set(/** @type {number} */ (id), { at: Date.now(), held: tab.id }));
      this.host.idleFor(chatId, PICKED_MS);
    } else {
      this.host.select(chatId, tab.id);
      req.hold.shared = title;
    }
    return { id: /** @type {number} */ (id), hostId: tab.id, title, site, url: String(owned.url) };
  }

  /**
   * Ends a chat's request from outside the call (the user's words in the chat, Stop, a harness switch, a deleted or archived chat, the turn's end);
   * true when one was open. The ends only a tab's hand-off has (its Done, a tab that moved) are not this request's.
   * @param {string} chatId @param {string} how
   */
  end(chatId, how) {
    // no message of this chat is coming any more: what was picked for one goes with its other tabs, a deleted chat's after its ordinary idle wait
    const unsent = (how === 'deleted' || how === 'gone') && this.picked.delete(chatId);
    if (unsent && how === 'deleted') this.host.idleFor(chatId, this.host.idleMs);
    const req = this.open.get(chatId);
    if (!req || how === 'done' || how === 'moved' || how === 'cancelled' || (req.own && NOT_THE_USERS.has(how))) return false;
    req.finish({ kind: 'ended', how });
    return true;
  }

  /** How long a chat's tabs still wait for its user, in ms: while they pick one, and for what they picked until the message is sent, PICKED_MS at most. @param {string} chatId */
  waits(chatId) {
    if (this.open.get(chatId)?.own) return this.host.idleMs;
    const here = new Set(this.host.list(chatId).map((/** @type {any} */ t) => t.backend.tabId));
    const times = [...(this.picked.get(chatId) ?? [])].flatMap(([id, { at }]) => (here.has(id) ? [at] : []));
    return Math.max(0, Math.max(0, ...times) + PICKED_MS - Date.now());
  }

  /**
   * A message goes to the chat's agent, and what its chips say is made true first: one names the ids of a tab the chat has now, and one whose tab went back, or that
   * came from another chat, keeps its title and address alone. A tab it names waits for no message any more. One it leaves out does, for the rest of its hour: its
   * chip may still be in a draft, as /compact, a retry or a message from the phone can go first.
   * @param {string} chatId @param {{ text: string }} item the message, whose text is made true in place
   */
  sent(chatId, item) {
    /** @type {any[]} */
    const tabs = this.host.list(chatId);
    const picked = this.picked.get(chatId);
    const took = new Map();
    item.text = withHeldTabs(item.text, (m) => {
      const tab = tabs.find((t) => String(t.backend.tabId) === m.tabId);
      if (!tab) return null;
      const id = tab.backend.tabId;
      const pick = picked?.get(id);
      if (pick) took.set(id, { at: pick.at, held: tab.id });
      picked?.delete(id);
      return tab.id;
    });
    this.going.set(item, took);
  }

  /**
   * What became of a message on its way: one no harness took waits in the queue, and the tabs it took wait for it again.
   * @param {string} chatId @param {{ text: string }} item @param {boolean} started
   */
  settled(chatId, item, started) {
    const took = this.going.get(item);
    this.going.delete(item);
    if (!started) for (const [id, pick] of took ?? []) this.picked.get(chatId)?.set(id, pick);
  }

  /** Whether a chat's request opens its page by itself in a moment: Chrome is starting, or its connection is coming back. @param {string} chatId */
  coming(chatId) {
    return this.open.get(chatId)?.up === false;
  }

  /** "Open tab" on the strip: the extension brings its page forward. False when the request is over or Chrome could not. @param {string} chatId */
  async show(chatId) {
    const req = this.open.get(chatId);
    if (!req?.link?.open) return false;
    try {
      await req.link.send('share.show', [{ request: req.id }]);
      return true;
    } catch (error) {
      noteIgnored('bring the request for a tab forward', error);
      return false;
    }
  }

  /** The request is over, however: its line, notice and strip settle and the extension closes its page. @param {any} req @param {ShareEnd} how */
  #settle(req, how) {
    const { chatId } = req;
    if (this.open.get(chatId) === req) this.open.delete(chatId);
    if (req.hold) {
      noteHandoff(chatsOf(this.host), chatId, req.noteId, req.hold, how);
      settleNeed(wiringOf(this.host), chatId, `mac-share:${req.id}`);
    }
    this.#withdraw(req);
    // the user's own request may have opened the chat's connection to Chrome: with no tab to show for it, that goes as an idle chat's does
    if (req.own && how !== 'shared' && this.relay.link(chatId) && !this.host.idle.has(chatId)) this.host.idleFor(chatId, this.host.idleMs);
    this.host.emit(chatId);
  }

  /** The extension closes the request's page and ends its grant, once and at best (a closed connection has nothing left to close). @param {any} req */
  #withdraw(req) {
    const { link } = req;
    if (req.withdrawn || !link?.open) return;
    req.withdrawn = true;
    link
      .send('share.end', [{ request: req.id }])
      .catch((/** @type {unknown} */ error) => noteIgnored('end the request for a tab in Chrome', error));
  }
}

/** The chrome_request_tab tool as chromeTools.cjs lists it: its own handler, no browser_* tool under it. */
const TAB_REQUEST = Object.freeze({
  via: null,
  own: true,
  description:
    'Ask the user to share one of the tabs they have open in Chrome, when you need a page they already have (signed in, half done). They pick one or decline there; you learn nothing about their other tabs. The call waits for the answer; a shared tab is then yours: use its id and leave it open.',
  properties: { reason: { type: 'string', description: 'Why you need a tab, in a few words.' } },
  required: ['reason'],
});

/**
 * The chrome_request_tab tool's handler and visibility for a Chrome host: the call waits for the user like a permission card does, and the
 * tool is offered only while the connected extension can ask.
 * @param {any} tabs the Chrome browser host (its `shares`) @param {() => void} live refuses once Chrome control is off
 */
function tabRequestTool(tabs, live) {
  return {
    visibleTo: () => tabs.shares?.capable() === true,
    handler: async (/** @type {any} */ args, /** @type {any} */ ctx) => {
      live();
      const reason = args.reason.trim();
      if (!reason) throw new ToolError('Give a short reason for the request.', 'bad_args');
      return [{ type: 'text', text: await tabs.shares.ask(ctx.chatId, reason, ctx) }];
    },
  };
}

module.exports = { TabRequests, tabRequestTool, TAB_REQUEST, TITLE, LOST_MS, PICKED_MS };
