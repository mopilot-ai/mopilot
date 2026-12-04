// The extension's downloads report (#1632): a download a chat's agent starts in one of its tabs is saved for MoPilot without Chrome's Save dialog where it can be, and reported from start to its saved file or failure.
//
// chrome.downloads names no tab, so a download is matched to the chat's tab by the CDP event its page sends when the
// download begins (Page.downloadWillBegin, which reaches only a tab the agent's debugger holds): the same URL within
// MATCH_MS. A download nobody matched (the user's own, in any tab) is never touched or reported.
//
// Saving: Chrome asks where to save each file when its "Ask where to save" setting is on, and nobody answers a Save
// dialog an agent opened. So while Chrome waits for the file name (onDeterminingFilename, before any dialog), the
// extension reads the same file through the tab's debugger (downloadSource.mjs) and sends it to MoPilot, which writes
// it into the chat's downloads folder, as the built-in browser's downloads are. Once MoPilot says it has the whole
// file (the chrome.downloads.saved command, within VERDICT_MS), the extension cancels and erases Chrome's own
// download, so no dialog shows; any other answer, or none, leaves Chrome's download to go on, so the file is never
// lost. Only when MoPilot said it saves them (DOWNLOAD_SAVE_CAPABILITY), and only a download that can be read again
// as it came: a GET's answer (the tab's Network.requestWillBeSent names the method) or a file the page made (blob:,
// data:). When the file can't be read (a POST's answer, a refused fetch, an answer of another type, a read that fails
// midway) Chrome's download goes on as before, where the user's settings say, and one whose name Chrome still lacks
// WAIT_MS after that is reported as waiting: its Save dialog is up for the user.
//   extension -> app  { chat, method: 'chrome.downloads.onChanged', params: [{ tabId, id, url, filename, state, error,
//                       bytesReceived, totalBytes, mime, data?, base64? }] }
//   state: 'in_progress' | 'complete' | 'interrupted'   Chrome's own download
//        | 'waiting'                                      Chrome's Save dialog waits for the user
//        | 'saving' | 'data' | 'saved' | 'save_failed'    MoPilot saves it: begins (filename: the name Chrome proposed),
//                                                         a slice (data, base64), the last slice was sent, or given up
//                                                         (MoPilot drops what it wrote; Chrome's download goes on)
//   app -> extension  'chrome.downloads.saved' [{ id, ok }]   after 'saved': ok, MoPilot wrote the whole file
import { openSource } from './downloadSource.mjs';

export const MATCH_MS = 30_000;
/** After Chrome took over a download, how long it may lack a file name before it counts as waiting on its Save dialog. */
export const WAIT_MS = 1_500;
/** Bytes sent but not yet on the wire past which reading pauses. */
export const MAX_BUFFERED = 8 << 20;
/** How long MoPilot may take to say it wrote a file all of which was sent; past it, Chrome's download goes on. */
export const VERDICT_MS = 30_000;
/** Downloads begun in a chat's tab that Chrome has not created yet: no more are kept. */
const MAX_PENDING = 20;
/** Request methods of a chat tab's recent requests remembered, by tab and address. */
const MAX_METHODS = 200;

export class Downloads {
  /**
   * @param {{ chrome: any, owner: (tabId: number) => string | undefined, send: (message: any) => void,
   *           log: (what: string, error: unknown) => void, now?: () => number,
   *           cdp?: (tabId: number, method: string, params?: object) => Promise<any>,
   *           saves?: () => boolean, buffered?: () => number,
   *           timers?: { setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout } }} o
   *   owner: the chat a tab belongs to now; cdp: a command on a tab's debugger; saves: whether MoPilot saves downloads
   *   now; buffered: bytes sent to MoPilot not yet on the wire
   */
  constructor(o) {
    this.o = o;
    this.now = o.now ?? Date.now;
    this.timers = o.timers ?? globalThis;
    /** @type {{ chat: string, tabId: number, frameId: string, url: string, method: string, at: number }[]} begun in a chat's tab, not yet created */
    this.pending = [];
    /** @type {Map<number, { chat: string, tabId: number, frameId: string, method: string }>} download id -> whose it is, until it ends */
    this.tracked = new Map();
    /** @type {Map<string, string>} "tabId url" -> the method of the last request to it (a download may be a POST's answer) */
    this.methods = new Map();
    /** @type {Map<number, { chat: string, settle: (ok: boolean) => void }>} download id -> its chat, and what MoPilot's word on its file settles */
    this.verdicts = new Map();
  }

  /** A CDP event of a chat's tab: a request goes out (its method), or a download begins. */
  cdp(source, method, params) {
    const tabId = source?.tabId;
    if (method === 'Network.requestWillBeSent' && typeof params?.request?.url === 'string') {
      const key = `${tabId} ${params.request.url}`;
      this.methods.delete(key);
      this.methods.set(key, String(params.request.method ?? ''));
      if (this.methods.size > MAX_METHODS) this.methods.delete(this.methods.keys().next().value);
      return;
    }
    if (method !== 'Page.downloadWillBegin' || typeof params?.url !== 'string') return;
    const chat = this.o.owner(tabId);
    if (!chat) return;
    const now = this.now();
    const sent = this.methods.get(`${tabId} ${params.url}`) ?? '';
    this.pending = this.pending.filter((p) => now - p.at < MATCH_MS).slice(-(MAX_PENDING - 1));
    this.pending.push({ chat, tabId, frameId: String(params.frameId ?? ''), url: params.url, method: sent, at: now });
  }

  /**
   * MoPilot's word on a download all of which was sent (the chrome.downloads.saved command): `ok`, it wrote the file;
   * otherwise Chrome's own download goes on. Only the chat whose download it is settles it.
   * @param {string} chat @param {{ id?: unknown, ok?: unknown } | undefined} word
   */
  verdict(chat, word) {
    const id = Number(word?.id);
    const waiting = this.verdicts.get(id);
    // by the chat it was sent for, even once Chrome ended the download meanwhile (#save then sees it gone at once)
    if (!waiting || waiting.chat !== chat) return;
    this.verdicts.delete(id);
    waiting.settle(word?.ok === true);
  }

  /** chrome.downloads.onCreated: the download's chat, when one of its tabs began it. */
  created(item) {
    if (!item || !Number.isInteger(item.id)) return;
    const now = this.now();
    const i = this.pending.findIndex((p) => now - p.at < MATCH_MS && (p.url === item.url || p.url === item.finalUrl));
    if (i < 0) return;
    const [p] = this.pending.splice(i, 1);
    this.tracked.set(item.id, { chat: p.chat, tabId: p.tabId, frameId: p.frameId, method: p.method });
    this.#report(item);
  }

  /**
   * chrome.downloads.onDeterminingFilename: Chrome waits for `suggest` before it names the file (and before its Save
   * dialog). A download of a chat's tab is saved by MoPilot when it can be read again as it came: a GET's answer, or a
   * file the page made (blob:, data:); a POST's answer would come back as something else. Any other goes on at once.
   * @returns {boolean} true when `suggest` is called later (the listener's return value)
   */
  determining(item, suggest) {
    const t = item && this.tracked.get(item.id);
    const url = String(item?.finalUrl || item?.url || '');
    const readable = /^(blob|data):/i.test(url) || t?.method === 'GET';
    if (!t || !this.o.cdp || !this.o.saves?.() || !t.frameId || !readable) {
      suggest();
      if (t) this.#watch(item.id);
      return false;
    }
    void this.#save(item, t).then((saved) => {
      if (saved) return;
      suggest();
      this.#watch(item.id);
    });
    return true;
  }

  /** chrome.downloads.onChanged: a tracked download got its file name, or ended. */
  async changed(delta) {
    const id = delta?.id;
    if (!this.tracked.has(id) || !(delta.state || delta.filename)) return;
    const item = await this.#find(id);
    if (item) this.#report(item);
  }

  /**
   * Reads the download through the tab's debugger and sends it to MoPilot; once all of it went, cancels and erases
   * Chrome's own. Resolves with whether it did (false: nothing was kept, Chrome's download goes on).
   */
  async #save(item, t) {
    const url = String(item.finalUrl || item.url || '');
    let source = /** @type {import('./downloadSource.mjs').Source | null} */ (null);
    try {
      // determining() only saves with a debugger to reach
      const cdp = /** @type {NonNullable<typeof this.o.cdp>} */ (this.o.cdp);
      source = await openSource({ cdp, timers: this.timers }, { tabId: t.tabId, frameId: t.frameId, url, mime: String(item.mime || '') });
    } catch (error) {
      this.o.log('open a download through the tab', error);
    }
    if (!source || this.tracked.get(item.id) !== t) {
      if (source) await source.close().catch((e) => this.o.log('close a download source', e));
      return false;
    }
    const name = String(item.filename || '')
      .split(/[\\/]/)
      .pop();
    const send = (state, extra = {}) =>
      this.o.send({
        chat: t.chat,
        method: 'chrome.downloads.onChanged',
        params: [
          {
            tabId: t.tabId,
            id: item.id,
            url,
            filename: name,
            state,
            error: null,
            bytesReceived: 0,
            totalBytes: source.size || Number(item.totalBytes) || 0,
            mime: String(item.mime || ''),
            ...extra,
          },
        ],
      });
    let ok = false;
    send('saving');
    try {
      for (;;) {
        while ((this.o.buffered?.() ?? 0) > MAX_BUFFERED) await new Promise((r) => this.timers.setTimeout(r, 50));
        if (this.tracked.get(item.id) !== t || !this.o.saves?.()) throw new Error('the download or MoPilot went away');
        const c = await source.read();
        if (c.data) send('data', { data: c.data, base64: c.base64 });
        if (c.eof) break;
      }
      ok = true;
    } catch (error) {
      this.o.log('read a download through the tab', error);
    }
    await source.close().catch((e) => this.o.log('close a download source', e));
    if (!ok) {
      send('save_failed');
      return false;
    }
    // Chrome's copy goes only once MoPilot says it has the file: a file it couldn't write, a word that never comes (the
    // connection went), or a download gone meanwhile leaves Chrome's download to go on, so the file is never lost
    const written = new Promise((resolve) => {
      const timer = this.timers.setTimeout(() => {
        this.verdicts.delete(item.id);
        resolve(false);
      }, VERDICT_MS);
      this.verdicts.set(item.id, {
        chat: t.chat,
        settle: (ok) => {
          this.timers.clearTimeout(timer);
          resolve(ok);
        },
      });
    });
    send('saved');
    if (!(await written) || this.tracked.get(item.id) !== t) return false;
    // Chrome's copy is not the agent's file: gone from its list too (its cancel is reported to nobody)
    this.tracked.delete(item.id);
    try {
      await this.o.chrome.downloads.cancel(item.id);
      await this.o.chrome.downloads.erase({ id: item.id });
    } catch (error) {
      this.o.log("cancel Chrome's copy of a saved download", error);
    }
    return true;
  }

  /** A download Chrome took over: reported as waiting when it still has no file name WAIT_MS later (its Save dialog). */
  #watch(id) {
    this.timers.setTimeout(async () => {
      if (!this.tracked.has(id)) return;
      const item = await this.#find(id);
      if (item && item.state === 'in_progress' && !item.filename && this.tracked.has(id)) this.#report(item, 'waiting');
    }, WAIT_MS);
  }

  async #find(id) {
    try {
      const [item] = await this.o.chrome.downloads.search({ id });
      return item;
    } catch (error) {
      this.o.log('read a download', error);
      return undefined;
    }
  }

  #report(item, waiting = '') {
    const t = this.tracked.get(item.id);
    if (!t) return;
    const state = item.state === 'complete' || item.state === 'interrupted' ? item.state : waiting || 'in_progress';
    if (state === 'complete' || state === 'interrupted') this.tracked.delete(item.id);
    this.o.send({
      chat: t.chat,
      method: 'chrome.downloads.onChanged',
      params: [
        {
          tabId: t.tabId,
          id: item.id,
          url: String(item.finalUrl || item.url || ''),
          filename: String(item.filename || ''),
          state,
          error: item.error ? String(item.error) : null,
          bytesReceived: Number(item.bytesReceived) || 0,
          totalBytes: Number(item.totalBytes) || 0,
          mime: String(item.mime || ''),
        },
      ],
    });
  }
}
