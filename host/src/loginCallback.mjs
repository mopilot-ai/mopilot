// The way back of a browser sign-in on a Host: an agent that signs in with a browser (agy's `oauth-personal`) names a loopback address as the page's redirect (`redirect_uri=http://localhost:<port>/<path>`) and listens there on this machine. The person's browser is on another device, so Google's redirect lands on that device, where nothing listens. The status says where the agent listens (`callback`), the person's device hands back the address its browser was sent to, and this Host calls the agent's own listener with it: only that port and path on this machine's loopback, only with the sign-in's own `state`, only while the sign-in waits.
import { execFile } from 'node:child_process';
import http from 'node:http';

/** The addresses a loopback redirect may name. */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
/** How long the agent's listener may take to answer the call. */
const CALL_MS = 10_000;

/**
 * Where the agent behind a sign-in link listens for the redirect, or null when the link has no loopback redirect.
 * @param {string} link
 * @returns {{ port: number, path: string, state: string } | null}
 */
export function callbackOf(link) {
  try {
    const page = new URL(link);
    // an OAuth authorization request with PKCE (what a sign-in's browser page is): the verifier stays with the agent, so a code handed back is useless anywhere else
    if (page.protocol !== 'https:' || page.searchParams.get('response_type') !== 'code' || !page.searchParams.get('code_challenge'))
      return null;
    const target = new URL(page.searchParams.get('redirect_uri') ?? '');
    const port = Number(target.port);
    if (target.protocol !== 'http:' || !LOOPBACK.has(target.hostname) || !Number.isInteger(port) || port < 1024 || port > 65535)
      return null;
    // a sign-in link always carries the `state` that its redirect returns: a link without one names no redirect this Host will carry
    const state = page.searchParams.get('state');
    return state ? { port, path: target.pathname, state } : null;
  } catch {
    return null;
  }
}

/**
 * The call the person's pasted address stands for, or the reason it is not one: an address of the sign-in's own listener (same loopback host, port and path), carrying the sign-in's own `state`.
 * @param {{ port: number, path: string, state: string }} callback @param {string} text
 * @returns {{ path: string } | { reason: string }}
 */
export function callFor(callback, text) {
  let url;
  try {
    url = new URL(text.trim());
  } catch {
    return { reason: 'That is not an address. Paste the whole address your browser ended on.' };
  }
  if (url.protocol !== 'http:' || !LOOPBACK.has(url.hostname) || Number(url.port) !== callback.port || url.pathname !== callback.path)
    return { reason: 'That address is not the one this sign-in waits for. Paste the address your browser ended on after you signed in.' };
  // each of these once: a query the check reads one way and the agent another would carry what was not checked
  for (const name of ['state', 'code', 'error'])
    if (url.searchParams.getAll(name).length > 1)
      return { reason: 'That address is not a sign-in result. Paste the whole address your browser ended on.' };
  if (url.searchParams.has('code') && url.searchParams.has('error'))
    return { reason: 'That address is not a sign-in result. Paste the whole address your browser ended on.' };
  if (url.searchParams.get('state') !== callback.state)
    return { reason: 'That address belongs to another sign-in. Start the sign-in again and use its page.' };
  // what the vendor's redirect carries: the code, or the error it ended on; an address with neither is not a redirect
  if (!url.searchParams.has('code') && !url.searchParams.has('error'))
    return { reason: 'That address has no sign-in result in it. Paste the whole address your browser ended on.' };
  return { path: `${url.pathname}${url.search}` };
}

/**
 * Call the agent's listener with the redirect the person's browser got. What came of it: `taken` (it answered below 400: the agent finishes the sign-in itself), `refused` (it answered 400 or more), `down` (nothing listens: the call never arrived), `unknown` (it did not answer in time: it may well have taken it).
 * @param {{ port: number }} callback @param {string} path @param {{ request?: typeof http.request, ms?: number }} [o]
 * @returns {Promise<'taken' | 'refused' | 'down' | 'unknown'>}
 */
export function forwardCallback({ port }, path, { request = http.request, ms = CALL_MS } = {}) {
  return new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', timeout: ms }, (res) => {
      res.resume();
      resolve(Number(res.statusCode) < 400 ? 'taken' : 'refused');
    });
    // a call that was connected may have been read by the agent: only one that never connected is known not to have arrived
    const connected = () => !!req.socket && !req.socket.connecting;
    req.once('timeout', () => (req.destroy(), resolve(connected() ? 'unknown' : 'down')));
    req.once('error', (/** @type {NodeJS.ErrnoException} */ e) => resolve(e.code === 'ECONNREFUSED' || !connected() ? 'down' : 'unknown'));
    req.end();
  });
}

/**
 * Whether the listener on `port` is the agent's own: false when a process that is neither the agent nor its direct child (a worker it serves a session from) holds it; true when this machine cannot say (no `lsof`).
 * @param {{ port: number, pid?: number | null, exec?: typeof execFile }} o
 * @returns {Promise<boolean>}
 */
export function listenerIsAgent({ port, pid, exec = execFile }) {
  if (!pid) return Promise.resolve(true);
  return new Promise((resolve) =>
    exec('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-FpR'], { timeout: 3000 }, (error, stdout) => {
      if (error) return resolve(true);
      // lsof's field output: `p<pid>` then `R<parent pid>` for each process holding the port
      /** @type {{ pid: number, ppid: number }[]} */
      const held = [];
      for (const line of String(stdout).split('\n')) {
        if (line.startsWith('p')) held.push({ pid: Number(line.slice(1)), ppid: 0 });
        else if (line.startsWith('R') && held.length) held[held.length - 1].ppid = Number(line.slice(1));
      }
      resolve(held.every((h) => h.pid === pid || h.ppid === pid));
    }),
  );
}
