// The harnesses a chat can run on, as the side panel lists them (sidePanel.mjs): the new chat's select and the model menu's Harness rows, read when the panel loads and asked again each time the model menu opens, so a harness that wasn't ready at load (Codex still starting, a check that failed once) is offered once it is.

/** The harness the panel picked last, when MoPilot still offers it; else the first. */
export function pickHarness(/** @type {{ id: string }[]} */ list, /** @type {unknown} */ last) {
  return list.find((h) => h.id === last)?.id ?? list[0]?.id ?? '';
}

/** How soon a list that couldn't be read is asked for again. */
export const HARNESS_AGAIN_MS = 5_000;

export class PanelHarnesses {
  /**
   * @param {object} o
   * @param {any} o.document
   * @param {any} o.select the new chat's harness select
   * @param {(method: string, params?: object) => Promise<any>} o.request one request to MoPilot
   * @param {(list: { id: string, label: string }[]) => void} o.setMenu the model menu's Harness rows
   * @param {(what: string, error: unknown) => void} o.log a failure, on the panel's error line
   * @param {() => Promise<unknown>} o.last the harness the last new chat was started on
   * @param {(text: string, retry?: () => unknown) => void} o.onError says why there is no list
   * @param {(text: string) => void} o.onOver takes that back
   * @param {() => void} o.onRead the list was read, or couldn't be
   * @param {() => boolean} o.connected MoPilot is there to be asked again
   * @param {() => void} o.onLost it isn't: the next connection asks
   * @param {any} o.timers the page's window
   */
  constructor(o) {
    this.o = o;
    /** the questions so far, and the latest one whose answer counted: an older one's never replaces a newer one's */
    this.asked = 0;
    this.heard = 0;
    /** @type {any} the next `load` by itself */
    this.again = null;
    /** why there is no list, as the panel says it */
    this.said = '';
  }

  /**
   * Reads the list for the next new chat, on the harness the last one was started on. Why there is none is said until
   * there is one: no harness can start a chat (Retry asks again), or the read failed (a harness slow to answer the first
   * time), which is asked again by itself.
   */
  async load() {
    const n = ++this.asked;
    try {
      const { harnesses = [] } = await this.o.request('harnesses');
      const last = await this.o.last();
      if (!this.#counts(n)) return;
      this.apply(harnesses, last);
      if (harnesses.length) this.#say('');
      else this.#say('No harness can start a chat now. Check Settings in MoPilot.', () => this.load());
    } catch (e) {
      if (!this.#counts(n)) return;
      this.again = this.o.timers.setTimeout(() => (this.o.connected() ? void this.load() : this.o.onLost()), HARNESS_AGAIN_MS);
      this.#say(String(/** @type {Error} */ (e).message));
    }
    this.o.onRead();
  }

  /** Whether question `n`'s answer still counts; if so there is nothing left to ask by itself. */
  #counts(/** @type {number} */ n) {
    if (n < this.heard) return false;
    this.heard = n;
    this.o.timers.clearTimeout(this.again);
    return true;
  }

  /** Says why there is no list in place of what it said before; '' once there is one. */
  #say(/** @type {string} */ text, /** @type {(() => unknown) | undefined} */ retry = undefined) {
    this.o.onOver(this.said);
    this.said = text;
    if (text) this.o.onError(text, retry);
  }

  /** The list into the select (its pick kept when still offered, else `keep`'s or the first) and the model menu. */
  apply(/** @type {{ id: string, label: string }[]} */ harnesses, /** @type {unknown} */ keep) {
    const { document, select } = this.o;
    select.replaceChildren(
      ...harnesses.map((h) => {
        const option = document.createElement('option');
        option.value = h.id;
        option.textContent = h.label;
        return option;
      }),
    );
    select.value = pickHarness(harnesses, keep);
    this.o.setMenu(harnesses);
  }

  /** Asks again, keeping the harness the next new chat is on. An answer with none leaves the list as it was, rather than emptying the menu. */
  async refresh() {
    const n = ++this.asked;
    try {
      const { harnesses = [] } = await this.o.request('harnesses');
      if (!harnesses.length || !this.#counts(n)) return;
      this.apply(harnesses, this.o.select.value);
      this.#say('');
    } catch (e) {
      this.o.log('read the harnesses again', e);
    }
  }
}
