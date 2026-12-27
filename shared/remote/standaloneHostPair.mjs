// A short-lived phone-to-Host pairing offer and sealed response, transferred by the owner at the target terminal.
import { enrollKeys, openEnroll, sealEnroll } from '../host/relayEnroll.mjs';
import { createCrypto } from './crypto.mjs';
import { fromBase64, toBase64, toHex, utf8 } from './envelope.mjs';

export const PAIR_WINDOW = 5 * 60_000;
export const MAX_HOST_PAIR_TEXT = 4096;
const KEY = /^[A-Za-z0-9+/]{43}=$/;
const HOST_KEY = /^[0-9a-f]{32}$/;
const PREFIX = 'mopilot-host-phone-v1';

/** @param {string} input @param {number} [now] */
export function readHostPairOffer(input, now = Date.now()) {
  if (input.length > MAX_HOST_PAIR_TEXT) throw new Error('Invalid phone pairing code.');
  const p = JSON.parse(input);
  if (
    p?.type !== PREFIX ||
    !Number.isSafeInteger(p.expires) ||
    p.expires <= now ||
    p.expires > now + PAIR_WINDOW ||
    typeof p.code !== 'string' ||
    !/^[A-Za-z0-9_-]{22}$/.test(p.code) ||
    typeof p.publicKey !== 'string' ||
    !/^MCowBQYDK2VwAyEA[A-Za-z0-9+/]{43}=$/.test(p.publicKey) ||
    typeof p.name !== 'string' ||
    !p.name.trim() ||
    p.name.length > 80
  )
    throw new Error('Invalid or expired phone pairing code.');
  return p;
}

/** @param {import('./crypto.mjs').Primitives} prim @param {any} offer @param {{ hostKey: string, name: string, hostPub: string, hostEphPub: string }} info */
export function sealHostPairReply(prim, offer, info) {
  const { m2p } = enrollKeys(createCrypto(prim), offer.code, offer.pairId);
  return JSON.stringify(sealEnroll(prim, m2p, offer.pairId, 'm2p', { type: PREFIX, ...info }));
}

/** @param {{ prim: import('./crypto.mjs').Primitives, publicKey: string, name: string, relayUrl: string, now?: () => number }} o */
export function makeHostPairOffer({ prim, publicKey, name, relayUrl, now = Date.now }) {
  const random = (/** @type {number} */ n) => toBase64(prim.randomBytes(n)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  const sk = prim.randomBytes(32);
  const eph = prim.randomBytes(32);
  const offer = {
    type: PREFIX,
    relayUrl,
    hostId: `h_${random(16)}`,
    pairId: `p_${random(12)}`,
    secret: random(32),
    code: random(16),
    name: name.trim().slice(0, 80) || 'Phone',
    publicKey,
    expires: now() + PAIR_WINDOW,
    appPub: toBase64(prim.x25519Base(sk)),
    appEphPub: toBase64(prim.x25519Base(eph)),
  };
  const crypto = createCrypto(prim);
  const { m2p } = enrollKeys(crypto, offer.code, offer.pairId);
  return {
    expiresAt: offer.expires,
    input: JSON.stringify(offer),
    relay: { host: offer.hostId, pair: offer.pairId, hash: toHex(prim.sha256(utf8(offer.secret))) },
    /** @param {string} reply */
    open(reply) {
      if (now() >= offer.expires) throw new Error('This pairing code expired. Make a new one.');
      if (reply.length > MAX_HOST_PAIR_TEXT) throw new Error('Invalid Host reply.');
      let frame;
      try {
        frame = JSON.parse(reply);
      } catch {
        // half a paste, or the wrong line of the terminal
        throw new Error('This is not the reply to this pairing code.');
      }
      const body = frame?.pair === offer.pairId && frame.dir === 'm2p' ? openEnroll(prim, m2p, frame) : null;
      if (
        body?.type !== PREFIX ||
        !HOST_KEY.test(body.hostKey) ||
        typeof body.name !== 'string' ||
        !body.name ||
        !KEY.test(body.hostPub) ||
        !KEY.test(body.hostEphPub)
      )
        throw new Error('This is not the reply to this pairing code.');
      const root = crypto.deriveRoot(sk, fromBase64(body.hostPub), eph, fromBase64(body.hostEphPub), 'app', offer.hostId, offer.pairId);
      return {
        machineId: `host:${body.hostKey}`,
        hostKey: /** @type {string} */ (body.hostKey),
        name: body.name.slice(0, 160),
        relayUrl,
        hostId: offer.hostId,
        pairId: offer.pairId,
        root: toBase64(root),
        standalone: true,
      };
    },
  };
}
