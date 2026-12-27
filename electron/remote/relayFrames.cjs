// The frames given to the relay connection that the relay does not surely hold: those that wait for the connection to open, and those sent that it has not confirmed, which go again on the next one (electron/remote/relayClient.cjs).
/** So many are kept: the relay takes that many at once from a connection that has just opened (relay/src/limits.mjs frameBurst). */
const MAX_QUEUED = 200;
/** Sent frames are kept up to this many characters: a big download on its way is not held twice. */
const MAX_KEPT = 8_000_000;

/** @typedef {{ pair: string, ctr: number, text: string, out: boolean }} Kept `out`: it was sent on some connection */

class RelayFrames {
  /** @param {boolean} again a sent frame is kept until the relay confirms it; false for sessions that start over with each connection */
  constructor(again) {
    this.again = again;
    /** @type {Kept[]} oldest first */
    this.list = [];
    /** Pairs that may miss something, with the counter whose confirmation says that they do not. @type {Map<string, number>} */
    this.missing = new Map();
  }

  /** A frame for the next open connection; false when too many wait. The oldest sent one makes room: what was sent may have arrived. @param {{ pair: string, ctr: number }} frame @param {string} text */
  wait({ pair, ctr }, text) {
    if (this.list.length >= MAX_QUEUED && !(/** @type {Kept} */ (this.list[0]).out)) return this.missing.set(pair, Infinity), false;
    this.list.push({ pair, ctr, text, out: false });
    this.#trim();
    return true;
  }

  /** A frame that has just been sent. @param {{ pair: string, ctr: number }} frame @param {string} text */
  sent({ pair, ctr }, text) {
    if (!this.#stays(ctr)) return;
    this.list.push({ pair, ctr, text, out: true });
    this.#trim();
  }

  /** Forgets the oldest sent frames over the limits. */
  #trim() {
    let size = this.list.reduce((n, f) => n + f.text.length, 0);
    while (this.list[0]?.out && (this.list.length > MAX_QUEUED || size > MAX_KEPT)) {
      const { pair, ctr, text } = /** @type {Kept} */ (this.list.shift());
      size -= text.length;
      this.missing.set(pair, Math.max(ctr, this.missing.get(pair) ?? 0));
    }
  }

  /** The relay holds this frame or refused it. It takes a connection's frames in order, so the pair's earlier ones are settled too; no counter: all of them. @param {string} pair @param {number} [ctr] */
  settled(pair, ctr = Infinity) {
    this.list = this.list.filter((f) => f.pair !== pair || f.ctr > ctr);
    if ((this.missing.get(pair) ?? Infinity) <= ctr) this.missing.delete(pair);
  }

  /** The pairs whose phone has to read again: a frame of theirs was given up before anything said that it arrived. Each is named once; asked when a connection has opened. */
  holes() {
    const pairs = [...this.missing.keys()];
    this.missing.clear();
    return pairs;
  }

  /** What goes out on the connection that has just opened. @param {boolean} keeps this relay keeps frames until they are read, so one that it holds already is not delivered twice @returns {string[]} */
  opened(keeps) {
    const go = this.list.filter((f) => keeps || !f.out);
    this.list = go.filter((f) => keeps && this.#stays(f.ctr));
    for (const f of go) f.out = true;
    return go.map((f) => f.text);
  }

  clear() {
    this.list = [];
    this.missing.clear();
  }

  /** A pairing hello (counter 0) has tries of its own. */
  #stays(/** @type {number} */ ctr) {
    return this.again && ctr > 0;
  }
}

module.exports = { RelayFrames, MAX_QUEUED, MAX_KEPT };
