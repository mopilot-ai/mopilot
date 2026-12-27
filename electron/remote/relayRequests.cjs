// The requests sent over the relay connection that wait for an answer: each ends with the relay's answer or refusal, with its time limit, or with the connection (electron/remote/relayClient.cjs).
const REQUEST_TIMEOUT_MS = 10_000;

class RelayRequests {
  constructor() {
    /** @type {Map<string, { resolve: (value?: any) => void, reject: (e: Error) => void, timer: ReturnType<typeof setTimeout> }>} */
    this.waiting = new Map();
    this.nextId = 0;
  }

  /**
   * Sends one request under an id of its own; rejects when the relay refuses it, does not answer, or `send` could not send it.
   * @param {{ t: string, [k: string]: unknown }} m @param {(m: object) => boolean} send @returns {Promise<any>}
   */
  ask(m, send) {
    const rid = `r${++this.nextId}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.#end(rid, new Error('The relay did not answer')), REQUEST_TIMEOUT_MS);
      this.waiting.set(rid, { resolve, reject, timer });
      if (!send({ ...m, rid })) this.#end(rid, new Error('The relay is not connected'));
    });
  }

  /** The relay's answer to `rid`: `refusal` is its error code, null when it did what was asked. Returns whether that request was waiting. @param {unknown} rid @param {string | null} refusal @param {unknown} [value] */
  settle(rid, refusal, value) {
    return this.#end(rid, refusal && Object.assign(new Error(`The relay refused: ${refusal}`), { code: refusal }), value);
  }

  /** The connection is gone: nothing that waits is answered any more. @param {string} why */
  fail(why) {
    for (const rid of [...this.waiting.keys()]) this.#end(rid, new Error(why));
  }

  #end(/** @type {unknown} */ rid, /** @type {Error | null | ''} */ error, /** @type {unknown} */ value = undefined) {
    const w = this.waiting.get(/** @type {string} */ (rid));
    if (!w) return false;
    this.waiting.delete(/** @type {string} */ (rid));
    clearTimeout(w.timer);
    if (error) w.reject(error);
    else w.resolve(value);
    return true;
  }
}

module.exports = { RelayRequests, REQUEST_TIMEOUT_MS };
