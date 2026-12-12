// Updating a Host over its paired session (a machine with no ssh, #6151): the wire names, sizes and parsers both ends share. The app sends two signatures over one archive, a published release's (releaseManifest.mjs, MoPilot's release key) and its own manifest for this Host, then the archive in chunks, then commits; the Host takes it only when both verify and name the same bytes, and, given `expect`, only while it is still the Host the app saw.

/** Declared by a Host that can take an update over a session; an app without it is never offered one, and an older Host is told to the user as such. */
export const SELF_UPDATE_FEATURE = 'selfUpdate';
/** Declared by a Host that honours `expect` on `host.updateBegin`: an older Host drops the field unread, so an app sends an update it did not see asked for (an automatic one) only to a Host with this feature. */
export const SELF_UPDATE_IF_FEATURE = 'selfUpdateIf';
export const SELF_UPDATE_METHODS = Object.freeze(['host.updateInfo', 'host.updateBegin', 'host.updateChunk', 'host.updateCommit']);

/** The archive name a manifest sent this way must give: a bare name beside it, never a path or an address the Host would fetch. */
export const SESSION_ARCHIVE = 'archive.tgz';
/** The bytes of one chunk before base64: one request line stays well under the Host's 1 MiB. */
export const UPDATE_CHUNK_BYTES = 192 * 1024;
export const MAX_UPDATE_BYTES = 256 * 1024 * 1024;
export const MAX_UPDATE_MANIFEST = 64 * 1024;
const MAX_SIGNATURE = 256;
const MAX_EXPECTED = 128;

const SHA256 = /^[0-9a-f]{64}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** @param {(message: string) => Error} bad */
export const selfUpdateParsers = (bad) => {
  /** @param {unknown} v @param {number} min */
  const count = (v, min) => {
    if (!Number.isSafeInteger(v) || /** @type {number} */ (v) < min || /** @type {number} */ (v) > MAX_UPDATE_BYTES)
      throw bad('That update size is not usable.');
    return /** @type {number} */ (v);
  };
  /** @param {unknown} v */
  const idOf = (v) => {
    if (typeof v !== 'string' || !SHA256.test(v)) throw bad('That is not an update.');
    return v;
  };
  /** What the app saw of the Host when it chose to update it (`seq`: its update floor, 0 for none; `build`, `appVersion`: what it runs, '' for none). @param {any} v */
  const expected = (v) => {
    const text = (/** @type {unknown} */ s) => typeof s === 'string' && s.length <= MAX_EXPECTED;
    if (!v || typeof v !== 'object' || !Number.isSafeInteger(v.seq) || v.seq < 0 || !text(v.build) || !text(v.appVersion))
      throw bad('That update’s expected Host is not usable.');
    return { seq: v.seq, build: v.build, appVersion: v.appVersion };
  };
  return {
    'host.updateInfo': () => ({}),
    'host.updateBegin': (/** @type {any} */ p) => {
      for (const [name, max] of /** @type {const} */ ([
        ['manifest', MAX_UPDATE_MANIFEST],
        ['release', MAX_UPDATE_MANIFEST],
        ['releaseSignature', MAX_SIGNATURE],
      ]))
        if (typeof p[name] !== 'string' || !p[name] || p[name].length > max) throw bad('That update manifest is not usable.');
      const offer = { manifest: p.manifest, release: p.release, releaseSignature: p.releaseSignature, size: count(p.size, 1) };
      return p.expect === undefined ? offer : { ...offer, expect: expected(p.expect) };
    },
    'host.updateChunk': (/** @type {any} */ p) => {
      if (typeof p.data !== 'string' || p.data.length > (UPDATE_CHUNK_BYTES / 3) * 4 || p.data.length % 4 || !BASE64.test(p.data))
        throw bad('That update chunk is not usable.');
      return { uploadId: idOf(p.uploadId), offset: count(p.offset, 0), data: p.data };
    },
    'host.updateCommit': (/** @type {any} */ p) => ({ uploadId: idOf(p.uploadId) }),
  };
};
