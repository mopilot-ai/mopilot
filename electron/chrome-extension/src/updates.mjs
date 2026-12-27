// Extension updates (#1986): one Chrome downloaded is applied once no agent holds a tab, as ChatGPT's reloads when idle, and Update extension asks Chrome for one now.
//
// The connection's keepalive keeps the service worker from ever going idle, so without this Chrome would hold a
// downloaded update until the browser restarts. A reload in the middle of an agent's turn would drop its tabs, so it
// waits for the last held tab to be let go (`idle`), checked again with each reconnect alarm. While MoPilot needs a
// newer extension no agent works in a tab, and the tabs their chats still hold must not keep that extension away.

/** What Update extension says when Chrome has nothing newer to install yet. */
export const NO_UPDATE = 'No newer version is available yet. Chrome checks every few hours; try again later.';

/** How long a newer version Chrome found may take to arrive; after that, Update extension asks Chrome again. */
export const DOWNLOAD_MS = 120_000;

export class Updates {
  /**
   * @param {{ chrome: any, idle: () => boolean, log: (what: string, error: unknown) => void }} o idle: no agent works in a tab
   */
  constructor(o) {
    this.o = o;
    /** an update Chrome downloaded is waiting to be applied */
    this.pending = false;
    /** when Chrome found a newer version, which it downloads by itself */
    this.found = Number.NEGATIVE_INFINITY;
    /** @type {Promise<string | null> | null} the question to Chrome under way */
    this.asking = null;
    o.chrome.runtime.onUpdateAvailable.addListener(() => {
      this.pending = true;
      this.apply();
    });
  }

  /** A newer version is on its way, so the pages say Updating… */
  get coming() {
    return this.pending || Date.now() - this.found < DOWNLOAD_MS;
  }

  /** Applies a downloaded update now when no agent works in a tab; true when it reloads. */
  apply() {
    if (!this.pending || !this.o.idle()) return false;
    this.o.chrome.runtime.reload();
    return true;
  }

  /**
   * Update extension: asks Chrome for a newer version now. Resolves with what to tell the user, or null while Chrome
   * downloads one (it is applied as it lands: onUpdateAvailable). Presses while Chrome looks share its one answer: it
   * answers a second question "throttled", as if it had none.
   * @returns {Promise<string | null>}
   */
  check() {
    this.asking ??= this.#ask().finally(() => {
      this.asking = null;
    });
    return this.asking;
  }

  async #ask() {
    if (this.apply() || this.coming) return null;
    let answer;
    try {
      answer = await this.o.chrome.runtime.requestUpdateCheck();
    } catch (error) {
      // an unpacked extension has no update URL to check
      this.o.log('check for an extension update', error);
      return NO_UPDATE;
    }
    if (answer?.status !== 'update_available') return NO_UPDATE;
    this.found = Date.now();
    return null;
  }
}
