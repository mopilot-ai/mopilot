// MoPilot's published Host release of this app's own version, for a machine updated over the relay (#6151): the manifest and its release signature are downloaded and verified (shared/host/releaseManifest.mjs), then the archive it names for the machine's core build, kept in the app's data only while its bytes match.
const crypto = require('node:crypto');
const path = require('node:path');
const { fs } = require('../platform/ports/fs.cjs');
const { writeAtomic } = require('../platform/fsutil.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { isEnabled } = require('../platform/flags.cjs');
const {
  checkRelease,
  MAX_RELEASE_VALIDITY_MS,
  RELEASE_FORMAT,
  RELEASE_MANIFEST,
  RELEASE_SIGNATURE,
} = require('../../shared/host/releaseManifest.mjs');
const { releaseKeysInUse } = require('../../shared/host/releaseKeys.mjs');
const { MAX_UPDATE_BYTES, MAX_UPDATE_MANIFEST } = require('../../shared/host/selfUpdate.mjs');

/** Where releases are published; a version's files are under `v<version>/`. */
const RELEASES = 'https://github.com/mopilot-ai/mopilot-code-release/releases/download';
const DOWNLOAD_MS = 5 * 60_000;

/**
 * Whether machines with no ssh are updated from this app: the flag, and a release key to check what is sent.
 * @param {Parameters<typeof releaseKeysInUse>[0]} [o] a packaged app by default: its baked keys that are not test keys
 */
const relayUpdateOn = (o = { production: true }) => releaseKeysInUse(o).length > 0 && isEnabled('host.relayUpdate');

/**
 * @param {object} o
 * @param {string} o.dir where downloaded releases are kept (the user data dir's)
 * @param {() => string} o.version this app's version
 * @param {readonly import('../../shared/host/releaseKeys.mjs').ReleaseKey[]} [o.keys] keys a test names; a packaged app ignores them
 * @param {boolean} [o.production] whether this is a packaged app
 * @param {string} [o.base] @param {typeof fetch} [o.fetchFn] @param {() => number} [o.now]
 */
function createReleaseSource({ dir, version, keys: injected, production = true, base = RELEASES, fetchFn = fetch, now = Date.now }) {
  const keys = releaseKeysInUse({ production, injected });
  const folder = () => path.join(dir, version());

  /** @param {string} url @param {number} max @returns {Promise<Buffer>} */
  async function download(url, max) {
    let res;
    try {
      res = await fetchFn(url, { signal: AbortSignal.timeout(DOWNLOAD_MS) });
    } catch (error) {
      throw new Error(`Could not download MoPilot’s Host release (${/** @type {any} */ (error)?.cause?.code ?? 'no connection'}).`);
    }
    if (res.status === 404) throw new Error(`MoPilot ${version()} has no published Host release yet.`);
    if (!res.ok) throw new Error(`Could not download MoPilot’s Host release (${res.status}).`);
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    for await (const chunk of /** @type {AsyncIterable<Uint8Array>} */ (res.body ?? [])) {
      size += chunk.length;
      if (size > max) throw new Error('MoPilot’s Host release is larger than it may be.');
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  /** @param {Buffer} manifest @param {string} signature @param {string} build */
  const judge = (manifest, signature, build) =>
    checkRelease(crypto, manifest, signature, {
      keys,
      now: now(),
      build,
      maxValidity: MAX_RELEASE_VALIDITY_MS,
      format: RELEASE_FORMAT,
    });

  return {
    /**
     * The released Host for `build`, verified: its archive on disk, and the manifest and signature the machine checks for itself.
     * @param {string} build
     * @returns {Promise<{ file: string, sha256: string, version: string, release: string, signature: string }>}
     */
    async get(build) {
      if (keys.length === 0) throw new Error('This MoPilot has no Host release key.');
      const mine = version();
      const url = `${base}/v${mine}`;
      const manifest = await download(`${url}/${RELEASE_MANIFEST}`, MAX_UPDATE_MANIFEST);
      const signature = (await download(`${url}/${RELEASE_SIGNATURE}`, 1024)).toString('utf8').trim();
      const released = judge(manifest, signature, build);
      if (!released.ok) throw new Error(released.message);
      if (released.version !== mine) throw new Error(`The Host release found is ${released.version}, not this app’s ${mine}.`);
      const file = path.join(folder(), released.file);
      const matches = (/** @type {Buffer} */ bytes) => crypto.createHash('sha256').update(bytes).digest('hex') === released.sha256;
      fs.mkdirSync(folder(), { recursive: true, mode: 0o700 });
      if (!fs.existsSync(file) || !matches(fs.readFileSync(file))) {
        const bytes = await download(`${url}/${released.file}`, Math.min(released.size, MAX_UPDATE_BYTES));
        if (bytes.length !== released.size || !matches(bytes)) throw new Error('The Host release download does not match its signature.');
        writeAtomic(file, bytes, fs, 0o600);
      }
      writeAtomic(path.join(folder(), RELEASE_MANIFEST), manifest, fs, 0o600);
      writeAtomic(path.join(folder(), RELEASE_SIGNATURE), signature, fs, 0o600);
      return { file, sha256: released.sha256, version: mine, release: manifest.toString('utf8'), signature };
    },
    /** The build a Host running this version's release reports, '' before one was downloaded: such a Host is as current as one this app sent itself. */
    buildId() {
      try {
        const manifest = fs.readFileSync(path.join(folder(), RELEASE_MANIFEST));
        const signature = fs.readFileSync(path.join(folder(), RELEASE_SIGNATURE), 'utf8');
        const parsed = JSON.parse(manifest.toString('utf8'));
        const released = judge(manifest, signature, Object.keys(parsed.builds)[0]);
        return released.ok ? released.buildId : '';
      } catch (error) {
        if (/** @type {any} */ (error)?.code !== 'ENOENT') noteIgnored('read the kept Host release', error);
        return '';
      }
    },
  };
}

module.exports = { createReleaseSource, relayUpdateOn, RELEASES };
