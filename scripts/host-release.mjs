// Builds a published Host release (#6151): one archive per core build (electron/host/bundle.cjs), the manifest that names them signed with MoPilot's release key, install.sh and a Homebrew formula draft. CI runs it with the key from the secret HOST_RELEASE_SIGNING_KEY; the key is read from the environment only and never written or printed.
//   node scripts/host-release.mjs --out <dir> --base-url <where the files will be> [--core-root build/vendor/host-core]
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORE_BUILDS } from '../shared/host/coreBuild.mjs';
import { RELEASE_MANIFEST, RELEASE_SIGNATURE, releaseBytes } from '../shared/host/releaseManifest.mjs';
import { HOST_RELEASE_KEYS, releaseKeysInUse } from '../shared/host/releaseKeys.mjs';
import { installScript } from './host-install-script.mjs';
import { homebrewFormula } from './host-formula.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
/** How long a release can be installed from. */
const VALID_MS = 365 * 24 * 60 * 60 * 1000;

const sha256 = (/** @type {Buffer | string} */ data) => createHash('sha256').update(data).digest('hex');
const spki = (/** @type {import('node:crypto').KeyObject} */ key) => key.export({ type: 'spki', format: 'der' }).toString('base64');

/** The signing key, only when its public half is one this repository trusts: a release signed by any other would be refused by every installer. @param {string | undefined} pem @param {readonly string[]} keys */
export function releaseKey(pem, keys) {
  if (!pem?.trim()) throw new Error('HOST_RELEASE_SIGNING_KEY is not set: the owner has to add it to the release repository.');
  let key;
  try {
    key = createPrivateKey(pem);
  } catch {
    // the parser's own message could quote what it was given
    throw new Error('HOST_RELEASE_SIGNING_KEY is not a private key (PEM).');
  }
  const mine = spki(createPublicKey(key));
  if (!keys.some((k) => spki(createPublicKey(k)) === mine))
    throw new Error('HOST_RELEASE_SIGNING_KEY does not match a public key in shared/host/releaseKeys.mjs.');
  return key;
}

/**
 * @param {object} o
 * @param {string} o.out where the release's files go
 * @param {string} o.baseUrl where they will be downloaded from
 * @param {string | undefined} o.signingKey the private key (PEM)
 * @param {readonly import('../shared/host/releaseKeys.mjs').ReleaseKey[]} [o.keys] keys a test names; a release build ignores them
 * @param {boolean} [o.production] a release build (the default): only the baked keys, none of them a test key
 * @param {readonly import('../shared/host/releaseKeys.mjs').ReleaseKey[]} [o.baked] @param {number} [o.seq] this release's sequence, the release run's number (RELEASE_SEQ); required, so a release is never numbered another way
 * @param {string} [o.root] @param {string} [o.coreRoot] @param {() => number} [o.now]
 * @returns {{ version: string, files: string[], installSha256: string }}
 */
export function buildRelease({
  out,
  baseUrl,
  signingKey,
  keys: injected,
  production = true,
  baked = HOST_RELEASE_KEYS,
  root = ROOT,
  coreRoot,
  now = Date.now,
  seq,
}) {
  // a plain http(s) address with nothing a shell word could be broken by: it is written into install.sh and the formula
  const address = URL.canParse(baseUrl) ? new URL(baseUrl) : null;
  if (!address || (address.protocol !== 'https:' && address.protocol !== 'http:') || /[\s'"]/.test(baseUrl))
    throw new Error('Name where the files will be downloaded from (--base-url).');
  if (production && baked.some((k) => typeof k !== 'string' && k.test))
    throw new Error('shared/host/releaseKeys.mjs lists a key marked as a test key; a release is not built with it.');
  const keys = releaseKeysInUse({ production, injected, baked });
  const key = releaseKey(signingKey, keys);
  const { buildBundle, appHostVersion, hostPart } = require('../electron/host/bundle.cjs');
  const version = appHostVersion(root);
  if (!version) throw new Error(`${root}/package.json names no version.`);
  // one number for the manifest, the archives and the installer, the same the release's app records: a machine that has this release takes nothing older
  if (!Number.isSafeInteger(seq) || /** @type {number} */ (seq) <= 0)
    throw new Error('RELEASE_SEQ is not set: a release is numbered by its release run.');
  const sequence = /** @type {number} */ (seq);
  const at = now();
  const part = hostPart(root, sequence);
  fs.mkdirSync(out, { recursive: true });
  const work = fs.mkdtempSync(path.join(out, '.work-'));
  /** @type {Record<string, { file: string, sha256: string, size: number }>} */
  const builds = {};
  // the same for every build: it names the Host's code, not its core
  let buildId = '';
  try {
    for (const build of CORE_BUILDS) {
      const made = buildBundle({ root, outDir: work, build, part, ...(coreRoot && { coreRoot }) });
      const file = `mopilot-host-${version}-${build}.tgz`;
      fs.copyFileSync(made.file, path.join(out, file));
      builds[build] = { file, sha256: made.sha256, size: fs.statSync(path.join(out, file)).size };
      buildId = made.buildId;
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  const manifest = releaseBytes({ version, buildId, seq: sequence, notAfter: at + VALID_MS, builds });
  const script = installScript({ baseUrl, keys, seq: sequence });
  const installSha256 = sha256(script);
  /** @type {[string, string | Buffer][]} */
  const written = [
    [RELEASE_MANIFEST, manifest],
    [RELEASE_SIGNATURE, `${sign(null, manifest, key).toString('base64')}\n`],
    ['install.sh', script],
    ['install.sh.sha256', `${installSha256}  install.sh\n`],
    ['mopilot-host.rb', homebrewFormula({ version, baseUrl, builds, installSha256 })],
  ];
  for (const [name, data] of written) fs.writeFileSync(path.join(out, name), data);
  return { version, installSha256, files: [...Object.values(builds).map((b) => b.file), ...written.map(([name]) => name)] };
}

/** @param {string[]} argv @param {{ env?: NodeJS.ProcessEnv, log?: (line: string) => void, build?: typeof buildRelease }} [io] */
export function main(argv, { env = process.env, log = console.log, build = buildRelease } = {}) {
  const flag = (/** @type {string} */ name) => {
    const i = argv.indexOf(`--${name}`);
    return i < 0 ? undefined : argv[i + 1];
  };
  const out = flag('out');
  const baseUrl = flag('base-url');
  if (!out || !baseUrl) {
    log('Usage: node scripts/host-release.mjs --out <dir> --base-url <url> [--core-root <dir>]');
    return 2;
  }
  try {
    const seq = Number(env.RELEASE_SEQ) || undefined;
    const made = build({ out: path.resolve(out), baseUrl, signingKey: env.HOST_RELEASE_SIGNING_KEY, coreRoot: flag('core-root'), seq });
    log(`Host ${made.version}: ${made.files.length} files in ${out}. install.sh SHA-256 ${made.installSha256}`);
    return 0;
  } catch (e) {
    log(/** @type {Error} */ (e).message);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
