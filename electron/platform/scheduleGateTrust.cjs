// The proof that a scheduled task's "Only run if" command was written by MoPilot: a keyed signature of what the person allowed (the task id, the machine it runs on, its folder and the command), kept in the task's file beside it. A task's file can be read and written by others on this machine (an editor, the Codex app, Claude Desktop's folder, an agent), and the command runs by itself, as the person, outside any sandbox, so a command that was typed into a file never runs: only one MoPilot signed when the person (or an approved tool call) set it.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { sameText } = require('./timingSafe.cjs');

/**
 * @param {object} [o]
 * @param {string} [o.file] where the key is kept (owner-only), shared by every MoPilot build and profile that reads the same tasks; none: a key for this process only
 */
function createGateTrust({ file } = {}) {
  /** @type {Buffer | null} */
  let key = null;
  /** The key: read from its file, or made there the first time; one that cannot be kept is an error, never a weaker key. */
  function secret() {
    if (key) return key;
    if (!file) return (key = crypto.randomBytes(32));
    try {
      const saved = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex');
      if (saved.length === 32) return (key = saved);
    } catch (error) {
      if (/** @type {any} */ (error)?.code !== 'ENOENT') throw error;
    }
    const fresh = crypto.randomBytes(32);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    try {
      // 'wx': another MoPilot that made it first keeps its key
      fs.writeFileSync(file, fresh.toString('hex'), { flag: 'wx', mode: 0o600 });
      return (key = fresh);
    } catch (error) {
      if (/** @type {any} */ (error)?.code !== 'EEXIST') throw error;
      const other = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex');
      // a damaged file is never a weaker key: nothing is signed or trusted until the person removes it
      if (other.length !== 32)
        throw new Error('The key for “Only run if” commands is damaged. Remove ~/.mopilot/.schedule-gate-key to make a new one.');
      return (key = other);
    }
  }
  /**
   * What is signed, as a list so no field can run into the next: the task id, the machine ('' for this Mac), the folder ('' for the home folder) and the command. A task moved to another folder or machine is not what was allowed.
   * @param {{ id: string, machine?: string, folder?: string, command: string }} what
   */
  const sign = ({ id, machine = '', folder = '', command }) =>
    crypto
      .createHmac('sha256', secret())
      .update(JSON.stringify([String(id), machine, folder, command]))
      .digest('hex');
  return {
    sign,
    /** Whether `sig` is the signature of this command in this place for this task; a missing, wrong or unreadable one is not. @param {{ id: string, machine?: string, folder?: string, command: string }} what @param {unknown} sig */
    verify(what, sig) {
      if (typeof sig !== 'string' || !/^[0-9a-f]{64}$/.test(sig)) return false;
      try {
        return sameText(sig, sign(what));
      } catch {
        // a key that cannot be read proves nothing: the command does not run
        return false;
      }
    },
  };
}

module.exports = { createGateTrust };
