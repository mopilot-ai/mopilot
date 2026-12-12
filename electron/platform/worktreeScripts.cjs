// What the user allowed of the scripts a repository's orca.yaml brings (pinned to the exact text, per repository and kind), and which new worktrees went without their setup script for want of that.
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { readJson, writeAtomic } = require('./fsutil.cjs');
const { realHomeUnderTest } = require('./worktreePorts.cjs');
const { noteIgnored } = require('../ignored.cjs');

/** Approved texts kept per repository and kind: switching branches back and forth doesn't ask again. */
const HASHES_KEPT = 20;
const KINDS = new Set(['setup', 'cleanup']);

const scriptHash = (/** @type {string} */ script) => crypto.createHash('sha256').update(script.trim()).digest('hex');
const keyOf = (/** @type {string} */ repo, /** @type {string} */ kind) => `${path.resolve(repo)}\n${kind}`;

/** @param {{ file: () => string }} o */
function createScriptStore({ file }) {
  function read() {
    const raw = /** @type {any} */ (readJson(file()));
    const table = (/** @type {unknown} */ v) =>
      v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, any>} */ (v) : {};
    return { approved: table(raw?.approved), skipped: table(raw?.skipped) };
  }
  function change(/** @type {(data: ReturnType<typeof read>) => void} */ edit) {
    const target = file();
    // a test must never write what the person approved on this machine
    if (realHomeUnderTest(target)) return false;
    const data = read();
    edit(data);
    try {
      writeAtomic(target, JSON.stringify(data));
      return true;
    } catch (error) {
      noteIgnored("save a worktree script's approval", error);
      return false;
    }
  }
  const hashes = (/** @type {unknown} */ v) => (Array.isArray(v) ? v.filter((h) => typeof h === 'string') : []);
  return {
    isApproved: (/** @type {string} */ repo, /** @type {string} */ kind, /** @type {string} */ script) =>
      hashes(read().approved[keyOf(repo, kind)]).includes(scriptHash(script)),
    approve(/** @type {string} */ repo, /** @type {string} */ kind, /** @type {string} */ hash) {
      if (!KINDS.has(kind) || !/^[0-9a-f]{64}$/.test(hash)) return false;
      return change((data) => {
        const key = keyOf(repo, kind);
        data.approved[key] = [...hashes(data.approved[key]).filter((h) => h !== hash), hash].slice(-HASHES_KEPT);
      });
    },
    /** Whether some version of this script was approved before: a new one is a changed script. */
    approvedBefore: (/** @type {string} */ repo, /** @type {string} */ kind) => hashes(read().approved[keyOf(repo, kind)]).length > 0,
    noteSkipped: (/** @type {string} */ dir, /** @type {string} */ repo) =>
      change((data) => {
        data.skipped[path.resolve(dir)] = repo;
      }),
    /** The repository whose setup script the worktree at `dir` went without, or null. */
    skippedRepo(/** @type {string} */ dir) {
      const repo = read().skipped[path.resolve(dir)];
      return typeof repo === 'string' ? repo : null;
    },
    clearSkipped: (/** @type {string} */ dir) =>
      // most worktrees were never noted: nothing to write for them
      read().skipped[path.resolve(dir)] === undefined ||
      change((data) => {
        delete data.skipped[path.resolve(dir)];
      }),
  };
}

/** Beside the default worktree root, so every MoPilot build on this machine asks once. */
const scripts = createScriptStore({ file: () => path.join(os.homedir(), '.mopilot', 'worktree-scripts.json') });

module.exports = { scripts, createScriptStore, scriptHash, HASHES_KEPT };
