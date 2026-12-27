// The native fingerprint of a phone build: a hash of everything a pushed JavaScript bundle depends on natively (modules, pods, Hermes bytecode version), shared by the dev-bundle plugin and the push script so both name the same build.
const { createHash } = require('node:crypto');
const { readdirSync, readFileSync, statSync } = require('node:fs');
const { join, relative } = require('node:path');

/** JS-only sources: editing one is exactly what a pushed bundle carries, so it must not change the fingerprint. */
const JS_ONLY = /\.(?:[cm]?[jt]sx?|md|map)$/;

/** Every file under `dir` that natively matters (`skipJs`: the folder's JavaScript is not native), sorted so the hash does not depend on directory order. @param {string} dir @param {boolean} skipJs */
function nativeFiles(dir, skipJs) {
  /** @type {string[]} */
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    if (name === 'node_modules') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...nativeFiles(path, skipJs));
    else if (!(skipJs && JS_ONLY.test(name))) out.push(path);
  }
  return out;
}

/**
 * package-lock.json pins every native dependency, the pods they bring and the Hermes compiler (so the bytecode version); the local modules' native files, the config plugins
 * (their JavaScript generates native code) and app.json cover what the lock does not.
 * @param {string} mobileDir the mobile/ folder
 */
function nativeFingerprint(mobileDir) {
  const hash = createHash('sha256');
  const files = [join(mobileDir, 'package-lock.json'), join(mobileDir, 'app.json'), ...nativeFiles(join(mobileDir, 'modules'), true), ...nativeFiles(join(mobileDir, 'plugins'), false), ...nativeFiles(join(mobileDir, 'patches'), false)];
  for (const file of files) hash.update(`${relative(mobileDir, file)}\0`).update(readFileSync(file)).update('\0');
  return hash.digest('hex').slice(0, 32);
}

module.exports = { nativeFingerprint };
