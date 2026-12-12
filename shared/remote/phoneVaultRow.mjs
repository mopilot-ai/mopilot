// The format of the phone vault's stored row: `{ nonce, box, ratchet? }`, the sealed boxes in it and the ratchet entries they hold.
import { fromBase64, fromUtf8, toBase64, utf8 } from './envelope.mjs';

/** The two boxes have their own associated data, so one cannot stand in for the other. */
export const aad = utf8('mopilot-phone-vault-v1');
export const ratchetAad = utf8('mopilot-phone-ratchet-v1');
export const copy = (value) => JSON.parse(JSON.stringify(value));
export const own = (object, id) => Object.prototype.hasOwnProperty.call(object, id);
const invalid = () => new Error('invalid phone vault');

/** Names the stored ratchet box, so a writer can tell whether it is still the one it knows; '' when the row has none. */
export const ratchetTag = (/** @type {any} */ env) => (env.ratchet ? String(env.ratchet.nonce) + String(env.ratchet.box) : '');

/** One pair's `{ tx, rx }`, checked and copied. */
export function entryOf(/** @type {any} */ pair) {
  for (const d of [pair?.tx, pair?.rx]) if (!d || !Number.isSafeInteger(d.ctr) || d.ctr < 0 || typeof d.chain !== 'string') throw invalid();
  return { tx: copy(pair.tx), rx: copy(pair.rx) };
}

/** Of two states of one chain, the one further on: a counter never goes back. */
export const higher = (/** @type {any} */ a, /** @type {any} */ b) => (b.ctr > a.ctr ? b : a);

/** What is written for the ratchets in memory: the send side at its reserved end, the receive side where it is. */
export const snapshot = (/** @type {{ live: Record<string, any>, want: Record<string, any> }} */ r) => ({
  v: 1,
  pairs: Object.fromEntries(Object.keys(r.live).map((id) => [id, { tx: r.want[id], rx: r.live[id].rx }])),
});

/** The sealing and reading of the row, over the given primitives. @param {import('./crypto.mjs').Primitives} prim */
export function createRowFormat(prim) {
  const openBox = (/** @type {Uint8Array} */ key, /** @type {any} */ box, /** @type {Uint8Array} */ aadBytes) => {
    if (!box || typeof box.nonce !== 'string' || typeof box.box !== 'string') throw invalid();
    const nonce = fromBase64(box.nonce);
    if (nonce.length !== 24) throw invalid();
    const plain = prim.aeadOpen(key, nonce, fromBase64(box.box), aadBytes);
    if (!plain) throw invalid();
    try {
      return JSON.parse(fromUtf8(plain));
    } catch {
      throw invalid();
    }
  };
  return {
    invalid,
    openBox,
    envelope(/** @type {string | null} */ raw) {
      if (raw === null) return null;
      let env;
      try {
        env = JSON.parse(raw);
      } catch {
        throw invalid();
      }
      if (!env || typeof env.nonce !== 'string' || typeof env.box !== 'string') throw invalid();
      return env;
    },
    sealBox(/** @type {Uint8Array} */ key, /** @type {any} */ value, /** @type {Uint8Array} */ aadBytes) {
      const nonce = prim.randomBytes(24);
      return { nonce: toBase64(nonce), box: toBase64(prim.aeadSeal(key, nonce, utf8(JSON.stringify(value)), aadBytes)) };
    },
    ratchetsOf(/** @type {any} */ env, /** @type {Uint8Array} */ key) {
      if (!env.ratchet) return { v: 1, pairs: {} };
      const stored = openBox(key, env.ratchet, ratchetAad);
      if (stored?.v !== 1 || !stored.pairs || typeof stored.pairs !== 'object') throw invalid();
      return stored;
    },
  };
}
