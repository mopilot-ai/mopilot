// A published Host release (#6151), what a machine takes over the relay or installs without the app: a manifest naming one archive per core build with its SHA-256, signed as a whole file with MoPilot's release key (Ed25519, detached). `checkRelease` is the one judge of it: the app, the Host and install.sh (which carries its source) all run it.

/** The manifest's shape; a verifier refuses any other. */
export const RELEASE_FORMAT = 'mopilot-host-release/1';
/** The files of a published release. */
export const RELEASE_MANIFEST = 'host-release.json';
export const RELEASE_SIGNATURE = 'host-release.json.sig';
/** How long a release may be installed from at most: an old one served by a mirror stops working. */
export const MAX_RELEASE_VALIDITY_MS = 400 * 24 * 60 * 60 * 1000;

/**
 * Whether `bytes` is a release a machine of `build` may take: signed by one of `keys` (PEM) over exactly these bytes, of the known shape, still good, not older than `floor` (the `seq` it took last), with an archive for the build. A refusal says why.
 * It is written to stand alone (install.sh carries its source and runs it on the machine's Node): it may use nothing outside its arguments and the language.
 * @param {{ createPublicKey: typeof import('node:crypto').createPublicKey, verify: typeof import('node:crypto').verify }} crypto
 * @param {Uint8Array} bytes the manifest file
 * @param {string} signature its signature file (base64)
 * @param {{ keys: string[], now: number, build: string, floor?: number, maxValidity: number, format: string }} o
 * @returns {{ ok: true, version: string, buildId: string, seq: number, file: string, sha256: string, size: number } | { ok: false, message: string }}
 */
export function checkRelease(crypto, bytes, signature, o) {
  const no = (/** @type {string} */ message) => ({ ok: /** @type {const} */ (false), message });
  const signed = o.keys.some((pem) => {
    try {
      const key = crypto.createPublicKey(pem);
      return key.asymmetricKeyType === 'ed25519' && crypto.verify(null, bytes, key, Buffer.from(signature.trim(), 'base64'));
    } catch {
      return false;
    }
  });
  if (!signed) return no('The release is not signed by MoPilot’s release key; nothing was installed.');
  let m;
  try {
    m = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    m = null;
  }
  if (!m || m.format !== o.format || typeof m.version !== 'string' || !Number.isSafeInteger(m.seq) || !Number.isSafeInteger(m.notAfter))
    return no('The release manifest is not one MoPilot reads; nothing was installed.');
  if (m.notAfter < o.now) return no('This release has expired; get the current one. Nothing was installed.');
  if (m.notAfter > o.now + o.maxValidity) return no('The release is good for too long to trust; nothing was installed.');
  if (m.seq < (o.floor || 0)) return no('The release is older than the one this machine installed; nothing was installed.');
  const a = m.builds && Object.prototype.hasOwnProperty.call(m.builds, o.build) ? m.builds[o.build] : null;
  if (!a) return no(`This release has no Host for ${o.build}; nothing was installed.`);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.tgz$/.test(a.file) || !/^[0-9a-f]{64}$/.test(a.sha256) || !Number.isSafeInteger(a.size))
    return no('The release manifest is not one MoPilot reads; nothing was installed.');
  return { ok: true, version: m.version, buildId: String(m.buildId || ''), seq: m.seq, file: a.file, sha256: a.sha256, size: a.size };
}

/**
 * The manifest file of a release, as the bytes that are signed.
 * @param {{ version: string, buildId: string, seq: number, notAfter: number, builds: Record<string, { file: string, sha256: string, size: number }> }} release `buildId`: what a Host of this release reports as its build, the same for every core build
 */
export const releaseBytes = (release) => Buffer.from(`${JSON.stringify({ format: RELEASE_FORMAT, ...release }, null, 2)}\n`);
