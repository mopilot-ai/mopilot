// The language server protocol's framing on a server's stdio: each JSON message behind a Content-Length header, counted in bytes, written out and read back from chunks however the pipe splits them.
'use strict';

/** The most a single message may hold (a server's whole-project answer can be large); past it the stream is broken. */
const MAX_MESSAGE_BYTES = 64 * 1024 * 1024;
/** The most a header may hold before its blank line. */
const MAX_HEADER_BYTES = 8192;
const SEPARATOR = Buffer.from('\r\n\r\n');

/** One message as the server reads it. @param {string} json @returns {Buffer} */
function frame(json) {
  const body = Buffer.from(json, 'utf8');
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]);
}

/**
 * A reader of a server's stdout: `push` each chunk, `onMessage` gets each whole message's JSON text, and `onError` once
 * if the stream stops making sense (a header without a length, a length past the limit), after which it reads nothing.
 * @param {{ onMessage: (json: string) => void, onError: (message: string) => void, maxBytes?: number }} handlers
 */
function createReader({ onMessage, onError, maxBytes = MAX_MESSAGE_BYTES }) {
  /** @type {Buffer} */
  let pending = Buffer.alloc(0);
  let broken = false;
  /** @param {string} why */
  const fail = (why) => {
    broken = true;
    pending = Buffer.alloc(0);
    onError(`The language server sent ${why}`);
  };
  return {
    /** @param {Buffer} chunk */
    push(chunk) {
      if (broken) return;
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (!broken) {
        const end = pending.indexOf(SEPARATOR);
        if (end < 0) {
          if (pending.length > MAX_HEADER_BYTES) fail('a header with no end');
          return;
        }
        const length = /(?:^|\r\n)content-length:[ \t]*(\d+)[ \t]*(?:\r\n|$)/i.exec(pending.subarray(0, end).toString('ascii'));
        if (!length) return fail('a message with no Content-Length');
        const size = Number(length[1]);
        if (size > maxBytes) return fail(`a message of ${size} bytes, past the ${maxBytes}-byte limit`);
        const start = end + SEPARATOR.length;
        if (pending.length < start + size) return;
        const body = pending.subarray(start, start + size).toString('utf8');
        pending = pending.subarray(start + size);
        onMessage(body);
      }
    },
  };
}

module.exports = { frame, createReader, MAX_MESSAGE_BYTES, MAX_HEADER_BYTES };
