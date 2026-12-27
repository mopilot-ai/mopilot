// Pairing through MoPilot's native messaging host (#1632): asks it for a claim code while the extension has no code that works, asks again while MoPilot asks the user, and has it open MoPilot.
//
// Every MoPilot for a Mac installs the host, on Windows only one since #6672 does, and on Linux none (electron/capabilities/
// browser/chromeNativeHost.cjs hostFolders). So only on a Mac a missing host says that MoPilot isn't set up (#6654): elsewhere
// Chrome is asked whether there is one, and without it the user connects from MoPilot, whose page offers a code.
import { NATIVE_HOST, PROTOCOL_VERSION, parseClaimCode } from './protocol.mjs';

/** Chrome's answer to a native message when no host is installed, or a policy has it pass over those a user installed. */
export const HOST_MISSING = /native messaging host not found/i;
/** Chrome's answer when its administrator allows no host. */
export const HOST_BARRED = /native messaging host was disabled/i;
/** MoPilot's answer while the user hasn't yet answered its "Allow Chrome to connect?" card. */
export const PENDING = Object.freeze({ pending: true });
/** MoPilot's answer when it could not vouch for the host just now (it refused it, or failed to check it): ask again soon. */
export const RETRY = Object.freeze({ retry: true });
/** How often the extension asks again while that card is up, and for how long after the first pending answer. */
export const ASK_AGAIN_MS = 2_000;
export const ASK_FOR_MS = 120_000;
/** How long MoPilot may turn its host away before the extension's pages say what else the user can do. */
export const REFUSED_MS = 5_000;
/** How many times a claim the host handed over may fail to trade before the extension waits for the reconnect alarm. */
export const CLAIM_TRIES = 5;
/** How often the page's "Open MoPilot" asks again while the app starts, and for how long. */
export const LAUNCH_AGAIN_MS = 1_000;
export const LAUNCH_FOR_MS = 30_000;
/** How long the code the extension has is tried before MoPilot is asked for another: a program that took MoPilot's port may never answer. */
export const TRY_MS = 3_000;

/** The statuses in which the extension asks for a pairing by itself. */
const NEEDS_PAIRING = new Set(['unpaired', 'unauthorized']);
/** The statuses in which nobody answers where the code it has says MoPilot is. */
const UNANSWERED = new Set(['offline', 'connecting']);
/** The statuses a native host could help out of: opening MoPilot, or handing over a code. */
const HELPED = new Set(['unpaired', 'unauthorized', 'offline']);

/**
 * The claim code MoPilot's native host hands over for a pairing MoPilot offers now; PENDING while MoPilot
 * asks the user; RETRY when MoPilot refused or failed to check this host, which may pass at the next ask; or null: no host installed, MoPilot not running or offering none, or an answer that isn't a claim
 * code. `auto`: the extension asks by itself (install, startup, the alarm), so MoPilot answers it with a pairing
 * only once the user allowed it in MoPilot. `port`: where the code it has says MoPilot is, when nobody answered there: while
 * that is still MoPilot's port, it asks the user nothing. `by`: the user pressed Connect, so MoPilot asks even after a Not now;
 * or the page MoPilot opened asks, so MoPilot knows that waiting for this extension is no use. `heard` gets what Chrome says when the message reached no host, null when it did.
 * @param {any} chrome @param {{ auto?: boolean, port?: number, by?: 'user' | 'page' | null, heard?: (error: unknown) => void }} [o]
 * @returns {Promise<{ port: number, token: string } | typeof PENDING | typeof RETRY | null>}
 */
export async function askHost(chrome, { auto = false, port, by, heard } = {}) {
  let answer;
  try {
    const ask = { type: 'claim', protocol: PROTOCOL_VERSION, auto, ...(port === undefined ? {} : { port }), ...(by ? { by } : {}) };
    answer = await chrome.runtime.sendNativeMessage(NATIVE_HOST, ask);
  } catch (error) {
    // no host installed (the usual case before MoPilot installs one) or it couldn't start: the page pairs instead
    heard?.(error);
    return null;
  }
  heard?.(null);
  if (answer?.type === 'claim') return parseClaimCode(answer.code);
  if (answer?.type === 'refused' || answer?.type === 'error') return RETRY;
  return answer?.pending === true ? PENDING : null;
}

export class HostPairing {
  /**
   * @param {{ chrome: any, client: () => { status: string, connect: () => Promise<void>, reset: () => Promise<void>, settled: (ms: number) => Promise<void> },
   *           claim: (c: { port: number, token: string }) => Promise<number | null>, pairing: () => Promise<{ port: number } | null>,
   *           held: () => boolean, timers: { setTimeout: (f: () => void, ms: number) => any }, now: () => number,
   *           log: (what: string, error: unknown) => void }} o
   *   claim: trades a claim code for the pairing code and connects with it (null: MoPilot refused it); pairing: the code
   *   the extension has; held: the user pressed Disconnect, so nothing is asked until Connect
   */
  constructor(o) {
    this.o = o;
    /** @type {boolean | null} Chrome had no native host for it when it was last asked; null: not asked yet */
    this.missing = null;
    /** ...because its administrator allows none, whatever is installed */
    this.barred = false;
    /** @type {Promise<any> | null} the message that finds out whether there is a host here: one, whoever asks */
    this.looking = null;
    /** @type {Promise<boolean>} whether every MoPilot for this system has a native host */
    this.hosted = o.chrome.runtime.getPlatformInfo().then(
      (/** @type {{ os: string }} */ p) => p.os === 'mac',
      (/** @type {unknown} */ error) => (o.log('read which system this is', error), true),
    );
    /** MoPilot runs, but not where the code the extension has says (another program had its port): it is asked for another */
    this.stale = false;
    /** @type {'user' | 'page' | null} who asked for a pairing, until MoPilot has heard it */
    this.by = null;
    /** @type {Promise<number | null> | null} the pairing under way: overlapping asks share it */
    this.pairing = null;
    /** "Open MoPilot": since when the host is starting it, and the timer that asks again */
    this.launching = { since: 0, timer: /** @type {any} */ (null) };
    /** While MoPilot asks the user: since when, the timer that asks the host again, and the claims traded in vain since. */
    this.waiting = { since: 0, timer: /** @type {any} */ (null), silent: false, failed: 0, retrying: 0 };
  }

  /** A message went to the host, or didn't (`error`: what Chrome says of it). */
  #heard = (/** @type {any} */ error) => {
    const why = String(error?.message);
    this.barred = HOST_BARRED.test(why);
    this.missing = this.barred || HOST_MISSING.test(why);
  };

  /**
   * What the extension's pages show of it. asking: MoPilot shows the user its question now; missing: MoPilot isn't on this Mac;
   * byHand: there is no host here, or none MoPilot trusts (refused: it runs, and said so), so the user connects from MoPilot.
   */
  async facts() {
    const refused = this.waiting.retrying > 0 && this.o.now() - this.waiting.retrying >= REFUSED_MS;
    const hosted = (await this.hosted) && !this.barred && !refused;
    // a page is about to say what the user can do, which on this system depends on a host nobody asked for yet
    if (!hosted && this.missing === null && HELPED.has(this.o.client().status)) await (this.looking ??= this.#tell({ type: 'look' }));
    const { status } = this.o.client();
    const none = (refused || (this.missing ?? !hosted)) && HELPED.has(status);
    return {
      asking: this.waiting.since > 0,
      ...(this.launching.since ? { starting: true } : {}),
      ...(none && !hosted ? { byHand: true } : {}),
      ...(none && refused ? { refused: true } : {}),
      ...(none && hosted && status !== 'unauthorized' ? { missing: true } : {}),
    };
  }

  /** Has MoPilot open what the extension names, itself (`app`) or a chat with a sample task (`try`); null without an answer. @param {string} what @returns {Promise<any>} */
  open(what) {
    return this.#tell({ type: 'open', what });
  }

  /** What the host answers to `message`; null without an answer. MoPilot does nothing on a type it doesn't know. @param {object} message @returns {Promise<any>} */
  async #tell(message) {
    try {
      const answer = await this.o.chrome.runtime.sendNativeMessage(NATIVE_HOST, { protocol: PROTOCOL_VERSION, ...message });
      this.#heard(null);
      return answer;
    } catch (error) {
      this.#heard(error);
      return null;
    }
  }

  /** Asks the host to open MoPilot, starting it when it isn't running; again every second for 30 s while it starts. */
  async launch() {
    const answer = await this.open('app');
    const now = this.o.now();
    const { launching } = this;
    // gives up only 30 s after the first "starting" (none yet: since is 0, which a real clock is always far past)
    if (answer?.type === 'opened' || answer?.starting !== true || (launching.since > 0 && now - launching.since >= LAUNCH_FOR_MS)) {
      launching.since = 0;
      // it is up: connect now rather than at the next retry, and ask it for the pairing it may now offer
      if (answer?.type === 'opened') {
        const client = this.o.client();
        if (client.status !== 'connected') await client.reset();
        await client.settled(TRY_MS);
        await this.pair({ there: true, by: 'user' });
      }
      return answer?.type === 'opened';
    }
    launching.since ||= now;
    launching.timer ??= this.o.timers.setTimeout(() => {
      launching.timer = null;
      void this.launch().catch((error) => this.o.log('open MoPilot', error));
    }, LAUNCH_AGAIN_MS);
    return true;
  }

  /** Tries MoPilot now with the code the extension has, rather than at its next retry; resolves once that try is over. */
  async reach() {
    const client = this.o.client();
    await client.connect();
    await client.settled(TRY_MS);
  }

  /** The user pressed Connect, or MoPilot opened the page for its host: with the code it has, or else with another one, which MoPilot asks the user about. */
  async connect(/** @type {'user' | 'page'} */ by) {
    await this.reach();
    const asking = !!this.pairing;
    await this.pair({ there: true, by });
    // the ask that was on its way already didn't say who asks now
    if (asking && this.by) await this.pair({ there: true });
    // no answer from the host at all: MoPilot isn't running, so it starts, and is asked once it is up
    if (by === 'user' && this.waiting.silent) await this.launch();
  }

  /**
   * Pairs through the host; resolves with the port, or null. Only while the extension needs it and the user
   * didn't press Disconnect; MoPilot hands over a pairing only once the user allowed it there. `there`: MoPilot runs, so
   * a code that reaches nobody is no good any more (#6653). By itself an extension that reaches nobody asks for nothing:
   * MoPilot is closed most of those times, and would ask the user as it starts.
   * `by`: as in askHost; a press outweighs the page.
   * @param {{ there?: boolean, by?: 'user' | 'page' }} [o]
   * @returns {Promise<number | null>}
   */
  pair({ there = false, by } = {}) {
    const { status } = this.o.client();
    this.waiting.silent = false;
    if (there) this.stale = UNANSWERED.has(status);
    if (this.o.held() || !(this.stale || NEEDS_PAIRING.has(status))) {
      // nothing to ask: who asked goes with it, and doesn't stand behind a later ask
      this.by = null;
      return Promise.resolve(null);
    }
    if (by && this.by !== 'user') this.by = by;
    this.pairing ??= this.#ask().finally(() => {
      this.pairing = null;
    });
    return this.pairing;
  }

  /** The extension connected: the code it has is good, and whoever asked for one has what they wanted. */
  connected() {
    this.stale = false;
    this.by = null;
  }

  async #ask() {
    const has = this.stale ? await this.o.pairing() : null;
    const { by } = this;
    this.by = null;
    const answer = await askHost(this.o.chrome, { auto: true, port: has?.port, by, heard: this.#heard });
    // a host MoPilot turned away passed nothing on: the next ask says it again
    if (answer === RETRY) this.by ??= by;
    return this.#answered(answer);
  }

  /** Asks the host again in ASK_AGAIN_MS (once at a time), instead of waiting for the next reconnect alarm. */
  #again() {
    this.waiting.timer ??= this.o.timers.setTimeout(() => {
      this.waiting.timer = null;
      void this.pair().catch((error) => this.o.log("pair through MoPilot's native host", error));
    }, ASK_AGAIN_MS);
  }

  /**
   * The host's answer: a claim is traded (a trade that fails, as when the app's socket isn't taking connections yet, asks
   * the host again, for CLAIM_TRIES at most, since the user's Allow is not asked twice); PENDING asks again shortly, for
   * ASK_FOR_MS at most; RETRY (MoPilot could not vouch for the host this time) asks again the same way, for the same
   * time, and leaves the user's question as it is; anything else ends the wait.
   * @param {Awaited<ReturnType<typeof askHost>>} c
   * @returns {Promise<number | null>}
   */
  async #answered(c) {
    const { waiting } = this;
    const now = this.o.now();
    if (c === RETRY) {
      waiting.silent = false;
      waiting.retrying ||= now;
      if (now - waiting.retrying < ASK_FOR_MS) this.#again();
      return null;
    }
    waiting.retrying = 0;
    // no answer at all: MoPilot isn't running (or its host isn't installed), so Connect may start it
    waiting.silent = c === null;
    if (c === PENDING) {
      waiting.since ||= now;
      if (now - waiting.since < ASK_FOR_MS) this.#again();
      return null;
    }
    waiting.since = 0;
    const port = c ? await this.o.claim(/** @type {{ port: number, token: string }} */ (c)) : null;
    if (c && port === null) {
      if (++waiting.failed < CLAIM_TRIES) this.#again();
      return null;
    }
    waiting.failed = 0;
    this.stale = false;
    return port;
  }
}
