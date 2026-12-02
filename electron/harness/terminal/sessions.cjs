// electron/harness/terminal: which conversation a terminal agent really had (docs/terminal-chats.md). The id its hooks name at
// start is not a conversation until the first turn, so the id to resume comes from what the CLI printed on exit, and a resume is
// offered only when the CLI's own record of that id exists in the config folder the agent runs with.
const path = require('node:path');
const os = require('node:os');
const { fs: nodeFs } = require('../../platform/ports/fs.cjs');
const { noteIgnored } = require('../../ignored.cjs');
const { sessionIdOf } = require('../../../shared/terminalAgents.mjs');

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

/**
 * The session id an agent printed when it ended ("claude --resume <id>", "codex resume <id>"), or null. Only the last 4 KB of
 * the output is read: the line is the last thing printed.
 * @param {string} output @param {string} bin @param {readonly string[]} resume the preset's resume arguments
 */
function printedSession(output, bin, resume) {
  const tail = output.slice(-4096).replace(ANSI, '').replace(/\r/g, '');
  const escaped = [bin, ...resume].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  const found = [...tail.matchAll(new RegExp(`${escaped}\\s+([A-Za-z0-9._-]+)`, 'g'))].at(-1);
  return found ? sessionIdOf(found[1]) : null;
}

/** Whether Claude Code kept a conversation under `id` in `configDir` (its projects folders hold one transcript per session). */
function claudeSessionExists(configDir, id, fsm = nodeFs) {
  const root = path.join(configDir || path.join(os.homedir(), '.claude'), 'projects');
  try {
    return fsm.readdirSync(root).some((project) => fsm.existsSync(path.join(root, project, `${id}.jsonl`)));
  } catch (error) {
    noteIgnored('look for a Claude Code conversation', error);
    return false;
  }
}

/** Whether Codex kept a rollout for thread `id` in `home` (sessions/<year>/<month>/<day>/rollout-<time>-<id>.jsonl). */
function codexSessionExists(home, id, fsm = nodeFs) {
  const walk = (dir, depth) => {
    for (const e of fsm.readdirSync(dir, { withFileTypes: true })) {
      if (depth < 3 ? e.isDirectory() && walk(path.join(dir, e.name), depth + 1) : e.isFile() && e.name.endsWith(`-${id}.jsonl`))
        return true;
    }
    return false;
  };
  try {
    return walk(path.join(home || path.join(os.homedir(), '.codex'), 'sessions'), 0);
  } catch (error) {
    noteIgnored('look for a Codex conversation', error);
    return false;
  }
}

module.exports = { printedSession, claudeSessionExists, codexSessionExists };
