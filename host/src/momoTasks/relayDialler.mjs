// How MoMo's home reaches one of the user's other machines through the relay (#5474; the relay change is proposed in #5535): a socket of its own on the relay's home lane (`?as=homelink&link=`) with this Host's own relay credential, the end-to-end session of shared/host/relaySession.mjs under the root only the pinned machine shares (./linkRoot.mjs), and one stream in it speaking the Host's line protocol. It never retries on its own: anything that ends the socket or the session ends the transport, and the home client decides when to dial again.
import { createRequire } from 'node:module';
import { createNodePrimitives } from '../../../shared/remote/nodePrimitives.mjs';
import { createRelaySession } from '../../../shared/host/relaySession.mjs';
import { HostRefusal } from '../hostFs.mjs';
import { homeLinkRoot, parseHomeLink } from './linkRoot.mjs';

const require = createRequire(import.meta.url);
const { RelayClient } = require('../../../electron/remote/relayClient.cjs');

/** The relay states that end a dial: the relay refused this Host, or the socket fell back to waiting (it would retry on its own). */
const ENDED = new Set(['backoff', 'refused', 'revoked', 'stopped']);

/**
 * The Host's line protocol over one relay stream: a request is a JSON line with an id, its answer the line with that id; any other line is an event.
 * @param {import('../../../shared/host/relaySession.mjs').RelayStream} stream @param {() => void} end closes what carries the stream
 * @returns {import('./homeClient.mjs').Transport}
 */
export function streamTransport(stream, end) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  /** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void }>} */
  const waiting = new Map();
  /** @type {Set<(event: any) => void>} */
  const listeners = new Set();
  /** @type {(() => void)[]} */
  const closers = [];
  let buffer = '';
  let next = 0;
  let closed = false;

  /** @param {string} why */
  const gone = (why) => {
    if (closed) return;
    closed = true;
    // no code: the home client reads it as the connection, not the machine's answer
    for (const w of waiting.values()) w.reject(new Error(why));
    waiting.clear();
    end();
    for (const fn of closers) fn();
  };
  /** @param {string} line */
  const take = (line) => {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return gone('The machine sent something that is not the Host protocol.');
    }
    const w = typeof m?.id === 'number' ? waiting.get(m.id) : undefined;
    if (!w) return void listeners.forEach((fn) => fn(m));
    waiting.delete(m.id);
    if (m.error != null) w.reject(Object.assign(new Error(String(m.error)), { code: m.code, details: m.details }));
    else w.resolve(m.result);
  };
  stream.onData = (bytes) => {
    buffer += decoder.decode(bytes, { stream: true });
    for (let i = buffer.indexOf('\n'); i >= 0 && !closed; i = buffer.indexOf('\n')) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 1);
      take(line);
    }
    stream.consumed(bytes.length);
  };
  stream.onEnd = () => gone('The machine closed the connection.');
  stream.onReset = (why) => gone(why || 'The connection to the machine was lost.');

  return {
    request(method, params) {
      if (closed) return Promise.reject(new Error('The connection to the machine was lost.'));
      const id = ++next;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        // the window is large and the home's requests are small: a full window waits in the session, which delivers it in order
        stream.write(encoder.encode(`${JSON.stringify({ id, method, ...(params ? { params } : {}) })}\n`));
      });
    },
    onEvent(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    onClose(fn) {
      if (closed) fn();
      else closers.push(fn);
    },
    close() {
      if (!closed) stream.reset();
      gone('The connection was closed.');
    },
  };
}

/**
 * @param {object} o
 * @param {(relayHostId: string) => { relayUrl: string, secret: string } | null} o.credentialOf this Host's own relay enrollment of that relay Host id (relayLink.mjs), or null
 * @param {import('../../../shared/remote/crypto.mjs').Primitives} [o.prim]
 * @param {(url: string, headers: Record<string, string>) => any} [o.createSocket]
 * @returns {{ dial: (machine: import('./homeClient.mjs').Machine) => Promise<import('./homeClient.mjs').Transport> }}
 */
export function createRelayDialler({ credentialOf, prim = createNodePrimitives(), createSocket }) {
  return {
    async dial(machine) {
      const link = parseHomeLink(machine.link);
      const own = credentialOf(link.home);
      if (!own) throw new HostRefusal('machine_link_unknown', "This machine isn't linked to the relay MoMo uses. Allow the machine again.");
      const url = new URL(own.relayUrl);
      url.searchParams.set('as', 'homelink');
      url.searchParams.set('link', link.linkId);
      const relay = new RelayClient({
        url: () => url.toString(),
        getToken: async () => `mh1.${link.home}.${own.secret}`,
        fixedCredential: true,
        // undefined: Node's own WebSocket (the client's default)
        createSocket,
      });
      const session = createRelaySession({
        prim,
        root: homeLinkRoot(link, machine.hostId),
        pair: link.linkId,
        role: 'app',
        send: (f) => relay.state === 'open' && relay.sendFrame(f) === 'sent',
      });
      const stop = () => {
        session.close('The connection was closed.');
        relay.stop();
      };
      /** set by the executor, which runs at once @type {(why: string) => void} */
      let fail = /** @type {any} */ (undefined);
      const failed = new Promise((_, reject) => {
        fail = (why) => reject(new Error(why));
      });
      // after the dial it is only read through the race: an end later closes the session, which ends the transport
      failed.catch(() => undefined);
      relay.on('frame', (/** @type {any} */ f) => f?.pair === link.linkId && session.handleFrame(f));
      relay.on('event', (/** @type {any} */ e) => {
        if (e?.pair !== link.linkId) return;
        if (e.ev === 'peer' || e.ev === 'pair.removed') session.close(e.online ? 'The machine reconnected.' : 'The machine went away.');
      });
      relay.on('error', (/** @type {any} */ e) => {
        if (e?.code === 'peer_offline') session.close('The machine is not connected to the relay.');
      });
      const opened = new Promise((resolve) => relay.on('open', () => resolve(undefined)));
      relay.on('state', (/** @type {string} */ s) => {
        if (!ENDED.has(s)) return;
        fail('The relay connection ended.');
        session.close('The relay connection ended.');
        relay.stop();
      });
      relay.start();
      try {
        await Promise.race([opened, failed]);
        await Promise.race([session.start(), failed]);
      } catch (error) {
        stop();
        throw error;
      }
      return streamTransport(session.openStream(), stop);
    },
  };
}
