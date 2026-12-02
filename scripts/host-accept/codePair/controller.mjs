// The controlling Mac of the code-pairing journey (`--milestone CP`, R2b of #5576): the app's own pieces without its window, on the machine that runs the acceptance run: its identity key (pairingClient.cjs), its relay paths and host lane on the test relay (relayPaths.cjs), and the app's wiring of the pairing client (codePairWiring.cjs) with `host.codePair` on. Once paired it reaches the Host only through the relay tunnel, as the app does for a machine it has no SSH path to.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { helloParams } from '../../../shared/host/schema.mjs';
import { expect } from '../steps.mjs';
import { lineClient } from '../wire.mjs';

const require = createRequire(import.meta.url);

/** An SSH path that never comes up: the controller has none to the machine, as a Mac on another network. @param {string} dir */
export function noSsh(dir) {
  const t = {
    localSocket: path.join(dir, 'ssh.sock'),
    state: /** @type {const} */ ('offline'),
    reason: 'no SSH path to a Mac paired by code',
    onState: () => () => undefined,
    acquire: () => ({ socketPath: t.localSocket, ready: new Promise(() => undefined), release: () => undefined }),
    fail: () => undefined,
    close: () => undefined,
  };
  return { get: () => t, closeAll: () => undefined };
}

/** A line client over a local socket (the relay tunnel's). @param {string} socketPath @param {{ tap?: any }} [o] */
export function socketClient(socketPath, { tap } = {}) {
  const socket = net.connect(socketPath);
  socket.setEncoding('utf8');
  socket.on('error', () => undefined);
  const closed = new Promise((resolve) => socket.on('close', () => resolve(undefined)));
  const c = lineClient(
    {
      write: (text) => socket.write(text),
      onData: (fn) => socket.on('data', (chunk) => fn(String(chunk))),
      kill: () => socket.destroy(),
      closed,
    },
    { tap, timeoutMs: 30_000 },
  );
  return Object.assign(c, { closed });
}

/**
 * What `promise` settles to, or false when it has not within `ms`; its timer goes either way, so nothing of the wait outlives it.
 * @template T @param {Promise<T>} promise @param {number} ms @returns {Promise<T | false>}
 */
export async function within(promise, ms) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  try {
    return await Promise.race([promise, new Promise((/** @type {(v: false) => void} */ r) => (timer = setTimeout(() => r(false), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/** How long a tunnel is given to come up through the relay. */
export const TUNNEL_MS = 20_000;

/**
 * Mac A: the app's pairing by code and relay paths in this process, on the test relay under its own account.
 * @param {{ dir: string, relay: { wsUrl: string, sign: (account: string, device: string) => Promise<string> }, keySafe: any, name?: string }} o
 */
export function createController({ dir, relay, keySafe, name = 'Mac A (accept)' }) {
  const { loadIdentity, authenticate } = require('../../../electron/host/pairingClient.cjs');
  const { createRelayPaths } = require('../../../electron/host/relayPaths.cjs');
  const { createCodePairWiring } = require('../../../electron/host/codePairWiring.cjs');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const identity = loadIdentity(path.join(dir, 'identity.json'), keySafe);
  const paths = createRelayPaths({
    dir,
    // only the test relay: never the build's own (relayPaths falls back to MoPilot's when `url` names none)
    url: () => relay.wsUrl,
    getToken: () => relay.sign('acct-a', 'mac-a'),
    safeStorage: keySafe,
  });
  /** @type {any[]} */
  const machines = [];
  const pairing = createCodePairWiring({
    dir,
    relay: paths,
    registry: { add: (/** @type {any} */ m) => void machines.push(m) },
    key: () => identity,
    enabled: () => true,
    name: () => name,
  });
  const pool = paths.pool(noSsh(dir), dir);
  return {
    identity,
    machines,
    paths,
    /** What the person types: the run's answer, as the dialog gets it. @param {string} code */
    addByCode: (code) => pairing.addByCode(code),
    /**
     * A connection to the machine through its relay tunnel, authenticated with this Mac's key and said hello; null when the tunnel does not come up.
     * @param {string} id the machine's id (`relay:<hostId>`) @param {{ tap?: any, ms?: number }} [o]
     */
    async connect(id, { tap, ms = TUNNEL_MS } = {}) {
      const lease = pool.get({ destination: id, remoteSocket: '/unused', sshArgs: [] }).acquire();
      const up = await within(lease.ready, ms);
      if (!up) {
        lease.release();
        return null;
      }
      const c = socketClient(lease.socketPath, { tap });
      const end = c.close;
      const close = () => (end(), lease.release());
      try {
        await authenticate((/** @type {string} */ m, /** @type {object | undefined} */ p) => c.request(m, p), identity);
        const hello = await c.request('host.hello', helloParams());
        expect(hello.agreed, 'The Host and Mac A agree on no version.');
      } catch (error) {
        close();
        throw error;
      }
      return Object.assign(c, { close });
    },
    close() {
      pool.closeAll();
      paths.dispose();
    },
  };
}
