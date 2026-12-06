// The Node-only local Host socket client for desktop code pairing and terminal enrollment or migration.
const { clock } = require('../platform/ports/clock.cjs');
const frames = require('../../shared/host/frames.mjs');
const { helloParams } = require('../../shared/host/schema.mjs');
const ignore = () => undefined;

/** A refusal with a code the windows word (shared/host/refusalWordsCodePair.mjs). @param {string} code @param {string} [message] */
const refusal = (code, message = code) => Object.assign(new Error(message), { code });

/**
 * One CLI connection to the Host: hello, then requests by id; the Host's pushed lines (`{ event: 'codePair', … }`) go to `onPush`.
 * @param {{ socketPath: string, token: string, connect: (p: string) => import('node:net').Socket, onPush?: (m: any) => void, onClose?: () => void, report?: (e: unknown) => void, timeoutMs: number }} o
 */
function openCliLine({ socketPath, token, connect, onPush = ignore, onClose = ignore, report = ignore, timeoutMs }) {
  const socket = connect(socketPath);
  const decoder = frames.createDecoder();
  /** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void, timer: any }>} */
  const waiting = new Map();
  let next = 1;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    for (const w of waiting.values()) {
      clock.clearTimeout(w.timer);
      w.reject(refusal('host_unreachable', 'This Mac’s Host closed the connection.'));
    }
    waiting.clear();
    socket.destroy();
    onClose();
  };
  socket.on('error', close);
  socket.on('close', close);
  socket.on('data', (chunk) => {
    let messages;
    try {
      messages = decoder.push(chunk);
    } catch (error) {
      // a line this app cannot read ends the connection: the offers on it are told as ended
      report(error);
      return close();
    }
    for (const f of messages) {
      if (f.kind !== 'control') continue;
      const m = f.message;
      const w = typeof m.id === 'number' ? waiting.get(m.id) : undefined;
      if (!w) {
        if (m.event === 'codePair') onPush(m);
        continue;
      }
      waiting.delete(m.id);
      clock.clearTimeout(w.timer);
      if (m.error !== undefined) w.reject(refusal(m.code || 'failed', String(m.error)));
      else w.resolve(m.result);
    }
  });
  /** @param {string} method @param {object} params @returns {Promise<any>} */
  const request = (method, params) =>
    new Promise((resolve, reject) => {
      const id = next++;
      const timer = clock.setTimeout(() => {
        waiting.delete(id);
        reject(refusal('host_unreachable', 'This Mac’s Host did not answer.'));
      }, timeoutMs);
      waiting.set(id, { resolve, reject, timer });
      socket.write(frames.encodeControl({ id, method, params, token }));
    });
  const ready = request('host.hello', helloParams());
  return {
    request,
    ready,
    close,
    get closed() {
      return closed;
    },
  };
}

module.exports = { openCliLine };
