// The extension's connection to MoPilot (design D5, B2 step 2): a loopback WebSocket, the mutual pairing handshake, keepalive and reconnects.
//
// - Nothing from MoPilot is acted on before both sides proved the pairing secret (protocol.mjs): a
//   process that is not MoPilot but listens on its port gets no command through.
// - While connected it pings every KEEPALIVE_MS, which also keeps the MV3 service worker alive (Chrome 116+
//   counts WebSocket traffic as activity). A dropped connection is tried again with growing delays; the
//   background's alarm tries again every 30 seconds once the service worker was suspended.
// - A connection MoPilot replaced (close code 4409: another Chrome profile paired with the same MoPilot connected) is
//   not tried again, or two profiles would push each other out for ever: it waits ("replaced") until the user presses
//   Use this one (resume). The wait is kept through service worker restarts, and ends with the browser's session.
//   While it waits, each connect() (the alarm's, every 30 seconds) asks MoPilot once, as a "standby" connection that MoPilot
//   turns away (close code 4410) while another extension is connected, and accepts when none is: the other profile quit,
//   was switched off, or MoPilot restarted. It never replaces a connection, so it cannot start the loop; an older MoPilot
//   does not offer it, and the profile keeps waiting for the user.
// - When MoPilot goes away, every debugger is let go (sessions.peerGone).
import {
  PROTOCOL_VERSION,
  MEMBERSHIP_CAPABILITY,
  EXTENSION_CAPABILITIES,
  hasCapability,
  hasMembershipCapability,
  hasPanelTabCapability,
  hasPanelMentionCapability,
  TAB_REQUEST_CAPABILITY,
  hasDownloadSaveCapability,
  DOWNLOAD_SAVED,
  REFUSED_CODE,
  REPLACED_CODE,
  STANDBY_CAPABILITY,
  SOCKET_PATH,
  nonce,
  parsePairingCode,
  proof,
  sameText,
} from './protocol.mjs';

export const KEEPALIVE_MS = 20_000;
export const RETRY_MS = [1_000, 2_000, 5_000, 10_000, 30_000];
/** How long a handshake may take: a little longer than MoPilot allows it (chromeExtension.cjs AUTH_MS), so its own word comes first. */
export const HANDSHAKE_MS = 12_000;
export const CLAIM_MS = 10_000;

/**
 * Trades a one-time claim code for the pairing code at MoPilot's port; resolves with the pairing code, or
 * null when MoPilot doesn't hand one over (a used or expired claim, another program on the port, no answer).
 * @param {any} WebSocket @param {{ port: number, token: string }} claim
 * @param {{ timers?: { setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout }, ms?: number }} [o]
 * @returns {Promise<string | null>}
 */
export function claimPairing(WebSocket, { port, token }, { timers = globalThis, ms = CLAIM_MS } = {}) {
  return new Promise((resolve) => {
    /** @type {any} */
    let ws = null;
    const done = (code) => {
      timers.clearTimeout(timer);
      ws?.close();
      resolve(code);
    };
    const timer = timers.setTimeout(() => done(null), ms);
    try {
      ws = new WebSocket(`ws://127.0.0.1:${port}${SOCKET_PATH}`);
    } catch {
      done(null);
      return;
    }
    ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(String(e.data));
      } catch {
        done(null);
        return;
      }
      if (m?.type === 'hello') {
        ws.send(JSON.stringify({ type: 'claim', protocol: PROTOCOL_VERSION, token }));
        return;
      }
      // the code must be for the port the claim named
      const code = m?.type === 'paired' && parsePairingCode(m.code)?.port === port ? m.code : null;
      done(code);
    };
    ws.onclose = () => done(null);
  });
}

/**
 * @typedef {'unpaired' | 'connecting' | 'connected' | 'unauthorized' | 'offline' | 'update-required' | 'replaced'} Status
 *   unpaired: no pairing code yet; unauthorized: the two have different secrets, as MoPilot's proof or its refusal says
 *   (pair again); offline: nobody answered;
 *   update-required: MoPilot speaks another protocol version (`update` says which side is older);
 *   replaced: another Chrome profile's extension took the connection (waits for resume)
 */

/** Which side must update when MoPilot's hello names `theirs`: the extension when MoPilot is newer. */
export const olderSide = (/** @type {number} */ theirs) => (theirs > PROTOCOL_VERSION ? 'extension' : 'app');

export class Client {
  /**
   * @param {{ WebSocket: any, crypto: any, pairing: () => Promise<{ port: number, secret: string } | null>,
   *           sessions: { handle: (m: any, reply?: (message: any) => void, memberships?: boolean) => unknown, peerGone: () => unknown }, version: string, ready?: Promise<void>,
   *           timers?: { setTimeout: typeof setTimeout, clearTimeout: typeof clearTimeout, setInterval: typeof setInterval, clearInterval: typeof clearInterval },
   *           onStatus?: (status: Status) => void, log?: (what: string, error: unknown) => void,
   *           policy?: () => Promise<{ blockedUrlPatterns: string[] }>, panel?: (m: any) => void,
   *           downloadSaved?: (chat: string, word: any) => void,
   *           replacement?: { read: () => Promise<boolean>, write: (on: boolean) => unknown },
   *           share?: { handle: (m: any, reply: (message: any) => void) => Promise<void>, peerGone: () => unknown } }} o policy: the administrator's
   *   (policy.mjs); panel: MoPilot's answers and updates for the side panel (panelLink.mjs); downloadSaved: MoPilot's
   *   word on a download it was sent in full (downloads.mjs verdict); replacement: where "another profile replaced
   *   this connection" is kept between service worker runs; share: the agent's requests for a tab
   */
  constructor(o) {
    this.o = o;
    this.timers = o.timers ?? globalThis;
    /** @type {Status} */
    this.status = 'offline';
    /** @type {any} */
    this.ws = null;
    this.generation = 0;
    this.disposed = false;
    this.authed = false;
    this.panelTabs = false;
    this.panelMentions = false;
    this.downloadSaves = false;
    /** @type {Set<string>} the capabilities both sides have, once the handshake is done (MoPilot offered them and this extension has them) */
    this.agreed = new Set();
    this.retries = 0;
    this.replaced = false;
    /** the user has said what to do (Use this one, a new code) since this run started: the stored "replaced" no longer counts */
    this.decided = false;
    // an earlier run of the service worker may have been replaced: not tried again until the user says so
    const replacement = o.replacement;
    this.restored = replacement
      ? Promise.resolve()
          .then(() => replacement.read())
          .then(
            (on) => {
              if (on !== true || this.disposed) return;
              // the user's word (Use this one, a new code) before this read counts: the stored flag is stale, not the state
              if (this.decided) {
                if (!this.replaced) this.#replace(false);
                return;
              }
              this.replaced = true;
              this.#set('replaced');
            },
            (error) => this.o.log?.('read whether another profile replaced this connection', error),
          )
      : Promise.resolve();
    /** @type {'extension' | 'app' | null} the side to update while the status is update-required */
    this.update = null;
    /** @type {any} the next try, or the end of one nobody answers */
    this.retryTimer = null;
    /** @type {any} */
    this.pinger = null;
    /** @type {Set<() => void>} who waits for the try under way to end */
    this.trying = new Set();
  }

  #set(status) {
    if (this.status === status) return;
    this.status = status;
    if (status !== 'connecting') for (const ended of this.trying) ended();
    this.o.onStatus?.(status);
  }

  /** Resolves once no try is under way, or after `ms`: another program may hold MoPilot's port and never answer. @param {number} ms @returns {Promise<void>} */
  settled(ms) {
    if (this.status !== 'connecting') return Promise.resolve();
    return new Promise((resolve) => {
      const ended = () => {
        this.timers.clearTimeout(timer);
        this.trying.delete(ended);
        resolve();
      };
      const timer = this.timers.setTimeout(ended, ms);
      this.trying.add(ended);
    });
  }

  /** Connects when it is not connected or connecting (the alarm and the options page call it freely). */
  async connect() {
    const generation = this.generation;
    if (this.disposed) return;
    if (this.o.ready) await this.o.ready;
    if (this.o.replacement) await this.restored;
    if (generation !== this.generation || this.ws) return;
    // a profile another one replaced only asks whether nobody is connected (standby)
    const standby = this.replaced;
    this.timers.clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const pairing = await this.o.pairing();
    if (generation !== this.generation || this.ws) return;
    if (!pairing) {
      this.#set('unpaired');
      return;
    }
    let ws;
    try {
      ws = new this.o.WebSocket(`ws://127.0.0.1:${pairing.port}${SOCKET_PATH}`);
    } catch {
      this.#set('offline');
      this.#retry(generation);
      return;
    }
    this.ws = ws;
    // another program on MoPilot's port may take the connection and never say a word
    this.retryTimer = this.timers.setTimeout(() => ws.close(), HANDSHAKE_MS);
    this.authed = false;
    /** the handshake's nonces (MoPilot's, then ours), and its messages in order */
    const hs = {
      theirs: '',
      mine: '',
      memberships: false,
      panelTabs: false,
      panelMentions: false,
      downloadSaves: false,
      standby,
      offered: /** @type {unknown} */ ([]),
      queue: Promise.resolve(),
    };
    // an update the user still has to make stays on screen through the retries
    if (this.status !== 'update-required' && !standby) this.#set('connecting');
    // until the handshake is done each message waits for the one before (checking a proof takes a moment, and
    // MoPilot may send a chat's first message right after its welcome); then they run side by side
    ws.onmessage = (e) => {
      if (this.authed) return this.#message(ws, pairing.secret, hs, e.data);
      hs.queue = hs.queue.then(() => this.#message(ws, pairing.secret, hs, e.data));
      return hs.queue;
    };
    ws.onclose = (e) => this.#closed(ws, e?.code);
    ws.onerror = () => undefined;
  }

  async #message(ws, secret, hs, data) {
    if (ws !== this.ws) return;
    let m;
    try {
      m = JSON.parse(String(data));
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    if (!this.authed) {
      const c = this.o.crypto;
      if (m.type === 'hello' && m.protocol === PROTOCOL_VERSION && typeof m.nonce === 'string' && !hs.mine) {
        hs.theirs = m.nonce;
        hs.memberships = hasMembershipCapability(m.capabilities);
        hs.panelTabs = hasPanelTabCapability(m.capabilities);
        hs.downloadSaves = hasDownloadSaveCapability(m.capabilities);
        hs.panelMentions = hasPanelMentionCapability(m.capabilities);
        hs.offered = m.capabilities;
        // an older MoPilot would replace the connection in use: this profile keeps waiting for the user
        if (hs.standby && !hasCapability(m.capabilities, STANDBY_CAPABILITY)) {
          ws.close();
          return;
        }
        hs.mine = nonce(c);
        const p = await proof(c, secret, 'extension', hs.theirs, hs.mine);
        // the administrator's blocked sites (policy.mjs), which MoPilot refuses for every agent
        const policy = this.o.policy ? await this.o.policy() : null;
        if (ws !== this.ws) return;
        ws.send(
          JSON.stringify({
            type: 'auth',
            protocol: PROTOCOL_VERSION,
            nonce: hs.mine,
            proof: p,
            version: this.o.version,
            ...(hs.standby ? { standby: true } : {}),
            // everything this extension has, so MoPilot offers a feature only when it is here (an older MoPilot reads
            // tab membership and ignores the rest)
            capabilities: [...(hs.memberships ? [MEMBERSHIP_CAPABILITY] : []), ...EXTENSION_CAPABILITIES],
            ...(policy ? { policy } : {}),
          }),
        );
        return;
      }
      if (m.type === 'hello' && Number.isSafeInteger(m.protocol) && m.protocol !== PROTOCOL_VERSION && !hs.mine) {
        // another protocol version: no pairing can help, one side has to update (Claude's "Extension Update Required")
        this.update = olderSide(m.protocol);
        this.#set('update-required');
        ws.close();
        return;
      }
      if (m.type === 'welcome' && hs.mine && sameText(m.proof, await proof(c, secret, 'app', hs.mine, hs.theirs))) {
        if (ws !== this.ws) return;
        hs.memberships = hs.memberships && hasMembershipCapability(m.capabilities);
        this.timers.clearTimeout(this.retryTimer);
        this.retryTimer = null;
        this.authed = true;
        this.panelTabs = hs.panelTabs;
        this.panelMentions = hs.panelMentions;
        this.downloadSaves = hs.downloadSaves;
        this.agreed = new Set([
          ...(hs.memberships ? [MEMBERSHIP_CAPABILITY] : []),
          ...EXTENSION_CAPABILITIES.filter((name) => hasCapability(hs.offered, name)),
        ]);
        this.retries = 0;
        this.update = null;
        // nobody was connected: the wait is over
        if (this.replaced) this.#replace(false);
        this.pinger = this.timers.setInterval(() => this.send({ type: 'ping' }), KEEPALIVE_MS);
        this.#set('connected');
        return;
      }
      if (ws !== this.ws) return;
      // anything else before both proofs: the other end is not the MoPilot this extension paired with
      this.#set('unauthorized');
      ws.close();
      return;
    }
    // the side panel's answers and updates (panelLink.mjs)
    if (m.type === 'panel') {
      this.o.panel?.(m);
      return;
    }
    const reply = (/** @type {any} */ message) => {
      // Request ids restart on a new connection: late results and errors belong only to this socket.
      if (this.ws === ws) this.send(message);
    };
    // MoPilot's word on a download of the chat's it read in full (downloads.mjs verdict): not a tab's command, so no
    // session or turn decides it; the downloads check it is that chat's
    if (typeof m.chat === 'string' && m.method === DOWNLOAD_SAVED) {
      this.o.downloadSaved?.(m.chat, Array.isArray(m.params) ? m.params[0] : undefined);
      reply({ chat: m.chat, id: m.id, result: {} });
      return;
    }
    // the agent's request for a tab (shareRequests.mjs): only where both sides have it
    if (typeof m.chat === 'string' && typeof m.method === 'string' && m.method.startsWith('share.')) {
      if (this.agreed.has(TAB_REQUEST_CAPABILITY)) await this.o.share?.handle(m, reply);
      else if (m.id !== undefined) reply({ chat: m.chat, id: m.id, error: { message: 'Update the MoPilot Chrome extension.' } });
      return;
    }
    if (typeof m.chat === 'string') await this.o.sessions.handle(m, reply, hs.memberships);
  }

  /** A message to MoPilot, once the handshake is done; dropped otherwise. */
  send(message) {
    if (this.authed && this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(message));
  }

  /** Bytes sent to MoPilot not yet on the wire (a download being saved paces itself by it). */
  buffered() {
    return Number(this.ws?.bufferedAmount) || 0;
  }

  #closed(ws, code) {
    if (ws !== this.ws) return;
    const generation = ++this.generation;
    this.ws = null;
    this.timers.clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.timers.clearInterval(this.pinger);
    this.pinger = null;
    const was = this.authed;
    this.authed = false;
    if (was) this.#letGo();
    this.#off();
    // another profile's extension took the connection: no retry, or the two would replace each other for ever
    if (code === REPLACED_CODE) {
      this.#replace(true);
      return;
    }
    // a standby connection MoPilot turned away, or could not reach: the wait goes on until the next connect() or the user
    if (this.replaced) return;
    if (code === REFUSED_CODE) this.#set('unauthorized');
    else if (this.status !== 'unauthorized' && this.status !== 'update-required') this.#set('offline');
    this.#retry(generation);
  }

  /** What the handshake agreed ends with the connection. */
  #off() {
    this.panelTabs = false;
    this.panelMentions = false;
    this.downloadSaves = false;
    this.agreed = new Set();
  }

  /** Keeps (or forgets) that another profile replaced this connection, here and for the next service worker run. */
  #replace(on) {
    this.replaced = on;
    try {
      Promise.resolve(this.o.replacement?.write(on)).catch((error) =>
        this.o.log?.('keep that another profile replaced this connection', error),
      );
    } catch (error) {
      this.o.log?.('keep that another profile replaced this connection', error);
    }
    if (on) this.#set('replaced');
  }

  /** MoPilot is gone: every debugger is let go (a failure is logged; the next connection starts clean anyway). */
  #letGo() {
    const failed = (error) => this.o.log?.('let go of the tabs', error);
    try {
      Promise.resolve(this.o.sessions.peerGone()).catch(failed);
      // a request for a tab waits on MoPilot: its page closes with the connection
      Promise.resolve(this.o.share?.peerGone()).catch(failed);
    } catch (error) {
      failed(error);
    }
  }

  #retry(generation) {
    if (this.disposed || generation !== this.generation) return;
    const ms =
      this.status === 'unauthorized' || this.status === 'update-required'
        ? RETRY_MS.at(-1)
        : RETRY_MS[Math.min(this.retries, RETRY_MS.length - 1)];
    this.retries++;
    this.timers.clearTimeout(this.retryTimer);
    const timer = this.timers.setTimeout(() => {
      if (generation !== this.generation || this.retryTimer !== timer) return;
      this.retryTimer = null;
      void this.connect();
    }, ms);
    this.retryTimer = timer;
  }

  /** Retires pending reads and callbacks before closing their transport. */
  #retire(releaseSessions) {
    this.generation++;
    const ws = this.ws;
    this.ws = null;
    this.timers.clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.timers.clearInterval(this.pinger);
    this.pinger = null;
    const was = this.authed;
    this.authed = false;
    if (was && releaseSessions) this.#letGo();
    this.#off();
    if (ws) {
      ws.onclose = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.close();
    }
  }

  /** Terminal transport shutdown; abrupt service-worker death preserves native sessions for restoration. */
  dispose({ releaseSessions = true } = {}) {
    if (this.disposed) return;
    this.disposed = true;
    this.#retire(releaseSessions);
    this.#set('offline');
  }

  /**
   * Drops the connection and connects again with the pairing as it is now (a new code, or none: unpaired).
   * `keepReplaced`: a connection another profile replaced stays waiting for the user (a change of policy is not the user's word).
   * @param {{ keepReplaced?: boolean }} [o]
   */
  reset({ keepReplaced = false } = {}) {
    this.#retire(true);
    this.retries = 0;
    if (!keepReplaced) this.decided = true;
    if (this.replaced && !keepReplaced) this.#replace(false);
    if (!this.replaced) this.#set('offline');
    return this.connect();
  }

  /** The user pressed Use this one: this profile connects again, and may replace the other. */
  resume() {
    return this.reset();
  }
}
