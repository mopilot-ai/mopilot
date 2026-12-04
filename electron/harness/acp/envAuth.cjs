// The values a person typed for an ACP harness's `env_var` sign-in (flag `acp.signInMethods`): one encrypted file per harness, set in that harness's environment at every start, and never sent back to a window.
const path = require('node:path');
const { fs } = require('../../platform/ports/fs.cjs');
const { writeSecret, readSecret } = require('../../platform/secretFile.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { envVarsOf, isCredential } = require('../../../shared/acpEnvAuth.mjs');

const HARNESS = /^[a-z0-9][a-z0-9._-]*$/i;
const MAX_VALUE = 8192;

/**
 * What was typed for `method`: the variables it names and no others. Throws, saying which, when a required one is
 * missing or a value cannot be a variable's.
 * @param {Record<string, unknown>} method @param {Record<string, unknown>} typed
 */
function valuesFor(method, typed) {
  const asked = envVarsOf(method);
  if (!asked?.vars.length) throw new Error('This sign-in takes no key.');
  /** @type {Record<string, string>} */
  const values = {};
  for (const v of asked.vars) {
    const value = typeof typed?.[v.name] === 'string' ? /** @type {string} */ (typed[v.name]).trim() : '';
    if (value.length > MAX_VALUE || /[\0\r\n]/.test(value)) throw new Error(`${v.label} must be a single line.`);
    if (value) values[v.name] = value;
    else if (!v.optional) throw new Error(`${v.label} is required.`);
  }
  return values;
}

/**
 * @param {{ dir: string, safe: () => import('../../platform/secretFile.cjs').SafeStorage | null | undefined,
 *   flags: (key: string) => unknown }} o
 */
function createEnvAuth({ dir, safe, flags }) {
  const on = () => flags('acp.signInMethods') === true;
  const fileOf = (/** @type {string} */ harness) => {
    if (!HARNESS.test(harness)) throw new Error(`Unknown harness: ${harness}`);
    return path.join(dir, `${harness}.json`);
  };
  /** @returns {{ methodId: string | null, values: Record<string, string> } | null} */
  const load = (/** @type {string} */ harness) => {
    if (!on()) return null;
    try {
      const saved = readSecret(fileOf(harness), safe());
      return saved ? JSON.parse(saved.value) : null;
    } catch (error) {
      noteIgnored(`read the saved sign-in of ${harness}`, error);
      return null;
    }
  };
  return {
    on,
    /** `env` with the harness's saved values while they are in use; a value typed in MoPilot stands over the shell's. */
    apply: (/** @type {Record<string, string | undefined>} */ env, /** @type {string} */ harness) => {
      const saved = load(harness);
      return saved?.methodId ? { ...env, ...saved.values } : env;
    },
    /** Whether a saved key is being set in the harness's environment now. */
    inUse: (/** @type {string} */ harness) => !!load(harness)?.methodId,
    /** The saved and in-use credentials: what no log or error of the harness may repeat. */
    secrets: (/** @type {string} */ harness) => {
      const saved = load(harness);
      return saved?.methodId ? Object.entries(saved.values).flatMap(([name, value]) => (isCredential(name) ? [value] : [])) : [];
    },
    /** The auth method a freshly started process is told to sign in with, or null. */
    methodOf: (/** @type {string} */ harness) => load(harness)?.methodId ?? null,
    /** The variables the saved values set. */
    names: (/** @type {string} */ harness) => Object.keys(load(harness)?.values ?? {}),
    /**
     * After a sign-in with `methodId`: a key saved for another method stays on disk, no longer set or signed in with.
     * True when that changed something.
     */
    setAside(/** @type {string} */ harness, /** @type {string} */ methodId) {
      const saved = load(harness);
      if (!saved?.methodId || saved.methodId === methodId) return false;
      writeSecret(fileOf(harness), JSON.stringify({ methodId: null, values: saved.values }), safe(), 'the key');
      return true;
    },
    /**
     * Keeps what was typed for `method` (valuesFor).
     * @param {string} harness @param {{ id: string } & Record<string, unknown>} method @param {Record<string, unknown>} typed
     */
    save(harness, method, typed) {
      if (!on()) throw new Error('Signing in with a key is not available.');
      const values = valuesFor(method, typed);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeSecret(fileOf(harness), JSON.stringify({ methodId: String(method.id), values }), safe(), 'the key');
    },
    forget(/** @type {string} */ harness) {
      fs.rmSync(fileOf(harness), { force: true });
    },
  };
}

/**
 * Has the harness's processes start again so they read the new values: a working one goes after its turns (as for a
 * change to the user's MCP servers, acp/ownMcp.cjs), and a chat kept apart, which holds a process of its own, now or
 * after its turn.
 * @param {{ ownMcp: { apply(harness: string): void }, host: any, harness: string }} o
 */
function restartForKey({ ownMcp, host, harness }) {
  ownMcp.apply(harness);
  for (const [key, chat] of [...host.chats]) {
    if (chat.harness !== harness || !chat.isolated) continue;
    if (chat.prompting || !chat.sessionId || host.starting.has(key)) chat.retireAfterTurn = true;
    else host.close(key);
  }
}

/**
 * Tries a typed key in a process of its own and keeps it only when the agent takes it, so a refused, cancelled or
 * failed try changes nothing; then the harness's processes start again with it. Resolves to the plan the agent named.
 * @param {{ envAuth: ReturnType<typeof createEnvAuth>, method: any, harness: string, typed: Record<string, unknown>,
 *   signal: AbortSignal, tryKey: (values: Record<string, string>) => Promise<string | null>, restart: () => void }} o
 */
async function signInWithKey({ envAuth, method, harness, typed, signal, tryKey, restart }) {
  const plan = await tryKey(valuesFor(method, typed));
  signal.throwIfAborted();
  envAuth.save(harness, method, typed);
  restart();
  return plan;
}

module.exports = { createEnvAuth, valuesFor, restartForKey, signInWithKey };
