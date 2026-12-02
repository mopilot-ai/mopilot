// The read-only path from the native-session list (#5576, Phase 4) to this Host's own Codex app-server: asked only while the app-server a chat started is up and initialized, never starting it, and given up after a bound; while it is not running, the list says so with what to do (./codexFamily.mjs wires it).
import { createRequire } from 'node:module';

import { codexRead } from './native/codexRead.mjs';

const require = createRequire(import.meta.url);
const { createCodexNativeSessions } = require('../../electron/harness/codexNativeSessions.cjs');

/** What a list says when Codex's app-server is not running: the cause and what to do (nothing is started on its behalf). */
export const NOT_STARTED_WORDS = "Codex isn't running on this Host. Start a Codex chat on this machine to list its threads.";
/** How long the app-server may take to list its threads. */
const NATIVE_LIST_MS = 10_000;

/** @param {string} message */
const notStarted = (message) =>
  Object.assign(new Error(message), { reason: 'not_started', words: NOT_STARTED_WORDS, action: 'start_codex_chat' });

/**
 * One read-only request to the family's app-server. It changes nothing of Codex: never starting it, never running `check()` (which opens the tool socket, may restart or stop an idle app-server and runs `codex login status`).
 * @param {{ proc?: unknown }} appServer the family's app-server, read at each request @param {{ down?: boolean, readyAt: number, request: (m: string, p: object, o: { timeoutMs: number }) => Promise<any> }} adapter its adapter, read at each request
 * @returns {(method: string, params: object, o?: { timeoutMs?: number }) => Promise<any>} `o.timeoutMs`: what is left of the list's budget; a request never waits longer than the bound
 */
export const nativeRequestOf = (appServer, adapter) => async (method, params, o) => {
  if (!(appServer.proc && !adapter.down && adapter.readyAt > 0)) throw notStarted("Codex isn't running on this Host.");
  return adapter.request(method, params, { timeoutMs: Math.min(NATIVE_LIST_MS, o?.timeoutMs ?? NATIVE_LIST_MS) });
};

/**
 * The threads a person started with Codex outside MoPilot, asked of the family once the Host's sessions have built it; nothing before. Its `read` pages one thread's turns the same way (./native/codexRead.mjs), refused alike while the app-server is not running.
 * @param {() => { nativeRequest: (method: string, params: object, o?: { timeoutMs?: number }) => Promise<any> } | null} current
 */
export function codexNativeSessionsFor(current) {
  /** @param {string} method @param {object} params @param {{ timeoutMs?: number }} [o] */
  const request = (method, params, o) => {
    const family = current();
    return family ? family.nativeRequest(method, params, o) : Promise.reject(notStarted('Codex has not started on this Host yet.'));
  };
  return { ...createCodexNativeSessions({ request }), read: codexRead(request) };
}
