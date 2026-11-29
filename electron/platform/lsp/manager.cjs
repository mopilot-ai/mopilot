// Language servers for the Files pane editor: one process per window, folder and server, started from the user's own install when a file of its language opens (never installed by MoPilot), its messages framed both ways, and stopped when the window closes it or goes.
'use strict';
const crypto = require('node:crypto');
const { frame, createReader } = require('./framing.cjs');
const { serverForLanguage } = require('../../../shared/languageServers.mjs');

/** The most of a server's stderr kept, for saying why it stopped. */
const STDERR_TAIL = 2000;

/**
 * @typedef {{ write(chunk: Buffer): unknown }} Writable
 * @typedef {{ stdin: Writable & { on(event: string, cb: (e: Error) => void): unknown }, stdout: { on(event: 'data', cb: (b: Buffer) => void): unknown },
 *   stderr: { on(event: 'data', cb: (b: Buffer) => void): unknown }, on(event: string, cb: (...a: any[]) => void): unknown }} ServerProcess
 * @typedef {{ ok: true, id: string, server: string, languageId: string }
 *   | { ok: false, reason: 'unsupported' }
 *   | { ok: false, reason: 'missing', server: { id: string, name: string, install: string } }
 *   | { ok: false, reason: 'failed', server: { id: string, name: string, install: string }, message: string }} OpenResult
 */

/**
 * @param {{
 *   resolve: (commands: string[]) => string | null,
 *   start: (bin: string, args: string[], cwd: string) => ServerProcess,
 *   stop: (proc: ServerProcess) => void,
 *   deliver: (owner: number, id: string, json: string) => void,
 *   ended: (owner: number, id: string, message: string) => void,
 * }} deps
 */
function createLspManager({ resolve, start, stop, deliver, ended }) {
  /** @type {Map<string, { id: string, key: string, owner: number, proc: ServerProcess, server: string, languageId: string, closing: boolean, gone: boolean }>} */
  const byId = new Map();
  /** @type {Map<string, string>} */
  const byKey = new Map();
  const keyOf = (owner, root, server) => JSON.stringify([owner, root, server]);
  const summary = (s) => ({ id: s.id, name: s.name, install: s.install });

  const forget = (conn) => {
    byId.delete(conn.id);
    if (byKey.get(conn.key) === conn.id) byKey.delete(conn.key);
  };

  return {
    /**
     * The server for `lang` files under `root`, for window `owner`: the one already running there, else a new one.
     * @param {{ owner: number, root: string, lang: string }} req @returns {OpenResult}
     */
    open({ owner, root, lang }) {
      const found = serverForLanguage(lang);
      if (!found) return { ok: false, reason: 'unsupported' };
      const { server, languageId } = found;
      const key = keyOf(owner, root, server.id);
      const running = byKey.get(key);
      if (running) return { ok: true, id: running, server: server.id, languageId };
      const bin = resolve(server.commands);
      if (!bin) return { ok: false, reason: 'missing', server: summary(server) };
      let proc;
      try {
        proc = start(bin, server.args, root);
      } catch (error) {
        return { ok: false, reason: 'failed', server: summary(server), message: String(/** @type {any} */ (error)?.message ?? error) };
      }
      const id = crypto.randomUUID();
      const conn = { id, key, owner, proc, server: server.id, languageId, closing: false, gone: false };
      byId.set(id, conn);
      byKey.set(key, id);
      let stderr = '';
      const end = (message) => {
        if (conn.gone) return;
        conn.gone = true;
        forget(conn);
        if (!conn.closing) ended(owner, id, message);
      };
      const reader = createReader({
        onMessage: (json) => !conn.gone && deliver(owner, id, json),
        onError: (message) => {
          end(message);
          stop(proc);
        },
      });
      proc.stdout.on('data', (chunk) => reader.push(chunk));
      proc.stderr.on('data', (chunk) => (stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_TAIL)));
      // a write after the server went (EPIPE) is the exit's to report
      proc.stdin.on('error', () => undefined);
      proc.on('error', (error) => end(`${server.name} could not start: ${error.message}`));
      proc.on('exit', (code, signal) => {
        const last = stderr.trim().split('\n').at(-1);
        end(`${server.name} stopped (${signal ?? `exit code ${code}`})${last ? `: ${last}` : ''}`);
      });
      return { ok: true, id, server: server.id, languageId };
    },
    /** Passes a message from window `owner` to its server; false when it is not that window's or has stopped. */
    send(owner, id, json) {
      const conn = byId.get(id);
      if (!conn || conn.owner !== owner || typeof json !== 'string') return false;
      conn.proc.stdin.write(frame(json));
      return true;
    },
    /** Stops window `owner`'s server `id`. */
    close(owner, id) {
      const conn = byId.get(id);
      if (!conn || conn.owner !== owner) return false;
      conn.closing = true;
      forget(conn);
      stop(conn.proc);
      return true;
    },
    /** Stops every server window `owner` started (it closed or reloaded). */
    closeOwner(owner) {
      for (const conn of [...byId.values()]) if (conn.owner === owner) this.close(owner, conn.id);
    },
    /** Stops every server (the app quits). */
    closeAll() {
      for (const conn of [...byId.values()]) this.close(conn.owner, conn.id);
    },
    /** How many servers run (for tests and diagnostics). */
    get size() {
      return byId.size;
    },
  };
}

module.exports = { createLspManager, STDERR_TAIL };
