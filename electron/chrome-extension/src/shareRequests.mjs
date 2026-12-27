// The agent's request for a tab (chrome_request_tab): MoPilot asks, this extension opens its own page (share.html) where the user picks one tab or says no, and only the user's click there mints the grant (sessionAdmissions.mjs offer). The page proves which request it answers by the tab Chrome opened it in and a nonce MoPilot never sees; the list of the user's tabs stays between the page and this worker.
const PAGE = 'share.html';
/** The most tabs the page lists, and how long a reason, a chat title and a tab title it shows. */
const MAX_TABS = 200;
const MAX_REASON = 200;
const MAX_CHAT_TITLE = 80;
const MAX_TAB_TITLE = 160;
const WEB = /^https?:\/\//;

/** @param {unknown} text @param {number} max */
const line = (text, max) =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
/** The site a tab's address names (its host), which is all the page shows of it. @param {string} url */
function siteOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/**
 * @typedef {{ chat: string, request: string, nonce: string, title: string, reason: string, windowId: number | null, pageTabId: number | null,
 *             ready: Promise<void>, state: 'open' | 'answering' | 'ended', listed: Map<number, string> }} Request
 *   listed: the site the page last showed for each tab it lists: what the user agrees to with a pick
 */

export class ShareRequests {
  /**
   * @param {{ chrome: any, sessions: any, send: (message: any) => void, log: (what: string, error: unknown) => void }} o
   *   sessions: the extension's sessions (their tabs, tab opener and admissions); send: a message to MoPilot
   */
  constructor(o) {
    this.o = o;
    /** @type {Map<string, Request>} by request id: the requests whose page is open */
    this.requests = new Map();
    /** @type {Map<string, { chat: string, grant: string }>} what each answered request granted, until MoPilot says it used it (share.end) */
    this.grants = new Map();
  }

  /** The request a chat has open, if any. @param {string} chat */
  #of(chat) {
    return [...this.requests.values()].find((r) => r.chat === chat && r.state !== 'ended');
  }

  /**
   * One message from MoPilot about a request: share.ask (open the page), share.show (bring it forward) or share.end (close it).
   * @param {{ chat: string, id?: number, method: string, params?: any[] }} m
   * @param {(message: any) => void} reply
   */
  async handle(m, reply) {
    try {
      const result = await this.#run(m.chat, m.method, m.params?.[0] ?? {});
      if (m.id !== undefined) reply({ chat: m.chat, id: m.id, result });
    } catch (error) {
      if (m.id !== undefined) reply({ chat: m.chat, id: m.id, error: { message: /** @type {any} */ (error).message } });
    }
  }

  async #run(chat, method, params) {
    const request = typeof params.request === 'string' && params.request.length <= 64 ? params.request : '';
    if (!request) throw new Error('This request has no id.');
    if (method === 'share.ask') return this.#ask(chat, request, params);
    if (method === 'share.end') this.#release(request, chat);
    const r = this.requests.get(request);
    if (!r || r.chat !== chat) {
      // ending what is not there (it ended already) is done
      if (method === 'share.end') return {};
      throw new Error('This request is over.');
    }
    if (method === 'share.show') return this.#show(r);
    if (method === 'share.end') {
      await this.#finish(r, null);
      return {};
    }
    throw new Error(`${method} is not a request command.`);
  }

  /** The grant an answered request made is not needed any more. */
  #release(request, chat) {
    const g = this.grants.get(request);
    if (!g || g.chat !== chat) return;
    this.grants.delete(request);
    this.o.sessions.admissions.revoke(g.grant);
  }

  /** Opens the page: in the window the chat's tabs are in, else the one the user used last. */
  async #ask(chat, request, params) {
    const { sessions } = this.o;
    if (!sessions.chats.get(chat)) throw new Error('This chat has no session in Chrome; MoPilot opens one first.');
    if (this.#of(chat) || this.requests.has(request)) throw new Error('This chat already has a request open.');
    const nonce = globalThis.crypto.randomUUID();
    /** @type {any} */
    let go;
    /** @type {Request} */
    const r = {
      chat,
      request,
      nonce,
      title: line(params.title, MAX_CHAT_TITLE) || 'this chat',
      reason: line(params.reason, MAX_REASON),
      windowId: null,
      pageTabId: null,
      ready: new Promise((resolve) => {
        go = resolve;
      }),
      state: 'open',
      listed: new Map(),
    };
    // registered before the first wait: a second ask for the chat, or an end, that comes in meanwhile sees it
    this.requests.set(request, r);
    try {
      r.windowId = await this.#windowOf(chat);
      // it ended while the window was looked up: no page is opened for it
      if (r.state !== 'ended') {
        const url = `${this.o.chrome.runtime.getURL(PAGE)}?r=${encodeURIComponent(request)}&n=${nonce}`;
        const tab = await sessions.openTab(
          { url, active: true, ...(r.windowId != null ? { windowId: r.windowId } : {}) },
          { focused: true },
        );
        r.pageTabId = tab.id;
        r.windowId = tab.windowId;
      }
    } catch (error) {
      this.requests.delete(request);
      throw error;
    } finally {
      go();
    }
    // it ended while the page opened (MoPilot withdrew it): the page goes with it
    if (r.state === 'ended') await this.#close(r);
    else await this.#front(r);
    return { shown: true };
  }

  /** The window of the chat's first tab Chrome still has, else the window last used, else none (the opener makes one). */
  async #windowOf(chat) {
    const { chrome, sessions, log } = this.o;
    for (const tabId of sessions.chats.get(chat).tabs) {
      try {
        return (await chrome.tabs.get(tabId)).windowId;
      } catch (error) {
        log('find the window of a chat’s tab', error);
      }
    }
    try {
      return (await chrome.windows.getLastFocused({ windowTypes: ['normal'] })).id;
    } catch (error) {
      log('find the window last used', error);
      return null;
    }
  }

  /** Brings the page forward, in its window. @param {Request} r */
  async #front(r) {
    const { chrome, log } = this.o;
    try {
      await chrome.tabs.update(r.pageTabId, { active: true });
      await chrome.windows.update(r.windowId, { focused: true });
    } catch (error) {
      log('bring the share page forward', error);
      throw new Error('Chrome could not show the page.');
    }
  }

  /** "Open tab" in MoPilot. A page the user closed while their pick is granted is not there to show. @param {Request} r */
  async #show(r) {
    await r.ready;
    if (r.pageTabId == null) throw new Error('This request is over.');
    await this.#front(r);
    return { shown: true };
  }

  /** Ends the request: tells MoPilot how when `how` is given, closes its page and revokes what it granted. @param {Request} r @param {'declined' | 'closed' | null} how */
  async #finish(r, how) {
    if (r.state === 'ended') return;
    r.state = 'ended';
    this.requests.delete(r.request);
    if (how) this.o.send({ chat: r.chat, method: 'share.closed', params: [{ request: r.request, how }] });
    await this.#close(r);
  }

  /** Whether a tab shows a share page and is not on its way to another address. @param {{ url?: string, pendingUrl?: string }} tab */
  #isPage(tab) {
    return String(tab?.pendingUrl || tab?.url).startsWith(this.o.chrome.runtime.getURL(PAGE));
  }

  /** Closes a request's page, unless the user has typed another address into its tab: that page is theirs. @param {Request} r */
  async #close(r) {
    await r.ready;
    if (r.pageTabId == null) return;
    const { tabs } = this.o.chrome;
    const id = r.pageTabId;
    r.pageTabId = null;
    try {
      if (this.#isPage(await tabs.get(id))) await tabs.remove(id);
    } catch (error) {
      // the user closed it first
      this.o.log('close the share page', error);
    }
  }

  /**
   * The request a page of this extension speaks for, or throws: the page's address names the request and the nonce this worker made, and Chrome says
   * which tab the page is in. A page opened by hand, a second page of the same request, or one whose request ended speaks for nothing.
   * @param {any} sender
   */
  async #speaker(sender) {
    let url;
    try {
      url = new URL(String(sender?.url));
    } catch {
      throw new Error('This page is not a request.');
    }
    const r = url.pathname === `/${PAGE}` ? this.requests.get(url.searchParams.get('r') ?? '') : undefined;
    if (!r || r.state === 'ended' || r.nonce !== url.searchParams.get('n')) throw new Error('This request is over.');
    await r.ready;
    if (sender.tab?.id !== r.pageTabId || sender.frameId !== 0) throw new Error('This page does not belong to the request.');
    return r;
  }

  /**
   * A message from share.html: `shareState` (what to show), `shareAnswer` (the user picked a tab) or `shareDecline` (Not now).
   * @param {{ type: string, tabId?: unknown }} message @param {any} sender
   */
  async page(message, sender) {
    const r = await this.#speaker(sender);
    if (message.type === 'shareState') return { title: r.title, reason: r.reason, tabs: await this.#tabs(r) };
    if (message.type === 'shareDecline') {
      await this.#finish(r, 'declined');
      return {};
    }
    if (message.type !== 'shareAnswer') throw new Error('Unknown request.');
    const tabId = message.tabId;
    if (typeof tabId !== 'number' || !Number.isSafeInteger(tabId) || tabId < 0) throw new Error('Pick a tab.');
    // one answer: a second click while this one is granted does nothing
    if (r.state !== 'open') throw new Error('This request is being answered.');
    r.state = 'answering';
    try {
      const { admissions, owner } = this.o.sessions;
      if (owner.get(tabId) === r.chat) throw new Error('This chat already has that tab.');
      // said here, where the user can pick again: the hand-over would refuse it once this page is gone
      if (admissions.atWork(owner.get(tabId), r.chat)) throw new Error('Another chat is working in that tab. Stop it, or pick another.');
      // Chrome's own word on the tab now (a web page), and a one-use grant for this chat alone
      const offered = await admissions.offer(tabId, Date.now(), r.chat);
      // Chrome took a moment: the request may have ended, and the tab may have gone to a site the page did not show
      const over = /** @type {Request['state']} */ (r.state) === 'ended';
      if (over || siteOf(offered.url) !== r.listed.get(tabId)) {
        admissions.revoke(offered.grant);
        throw new Error(over ? 'This request is over.' : 'That tab moved to another site. Pick again.');
      }
      r.state = 'ended';
      this.requests.delete(r.request);
      // the grant stays until MoPilot has used it (share.end) or its 60 s are over
      this.grants.set(r.request, { chat: r.chat, grant: offered.grant });
      this.o.send({
        chat: r.chat,
        method: 'share.answered',
        params: [{ request: r.request, id: offered.id, grant: offered.grant }],
      });
      await this.#close(r);
      return {};
    } catch (error) {
      if (r.state === 'answering') {
        r.state = 'open';
        // the user closed the page while it was being answered: nothing is left to answer on
        if (r.pageTabId == null) void this.#finish(r, 'closed');
      }
      throw error;
    }
  }

  /** The tabs the page lists: web pages of a site, not the chat's own, the page's window first. @param {Request} r */
  async #tabs(r) {
    const { chrome, sessions } = this.o;
    const web = (await chrome.tabs.query({})).filter(
      (t) => Number.isSafeInteger(t.id) && WEB.test(t.url) && siteOf(t.url) && sessions.owner.get(t.id) !== r.chat,
    );
    const here = (/** @type {any} */ t) => t.windowId === r.windowId;
    const ordered = [...web.filter(here), ...web.filter((t) => !here(t))].slice(0, MAX_TABS);
    r.listed = new Map(ordered.map((t) => [t.id, siteOf(t.url)]));
    return ordered.map((t) => ({
      id: t.id,
      title: line(t.title, MAX_TAB_TITLE) || siteOf(t.url),
      site: siteOf(t.url),
      icon: WEB.test(t.favIconUrl) ? t.favIconUrl : '',
    }));
  }

  /** A tab went to `url`: a request's page the user typed another address into is as good as closed. @param {number} tabId @param {string} url */
  pageMoved(tabId, url) {
    if (!this.#isPage({ url })) this.pageClosed(tabId);
  }

  /** The user closed the share page without answering. @param {number} tabId */
  pageClosed(tabId) {
    for (const r of this.requests.values())
      if (r.pageTabId === tabId && r.state !== 'ended') {
        r.pageTabId = null;
        // an answer under way ends the request itself
        if (r.state === 'open') void this.#finish(r, 'closed');
      }
  }

  /** MoPilot is gone: every page closes and every grant ends. */
  async peerGone() {
    const open = [...this.requests.values()];
    for (const g of this.grants.values()) this.o.sessions.admissions.revoke(g.grant);
    this.grants.clear();
    await Promise.all(open.map((r) => this.#finish(r, null)));
  }

  /** A worker that started finds the pages an earlier run left (it knows none of their requests): they close. */
  async cleanup() {
    const { chrome, log } = this.o;
    try {
      const stale = (await chrome.tabs.query({})).filter((t) => this.#isPage(t) && Number.isSafeInteger(t.id));
      await Promise.all(stale.map((t) => chrome.tabs.remove(t.id).catch((error) => log('close an old share page', error))));
    } catch (error) {
      log('look for old share pages', error);
    }
  }
}
