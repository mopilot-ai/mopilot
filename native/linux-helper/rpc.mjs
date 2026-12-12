// One connection of the Linux helper: newline-delimited JSON-RPC 2.0, where the first message must be `hello` with the
// launch token, replies carry the request's id and errors carry `data.reason`, as the macOS helper's Server.swift speaks it.
import { timingSafeEqual } from 'node:crypto';
import { HelperError, internal, unauthorized } from './errors.mjs';

/** The longest request line kept: main's requests are small. */
export const MAX_LINE = 1024 * 1024;

/** Constant-time comparison of the launch token; an empty one never matches. */
function tokensEqual(given, token) {
  if (typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  // the token's length is not secret; its bytes are compared in constant time
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Serves `socket` until it closes; a first message that is not a good hello, or an oversized line, closes it.
 * @param {import('node:net').Socket} socket
 * @param {{ token: string, handle: (method: string, params: any) => Promise<object>,
 *           onAuthenticated: () => void, onShutdown: () => void }} o
 */
export function serveConnection(socket, { token, handle, onAuthenticated, onShutdown }) {
  let authenticated = false;
  let buffer = Buffer.alloc(0);
  const send = (reply) => {
    if (socket.writable) socket.write(`${JSON.stringify({ jsonrpc: '2.0', ...reply })}\n`);
  };
  const fail = (id, error) => {
    // an unexpected error's own text could carry paths or what was read
    const e = error instanceof HelperError ? error : internal('the Linux helper failed');
    send({ id, error: { code: e.code, message: e.message, data: { reason: e.reason } } });
  };
  const refuse = (id) => {
    fail(id, unauthorized());
    socket.end();
  };

  const receive = (line) => {
    /** @type {any} */
    let message = null;
    try {
      message = JSON.parse(line);
    } catch {
      // answered below as a parse error
    }
    if (typeof message?.method !== 'string') {
      if (!authenticated) return refuse(null);
      return send({ id: null, error: { code: -32700, message: 'parse error' } });
    }
    const { id = null, method } = message;
    const params = message.params && typeof message.params === 'object' ? message.params : {};
    if (!authenticated) {
      if (method !== 'hello' || !tokensEqual(params.token, token)) return refuse(id);
      authenticated = true;
      onAuthenticated();
    }
    handle(method, params).then(
      (result) => {
        send({ id, result });
        if (method === 'shutdown') onShutdown();
      },
      (error) => fail(id, error),
    );
  };

  socket.on('data', (chunk) => {
    if (socket.writableEnded) return;
    buffer = Buffer.concat([buffer, /** @type {Buffer} */ (chunk)]);
    for (let end = buffer.indexOf(10); end >= 0; end = buffer.indexOf(10)) {
      const line = buffer.subarray(0, end).toString('utf8');
      buffer = buffer.subarray(end + 1);
      if (line) receive(line);
      if (socket.writableEnded) return;
    }
    if (buffer.length > MAX_LINE) socket.destroy();
  });
  socket.on('error', () => socket.destroy());
}
