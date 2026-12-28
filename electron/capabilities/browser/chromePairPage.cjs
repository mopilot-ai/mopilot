// The page of MoPilot's extension that MoPilot opens in the user's Chrome to pair or wake it: its address has the extension ask the native host for the claim code (#1632), or carries the code where no host can be reached.
//
// MoPilot knows that it installed the host, not that Chrome may start it: a company's policy can forbid native messaging
// (NativeMessagingBlocklist) or a host the user installed (NativeMessagingUserLevelHosts), and may come from Google's cloud,
// where this computer shows none of it. A page opened for the host is then a dead end, so what tells is what happens: when
// neither the host asked nor the extension connected for SILENT_MS after it, the page opens again with the code, and so does
// every later one until either happens. The same leads on after a host that failed MoPilot's checks (#6672).
const { noteIgnored } = require('../../ignored.cjs');
const { claimUrl, hostPairUrl } = require('./chromeExtensionTransport.cjs');

/** Longer than a Chrome that starts cold on a slow disk takes; a step, which waits 45 s, still has time for the user's press. */
const SILENT_MS = 20_000;

class PairPage {
  /**
   * @param {{ openPage: (url: string, how: { ownWindow: boolean }) => unknown, offer: (user: boolean) => string, pageId?: () => string, hostRoute?: () => boolean,
   *           silentMs?: number, onSilent?: () => void }} o
   *   offer: a new one-time claim code's token, which replaces any earlier one (PairOffers); pageId: the id whose page opens;
   *   hostRoute: the native host is installed; onSilent: from now on the user goes on in Chrome, not in MoPilot
   */
  constructor(o) {
    this.o = o;
    /** nothing came of the last page that was opened for the host */
    this.silent = false;
    /** @type {any} */
    this.timer = null;
  }

  /** Whether the host hands the code over, and the user is asked in MoPilot; else the page has the code, and the user goes on there. */
  get host() {
    return !this.silent && !!this.o.hostRoute?.();
  }

  /**
   * Opens the page with a new claim code. `user`: from Settings; `wanted`: whether anybody still waits for it, asked when
   * the host stays silent.
   * @param {{ port: number, paired: boolean }} pairing @param {{ user: boolean, wanted?: () => boolean }} o
   * @returns {Promise<'opened' | 'offered'>} offered: with the code, which the user takes there
   */
  async open(pairing, { user, wanted = () => true }) {
    const token = this.o.offer(user);
    const id = this.o.pageId?.();
    const wake = pairing.paired && !user;
    const { host } = this;
    clearTimeout(this.timer);
    // from now, not once Chrome has the page: the host may ask, or the extension connect, before that
    const timer = host ? setTimeout(() => this.#unheard(pairing, user, wanted), this.o.silentMs ?? SILENT_MS) : null;
    timer?.unref?.();
    this.timer = timer;
    try {
      // a page nobody asked for comes and goes without touching the user's window, and the tab in front there
      await this.o.openPage(host ? hostPairUrl(id, wake) : claimUrl(pairing.port, token, id, wake), { ownWindow: wake });
    } catch (error) {
      clearTimeout(/** @type {any} */ (timer));
      throw error;
    }
    return host ? 'opened' : 'offered';
  }

  #unheard(/** @type {{ port: number, paired: boolean }} */ pairing, /** @type {boolean} */ user, /** @type {() => boolean} */ wanted) {
    this.silent = true;
    this.o.onSilent?.();
    if (wanted()) this.open(pairing, { user }).catch((error) => noteIgnored("open MoPilot's Chrome extension page with a code", error));
  }

  /** The host asked, or the extension connected: the host is the way again. */
  heard() {
    clearTimeout(this.timer);
    this.silent = false;
  }
}

module.exports = { PairPage, SILENT_MS };
