// A second socket to the relay, opened beside one that does not answer (electron/remote/relayClient.cjs).
const { noteIgnored } = require('../ignored.cjs');

/** @typedef {import('./relayClient.cjs').RelaySocket} RelaySocket */

/** @param {RelaySocket | null | undefined} socket @param {number} [code] */
function endSocket(socket, code = 1000) {
  try {
    socket?.close(code);
  } catch (error) {
    noteIgnored('close the relay socket', error);
  }
}

/**
 * It is never broken off because the first one spoke after all: the relay gives it the first one's place as soon as it accepts it, which is known here only a moment later,
 * and would then report a computer that has gone. So once it is made it becomes the connection when it speaks; the first one serves until then.
 */
class RelaySpare {
  /**
   * @param {object} o
   * @param {() => Promise<string | null>} o.token
   * @param {(token: string) => RelaySocket | null} o.make a socket on its way to the relay
   * @param {(socket: RelaySocket, data: unknown) => void} o.speaks it said its first words
   * @param {number} o.waitMs so long it has to say them
   * @param {number} o.staleCode closes a line that is given up for another one
   */
  constructor(o) {
    this.o = o;
    /** @type {{ socket?: RelaySocket, timer?: ReturnType<typeof setTimeout> } | null} */
    this.one = null;
  }

  get socket() {
    return this.one?.socket ?? null;
  }

  /** Opens it, unless there is one. When that fails there is none, and the next call tries again. */
  async open() {
    if (this.one) return;
    /** @type {NonNullable<RelaySpare['one']>} */
    const one = (this.one = {});
    // a process that was held up (a sleep, a busy computer) runs its timers before it reads what came meanwhile
    await new Promise((read) => setImmediate(read));
    const token = this.one === one && (await this.o.token());
    if (this.one !== one) return;
    const socket = token && this.o.make(token);
    if (!socket) return void (this.one = null);
    one.socket = socket;
    one.timer = setTimeout(() => this.drop(), this.o.waitMs);
    socket.onerror = () => this.one === one && noteIgnored('open a second relay socket', new Error('socket error'));
    socket.onclose = () => this.one === one && this.drop();
    socket.onmessage = (e) => this.one === one && this.o.speaks(socket, e.data);
  }

  /** Hands it over: it is the connection from now on. */
  give() {
    const { socket } = this;
    clearTimeout(this.one?.timer);
    this.one = null;
    return socket;
  }

  /** No second one is needed, unless it is made already. */
  spared() {
    if (!this.socket) this.give();
  }

  /** Closes it: it said nothing in its time, or the whole connection ends or starts over. @param {number} [code] */
  drop(code = this.o.staleCode) {
    endSocket(this.give(), code);
  }
}

module.exports = { RelaySpare, endSocket };
