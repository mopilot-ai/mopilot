// The Host's client table on the wire: the `clients` feature's four methods (`host.clients`, `host.clientAdd`, `host.clientRemove`, `host.clientRename`), their parameter parsers and the parser of the list a client reads back.
import { SchemaError } from '../remote/schema.mjs';

export const CLIENTS_FEATURE = 'clients';
export const CLIENT_METHODS = Object.freeze([
  'host.clients',
  'host.clientAdd',
  'host.clientRemove',
  'host.clientRename',
  'host.homeLinkRepair',
]);
export const CLIENT_KINDS = Object.freeze(['desktop', 'phone', 'cli', 'home', 'controller']);
/** The kinds a client may ask to add: a `controller` (a Mac paired by an 8-character code) is made only by the Host's code-pair service, after the person on this Mac allowed it. */
export const ADDABLE_KINDS = Object.freeze(CLIENT_KINDS.filter((k) => k !== 'controller'));
export const NAME_MAX = 80;
const bad = (/** @type {string} */ message) => new SchemaError(message);
const FINGERPRINT = /^[0-9a-f]{64}$/;

/** A name a person gave a device, as stored: control characters and line breaks turned to spaces, trimmed, bounded. A name is a label, so an odd one is cleaned, never refused. @param {unknown} v */
export const clientNameOf = (v) =>
  typeof v === 'string'
    ? v
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
        .trim()
        .slice(0, NAME_MAX)
    : '';

/** The optional `name` of a request: absent, or text. @param {any} p */
export function optionalName(p) {
  if (p.name == null) return {};
  if (typeof p.name !== 'string') throw bad('That device name is not text.');
  return { name: clientNameOf(p.name) };
}

export const clientParsers = () => ({
  'host.clients': () => ({}),
  'host.clientAdd': (/** @type {any} */ p) => {
    if (typeof p.publicKey !== 'string' || !p.publicKey || p.publicKey.length > 200) throw bad('That client has no valid publicKey.');
    if (!ADDABLE_KINDS.includes(p.kind)) throw bad('That client kind is not one this Host knows.');
    // the owner's device says which MoMo home key this one succeeds (a fingerprint, or `floor` for a lease nobody holds): the lease is handed over by that, never by who asks first
    if (
      p.succeeds != null &&
      (p.kind !== 'home' || typeof p.succeeds !== 'string' || !(FINGERPRINT.test(p.succeeds) || p.succeeds === 'floor'))
    )
      throw bad('That is not a key a MoMo home key can succeed.');
    // a home key's relay link (#5474): three short strings, checked in full by the Host (host/src/momoTasks/linkRoot.mjs)
    const link = p.link;
    if (
      link != null &&
      (p.kind !== 'home' ||
        typeof link !== 'object' ||
        !['id', 'home', 'secret'].every((k) => typeof link[k] === 'string' && link[k].length > 0 && link[k].length <= 100))
    )
      throw bad('That is not a relay link for a MoMo home key.');
    return {
      publicKey: p.publicKey,
      kind: p.kind,
      name: clientNameOf(p.name),
      ...(p.succeeds == null ? {} : { succeeds: p.succeeds }),
      ...(link == null ? {} : { link: { id: link.id, home: link.home, secret: link.secret } }),
    };
  },
  'host.clientRemove': (/** @type {any} */ p) => {
    if (typeof p.fingerprint !== 'string' || !FINGERPRINT.test(p.fingerprint)) throw bad('That client fingerprint is not valid.');
    return { fingerprint: p.fingerprint };
  },
  'host.homeLinkRepair': () => ({}),
  'host.clientRename': (/** @type {any} */ p) => {
    if (typeof p.name !== 'string') throw bad('That device name is not text.');
    // another client's row, renamed by this Mac's own app (a client that manages the Host): absent, the caller's own record
    if (p.fingerprint != null && (typeof p.fingerprint !== 'string' || !FINGERPRINT.test(p.fingerprint)))
      throw bad('That client fingerprint is not valid.');
    return { name: clientNameOf(p.name), ...(p.fingerprint == null ? {} : { fingerprint: p.fingerprint }) };
  },
});

/**
 * The `host.clients` answer as a client reads it: a record it cannot read is left out, never guessed at.
 * @param {unknown} result
 * @returns {{ fingerprint: string, name: string, kind: string, addedAt: number, addedBy: string, connected: boolean }[]}
 */
export function clientListOf(result) {
  const list = /** @type {any} */ (result)?.clients;
  if (!Array.isArray(list)) return [];
  return list
    .filter(
      (c) => c && typeof c.fingerprint === 'string' && FINGERPRINT.test(c.fingerprint) && [...CLIENT_KINDS, 'unknown'].includes(c.kind),
    )
    .map((c) => ({
      fingerprint: c.fingerprint,
      name: clientNameOf(c.name),
      kind: c.kind,
      addedAt: Number.isFinite(c.addedAt) ? c.addedAt : 0,
      addedBy: typeof c.addedBy === 'string' ? c.addedBy.slice(0, 200) : '',
      connected: c.connected === true,
    }));
}
