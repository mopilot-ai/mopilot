// The event stream of one `opencode serve` (`GET /api/event`, SSE). It is volatile: what happens while it is down is never
// sent again, so it reconnects and says so (`onGap`), and its reader catches up over REST.
const { clock } = require('../../../platform/ports/clock.cjs');
const { noteIgnored } = require('../../../ignored.cjs');
const { OPERATIONS } = require('./operations.gen.cjs');

const RETRY_MS = [100, 250, 500, 1000, 2000];
/** Reconnects in a row that gave nothing before the stream counts as lost. */
const MAX_FAILURES = 10;
/** A connection that stayed up this long worked, though it carried no event. */
const STABLE_MS = 5000;
const CONNECT_TIMEOUT_MS = 15_000;

/**
 * Feeds SSE text in; calls `onData` with each event block's data (its `data:` lines joined). Comments and other fields are
 * skipped.
 * @param {(data: string) => void} onData
 */
function sseReader(onData) {
  let rest = '';
  return (/** @type {string} */ text) => {
    rest += text;
    const blocks = rest.split(/\r?\n\r?\n/);
    rest = /** @type {string} */ (blocks.pop());
    for (const block of blocks) {
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(line.startsWith('data: ') ? 6 : 5))
        .join('\n');
      if (data) onData(data);
    }
  };
}

/**
 * Follows the server's events until closed.
 * @param {object} o
 * @param {{ origin: string, authorization: string, fetch: typeof globalThis.fetch }} o.client
 * @param {(event: any) => void} o.onEvent every event, `server.connected` aside
 * @param {() => void} [o.onGap] it connected again: events were missed
 * @param {(error: Error) => void} [o.onLost] it can't be followed any more
 * @param {(ms: number) => Promise<void>} [o.sleep]
 * @returns {{ ready: Promise<void>, close: () => void }} ready: the first connection is up
 */
function followEvents({ client, onEvent, onGap, onLost, sleep = (ms) => new Promise((r) => clock.setTimeout(r, ms)) }) {
  let closed = false;
  let connected = false;
  /** @type {AbortController | null} */
  let current = null;
  /** @type {any} */
  let up;
  /** @type {any} */
  let down;
  const ready = new Promise((resolve, reject) => {
    up = resolve;
    down = reject;
  });

  /** Reads one response's events until it ends. */
  async function drain(/** @type {AbortSignal} */ signal, /** @type {(data: string) => void} */ onData) {
    const res = await client.fetch(`${client.origin}${OPERATIONS['event.subscribe'].path}`, {
      headers: { authorization: client.authorization, accept: 'text/event-stream' },
      signal,
    });
    if (!res.ok || !res.body) throw new Error(`opencode refused its event stream (${res.status})`);
    const read = sseReader(onData);
    const decoder = new TextDecoder();
    for await (const chunk of /** @type {AsyncIterable<Uint8Array>} */ (/** @type {unknown} */ (res.body)))
      read(decoder.decode(chunk, { stream: true }));
  }

  /** Hands one event to its reader. One it can't read costs that event, as in the translators, never the stream. */
  function deliver(/** @type {() => void} */ read) {
    if (closed) return;
    try {
      read();
    } catch (error) {
      noteIgnored('read an opencode event', error);
    }
  }

  /** One connection, until it ends. Resolves with whether it worked and why it ended. */
  async function connection() {
    const abort = new AbortController();
    current = abort;
    const slow = clock.setTimeout(() => abort.abort(new Error('opencode sent no events in time')), CONNECT_TIMEOUT_MS);
    const startedAt = clock.now();
    let came = false;
    let carried = false;
    const error = await drain(abort.signal, (data) =>
      deliver(() => {
        const event = JSON.parse(data);
        if (event?.type !== 'server.connected') {
          carried = true;
          return onEvent(event);
        }
        came = true;
        clock.clearTimeout(slow);
        if (connected) onGap?.();
        else {
          connected = true;
          up(undefined);
        }
      }),
    ).then(
      () => new Error('opencode ended its event stream'),
      (/** @type {Error} */ e) => e,
    );
    clock.clearTimeout(slow);
    abort.abort();
    // a stream that only says hello and ends is not working: it backs off, and in the end counts as lost
    return { worked: carried || (came && clock.now() - startedAt >= STABLE_MS), error };
  }

  async function run() {
    let failures = 0;
    while (!closed) {
      const { worked, error } = await connection();
      if (closed) return;
      // a server that was never reached fails the start at once
      if (!connected) return down(error);
      failures = worked ? 0 : failures + 1;
      if (failures >= MAX_FAILURES) return onLost?.(error);
      noteIgnored("follow opencode's events", error);
      await sleep(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
    }
  }
  void run().catch((error) => {
    // a wait that fails ends the following: its owner ends the process
    down(error);
    onLost?.(error);
  });

  return {
    ready: /** @type {Promise<void>} */ (ready),
    close() {
      closed = true;
      current?.abort();
      down(new Error('opencode serve was stopped'));
    },
  };
}

module.exports = { followEvents, sseReader, MAX_FAILURES, CONNECT_TIMEOUT_MS, STABLE_MS };
